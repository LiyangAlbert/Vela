package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"regexp"
	"sync/atomic"
	"testing"
)

// Use a fresh store for each fixture, even on Windows. This test double copies
// buffers at the API boundary, as the native caller may wipe them immediately.
type testPasswordVault struct {
	entries   map[string][]byte
	reads     int
	writes    int
	failWrite bool
}

func (v *testPasswordVault) Read(target string) ([]byte, error) {
	v.reads++
	b, ok := v.entries[target]
	if !ok {
		return nil, errNoPassword
	}
	return bytes.Clone(b), nil
}

func (v *testPasswordVault) Write(target string, secret []byte) error {
	v.writes++
	if v.failWrite {
		return errors.New("failed test credential write")
	}
	v.entries[target] = bytes.Clone(secret)
	return nil
}

func (v *testPasswordVault) Delete(target string) error {
	delete(v.entries, target)
	return nil
}

type passwordFixture struct {
	s        *server
	v        *testPasswordVault
	p        Profile
	pass     string
	attempts *atomic.Int32
}

func newPasswordFixture(t *testing.T) *passwordFixture {
	t.Helper()
	pass := " 密码-" + rand.Text() + " "
	port, pin, _, attempts := loopbackFixture(t, pass)
	f := &passwordFixture{
		s: newBridgeFixture(t), v: &testPasswordVault{entries: make(map[string][]byte)},
		p:    Profile{ID: "4a5bb0ad-b466-4a48-9ca0-bcb55e4d95c9", Name: "lab", Host: "127.0.0.1", User: "tester", Port: port, Pin: pin, Auth: "password", Root: "/work"},
		pass: pass, attempts: attempts,
	}
	f.s.vault = f.v
	t.Cleanup(f.s.engine.Shutdown)
	return f
}

func (f *passwordFixture) identity() resultMap {
	return resultMap{"profileId": f.p.ID, "host": f.p.Host, "user": f.p.User, "port": f.p.Port, "pin": f.p.Pin}
}

func (f *passwordFixture) rpc(t *testing.T, op string, body any, wantError bool) any {
	t.Helper()
	reply := bridgeRPC(t, f.s, op, body)
	raw, err := json.Marshal(reply)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := os.ReadFile(f.s.store)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	for _, data := range [][]byte{raw, stored} {
		if bytes.Contains(data, []byte(f.pass)) || bytes.Contains(data, []byte(base64.StdEncoding.EncodeToString([]byte(f.pass)))) {
			t.Fatalf("password exposed during %s", op)
		}
	}
	if (reply["error"] != nil) != wantError {
		t.Fatalf("unexpected outcome for %s (expected error: %t, got %v)", op, wantError, reply["error"])
	}
	return reply["result"]
}

func (f *passwordFixture) login(t *testing.T, remember bool) string {
	t.Helper()
	args := f.identity()
	args["password"], args["rememberPassword"] = f.pass, remember
	resp := f.rpc(t, "connect", args, false).(map[string]any)
	session, _ := resp["session"].(string)
	if session == "" || resp["home"] == nil {
		t.Fatal("incomplete password login")
	}
	return session
}

func (f *passwordFixture) save(t *testing.T, profiles ...Profile) {
	t.Helper()
	if profiles == nil {
		profiles = []Profile{}
	}
	if f.rpc(t, "save", profiles, false) != true {
		t.Fatal("save failed")
	}
}

func (f *passwordFixture) commit(t *testing.T, session string, wantError bool) {
	t.Helper()
	res := f.rpc(t, "commitPassword", resultMap{"profileId": f.p.ID, "session": session}, wantError)
	if !wantError && res != true {
		t.Fatal("credential commit did not succeed")
	}
}

func (f *passwordFixture) enroll(t *testing.T) {
	t.Helper()
	session := f.login(t, true)
	f.save(t, f.p)
	if f.v.writes != 0 {
		t.Fatal("password written before separate commit")
	}
	f.commit(t, session, false)
	if f.v.writes != 1 || len(f.v.entries) != 1 {
		t.Fatal("expected one credential")
	}
	for name := range f.v.entries {
		if !regexp.MustCompile(`^Vela/SSH/v1/[a-f0-9]{64}$`).MatchString(name) {
			t.Fatal("unexpected credential target format")
		}
	}
	f.commit(t, session, true)
	if f.v.writes != 1 {
		t.Fatal("commit could be replayed")
	}
}

func TestPasswordRememberReconnectAndForget(t *testing.T) {
	f := newPasswordFixture(t)
	f.enroll(t)
	f.p.Root, f.p.Name = "/new-project", "renamed"
	f.save(t, f.p)
	// Fresh bridge, same OS store and server profile. The old browser session
	// and any pending plaintext in the original process cannot participate.
	f.s.engine.Shutdown()
	reopen := newBridgeFixture(t)
	reopen.store, reopen.vault = f.s.store, f.v
	f.s = reopen
	t.Cleanup(reopen.engine.Shutdown)
	f.rpc(t, "load", nil, false)
	status := func(saved bool) {
		t.Helper()
		info := f.rpc(t, "passwordStatus", resultMap{"profileId": f.p.ID}, false).(map[string]any)
		if info["available"] != true || info["saved"] != saved {
			t.Fatal("wrong saved password status")
		}
	}
	status(true)
	args := f.identity()
	args["useSavedPassword"] = true
	result := f.rpc(t, "connect", args, false).(map[string]any)
	if result["session"] == nil || f.attempts.Load() != 2 || f.v.writes != 1 {
		t.Fatal("reconnect did not reuse the credential exactly once")
	}
	if f.rpc(t, "forgetPassword", f.identity(), false) != true || len(f.v.entries) != 0 {
		t.Fatal("password not deleted")
	}
	status(false)
	f.rpc(t, "connect", args, true)
	if f.attempts.Load() != 2 {
		t.Fatal("missing password triggered an authentication attempt")
	}
	if len(f.rpc(t, "load", nil, false).([]any)) != 1 {
		t.Fatal("forgetting password also removed profile")
	}
}

func TestPasswordRequiresSuccessfulLoginAndConsent(t *testing.T) {
	f := newPasswordFixture(t)
	f.save(t, f.p)
	args := f.identity()
	args["password"], args["rememberPassword"] = "incorrect", true
	f.rpc(t, "connect", args, true)
	manual := f.login(t, false)
	f.commit(t, manual, true)
	remembered := f.login(t, true)
	f.commit(t, manual, true)
	f.rpc(t, "disconnect", resultMap{"session": remembered}, false)
	if f.s.pending != nil {
		t.Fatal("staged password survived disconnect")
	}
	f.commit(t, remembered, true)
	if f.v.writes != 0 {
		t.Fatal("invalid or expired login stored a password")
	}
}

func TestPasswordCommitRequiresMatchingStoredProfile(t *testing.T) {
	f := newPasswordFixture(t)
	session := f.login(t, true)
	other := f.p
	other.User = "other"
	f.save(t, other)
	f.commit(t, session, true)
	if f.v.writes != 0 {
		t.Fatal("committed a password for a different profile identity")
	}
}

func TestPasswordRejectsRebindingAndMixedLogin(t *testing.T) {
	f := newPasswordFixture(t)
	f.enroll(t)
	before := f.attempts.Load()
	base := f.identity()
	base["useSavedPassword"] = true
	for _, change := range []resultMap{
		{"host": "localhost"}, {"port": 0}, {"user": "another"}, {"pin": ""}, {"pin": "SHA256:changed"},
		{"profileId": "253a7ba8-608d-44a7-8a48-b872d4ed6dea"}, {"password": f.pass}, {"key": "bad-key"},
		{"rememberPassword": true},
	} {
		args := maps.Clone(base)
		maps.Copy(args, change)
		f.rpc(t, "connect", args, true)
	}
	wrong := f.identity()
	wrong["user"] = "another"
	f.rpc(t, "forgetPassword", wrong, true)
	if f.attempts.Load() != before || len(f.v.entries) != 1 {
		t.Fatal("invalid credential request had side effects")
	}
}

func TestPasswordWaitsForVerifiedHost(t *testing.T) {
	f := newPasswordFixture(t)
	// The profile and login request agree, but the actual SSH server key
	// differs. No vault read should occur during this attempted login.
	f.p.Pin = "SHA256:previous-key"
	f.save(t, f.p)
	f.v.entries[passwordTarget(f.p)] = []byte(f.pass)
	args := f.identity()
	args["useSavedPassword"] = true
	f.rpc(t, "connect", args, true)
	if f.v.reads != 0 || f.attempts.Load() != 0 {
		t.Fatal("credential accessed before verifying the real server")
	}
}

func TestPasswordUpdateAfterSuccessfulAuth(t *testing.T) {
	f := newPasswordFixture(t)
	f.save(t, f.p)
	target := passwordTarget(f.p)
	f.v.entries[target] = []byte("previous")
	args := f.identity()
	args["password"], args["rememberPassword"] = "incorrect", true
	f.rpc(t, "connect", args, true)
	f.login(t, false)
	if string(f.v.entries[target]) != "previous" {
		t.Fatal("credential changed without successful opt-in login")
	}
	session := f.login(t, true)
	f.commit(t, session, false)
	if string(f.v.entries[target]) != f.pass || len(f.v.entries) != 1 {
		t.Fatal("updating a password failed")
	}
}

func TestPasswordCleanup(t *testing.T) {
	for _, field := range []string{"remove", "pin", "host", "port", "user"} {
		t.Run(field, func(t *testing.T) {
			f := newPasswordFixture(t)
			f.enroll(t)
			changed := f.p
			switch field {
			case "pin":
				changed.Pin = "SHA256:changed"
			case "host":
				changed.Host = "localhost"
			case "port":
				changed.Port = 22
			case "user":
				changed.User = "another"
			}
			if field == "remove" {
				f.save(t)
			} else {
				f.save(t, changed)
			}
			if len(f.v.entries) != 0 {
				t.Fatal("stale credential survived profile change")
			}
		})
	}
}

func TestPasswordStoreUnavailable(t *testing.T) {
	f := newPasswordFixture(t)
	f.s.vault = nil
	info := f.rpc(t, "passwordStatus", resultMap{}, false).(map[string]any)
	if info["available"] != false || info["saved"] != false {
		t.Fatal("unsupported system advertised password storage")
	}
	f.login(t, false)
	f.s.vault = f.v
	f.v.failWrite = true
	session := f.login(t, true)
	f.save(t, f.p)
	f.commit(t, session, true)
	f.rpc(t, "session", resultMap{"session": session}, false)
	if f.v.writes != 1 || len(f.v.entries) != 0 {
		t.Fatal("failed vault write did not fail cleanly")
	}
}
