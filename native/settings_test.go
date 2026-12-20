package main

import (
	"bytes"
	"crypto/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBridgeProjectSettings(t *testing.T) {
	s := newBridgeFixture(t)
	secret := rand.Text()
	profile := map[string]any{
		"id": "abc", "root": "/home/demo/研究 1", "pin": "SHA256:abc",
		"projects": []any{
			map[string]any{"path": "/home/demo/研究 1", "name": "研究 1", "pinned": true, "rules": "输出指标", "password": secret,
				"env": map[string]any{"kind": "conda", "path": "/opt/conda/envs/model", "python": "3.12.3", "name": "model", "key": secret}},
			map[string]any{"path": "/home/demo/2", "env": map[string]any{"kind": "venv", "path": "/opt/my env"}},
			map[string]any{"path": "/", "env": nil},
		},
	}
	if v := bridgeRPC(t, s, "save", []any{profile}); v["result"] != true {
		t.Fatal(v)
	}
	raw, err := os.ReadFile(s.store)
	if err != nil || bytes.Contains(raw, []byte(secret)) {
		t.Fatal("invalid persistence", err)
	}
	got := bridgeRPC(t, s, "load", nil)["result"].([]any)[0].(map[string]any)
	projects := got["projects"].([]any)
	first := projects[0].(map[string]any)
	env := first["env"].(map[string]any)
	if len(projects) != 3 || first["path"] != profile["root"] || first["name"] != "研究 1" || first["rules"] != "输出指标" || first["pinned"] != true ||
		env["path"] != "/opt/conda/envs/model" || env["kind"] != "conda" || env["python"] != "3.12.3" || env["name"] != "model" ||
		projects[1].(map[string]any)["env"].(map[string]any)["path"] != "/opt/my env" || projects[2].(map[string]any)["env"] != nil {
		t.Fatal("project data not restored", projects)
	}
	for _, invalid := range [][]Project{
		{{Path: "relative"}}, {{Path: "/tmp/../etc"}}, {{Path: "/line\nfeed"}}, {{Path: "/demo"}, {Path: "/demo"}},
		{{Path: "/demo", Env: &ProjectEnv{Path: "/opt/python", Kind: "unknown"}}},
		{{Path: "/demo", Env: &ProjectEnv{Path: "relative", Kind: "venv"}}},
		{{Path: "/demo", Env: &ProjectEnv{Path: "/evil:/bin", Kind: "conda"}}},
	} {
		if bridgeRPC(t, s, "save", []Profile{{Projects: invalid}})["error"] == nil {
			t.Fatal("invalid project accepted", invalid)
		}
	}
	if b, err := os.ReadFile(s.store); err != nil || !bytes.Equal(raw, b) {
		t.Fatal("invalid project write overwrote config")
	}

	// Multiple project rule sets may exceed the old 512 KiB limit.
	grouped := make([]Profile, 90)
	for i := range grouped {
		grouped[i].Projects = []Project{{Path: "/app", Rules: strings.Repeat("a", 6000)}}
	}
	if reply := bridgeRPC(t, s, "save", grouped); reply["result"] != true {
		t.Fatal(reply)
	}
	if n := len(bridgeRPC(t, s, "load", nil)["result"].([]any)); n != len(grouped) {
		t.Fatal(n)
	}
	if reply := bridgeRPC(t, s, "save", []Profile{{Rules: strings.Repeat("x", profileLimit)}}); reply["error"] == nil {
		t.Fatal("accepted oversized profile")
	}
}

func TestBridgeResumeProject(t *testing.T) {
	s := newBridgeFixture(t)
	const job = "1797340800000-0123456789abcdef"
	secret := rand.Text()
	profile := map[string]any{"id": "demo", "projects": []any{
		map[string]any{"path": "/mvml", "lastJob": job, "lastView": "focus", "cmd": secret, "log": secret, "password": secret},
		map[string]any{"path": "/other", "lastView": "jobs"},
		map[string]any{"path": "/new", "lastView": "home"},
		map[string]any{"path": "/legacy"},
	}}
	if r := bridgeRPC(t, s, "save", []any{profile}); r["result"] != true {
		t.Fatal(r)
	}
	raw, err := os.ReadFile(s.store)
	if err != nil || bytes.Contains(raw, []byte(secret)) {
		t.Fatal("unexpected project data persisted", err)
	}
	reopen := newBridgeFixture(t)
	reopen.store = s.store
	got := bridgeRPC(t, reopen, "load", nil)["result"].([]any)[0].(map[string]any)
	projects := got["projects"].([]any)
	for i, view := range []any{"focus", "jobs", "home", nil} {
		p := projects[i].(map[string]any)
		if p["lastView"] != view || (i == 0 && p["lastJob"] != job) || (i != 0 && p["lastJob"] != nil) {
			t.Fatal("unexpected resume data", p)
		}
	}
	for _, id := range []string{job[:29], job + "0", "x" + job[1:], job[:13] + "/" + job[14:], strings.ToUpper(job), job[:29] + "g", "echo test"} {
		if r := bridgeRPC(t, s, "save", []Profile{{Projects: []Project{{Path: "/mvml", LastJob: id}}}}); r["error"] == nil {
			t.Fatal("invalid job ID accepted", id)
		}
	}
	for _, bad := range []map[string]any{{"lastView": "run"}, {"lastView": secret}, {"lastView": 0}, {"lastJob": map[string]string{"cmd": secret}}} {
		bad["path"] = "/mvml"
		if r := bridgeRPC(t, s, "save", []any{map[string]any{"projects": []any{bad}}}); r["error"] == nil {
			t.Fatal("invalid resume data accepted")
		}
	}
	if b, err := os.ReadFile(s.store); err != nil || !bytes.Equal(raw, b) {
		t.Fatal("invalid resume data overwrote config")
	}
}

func TestBridgeTheme(t *testing.T) {
	s := newBridgeFixture(t)
	if r := bridgeRPC(t, s, "theme", map[string]any{}); r["result"] != "auto" {
		t.Fatal(r)
	}
	for _, mode := range []string{"dark", "light", "auto", "dark"} {
		r := bridgeRPC(t, s, "theme", map[string]any{"mode": mode, "session": rand.Text()})
		if r["result"] != mode {
			t.Fatal(r)
		}
		file := filepath.Join(filepath.Dir(s.store), "theme.txt")
		b, err := os.ReadFile(file)
		if err != nil || string(b) != mode {
			t.Fatal("theme was not saved atomically", err)
		}
		if _, err = os.Stat(s.store); !os.IsNotExist(err) {
			t.Fatal("theme change created profile file")
		}
	}
	if r := bridgeRPC(t, s, "save", []Profile{{ID: "untouched"}}); r["result"] != true {
		t.Fatal(r)
	}
	for _, bad := range []any{"", nil, "other", true, 42, []string{"dark"}} {
		if r := bridgeRPC(t, s, "theme", map[string]any{"mode": bad}); r["error"] == nil {
			t.Fatal("invalid theme accepted", bad)
		}
	}
	reopen := newBridgeFixture(t)
	reopen.store = s.store
	if r := bridgeRPC(t, reopen, "theme", map[string]any{"session": rand.Text()}); r["result"] != "dark" {
		t.Fatal(r)
	}
	if r := bridgeRPC(t, reopen, "theme", map[string]any{"mode": "auto"}); r["result"] != "auto" {
		t.Fatal(r)
	}
	if id := bridgeRPC(t, s, "load", nil)["result"].([]any)[0].(map[string]any)["id"]; id != "untouched" {
		t.Fatal(id)
	}
	bridgeResult(t, s, bridgeRequest(s, "GET", "/theme.txt", ""), 404)
	dir, err := os.ReadDir(filepath.Dir(s.store))
	if err != nil || len(dir) != 2 {
		t.Fatal("unexpected temporary files", dir, err)
	}
}
