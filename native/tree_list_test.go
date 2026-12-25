package main

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
)

func treeFixture(t *testing.T) (*Engine, string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("requires POSIX test directories")
	}
	password := rand.Text()
	port, pin, _, _ := loopbackFixture(t, password)
	e := new(Engine)
	t.Cleanup(e.Shutdown)
	conn, _ := json.Marshal(resultMap{"host": "127.0.0.1", "port": port, "pin": pin, "user": "tester", "password": password})
	res, err := e.Call("connect", conn)
	if err != nil {
		t.Fatal(err)
	}
	return e, res.(resultMap)["session"].(string)
}

func TestTreeListIntegration(t *testing.T) {
	e, session := treeFixture(t)
	call := func(op string, args resultMap, reject bool) resultMap {
		t.Helper()
		if _, ok := args["session"]; !ok {
			args["session"] = session
		}
		b, _ := json.Marshal(args)
		res, err := e.Call(op, b)
		if reject {
			if err == nil {
				t.Fatalf("accepted invalid call %s %v", op, args)
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s %v: %v", op, args, err)
		}
		return res.(resultMap)
	}
	tmp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	real := tmp + "/实验 & 'data'"
	empty := real + "/empty"
	if err := os.MkdirAll(empty, 0700); err != nil {
		t.Fatal(err)
	}
	file := real + "/.file"
	if err := os.WriteFile(file, []byte("abc"), 0600); err != nil {
		t.Fatal(err)
	}
	link := tmp + "/alias"
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, real+"/child"); err != nil {
		t.Fatal(err)
	}
	legacy := call("list", resultMap{"path": real, "noFollow": true}, false)
	if legacy["treeList"] != true {
		t.Fatal("batch capability missing")
	}
	paths := []string{real, tmp + "/missing", link, link + "/empty", empty, file}
	response := call("treeList", resultMap{"paths": paths}, false)
	rows := response["results"].([]resultMap)
	if len(rows) != len(paths) {
		t.Fatal(rows)
	}
	for i, row := range rows {
		if row["path"] != paths[i] {
			t.Fatal("order mismatch", row)
		}
		if i == 0 || i == 4 {
			if row["truncated"] != false || row["error"] != nil {
				t.Fatal(row)
			}
			entries := row["entries"].([]resultMap)
			if i == 0 {
				if len(entries) != 3 || !reflect.DeepEqual(entries, legacy["entries"]) {
					t.Fatal(entries, legacy)
				}
			} else if len(entries) != 0 {
				t.Fatal(entries)
			}
		} else if row["error"] == nil || row["entries"] != nil {
			t.Fatal("expected isolated directory failure", row)
		}
	}
	for _, bad := range [][]string{nil, {real, real}, {tmp + "/../" + filepath.Base(tmp)}, {real + "/"}, {"/\u0000x"}, {"relative"}, {"/a", "/b", "/c", "/d", "/e", "/f", "/g", "/h", "/i"}} {
		call("treeList", resultMap{"paths": bad}, true)
	}
	call("treeList", resultMap{"paths": paths, "session": "stale"}, true)
	// An ancestor verified by a previous RPC must be checked again.
	if err := os.Rename(real, tmp+"/moved"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(tmp+"/moved", real); err != nil {
		t.Fatal(err)
	}
	rows = call("treeList", resultMap{"paths": []string{empty}}, false)["results"].([]resultMap)
	if rows[0]["error"] == nil {
		t.Fatal("reused stale ancestor stat")
	}
}

func TestTreeSharedAncestorChecks(t *testing.T) {
	dir := t.TempDir()
	st, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	check := sharedAncestorStats(func(string) (os.FileInfo, error) {
		calls.Add(1)
		return st, nil
	})
	var wg sync.WaitGroup
	for i := range treeBatchMax {
		wg.Go(func() {
			if err := checkAncestors(fmt.Sprintf("/shared/project/%d", i), check); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if calls.Load() != 2 {
		t.Fatalf("got %d shared checks instead of 2", calls.Load())
	}
}

func TestTreeResultLimit(t *testing.T) {
	fi, err := os.Stat(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	files := make([]os.FileInfo, treeDirEntries)
	for i := range files {
		files[i] = fi
	}
	rows := treeResults([]string{"/a", "/b", "/c"}, []treeListing{
		{files: files, truncated: true}, {files: files}, {files: files},
	})["results"].([]resultMap)
	if rows[0]["truncated"] != true || rows[1]["truncated"] != false || rows[2]["truncated"] != true ||
		len(rows[0]["entries"].([]resultMap))+len(rows[1]["entries"].([]resultMap)) != treeBatchEntries ||
		len(rows[2]["entries"].([]resultMap)) != 0 {
		t.Fatal("invalid truncation")
	}
}

// Preserve pipelining: each response arrives its own delay after generation.
// Sleeping while producing each reply would serialize concurrent requests.
func treeLatencyReader(t *testing.T, src io.Reader, delay time.Duration) io.Reader {
	type frame struct {
		due  time.Time
		data []byte
	}
	frames := make(chan frame, 64)
	reader, writer := io.Pipe()
	t.Cleanup(func() { reader.Close() })
	go func() {
		defer close(frames)
		for {
			data := make([]byte, 32768)
			n, err := src.Read(data)
			if n > 0 {
				frames <- frame{time.Now().Add(delay), data[:n]}
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		defer writer.Close()
		for f := range frames {
			time.Sleep(time.Until(f.due))
			_, _ = writer.Write(f.data)
		}
	}()
	return reader
}

func TestTreeListLatency(t *testing.T) {
	if os.Getenv("VELA_TREE_LATENCY") != "1" {
		t.Skip("run with VELA_TREE_LATENCY=1 for local latency comparison")
	}
	e, _ := treeFixture(t)
	r := e.current
	s, err := r.cli.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	in, err := s.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := s.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.RequestSubsystem("sftp"); err != nil {
		t.Fatal(err)
	}
	f, err := sftp.NewClientPipe(treeLatencyReader(t, out, 12*time.Millisecond), in)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	r.files = f
	tmp, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var dirs []string
	for i := range treeBatchMax {
		dir := fmt.Sprintf("%s/data/project/dataset/seed-%02d", tmp, i)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dir+"/metric.json", []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
		dirs = append(dirs, dir)
	}
	var oldTimes, newTimes []time.Duration
	for range 3 {
		start := time.Now()
		var wg sync.WaitGroup
		var cursor atomic.Int32
		for range 2 {
			wg.Go(func() {
				for {
					idx := int(cursor.Add(1)) - 1
					if idx >= len(dirs) {
						return
					}
					data, err := r.fileOp("list", sshArgs{Path: dirs[idx], NoFollow: true})
					if err != nil || len(data.(resultMap)["entries"].([]resultMap)) != 1 {
						t.Errorf("list %s %v", dirs[idx], err)
					}
				}
			})
		}
		wg.Wait()
		oldTimes = append(oldTimes, time.Since(start))
		start = time.Now()
		resp, err := r.treeList(dirs)
		if err != nil {
			t.Fatal(err)
		}
		newTimes = append(newTimes, time.Since(start))
		for _, row := range resp["results"].([]resultMap) {
			if row["error"] != nil || len(row["entries"].([]resultMap)) != 1 {
				t.Fatal(row)
			}
		}
	}
	sort.Slice(oldTimes, func(i, j int) bool { return oldTimes[i] < oldTimes[j] })
	sort.Slice(newTimes, func(i, j int) bool { return newTimes[i] < newTimes[j] })
	t.Logf("8 siblings, 12 ms simulated extra RTT, medians of 3: pairwise %s, batch %s (%.2fx)", oldTimes[1], newTimes[1], float64(oldTimes[1])/float64(newTimes[1]))
}
