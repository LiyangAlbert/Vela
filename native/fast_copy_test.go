package main

import (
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
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// Count the actual SFTP payload in both directions independently of the
// progress protocol. A multi-megabyte fixture should use only metadata RPCs.
type countedSFTP struct {
	ssh.Channel
	count *atomic.Int64
}

func (ch countedSFTP) Read(p []byte) (int, error) {
	n, err := ch.Channel.Read(p)
	ch.count.Add(int64(n))
	return n, err
}
func (ch countedSFTP) Write(p []byte) (int, error) {
	n, err := ch.Channel.Write(p)
	ch.count.Add(int64(n))
	return n, err
}

// A private SSH fixture which never runs arbitrary commands or invokes a
// shell. It only recognizes the fixed embedded helper and the SFTP subsystem.
func fastFixture(t *testing.T, mode string) (*Engine, string, *atomic.Int64) {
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
					if req.Type != "exec" || ssh.Unmarshal(req.Payload, &arg) != nil || (arg.Cmd != fastCommand && arg.Cmd != deleteCommand) || mode == "denied" {
						_ = req.Reply(false, nil)
						return
					}
					_ = req.Reply(true, nil)
					if mode == "nopython" {
						_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{127}))
						return
					}
					if mode == "badproof" {
						_, _ = io.WriteString(ch, "{\"phase\":\"hello\",\"proof\":\"wrong\"}\n")
						return
					}
					script := serverCopyScript
					if arg.Cmd == deleteCommand {
						script = deleteTreeScript
					}
					cmd := exec.Command(python, "-I", "-S", "-u", "-X", "utf8", "-c", script)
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
	return e, reply.(resultMap)["session"].(string), counter
}

func TestFastCopyLoopback(t *testing.T) {
	for _, scenario := range []string{"copy", "move", "cancel", "collision", "badproof", "denied", "changed", "disconnect"} {
		t.Run(scenario, func(t *testing.T) {
			e, session, counter := fastFixture(t, scenario)
			root := t.TempDir()
			other, err := os.MkdirTemp("/dev/shm", "vela-direct-")
			if err != nil {
				other = t.TempDir()
			} else {
				defer os.RemoveAll(other)
			}
			from, to := filepath.Join(root, "模型 ' 目录 $()"), filepath.Join(other, "目标 ' 目录 $()")
			if err := os.Mkdir(from, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.Mkdir(filepath.Join(from, "empty"), 0700); err != nil {
				t.Fatal(err)
			}
			src, dst := filepath.Join(from, ".数据"), filepath.Join(to, ".数据")
			payload := bytes.Repeat([]byte{0x42}, 6<<20+281)
			if err := os.WriteFile(src, payload, 0600); err != nil {
				t.Fatal(err)
			}
			call := func(op string, args resultMap, reject bool) resultMap {
				t.Helper()
				args["session"] = session
				body, _ := json.Marshal(args)
				result, err := e.Call(op, body)
				if reject {
					if err == nil {
						t.Fatalf("%s accepted unexpectedly", op)
					}
					return nil
				}
				if err != nil {
					t.Fatalf("%s: %v", op, err)
				}
				return result.(resultMap)
			}
			snap := call("copyCheck", resultMap{"path": from, "to": to}, false)
			if snap["fastCopy"] != true {
				t.Fatal("missing capability")
			}
			call("fastOpen", resultMap{"path": from, "to": to, "expected": snap, "commit": true}, true)
			call("fastOpen", resultMap{"path": from, "to": src, "expected": snap}, true)
			move := scenario == "move" || scenario == "changed"
			info := call("fastOpen", resultMap{"path": from, "to": to, "expected": snap, "move": move}, false)
			assertNoTemporary := func() {
				t.Helper()
				entries, err := os.ReadDir(other)
				if err != nil {
					t.Fatal(err)
				}
				for _, fi := range entries {
					if strings.HasPrefix(fi.Name(), ".vela-") {
						t.Fatalf("leftover: %s", fi.Name())
					}
				}
			}
			assertNoTemporary()
			if scenario == "denied" || scenario == "badproof" {
				if info["available"] != false {
					t.Fatal("unexpected fast copy")
				}
				return
			}
			if info["available"] != true {
				t.Fatal("handshake failed")
			}
			id := info["id"]
			step := func(action string, reject bool) resultMap {
				t.Helper()
				return call("fastStep", resultMap{"id": id, "action": action}, reject)
			}
			step("clean", true)
			step("publish", true)
			advance := func(action string) string {
				t.Helper()
				for i := 0; i < 100; i++ {
					response := step(action, false)
					phase := response["phase"].(string)
					switch phase {
					case "ready", "done", "error", "cancelled", "saved":
						if phase == "error" {
							t.Logf("%v", response)
						}
						return phase
					}
				}
				t.Fatal("no terminal response")
				return ""
			}
			if advance("next") != "ready" {
				t.Fatal("did not reach ready")
			}
			if _, err := os.Stat(to); !os.IsNotExist(err) {
				t.Fatal("published before confirmation")
			}
			if scenario == "disconnect" {
				r := e.current
				e.Shutdown()
				r.fastMu.Lock()
				defer r.fastMu.Unlock()
				if len(r.copies) != 0 {
					t.Fatal("leaked active worker")
				}
				deadline := time.Now().Add(3 * time.Second)
				for {
					entries, err := os.ReadDir(other)
					if err != nil {
						t.Fatal(err)
					}
					if len(entries) == 0 || time.Now().After(deadline) {
						break
					}
					time.Sleep(10 * time.Millisecond)
				}
				assertNoTemporary()
				return
			}
			switch scenario {
			case "cancel":
				if advance("cancel") != "cancelled" {
					t.Fatal("cancel failed")
				}
				if _, err := os.Stat(to); !os.IsNotExist(err) {
					t.Fatal("published after cancel")
				}
			case "collision":
				if err := os.WriteFile(to, []byte("keep"), 0600); err != nil {
					t.Fatal(err)
				}
				if advance("publish") != "error" {
					t.Fatal("overwrote an existing file")
				}
				if data, err := os.ReadFile(to); err != nil || string(data) != "keep" {
					t.Fatal("lost existing file")
				}
			default:
				if move {
					if advance("publish") != "saved" {
						t.Fatal("cleanup was not gated")
					}
					st, err := os.Stat(src)
					if err != nil {
						t.Fatal(err)
					}
					if scenario == "changed" {
						changed := bytes.Clone(payload)
						changed[4<<20] ^= 1
						if err := os.WriteFile(src, changed, 0600); err != nil {
							t.Fatal(err)
						}
						if err := os.Chtimes(src, st.ModTime(), st.ModTime()); err != nil {
							t.Fatal(err)
						}
						if advance("clean") != "error" {
							t.Fatal("unexpectedly removed edited source")
						}
					} else if advance("clean") != "done" {
						t.Fatal("move cleanup failed")
					}
				} else if advance("publish") != "done" {
					t.Fatal("copy failed")
				}
				if data, err := os.ReadFile(dst); err != nil || !bytes.Equal(data, payload) {
					t.Fatal("copy contents differ")
				}
				if st, err := os.Stat(filepath.Join(to, "empty")); err != nil || !st.IsDir() {
					t.Fatal("missing empty directory")
				}
			}
			step("next", true)
			if _, err := os.Stat(src); os.IsNotExist(err) != (scenario == "move") {
				t.Fatal("unexpected source existence")
			}
			assertNoTemporary()
			if counter.Load() >= 64<<10 {
				t.Fatalf("large SFTP payload: %d", counter.Load())
			}
			t.Logf("SFTP requests + replies: %d B, file payload: %d B", counter.Load(), len(payload))
		})
	}
}
