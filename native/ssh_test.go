package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// A disposable loopback fixture that never invokes the user's shell.
func loopbackFixture(t *testing.T, password string) (int, string, string, *atomic.Int32) {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	host, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	_, private, err = ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	client, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	pemKey, err := ssh.MarshalPrivateKey(private, "unit test")
	if err != nil {
		t.Fatal(err)
	}
	count := new(atomic.Int32)
	cfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			count.Add(1)
			if c.User() == "tester" && string(pass) == password {
				return nil, nil
			}
			return nil, fmt.Errorf("wrong user")
		},
		PublicKeyCallback: func(c ssh.ConnMetadata, k ssh.PublicKey) (*ssh.Permissions, error) {
			if c.User() == "tester" && bytes.Equal(k.Marshal(), client.PublicKey().Marshal()) {
				return nil, nil
			}
			return nil, fmt.Errorf("unknown key")
		},
	}
	cfg.AddHostKey(host)
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				s, channels, requests, err := ssh.NewServerConn(c, cfg)
				if err != nil {
					return
				}
				defer s.Close()
				go ssh.DiscardRequests(requests)
				for pending := range channels {
					if pending.ChannelType() != "session" {
						pending.Reject(ssh.UnknownChannelType, "session only")
						continue
					}
					ch, reqs, err := pending.Accept()
					if err != nil {
						return
					}
					go func() {
						defer ch.Close()
						for req := range reqs {
							switch req.Type {
							case "subsystem":
								req.Reply(true, nil)
								srv, err := sftp.NewServer(ch)
								if err == nil {
									_ = srv.Serve()
									srv.Close()
								}
								return
							case "exec":
								req.Reply(true, nil)
								var arg struct{ Cmd string }
								_ = ssh.Unmarshal(req.Payload, &arg)
								if arg.Cmd == "short_timeout" {
									time.Sleep(250 * time.Millisecond)
									return
								}
								if strings.HasPrefix(arg.Cmd, "cd ") {
									go io.Copy(ch, ch)
									continue
								}
								io.WriteString(ch, "stdout OK")
								io.WriteString(ch.Stderr(), "stderr OK")
								ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{3}))
								return
							case "pty-req", "window-change":
								req.Reply(true, nil)
							case "shell":
								req.Reply(true, nil)
								go io.Copy(ch, ch)
							default:
								req.Reply(false, nil)
							}
						}
					}()
				}
			}()
		}
	}()
	return l.Addr().(*net.TCPAddr).Port, ssh.FingerprintSHA256(host.PublicKey()), string(pem.EncodeToMemory(pemKey)), count
}

func TestSSHIntegration(t *testing.T) {
	password := rand.Text()
	port, pin, key, attempts := loopbackFixture(t, password)
	e := new(Engine)
	defer e.Shutdown()
	var session string
	send := func(t *testing.T, op string, b resultMap, fail bool) resultMap {
		t.Helper()
		if _, present := b["session"]; op != "connect" && !present {
			b["session"] = session
		}
		body, _ := json.Marshal(b)
		v, err := e.Call(op, body)
		if fail && err == nil {
			t.Fatalf("expected %s error", op)
		}
		if !fail && err != nil {
			t.Fatalf("%s: %v", op, err)
		}
		if fail {
			return nil
		}
		out := v.(resultMap)
		if op == "connect" && out["verify"] != true {
			session = out["session"].(string)
			if session == "" {
				t.Fatal("empty connection id")
			}
		}
		return out
	}
	do := func(op string, b resultMap, fail bool) resultMap { t.Helper(); return send(t, op, b, fail) }
	call := func(op string, b resultMap) resultMap { t.Helper(); return send(t, op, b, false) }
	args := resultMap{"host": "127.0.0.1", "port": port, "user": "tester", "password": password}
	if first := call("connect", args); first["pin"] != pin || first["verify"] != true || first["session"] != nil {
		t.Fatalf("first handshake: %v", first)
	}
	args["pin"] = "SHA256:bad"
	do("connect", args, true)
	if attempts.Load() != 0 {
		t.Fatal("auth before hostkey confirmation")
	}
	args["pin"] = pin
	if good := call("connect", args); good["sftp"] != true || good["pin"] != pin {
		t.Fatal("SFTP unavailable", good)
	}
	if attempts.Load() != 1 {
		t.Fatal("password auth not attempted exactly once")
	}
	if call("session", resultMap{})["sftp"] != true {
		t.Fatal("cannot reattach to active connection")
	}
	do("exec", resultMap{"cmd": "test", "session": ""}, true)
	do("disconnect", resultMap{"session": "other"}, true)
	for _, op := range []string{"session", "exec", "list", "read", "write", "mkdir", "move", "remove", "ptyRead", "ptyClose", "ptyOpen"} {
		_, err := e.Call(op, json.RawMessage(`{}`))
		if err != staleSession {
			t.Fatalf("missing session check for %s", op)
		}
	}
	tmp := filepath.ToSlash(t.TempDir())
	if runtime.GOOS == "windows" {
		tmp = "/" + tmp // The SFTP fixture maps /C:/... to the drive on the host.
	}
	base := tmp + "/实验 'case'"
	call("mkdir", resultMap{"path": base})
	do("mkdir", resultMap{"path": base}, true)
	name := base + "/text"
	enc := func(v string) string { return base64.StdEncoding.EncodeToString([]byte(v)) }
	wargs := resultMap{"path": name, "data": enc("123"), "exclusive": true, "mode": 0751}
	call("write", wargs)
	do("write", wargs, true)
	do("write", resultMap{"path": name, "offset": 2, "data": enc("bad")}, true)
	call("write", resultMap{"path": name, "offset": 3, "data": enc("abc")})
	file := call("read", resultMap{"path": name, "offset": 2, "length": 3})
	if file["size"] != int64(6) || file["data"] != enc("3ab") || (runtime.GOOS != "windows" && file["perm"] != os.FileMode(0751)) {
		t.Fatal(file)
	}
	if list := call("list", resultMap{"path": base}); len(list["entries"].([]resultMap)) != 1 {
		t.Fatal(list)
	}
	if st := call("stat", resultMap{"path": name}); st["exists"] != true || st["link"] != false {
		t.Fatal(st)
	}
	empty := base + "/empty"
	call("write", resultMap{"path": empty, "data": "", "exclusive": true})
	if st := call("read", resultMap{"path": empty, "length": 1}); st["size"] != int64(0) || st["data"] != "" {
		t.Fatal(st)
	}
	do("move", resultMap{"path": name, "to": empty}, true)
	call("move", resultMap{"path": name, "to": empty, "replace": true})
	if st := call("stat", resultMap{"path": name}); st["exists"] != false {
		t.Fatal(st)
	}
	if err := os.Symlink(empty, name); err == nil {
		do("write", resultMap{"path": name, "data": enc("NO")}, true)
		call("remove", resultMap{"path": name})
	}
	do("remove", resultMap{"path": base}, true)
	call("remove", resultMap{"path": empty})
	// Exercise parallel SFTP requests over a single SSH connection. Each upload
	// crosses packet boundaries, flushes and reopens the file at a nonzero offset.
	t.Run("parallel", func(t *testing.T) {
		for idx := range 4 {
			t.Run(fmt.Sprint("chunk", idx), func(t *testing.T) {
				t.Parallel()
				call := func(op string, b resultMap) resultMap { t.Helper(); return send(t, op, b, false) }
				data := bytes.Repeat([]byte{0, 1, 255, byte(idx)}, (1<<18)+1)
				chunk := base64.StdEncoding.EncodeToString(data)
				slot := fmt.Sprintf("%s/%d.tmp", base, idx)
				call("write", resultMap{"path": slot, "data": chunk, "exclusive": true, "mode": 0600})
				call("write", resultMap{"path": slot, "offset": len(data), "data": chunk})
				info := call("read", resultMap{"path": slot, "offset": len(data), "length": len(data)})
				if info["data"] != chunk || info["size"] != 2*int64(len(data)) {
					t.Error("chunk mismatch")
				}
				call("remove", resultMap{"path": slot})
			})
		}
	})
	call("remove", resultMap{"path": base})
	if exec := call("exec", resultMap{"cmd": "OK"}); exec["code"] != 3 || exec["out"] != "stdout OK" || exec["err"] != "stderr OK" {
		t.Fatal(exec)
	}
	if exec := call("exec", resultMap{"cmd": "short_timeout", "timeout": 0.1}); exec["timedOut"] != true || exec["code"] != 124 {
		t.Fatal(exec)
	}
	id := call("ptyOpen", resultMap{"path": tmp})["id"]
	call("ptyResize", resultMap{"id": id, "cols": 90, "rows": 25})
	call("ptyWrite", resultMap{"id": id, "data": enc("中文")})
	if output := call("ptyRead", resultMap{"id": id}); output["data"] != enc("中文") {
		t.Fatal(output)
	}
	call("ptyClose", resultMap{"id": id})
	old := session
	delete(args, "password")
	args["key"] = key
	call("connect", args)
	if old == session {
		t.Fatal("reused connection identity")
	}
	do("exec", resultMap{"cmd": "test", "session": old}, true)
	do("disconnect", resultMap{"session": old}, true)
	call("session", resultMap{})
	call("disconnect", resultMap{})
	do("exec", resultMap{"cmd": "not running"}, true)
	call("connect", args)
	e.Shutdown()
	do("session", resultMap{}, true)
}

func TestBoundedBuffers(t *testing.T) {
	var c capture
	b := bytes.Repeat([]byte("a"), captureMax+8)
	c.Write(b)
	s, trim := c.snapshot()
	if !trim || len(s) != captureMax {
		t.Fatal("bad exec cap")
	}
	term := &interactive{notify: make(chan struct{}, 1)}
	term.Write(b)
	if term.dropped != 8 || term.buf.Len() != terminalMax {
		t.Fatal("bad pty cap")
	}
	if shLiteral("a'b") != "'a'\"'\"'b'" {
		t.Fatal("bad shell quoting")
	}
}
