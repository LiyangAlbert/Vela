package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestVerifiedPair(t *testing.T) {
	password := rand.Text()
	port, pin, _, _ := loopbackFixture(t, password)
	e := new(Engine)
	defer e.Shutdown()
	var session string
	call := func(op string, args resultMap, reject bool) resultMap {
		t.Helper()
		args["session"] = session
		raw, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		res, err := e.Call(op, raw)
		if reject {
			if err == nil {
				t.Fatalf("%s unexpectedly succeeded for %s", op, args["path"])
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s failed: %v", op, err)
		}
		return res.(resultMap)
	}
	call("compareBlock", resultMap{}, true)
	call("removeVerified", resultMap{}, true)
	session = call("connect", resultMap{"host": "127.0.0.1", "port": port, "user": "tester", "password": password, "pin": pin}, false)["session"].(string)
	root := t.TempDir()
	base := filepath.ToSlash(root)
	if runtime.GOOS == "windows" {
		base = "/" + base
	}
	for _, dir := range []string{"from", "to"} {
		if err := os.Mkdir(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	write := func(relative string, contents []byte) {
		t.Helper()
		name := filepath.Join(root, relative)
		if err := os.WriteFile(name, contents, 0600); err != nil {
			t.Fatal(err)
		}
		stamp := time.Unix(1745000000, 0)
		if err := os.Chtimes(name, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	check := func(relative string, contents []byte) {
		t.Helper()
		if now, err := os.ReadFile(filepath.Join(root, relative)); err != nil || !bytes.Equal(now, contents) {
			t.Fatalf("unexpected file change: %s, %v", relative, err)
		}
	}
	for _, n := range []int{0, 7, blockMax + 3} {
		contents := bytes.Repeat([]byte{0x51}, n)
		write("from/模型", contents)
		write("to/模型", contents)
		from, to := base+"/from/模型", base+"/to/模型"
		source := call("stat", resultMap{"path": from}, false)
		args := resultMap{"path": from, "to": to, "expected": source}
		call("removeVerified", args, true)
		for _, size := range []int{-1, blockMax + 1, n + 1} {
			args["length"] = size
			call("compareBlock", args, true)
		}
		if n != 0 {
			args["length"] = 0
			call("compareBlock", args, true)
		}
		for offset := 0; ; {
			args["offset"], args["length"] = offset, min(blockMax, n-offset)
			answer := call("compareBlock", args, false)
			offset += args["length"].(int)
			if answer["size"] != int64(offset) {
				t.Fatal("invalid progress")
			}
			args["destination"] = answer["destination"]
			if offset == n {
				break
			}
		}
		args["destination"].(resultMap)["mtime"] = int64(0)
		call("compareBlock", args, true)
		call("removeVerified", args, true)
		args["destination"] = call("stat", resultMap{"path": to}, false)
		if n > 0 {
			different := bytes.Clone(contents)
			different[n-1] ^= 1
			write("to/模型", different)
			call("compareBlock", args, true)
			call("removeVerified", args, true)
			check("from/模型", contents)
			write("to/模型", contents)
		}
		args["to"] = from
		call("compareBlock", args, true)
		call("removeVerified", args, true)
		args["to"] = to
		if n == 7 {
			link := filepath.Join(root, "alias")
			if err := os.Symlink(filepath.Join(root, "to"), link); err == nil {
				args["to"] = base + "/alias/模型"
				call("compareBlock", args, true)
				call("removeVerified", args, true)
				args["to"] = to
			}
		}
		check("from/模型", contents)
		check("to/模型", contents)
		if call("removeVerified", args, false)["ok"] != true {
			t.Fatal("cleanup failed")
		}
		if _, err := os.Lstat(filepath.Join(root, "from", "模型")); !os.IsNotExist(err) {
			t.Fatal("verified source still exists")
		}
		check("to/模型", contents)
	}
	snapshot := resultMap{"dir": true}
	args := resultMap{"path": base + "/from", "to": base + "/to", "expected": snapshot, "destination": snapshot}
	write("from/added", []byte("new"))
	call("removeVerified", args, true)
	check("from/added", []byte("new"))
	if err := os.Remove(filepath.Join(root, "from", "added")); err != nil {
		t.Fatal(err)
	}
	args["to"] = base + "/from/inside"
	call("removeVerified", args, true)
	args["to"] = base + "/to"
	call("removeVerified", args, false)
	check("to/模型", bytes.Repeat([]byte{0x51}, blockMax+3))
}
