package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/pkg/sftp"
)

type testMoveProbe struct {
	files               fstest.MapFS
	vol                 map[string]sftp.StatVFS
	alias, inaccessible string
}

func (p testMoveProbe) Lstat(name string) (os.FileInfo, error) {
	if name == p.inaccessible {
		return nil, os.ErrPermission
	}
	return p.files.Lstat(strings.TrimPrefix(name, "/"))
}
func (p testMoveProbe) RealPath(name string) (string, error) {
	if name == p.alias {
		return "/other", nil
	}
	return name, nil
}
func (p testMoveProbe) HasExtension(name string) (string, bool) {
	return "2", name == "statvfs@openssh.com" && p.vol != nil
}
func (p testMoveProbe) StatVFS(name string) (*sftp.StatVFS, error) {
	st, ok := p.vol[name]
	if !ok {
		return nil, os.ErrInvalid
	}
	return &st, nil
}

func TestMoveDiagnostics(t *testing.T) {
	const source, target = "/left/source", "/right/target"
	failure := &sftp.StatusError{Code: 4}
	for _, k := range []string{"cross-device", "mount", "readonly", "exists", "missing", "changed", "unknown", "no-extension", "no-volume", "same", "same-parent", "alias", "unreadable", "permission", "disconnect", "source-gone", "missing-parent", "link"} {
		t.Run(k, func(t *testing.T) {
			p := testMoveProbe{files: fstest.MapFS{
				"left":        {Mode: fs.ModeDir | 0700},
				"left/source": {Data: []byte("abc")},
				"right":       {Mode: fs.ModeDir | 0700}},
				vol: map[string]sftp.StatVFS{"/left": {Fsid: 1}, "/right": {Fsid: 2}}}
			dst, want, cause := target, k, error(failure)
			if k == "mount" {
				p.files["left/source"] = &fstest.MapFile{Mode: fs.ModeDir | 0700}
			}
			if k == "link" {
				p.files["left/source"] = &fstest.MapFile{Mode: fs.ModeSymlink, Data: []byte("test")}
			}
			before, err := p.Lstat(source)
			if err != nil {
				t.Fatal(err)
			}
			switch k {
			case "mount":
				p.vol[source] = sftp.StatVFS{Fsid: 8}
			case "readonly":
				p.vol["/right"] = sftp.StatVFS{Fsid: 2, Flag: 1}
			case "exists":
				p.files["right/target"] = &fstest.MapFile{}
			case "missing":
				delete(p.files, "left/source")
			case "missing-parent":
				delete(p.files, "right")
				want = "missing"
			case "source-gone":
				delete(p.files, "left/source")
				p.files["right/target"] = &fstest.MapFile{}
				want = "uncertain"
			case "changed":
				p.files["left/source"] = &fstest.MapFile{Data: []byte("differ")}
			case "unknown":
				p.vol["/left"] = sftp.StatVFS{}
				want = "rejected"
			case "no-extension":
				p.vol = nil
				want = "rejected"
			case "no-volume":
				delete(p.vol, "/right")
				want = "rejected"
			case "same":
				p.vol["/right"] = p.vol["/left"]
				want = "rejected"
			case "same-parent":
				dst = "/left/new"
				want = "rejected"
			case "alias":
				p.alias = "/right"
				want = "uncertain"
			case "unreadable":
				p.inaccessible = target
				want = "uncertain"
			case "permission":
				cause = os.ErrPermission
			case "disconnect":
				cause = io.EOF
				want = "uncertain"
			case "link":
				p.vol["/right"] = p.vol["/left"]
				want = "rejected"
			}
			got := diagnoseRename(p, source, dst, before, cause)
			if got.Kind != want || strings.Contains(got.Error(), "/") || strings.Contains(got.Error(), "SSH_FX") {
				t.Fatalf("expected kind %s, got %s: %s", want, got.Kind, got)
			}
		})
	}
}

func TestMoveCrossDeviceLoopback(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("uses a second temporary filesystem on Linux")
	}
	dir, err := os.MkdirTemp("/dev/shm", "vela-sftp-")
	if err != nil {
		t.Skip("no writable second temporary filesystem")
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	from, to := filepath.Join(t.TempDir(), "original"), filepath.Join(dir, "destination")
	if err := os.WriteFile(from, []byte("kept"), 0600); err != nil {
		t.Fatal(err)
	}
	password := rand.Text()
	port, pin, _, _ := loopbackFixture(t, password)
	e := new(Engine)
	defer e.Shutdown()
	call := func(op string, args resultMap) (any, error) {
		t.Helper()
		body, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		return e.Call(op, body)
	}
	res, err := call("connect", resultMap{"host": "127.0.0.1", "port": port, "user": "tester", "password": password, "pin": pin})
	if err != nil {
		t.Fatal(err)
	}
	session := res.(resultMap)["session"]
	for _, op := range []string{"move", "copyCheck"} {
		args := resultMap{"session": session, "path": from, "to": to}
		if op == "copyCheck" {
			args["commit"] = true
			args["expected"] = resultMap{"dir": false, "size": 4}
		}
		_, err = call(op, args)
		if err == nil && op == "move" {
			t.Skip("temporary directories share a filesystem")
		}
		// Linux pkg/sftp NewServer deliberately leaves fsid unset. Do not
		// guess 'cross-device' from a bare code 4 on such servers.
		var m *moveError
		if !errors.As(err, &m) || (m.Kind != "cross-device" && m.Kind != "rejected") {
			t.Fatalf("%s: %T %v", op, err, err)
		}
		t.Logf("%s: %s", op, m.Kind)
		if b, err := os.ReadFile(from); err != nil || string(b) != "kept" {
			t.Fatal("original changed")
		}
		if _, err := os.Lstat(to); !os.IsNotExist(err) {
			t.Fatal("destination unexpectedly created")
		}
	}
}
