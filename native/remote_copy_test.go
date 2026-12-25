package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// Use the disposable SSH/SFTP loopback server from ssh_test.go and a new
// filesystem for each test. No shell command or user account is needed.
func TestRemoteCopy(t *testing.T) {
	password := rand.Text()
	port, pin, _, _ := loopbackFixture(t, password)
	e := new(Engine)
	defer e.Shutdown()
	var session string
	call := func(op string, args resultMap, wantErr bool) resultMap {
		t.Helper()
		args["session"] = session
		raw, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		res, err := e.Call(op, raw)
		if wantErr {
			if err == nil {
				t.Fatalf("%s should have failed: %v", op, args["path"])
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s failed: %v", op, err)
		}
		return res.(resultMap)
	}
	for _, op := range []string{"copyCheck", "copyBlock"} {
		call(op, resultMap{}, true)
	}
	session = call("connect", resultMap{"host": "127.0.0.1", "port": port, "user": "tester", "password": password, "pin": pin}, false)["session"].(string)
	home := t.TempDir()
	base := filepath.ToSlash(home)
	if runtime.GOOS == "windows" {
		base = "/" + base
	}
	path, tmp, to := base+"/训练 'src.mat", base+"/.vela-copy-test", base+"/副本.mat"
	payload := bytes.Repeat([]byte{0xff, 0, 1, 2}, 1<<20+16)
	if err := os.WriteFile(filepath.Join(home, "训练 'src.mat"), payload, 0755); err != nil {
		t.Fatal(err)
	}
	src := call("copyCheck", resultMap{"path": path, "to": to}, false)
	expected := resultMap{"dir": false, "size": src["size"], "mtime": src["mtime"]}
	send := func(from, target string, offset, length int, fail bool) resultMap {
		t.Helper()
		return call("copyBlock", resultMap{"path": from, "to": target, "offset": offset, "length": length, "expected": expected}, fail)
	}
	// Neither an arbitrary path nor a malformed range is a staging write.
	send(path, to, 0, 2, true)
	send(path, tmp, 0, blockMax+1, true)
	send(path, tmp, 0, -1, true)
	send(path, tmp, 0, 0, true)
	send(path, tmp, -1, 1, true)
	send(path, tmp, len(payload)-1, 2, true)
	call("copyCheck", resultMap{"path": path, "to": path}, true)
	call("copyCheck", resultMap{"path": path, "to": base + "/../x"}, true)
	call("copyCheck", resultMap{"path": path, "to": to, "commit": true}, true)
	if res := send(path, tmp, 0, blockMax, false); res["size"] != int64(blockMax) {
		t.Fatal(res)
	}
	// Replaying or skipping chunks must not truncate or extend the temporary.
	send(path, tmp, 0, 1, true)
	send(path, tmp, blockMax+1, 1, true)
	send(path, tmp, blockMax-1, 1, true)
	expected["mtime"] = src["mtime"].(int64) - 1
	send(path, tmp, blockMax, 64, true)
	expected["mtime"] = src["mtime"]
	send(path, tmp, blockMax, 64, false)
	if _, err := os.Stat(filepath.Join(home, "副本.mat")); !os.IsNotExist(err) {
		t.Fatal("visible before commit")
	}
	staged := resultMap{"path": tmp, "to": to, "expected": resultMap{"dir": false, "size": len(payload)}, "commit": true}
	if call("copyCheck", staged, false)["ok"] != true {
		t.Fatal("publish failed")
	}
	for _, name := range []string{"训练 'src.mat", "副本.mat"} {
		b, err := os.ReadFile(filepath.Join(home, name))
		if err != nil || !bytes.Equal(b, payload) {
			t.Fatal("bad copy", name, err)
		}
	}
	if runtime.GOOS != "windows" {
		st, err := os.Stat(filepath.Join(home, "副本.mat"))
		if err != nil || st.Mode().Perm() != 0700 {
			t.Fatal("copied file permissions", st, err)
		}
	}
	call("copyCheck", resultMap{"path": path, "to": to, "expected": expected, "commit": true}, true)
	call("copyCheck", resultMap{"path": path, "to": to + "2", "expected": expected, "commit": true, "replace": true}, true)
	call("copyCheck", resultMap{"path": path, "to": to + "2", "expected": expected, "commit": true}, false)
	if _, err := os.Stat(filepath.Join(home, "训练 'src.mat")); !os.IsNotExist(err) {
		t.Fatal("original still present after move")
	}
	// An empty file still requires one exclusive create.
	if err := os.WriteFile(filepath.Join(home, "empty"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	expected = call("copyCheck", resultMap{"path": base + "/empty", "to": tmp}, false)
	send(base+"/empty", tmp, 0, 0, false)
	call("remove", resultMap{"path": tmp, "noFollow": true}, false)
	call("mkdir", resultMap{"path": base + "/dir", "noFollow": true, "mode": 0700}, false)
	if runtime.GOOS != "windows" {
		if st, err := os.Stat(filepath.Join(home, "dir")); err != nil || st.Mode().Perm() != 0700 {
			t.Fatal("staging directory must be private")
		}
	}
	call("mkdir", resultMap{"path": base + "/dir/inner", "noFollow": true}, false)
	call("copyCheck", resultMap{"path": base + "/dir", "to": base + "/dir/inner/copy"}, true)
	if err := os.Symlink(filepath.Join(home, "dir"), filepath.Join(home, "alias")); err == nil {
		for _, pair := range [][2]string{
			{"/dir", "/alias/copy"}, {"/dir", "/alias/inner/copy"}, {"/alias", "/copy"}, {"/alias/inner", "/copy"},
		} {
			call("copyCheck", resultMap{"path": base + pair[0], "to": base + pair[1]}, true)
		}
		call("list", resultMap{"path": base + "/alias", "noFollow": true}, true)
		call("remove", resultMap{"path": base + "/alias", "noFollow": true}, true)
	}
	if err := os.Symlink(filepath.Join(home, "empty"), filepath.Join(home, "link")); err == nil {
		call("read", resultMap{"path": base + "/link", "noFollow": true}, true)
		send(base+"/link", tmp, 0, 0, true)
	}
	call("copyCheck", resultMap{"path": base + "/dir", "to": base + "/moved", "commit": true, "expected": resultMap{"dir": true}}, false)
	if st, err := os.Stat(filepath.Join(home, "moved", "inner")); err != nil || !st.IsDir() {
		t.Fatal("folder not moved")
	}
}
