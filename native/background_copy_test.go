package main

import (
	"bufio"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

type discardBackgroundInput struct{ io.Writer }

// A test container's PID 1 may not reap orphan processes. Adopt and reap
// only the temporary fixture's own children, keeping the Go test process
// and all other tests independent. The SSH client can still disconnect.
const fixtureSubreaper = `
import ctypes,os
if ctypes.CDLL(None).prctl(36,1,0,0,0)==0 and os.fork():
    for fd in (0,1,2):
        os.close(fd)
    while True:
        try:
            os.wait()
        except ChildProcessError:
            os._exit(0)
`

func (discardBackgroundInput) Close() error { return nil }

func TestBackgroundResponseBound(t *testing.T) {
	for _, extra := range []int{0, 1} {
		blank := "{\"jobs\":[],\"text\":\"\"}\n"
		line := "{\"jobs\":[],\"text\":\"" + strings.Repeat("a", backgroundLimit-len(blank)+extra) + "\"}\n"
		w := &fastWorker{in: discardBackgroundInput{io.Discard}, out: bufio.NewReaderSize(strings.NewReader(line), 128<<10)}
		if _, err := w.exchangeBounded(resultMap{"op": "list"}, backgroundLimit); (err == nil) != (extra == 0) {
			t.Fatal("unexpected response bound", len(line), err)
		}
	}
}

// A private SSH fixture which never runs arbitrary commands or invokes a
// shell. It only recognizes the fixed embedded helper and the SFTP subsystem.
func backgroundFixture(t *testing.T, home, mode string) (*Engine, string, *atomic.Int64) {
	t.Helper()
	if runtime.GOOS != "linux" {
		t.Skip("server-local filesystem fixture needs Linux")
	}
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("requires Python 3")
	}
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	password := rand.Text()
	cfg := &ssh.ServerConfig{PasswordCallback: func(c ssh.ConnMetadata, supplied []byte) (*ssh.Permissions, error) {
		if c.User() != "tester" || string(supplied) != password {
			return nil, errors.New("unrecognized fixture")
		}
		return nil, nil
	}}
	cfg.AddHostKey(signer)
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	counter := &atomic.Int64{}
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		server, pending, reqs, err := ssh.NewServerConn(c, cfg)
		if err != nil {
			return
		}
		defer server.Close()
		go ssh.DiscardRequests(reqs)
		for incoming := range pending {
			if incoming.ChannelType() != "session" {
				_ = incoming.Reject(ssh.UnknownChannelType, "session only")
				continue
			}
			ch, requests, err := incoming.Accept()
			if err != nil {
				return
			}
			go func() {
				defer ch.Close()
				for req := range requests {
					if req.Type == "subsystem" {
						_ = req.Reply(true, nil)
						s, err := sftp.NewServer(countedSFTP{ch, counter})
						if err == nil {
							_ = s.Serve()
							_ = s.Close()
						}
						return
					}
					var arg struct{ Cmd string }
					if req.Type != "exec" || ssh.Unmarshal(req.Payload, &arg) != nil || arg.Cmd != backgroundCommand || mode == "denied" {
						_ = req.Reply(false, nil)
						return
					}
					_ = req.Reply(true, nil)
					preamble := fixtureSubreaper
					switch mode {
					case "slow":
						preamble += fixtureSlowDisk
					case "badproof", "preerror", "nosubmit", "posterror", "unavailable", "lost":
						emulateBackground(ch, home, mode)
						return
					}
					cmd := exec.Command(python, "-I", "-S", "-u", "-X", "utf8", "-c", preamble+backgroundBootstrap)
					cmd.Env = append(os.Environ(), "HOME="+home)
					cmd.Dir = home
					cmd.Stdin, cmd.Stdout, cmd.Stderr = ch, ch, ch.Stderr()
					cmd.WaitDelay = 2 * time.Second
					code := uint32(0)
					if cmd.Run() != nil {
						code = 1
					}
					_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{code}))
					return
				}
			}()
		}
	}()
	e := new(Engine)
	t.Cleanup(e.Shutdown)
	msg, _ := json.Marshal(resultMap{"host": "127.0.0.1", "port": l.Addr().(*net.TCPAddr).Port, "user": "tester", "pin": ssh.FingerprintSHA256(signer.PublicKey()), "password": password})
	reply, err := e.Call("connect", msg)
	if err != nil {
		t.Fatal(err)
	}
	if reply.(resultMap)["backgroundCopy"] != true {
		t.Fatal("missing background copy flag")
	}
	return e, reply.(resultMap)["session"].(string), counter
}

// These fakes never run a shell or write files. On a simulated disconnect
// the submit line was read but its acknowledgement is deliberately lost.
func emulateBackground(ch ssh.Channel, home, mode string) {
	enc, dec := json.NewEncoder(ch), json.NewDecoder(ch)
	var req resultMap
	if dec.Decode(&req) != nil {
		return
	}
	switch mode {
	case "unavailable":
		_ = enc.Encode(resultMap{"phase": "unavailable"})
		return
	case "preerror":
		_ = enc.Encode(resultMap{"phase": "error", "message": "invalid source"})
		return
	case "badproof":
		_ = enc.Encode(resultMap{"phase": "hello", "proof": "wrong"})
		return
	}
	marker, _ := req["marker"].(string)
	if !strings.HasPrefix(filepath.Clean(marker), home+"/.vela-proof-") {
		return
	}
	proof, err := os.ReadFile(marker)
	if err != nil {
		return
	}
	_ = enc.Encode(resultMap{"phase": "hello", "proof": string(proof)})
	var step resultMap
	if dec.Decode(&step) != nil || step["action"] != "submit" {
		return
	}
	if _, err := os.Lstat(marker); !os.IsNotExist(err) {
		_ = enc.Encode(resultMap{"error": "marker still present"})
		return
	}
	switch mode {
	case "nosubmit":
		_ = enc.Encode(resultMap{"available": false})
	case "posterror":
		_ = enc.Encode(resultMap{"error": "server refused"})
	case "lost":
		return
	}
}

func bgCall(e *Engine, session, op string, args resultMap) (resultMap, error) {
	args["session"] = session
	raw, err := json.Marshal(args)
	if err != nil {
		return nil, err
	}
	response, err := e.Call(op, raw)
	if err != nil {
		return nil, err
	}
	return response.(resultMap), nil
}

func TestBackgroundOpenGuard(t *testing.T) {
	for _, mode := range []string{"unavailable", "denied", "badproof", "preerror", "nosubmit", "posterror", "lost"} {
		t.Run(mode, func(t *testing.T) {
			home := t.TempDir()
			e, session, _ := backgroundFixture(t, home, mode)
			src, dst := home+"/item", home+"/target"
			if err := os.WriteFile(src, []byte("original"), 0600); err != nil {
				t.Fatal(err)
			}
			info, err := bgCall(e, session, "copyCheck", resultMap{"path": src, "to": dst})
			if err != nil || info["backgroundCopy"] != true {
				t.Fatal("missing capability", err)
			}
			args := resultMap{"path": src, "to": dst, "expected": info, "id": "../invalid"}
			if _, err := bgCall(e, session, "bgStart", args); err == nil {
				t.Fatal("invalid id accepted")
			}
			args["id"] = strings.Repeat("a", 32)
			args["limit"] = 4
			if _, err := bgCall(e, session, "bgStart", args); err == nil {
				t.Fatal("invalid limit accepted")
			}
			delete(args, "limit")
			r, err := bgCall(e, session, "bgStart", args)
			switch mode {
			case "preerror":
				if err == nil || err.Error() != "invalid source" {
					t.Fatal("expected explicit path error", r, err)
				}
			case "posterror":
				if err == nil || err.Error() != "server refused" {
					t.Fatal("expected server error", r, err)
				}
			case "lost":
				var moveErr *moveError
				if !errors.As(err, &moveErr) || moveErr.Kind != "uncertain" {
					t.Fatal("lost reply permitted unsafe fallback", r, err)
				}
			default:
				if err != nil || r["available"] != false {
					t.Fatal("expected pre-write fallback", r, err)
				}
			}
			files, err := os.ReadDir(home)
			if err != nil || len(files) != 1 || files[0].Name() != "item" {
				t.Fatal("unexpected files", files, err)
			}
		})
	}
}

func TestBackgroundCopyReconnect(t *testing.T) {
	for _, kind := range []string{"copy", "move", "rename"} {
		t.Run(kind, func(t *testing.T) {
			home, folder := t.TempDir(), t.TempDir()
			src, dst := filepath.Join(folder, "测试 ' $(test) & 目录"), filepath.Join(folder, "新副本")
			if err := os.Mkdir(src, 0700); err != nil {
				t.Fatal(err)
			}
			data := bytes.Repeat([]byte("temporary data"), 1<<20)
			if err := os.WriteFile(filepath.Join(src, ".测试"), data, 0600); err != nil {
				t.Fatal(err)
			}
			e, session, count := backgroundFixture(t, home, "")
			id := strings.Repeat("b", 32)
			info, err := bgCall(e, session, "copyCheck", resultMap{"path": src, "to": dst})
			if err != nil {
				t.Fatal(err)
			}
			r, err := bgCall(e, session, "bgStart", resultMap{
				"path": src, "to": dst, "id": id, "expected": info, "move": kind != "copy",
				"kept": kind == "copy", "renameOnly": kind == "rename", "limit": 1,
			})
			if err != nil || r["job"] == nil {
				t.Fatal("start", r, err)
			}
			e.Shutdown()
			e, session, later := backgroundFixture(t, home, "")
			if rx, err := bgCall(e, session, "session", resultMap{}); err != nil || rx["backgroundCopy"] != true {
				t.Fatal("session capability missing")
			}
			deadline := time.Now().Add(12 * time.Second)
			for {
				res, err := bgCall(e, session, "bgList", resultMap{})
				if err != nil {
					t.Fatal(err)
				}
				jobs, _ := res["jobs"].([]any)
				if len(jobs) != 1 {
					t.Fatal("expected one detached job after reconnect", res)
				}
				job, ok := jobs[0].(map[string]any)
				if !ok || job["id"] != id || job["path"] != src || job["to"] != dst {
					t.Fatal("unexpected job", job)
				}
				if job["status"] == "success" {
					break
				}
				if time.Now().After(deadline) || job["status"] == "failed" || job["status"] == "interrupted" {
					t.Fatal("job did not complete", job)
				}
				time.Sleep(50 * time.Millisecond)
			}
			if got, err := os.ReadFile(filepath.Join(dst, ".测试")); err != nil || !bytes.Equal(got, data) {
				t.Fatal("incomplete target", err)
			}
			if _, err := os.Stat(src); os.IsNotExist(err) != (kind != "copy") {
				t.Fatal("unexpected source state", err)
			}
			if _, err := bgCall(e, session, "bgControl", resultMap{"id": id, "action": "invalid"}); err == nil {
				t.Fatal("unexpected control")
			}
			if _, err := bgCall(e, session, "bgControl", resultMap{"id": id, "action": "forget"}); err != nil {
				t.Fatal(err)
			}
			res, err := bgCall(e, session, "bgList", resultMap{})
			if jobs, ok := res["jobs"].([]any); err != nil || !ok || len(jobs) != 0 {
				t.Fatal("forget", res, err)
			}
			if traffic := count.Load() + later.Load(); traffic >= 64<<10 {
				t.Fatal("SFTP data unexpectedly transferred", traffic)
			}
			t.Logf("SFTP traffic %d B, payload %d B, fixed SSH command %d B", count.Load()+later.Load(), len(data), len(backgroundCommand))
		})
	}
}

// Give even tmpfs a delay for file fsync, leaving the job records, control
// protocol and detached process unchanged. This keeps the pause test bounded.
const fixtureSlowDisk = `
import time
real_sync = os.fsync
def delayed_sync(fd):
    if os.fstat(fd).st_size > 65536:
        time.sleep(0.095)
    real_sync(fd)
os.fsync = delayed_sync
`

func TestBackgroundControl(t *testing.T) {
	home, folder := t.TempDir(), t.TempDir()
	src, dst := folder+"/source", folder+"/target"
	if err := os.Mkdir(src, 0700); err != nil {
		t.Fatal(err)
	}
	payload := bytes.Repeat([]byte{0x23}, 128<<10)
	const fileCount = 52
	for i := 0; i < fileCount; i++ {
		if err := os.WriteFile(filepath.Join(src, strconv.Itoa(i)), payload, 0600); err != nil {
			t.Fatal(err)
		}
	}
	e, session, _ := backgroundFixture(t, home, "slow")
	call := func(op string, args resultMap) resultMap {
		t.Helper()
		response, err := bgCall(e, session, op, args)
		if err != nil {
			t.Fatal(op, err)
		}
		return response
	}
	id := strings.Repeat("c", 32)
	control := func(action string) { call("bgControl", resultMap{"id": id, "action": action}) }
	await := func(want string) float64 {
		t.Helper()
		deadline := time.Now().Add(8 * time.Second)
		for {
			state := call("bgList", resultMap{})
			jobs, ok := state["jobs"].([]any)
			if !ok || len(jobs) != 1 {
				t.Fatal("missing background record", state)
			}
			row := jobs[0].(map[string]any)
			if row["status"] == want && (want != "running" || (row["phase"] == "transfer" && row["done"].(float64) > 0)) {
				return row["done"].(float64)
			}
			if time.Now().After(deadline) || row["status"] == "failed" || row["status"] == "success" || row["status"] == "interrupted" {
				t.Fatal("expected", want, row)
			}
			time.Sleep(65 * time.Millisecond)
		}
	}
	info := call("copyCheck", resultMap{"path": src, "to": dst})
	call("bgStart", resultMap{"path": src, "to": dst, "expected": info, "id": id, "move": true})
	before := await("running")
	e.Shutdown()
	time.Sleep(2 * time.Second) // No SSH client, polling or control traffic.
	e, session, _ = backgroundFixture(t, home, "")
	after := await("running")
	if after <= before {
		t.Fatalf("no copying while disconnected: %.0f -> %.0f", before, after)
	}
	t.Logf("copied bytes across two seconds without SSH: %.0f -> %.0f", before, after)
	control("pause")
	paused := await("paused")
	e.Shutdown()
	e, session, _ = backgroundFixture(t, home, "")
	if await("paused") != paused {
		t.Fatal("paused copy progressed unexpectedly")
	}
	control("resume")
	await("running")
	control("cancel")
	await("cancelled")
	if entries, err := os.ReadDir(folder); err != nil || len(entries) != 1 || entries[0].Name() != "source" {
		t.Fatal("unexpected target or staging residue", entries, err)
	}
	if entries, err := os.ReadDir(src); err != nil || len(entries) != fileCount {
		t.Fatal("source missing", entries, err)
	}
}
