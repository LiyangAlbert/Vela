package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestLaunchAllowlist(t *testing.T) {
	for _, test := range []struct {
		args   []string
		action byte
	}{
		{nil, openInstance},
		{[]string{"--open"}, openInstance},
		{[]string{"--shutdown-for-update"}, stopForUpdate},
		{[]string{"--open", "vela://open"}, 0},
		{[]string{"--open", "--shutdown-for-update"}, 0},
		{[]string{"--shutdown-for-update", "--open"}, 0},
		{[]string{"--open=anything"}, 0},
		{[]string{"vela://open"}, 0},
		{[]string{"--host=ignored"}, 0},
		{[]string{""}, 0},
	} {
		op, valid := launchCommand(test.args)
		if op != test.action || valid != (op != 0) {
			t.Errorf("unexpected launch command %q", test.args)
		}
	}
}

func TestLifetime(t *testing.T) {
	var pages pageTracker
	start := time.Now()
	a, b := "page-111111111", "page-222222222"
	pages.update("load", a, start)
	pages.update("load", b, start)
	pages.update("pagehide", a, start)
	if pages.gone(start.Add(16 * time.Second)) {
		t.Fatal("a live second tab was not respected")
	}
	pages.update("pagehide", b, start)
	if pages.gone(start.Add(11 * time.Second)) {
		t.Fatal("reload grace expired too soon")
	}
	if !pages.gone(start.Add(13 * time.Second)) {
		t.Fatal("explicit close did not expire")
	}
	pages.update("load", a, start.Add(11*time.Second))
	if pages.gone(start.Add(25 * time.Second)) {
		t.Fatal("new page closed before first heartbeat")
	}
	pages.update("pagehide", a, start.Add(27*time.Second))
	pages.reopening()
	if pages.gone(start.Add(45 * time.Second)) {
		t.Fatal("relaunch did not cancel pending closure")
	}
}

func TestBrowserPageLifecycle(t *testing.T) {
	s := newBridgeFixture(t)
	for _, op := range []string{"load", "health", "pagehide"} {
		r := bridgeRequest(s, "POST", "/rpc", `{"op":"`+op+`"}`)
		r.Header.Set("X-Vela-Page", "test-page-001")
		reply := bridgeResult(t, s, r, http.StatusOK)
		var message map[string]any
		if err := json.Unmarshal(reply.Body.Bytes(), &message); err != nil || message["error"] != nil {
			t.Fatal("page RPC failed", op)
		}
	}
	if !s.pages.gone(time.Now().Add(15 * time.Second)) {
		t.Fatal("pagehide not received")
	}
	get := bridgeResult(t, s, bridgeRequest(s, "GET", "/", ""), http.StatusOK)
	if !strings.Contains(get.Body.String(), "<title>"+workspaceTitle(s.host)+"</title>") {
		t.Fatal("window title not scoped to instance")
	}
}

func TestTerminalStartup(t *testing.T) {
	cmd, err := interactiveStart("/home/a'b", "export FOO=1")
	if err != nil || !strings.HasPrefix(cmd, "cd '/home/a'\"'\"'b' && {\nexport FOO=1\n} && exec ") {
		t.Fatal(cmd, err)
	}
	for _, v := range [][2]string{{"relative", ""}, {"/work", "a\x00b"}, {"/work", strings.Repeat("a", 8193)}} {
		if _, err := interactiveStart(v[0], v[1]); err == nil {
			t.Fatal("invalid parameters accepted")
		}
	}
}
