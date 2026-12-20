package main

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/json"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Keep bridge tests offline and isolated from the user's application data.
func newBridgeFixture(t *testing.T) *server {
	t.Helper()
	return &server{
		host: "127.0.0.1:39009", token: rand.Text(),
		store: filepath.Join(t.TempDir(), "Vela", "servers.json"),
		quit:  make(chan struct{}, 1),
	}
}

func bridgeRequest(s *server, method, target, data string) *http.Request {
	req := httptest.NewRequest(method, "http://"+s.host+target, strings.NewReader(data))
	if method == "POST" {
		req.Header.Set("Origin", "http://"+s.host)
		req.Header.Set("X-Vela-Token", s.token)
		req.Header.Set("Content-Type", "application/json")
	}
	return req
}

func bridgeResult(t *testing.T, s *server, r *http.Request, status int) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("%s %s returned %d, want %d", r.Method, r.URL.Path, w.Code, status)
	}
	for name, want := range map[string]string{
		"Cache-Control":                "no-store",
		"X-Frame-Options":              "DENY",
		"X-Content-Type-Options":       "nosniff",
		"Cross-Origin-Resource-Policy": "same-origin",
		"Referrer-Policy":              "no-referrer",
	} {
		if w.Header().Get(name) != want {
			t.Errorf("missing or invalid %s", name)
		}
	}
	if w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error("unexpected cross-origin grant")
	}
	csp := w.Header().Get("Content-Security-Policy")
	for _, directive := range []string{"default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"} {
		if !strings.Contains(csp, directive) {
			t.Errorf("missing CSP directive %q", directive)
		}
	}
	if bytes.Contains(w.Body.Bytes(), []byte(s.token)) {
		t.Error("capability echoed into response")
	}
	return w
}

func bridgeRPC(t *testing.T, s *server, op string, data any) map[string]any {
	t.Helper()
	body, err := json.Marshal(map[string]any{"op": op, "body": data})
	if err != nil {
		t.Fatal(err)
	}
	w := bridgeResult(t, s, bridgeRequest(s, "POST", "/rpc", string(body)), 200)
	if !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
		t.Fatal("expected JSON response")
	}
	var reply map[string]any
	if err = json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
		t.Fatal(err)
	}
	return reply
}

func TestBridgeAccess(t *testing.T) {
	s := newBridgeFixture(t)
	for name, alter := range map[string]func(*http.Request){
		"foreign host":          func(r *http.Request) { r.Host = "other.invalid" },
		"wrong port":            func(r *http.Request) { r.Host = "127.0.0.1:39010" },
		"missing origin":        func(r *http.Request) { r.Header.Del("Origin") },
		"opaque origin":         func(r *http.Request) { r.Header.Set("Origin", "null") },
		"foreign origin":        func(r *http.Request) { r.Header.Set("Origin", "https://other.invalid") },
		"different origin port": func(r *http.Request) { r.Header.Set("Origin", "http://127.0.0.1:39010") },
		"missing token":         func(r *http.Request) { r.Header.Del("X-Vela-Token") },
		"wrong token":           func(r *http.Request) { r.Header.Set("X-Vela-Token", rand.Text()) },
		"plain text":            func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") },
		"form":                  func(r *http.Request) { r.Header.Set("Content-Type", "application/x-www-form-urlencoded") },
		"wrong path":            func(r *http.Request) { r.URL.Path = "/" },
		"preflight":             func(r *http.Request) { r.Method = "OPTIONS" },
		"wrong method":          func(r *http.Request) { r.Method = "PUT" },
	} {
		t.Run(name, func(t *testing.T) {
			r := bridgeRequest(s, "POST", "/rpc", `{"op":"quit"}`)
			alter(r)
			bridgeResult(t, s, r, 403)
			if len(s.quit) != 0 || s.last.Load() != 0 {
				t.Fatal("rejected request had side effects")
			}
		})
	}
	wrongHost := bridgeRequest(s, "GET", "/", "")
	wrongHost.Host = "other.invalid"
	bridgeResult(t, s, wrongHost, 403)
	bridgeResult(t, s, bridgeRequest(s, "POST", "/rpc", "{"), 400)
	// This would otherwise be valid JSON, so the rejection exercises the size limit.
	bridgeResult(t, s, bridgeRequest(s, "POST", "/rpc", `{"op":"quit"}`+strings.Repeat(" ", 7<<20)), 400)
	if len(s.quit) != 0 || s.last.Load() != 0 {
		t.Fatal("malformed request had side effects")
	}
	health := bridgeRPC(t, s, "health", nil)
	if health["result"].(map[string]any)["version"] != version || s.last.Load() == 0 {
		t.Fatal("health response unavailable")
	}
	if bridgeRPC(t, s, "quit", nil)["result"] != true || len(s.quit) != 1 {
		t.Fatal("authorized quit did not reach handler")
	}
}

func TestBridgeProfiles(t *testing.T) {
	s := newBridgeFixture(t)
	if n := len(bridgeRPC(t, s, "load", nil)["result"].([]any)); n != 0 {
		t.Fatal("expected empty initial profile list")
	}
	secret := rand.Text()
	profile := map[string]any{
		"name": "我的项目", "id": "demo", "host": "host.invalid", "port": 22, "user": "tester", "auth": "key",
		"root": "/work", "pin": "SHA256:fixture", "rules": "retain first result",
		"password": secret, "key": secret, "passphrase": secret, "privateKey": secret, "token": secret,
	}
	if bridgeRPC(t, s, "save", []any{profile})["result"] != true {
		t.Fatal("save failed")
	}
	raw, err := os.ReadFile(s.store)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, []byte(secret)) || bytes.Contains(raw, []byte(s.token)) {
		t.Fatal("credential or session token persisted")
	}
	loaded := bridgeRPC(t, s, "load", nil)["result"].([]any)
	if len(loaded) != 1 {
		t.Fatal("incorrect profile count")
	}
	p := loaded[0].(map[string]any)
	for _, key := range []string{"host", "id", "name", "user", "auth", "pin", "root", "rules"} {
		if p[key] != profile[key] {
			t.Errorf("missing profile field %s", key)
		}
	}
	for _, key := range []string{"key", "password", "privateKey", "passphrase", "token"} {
		if _, ok := p[key]; ok {
			t.Errorf("unexpected field in profile: %s", key)
		}
	}
	for _, invalid := range []any{profile, make([]Profile, 151), []any{map[string]any{"name": strings.Repeat("n", 513<<10)}}} {
		if bridgeRPC(t, s, "save", invalid)["error"] == nil {
			t.Error("invalid profile update accepted")
		}
		current, err := os.ReadFile(s.store)
		if err != nil || !bytes.Equal(raw, current) {
			t.Fatal("invalid save overwrote prior profiles")
		}
	}
	if bridgeRPC(t, s, "save", []any{})["result"] != true {
		t.Fatal("could not replace stored file")
	}
	if n := len(bridgeRPC(t, s, "load", nil)["result"].([]any)); n != 0 {
		t.Fatal("profile removal failed")
	}
}

func TestBridgeAssets(t *testing.T) {
	s := newBridgeFixture(t)
	for target, kind := range map[string]string{"/": "text/html", "/app.css": "text/css", "/app.js": "text/javascript", "/vela.png": "image/png", "/Vela-Quickstart.zip": "application/zip"} {
		t.Run(target, func(t *testing.T) {
			w := bridgeResult(t, s, bridgeRequest(s, "GET", target, ""), 200)
			if !strings.HasPrefix(w.Header().Get("Content-Type"), kind) {
				t.Fatalf("bad MIME for %s", target)
			}
			data := w.Body.Bytes()
			switch target {
			case "/":
				for _, src := range []string{"/app.js", "/app.css", "/vela.png"} {
					if !bytes.Contains(data, []byte(src)) {
						t.Errorf("missing asset reference %s", src)
					}
				}
			case "/app.js", "/app.css":
				if w.Header().Get("Content-Encoding") != "gzip" {
					t.Error("missing encoding")
				}
				zr, err := gzip.NewReader(bytes.NewReader(data))
				if err != nil {
					t.Fatal(err)
				}
				plain, err := io.ReadAll(zr)
				if err != nil || len(plain) < 1000 {
					t.Fatal("corrupt or empty compressed asset")
				}
				if err := zr.Close(); err != nil {
					t.Fatal(err)
				}
				if target == "/app.js" && (!bytes.Contains(plain, []byte("X-Vela-Token")) || !bytes.Contains(plain, []byte("/rpc"))) {
					t.Fatal("bundle does not implement local bridge contract")
				}
			case "/vela.png":
				if _, err := png.Decode(bytes.NewReader(data)); err != nil {
					t.Fatal(err)
				}
			case "/Vela-Quickstart.zip":
				archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
				if err != nil {
					t.Fatal(err)
				}
				for _, name := range []string{"vela.json", "train.py"} {
					f, err := archive.Open(name)
					if err != nil {
						t.Fatal(err)
					}
					b, err := io.ReadAll(f)
					f.Close()
					if err != nil || len(b) == 0 {
						t.Errorf("invalid starter archive member %s", name)
					}
					if name == "vela.json" && !json.Valid(b) {
						t.Error("invalid starter manifest")
					}
				}
			}
		})
	}
	for _, name := range []string{"/rpc", "/servers.json", "/ssh.go", "/static/app.js.gz", "/../main.go"} {
		bridgeResult(t, s, bridgeRequest(s, "GET", name, ""), 404)
	}
}

// Exercise the same JSON envelope as the web UI. An old window may still
// hold the launch token after reconnection, but its commands cannot follow
// the user onto the new SSH connection.
func TestBridgeSessionBoundary(t *testing.T) {
	s := newBridgeFixture(t)
	defer s.engine.Shutdown()
	pass := rand.Text()
	port, pin, _, attempts := loopbackFixture(t, pass)
	args := resultMap{"host": "127.0.0.1", "user": "tester", "port": port}
	first := bridgeRPC(t, s, "connect", args)["result"].(map[string]any)
	if first["pin"] != pin || first["session"] != nil || first["verify"] != true || attempts.Load() != 0 {
		t.Fatal("fingerprint verification step missing")
	}
	args["pin"] = pin
	args["password"] = pass
	login := func() string {
		t.Helper()
		response := bridgeRPC(t, s, "connect", args)
		signedIn, ok := response["result"].(map[string]any)
		if !ok || signedIn["sftp"] != true {
			t.Fatal("could not connect to loopback")
		}
		session, ok := signedIn["session"].(string)
		if !ok || session == "" {
			t.Fatal("no session returned")
		}
		return session
	}
	old := login()
	active := login()
	if old == active {
		t.Fatal("connection id not rotated")
	}
	for _, op := range []string{"session", "exec", "disconnect"} {
		if bridgeRPC(t, s, op, resultMap{"session": old, "cmd": "test"})["error"] == nil {
			t.Errorf("accepted stale %s request", op)
		}
	}
	resumed := bridgeRPC(t, s, "session", resultMap{"session": active})["result"].(map[string]any)
	if resumed["sftp"] != true {
		t.Error("session validation failed")
	}
	data := bridgeRPC(t, s, "exec", resultMap{"session": active, "cmd": "test"})["result"].(map[string]any)
	if data["out"] != "stdout OK" || data["err"] != "stderr OK" || data["code"] != float64(3) {
		t.Error("incorrect exec response")
	}
	if reply := bridgeRPC(t, s, "disconnect", resultMap{"session": active}); reply["error"] != nil {
		t.Error("disconnect failed")
	}
	if bridgeRPC(t, s, "session", resultMap{"session": active})["error"] == nil {
		t.Error("could reuse closed session")
	}
}
