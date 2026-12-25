package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func deleteFixture(t *testing.T, mode string) (string, func(string, resultMap, bool) resultMap) {
	t.Helper()
	e, session, _ := fastFixture(t, mode)
	home := t.TempDir()
	return home, func(op string, args resultMap, reject bool) resultMap {
		t.Helper()
		if args["session"] == nil {
			args["session"] = session
		}
		if args["project"] == nil {
			args["project"] = home
		}
		raw, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		reply, err := e.Call(op, raw)
		if reject {
			if err == nil {
				t.Fatalf("unexpected success %s: %v", op, reply)
			}
			return nil
		}
		if err != nil {
			t.Fatalf("%s %v: %v", op, args, err)
		}
		return reply.(resultMap)
	}
}

func deleteSnap(t *testing.T, name string) resultMap {
	t.Helper()
	st, err := os.Lstat(name)
	if err != nil {
		t.Fatal(err)
	}
	return remoteInfo(st)
}

func TestDeleteLoopback(t *testing.T) {
	for _, mode := range []string{"denied", "nopython", "badproof", "cancel", "changed", "commit", "stale", "bulk"} {
		t.Run(mode, func(t *testing.T) {
			home, call := deleteFixture(t, mode)
			index := filepath.Join(home, "index")
			nested := filepath.Join(index, ".hidden", "子 '$() 目录")
			if err := os.MkdirAll(nested, 0700); err != nil {
				t.Fatal(err)
			}
			outside := filepath.Join(home, "outside")
			inside := filepath.Join(nested, "sample.mat")
			other := filepath.Join(home, "result.csv")
			for _, p := range []string{outside, inside, other} {
				if err := os.WriteFile(p, []byte("data"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.Symlink(outside, filepath.Join(index, "ln")); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(index, filepath.Join(nested, ".loop")); err != nil {
				t.Fatal(err)
			}
			count := 0
			if mode == "bulk" {
				count = 522
				for i := 0; i < count; i++ {
					f, err := os.CreateTemp(index, "payload-")
					if err != nil {
						t.Fatal(err)
					}
					f.Close()
				}
			}
			// Reproduce the original nonempty-folder failure. Staging cleanup
			// must NEVER gain permission to delete its descendants.
			call("remove", resultMap{"path": index}, true)
			if _, err := os.Lstat(inside); err != nil {
				t.Fatal(err)
			}
			req := resultMap{"path": home, "entries": []resultMap{deleteSnap(t, index), deleteSnap(t, other)}}
			if mode == "stale" {
				if err := os.WriteFile(other, []byte("changed"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			reply := call("deleteOpen", req, mode == "badproof" || mode == "stale")
			entries, err := os.ReadDir(home)
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range entries {
				if strings.HasPrefix(e.Name(), ".vela-proof-") {
					t.Fatal("leftover proof marker")
				}
			}
			if mode == "denied" || mode == "nopython" {
				if reply["available"] != false {
					t.Fatalf("unsupported worker: %v", reply)
				}
			} else if reply != nil {
				if reply["available"] != true || reply["phase"] != "ready" || reply["files"] != float64(count+2) || reply["dirs"] != float64(3) || reply["links"] != float64(2) || reply["hidden"] != float64(2) || reply["bytes"] != float64(8) {
					t.Fatalf("invalid counts: %v", reply)
				}
				id := reply["id"]
				req := func(a string) resultMap { return resultMap{"id": id, "action": a} }
				call("fastStep", req("commit"), true)
				call("deleteStep", req("next"), true)
				call("deleteStep", resultMap{"session": "stale", "id": id, "action": "commit"}, true)
				if mode == "changed" {
					if err := os.WriteFile(inside, []byte("late edit"), 0600); err != nil {
						t.Fatal(err)
					}
				}
				if mode == "cancel" {
					if got := call("deleteStep", req("cancel"), false); got["phase"] != "cancelled" {
						t.Fatalf("cancel: %v", got)
					}
				} else {
					done := call("deleteStep", req("commit"), false)
					call("deleteStep", req("commit"), true)
					progress := false
					for done["phase"] == "progress" || done["phase"] == "checking" {
						progress = progress || done["phase"] == "progress"
						done = call("deleteStep", req("next"), false)
					}
					if mode == "changed" {
						if done["phase"] != "error" || done["done"] != float64(0) {
							t.Fatalf("changed: %v", done)
						}
					} else if done["phase"] != "done" || done["done"] != float64(count+7) || count > 0 && !progress {
						t.Fatalf("commit: %v, progress: %v", done, progress)
					}
				}
				call("deleteStep", req("next"), true)
				call("deleteStep", req("commit"), true)
			}
			if data, err := os.ReadFile(outside); err != nil || string(data) != "data" {
				t.Fatal("followed symlink")
			}
			for _, p := range []string{inside, index, other} {
				_, err := os.Lstat(p)
				if mode == "commit" || mode == "bulk" {
					if !os.IsNotExist(err) {
						t.Fatalf("not removed %s", p)
					}
				} else if err != nil {
					t.Fatalf("modified without confirmation %s", p)
				}
			}
		})
	}
}

func TestDeleteSFTPGuard(t *testing.T) {
	home, call := deleteFixture(t, "denied")
	index := filepath.Join(home, "index")
	if err := os.Mkdir(index, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(index, "data")
	if err := os.WriteFile(file, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	alias := home + "/alias"
	if err := os.Symlink(index, alias); err != nil {
		t.Fatal(err)
	}
	live := deleteSnap(t, file)
	safeDir := deleteSnap(t, index)
	direct := func(name string, expected resultMap) resultMap { return resultMap{"path": name, "expected": expected} }
	call("removeChecked", direct("/", safeDir), true)
	call("removeChecked", direct(home, safeDir), true)
	call("removeChecked", direct(index, safeDir), true)
	call("removeChecked", direct(alias+"/data", live), true)
	call("removeChecked", direct(index+"/../index/data", live), true)
	call("removeChecked", direct(alias, safeDir), true)
	call("removeChecked", resultMap{"path": file}, true)
	call("list", resultMap{"path": index, "noFollow": true}, false)
	// A child on a separate data volume must be accepted. Only compare
	// index with its immediate parent, never the parent with its ancestors.
	if mounted, err := os.MkdirTemp("/dev/shm", "vela-delete-"); err == nil {
		defer os.RemoveAll(mounted)
		child := mounted + "/index"
		if err := os.Mkdir(child, 0700); err != nil {
			t.Fatal(err)
		}
		call("list", resultMap{"path": child, "project": mounted, "noFollow": true}, false)
		call("removeChecked", resultMap{"path": child, "project": mounted, "expected": deleteSnap(t, child)}, false)
	}
	call("list", resultMap{"path": alias, "noFollow": true}, true)
	call("list", resultMap{"path": home, "noFollow": true}, true)
	call("deleteOpen", resultMap{"path": alias, "entries": []resultMap{live}}, true)
	call("deleteOpen", resultMap{"path": home, "project": file, "entries": []resultMap{safeDir}}, true)
	call("deleteOpen", resultMap{"path": home, "entries": []resultMap{safeDir, safeDir}}, true)
	for _, n := range []string{"", "/", "..", "a/b", "./foo", "bad\nname", "\ufffd"} {
		bad := deleteSnap(t, file)
		bad["name"] = n
		call("deleteOpen", resultMap{"path": home, "entries": []resultMap{bad}}, true)
	}
	call("removeChecked", direct(alias, deleteSnap(t, alias)), false)
	if data, err := os.ReadFile(file); err != nil || string(data) != "keep" {
		t.Fatal("link target changed")
	}
	bad := deleteSnap(t, file)
	bad["size"] = 12345
	call("removeChecked", direct(file, bad), true)
	call("removeChecked", direct(file, live), false)
	call("removeChecked", resultMap{"path": index, "project": "/", "expected": safeDir}, false)
	if _, err := os.Stat(index); !os.IsNotExist(err) {
		t.Fatal("index still present")
	}
	// The selection's parent can be root. The project protection still
	// applies to any selection equal to or above that project.
	n := int64(1)
	safe := sshArgs{Project: "/", Path: "/", Entries: []deleteEntry{{Name: "index", Dir: true, Size: &n, Mtime: &n}}}
	if err := validateDeletion(safe); err != nil {
		t.Fatal(err)
	}
	safe.Project = "/index/nested"
	if err := validateDeletion(safe); err == nil {
		t.Fatal("allowed ancestor")
	}
}
