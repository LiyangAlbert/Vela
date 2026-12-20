package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

// Only the native bridge has access to the Windows credential blob. A caller
// can ask for its presence, use it in a verified SSH handshake or delete it.
type passwordVault interface {
	Read(target string) ([]byte, error)
	Write(target string, secret []byte) error
	Delete(target string) error
}

var (
	errNoPassword       = errors.New("未找到已保存的密码，请重新输入")
	errVaultUnavailable = errors.New("Windows 凭据管理器不可用，请手动输入密码")
	errPasswordIdentity = errors.New("服务器、账号或主机指纹已变更，请重新输入密码")
	errPasswordWrite    = errors.New("密码未能保存到 Windows 凭据管理器")
	errPasswordDelete   = errors.New("未能从 Windows 凭据管理器清除密码，请重试")
)

// The record ID keeps duplicate profiles separate. The full endpoint, SSH
// account and verified host key prevent accidental reuse if a profile changes.
func passwordTarget(p Profile) string {
	identity, _ := json.Marshal([]any{p.ID, p.Host, p.Port, p.User, p.Pin})
	hash := sha256.Sum256(identity)
	return "Vela/SSH/v1/" + hex.EncodeToString(hash[:])
}
func loginProfile(a sshArgs) Profile {
	return Profile{ID: a.ProfileID, Host: a.Host, Port: a.Port, User: a.User, Pin: a.Pin}
}
func matches(a sshArgs, p Profile) bool {
	return a.ProfileID != "" && a.ProfileID == p.ID && a.Host == p.Host && a.Port == p.Port && a.User == p.User && a.Pin == p.Pin && p.Pin != ""
}

// Called under s.mu. Reject ambiguous IDs even if a settings file was edited.
func (s *server) passwordProfile(id string) (Profile, error) {
	if id == "" {
		return Profile{}, errPasswordIdentity
	}
	profiles, err := s.profilesLocked("load", nil)
	if err != nil {
		return Profile{}, errPasswordIdentity
	}
	var found Profile
	for _, p := range profiles.([]Profile) {
		if p.ID != id {
			continue
		}
		if found.ID != "" {
			return Profile{}, errPasswordIdentity
		}
		found = p
	}
	if found.ID == "" || found.Pin == "" {
		return Profile{}, errPasswordIdentity
	}
	return found, nil
}

// Remove the old target when deleting a profile or rebinding it. Fail the
// edit on a deletion error so the user can still retry from the old profile.
func (s *server) retirePasswords(next []Profile) error {
	old, err := s.profilesLocked("load", nil)
	if err != nil {
		return err
	}
	keep := map[string]bool{}
	for _, p := range next {
		keep[passwordTarget(p)] = true
	}
	for _, p := range old.([]Profile) {
		key := passwordTarget(p)
		if p.ID == "" || p.Pin == "" || keep[key] {
			continue
		}
		if err := s.vault.Delete(key); err != nil && !errors.Is(err, errNoPassword) {
			return errPasswordDelete
		}
		if s.pending != nil && s.pending.target == key {
			s.clearPending()
		}
	}
	return nil
}

// Stage a successful login only long enough for the UI to finish saving its
// profile. Do not leave an orphaned credential if the settings write fails.
type pendingLogin struct {
	target, session string
	secret          []byte
	timer           *time.Timer
}

func (s *server) clearPending() {
	if p := s.pending; p != nil {
		p.timer.Stop()
		clear(p.secret)
		s.pending = nil
	}
}
func (s *server) activeSession(id string) bool {
	s.engine.mu.Lock()
	defer s.engine.mu.Unlock()
	r := s.engine.current
	if id == "" || r == nil || r.session != id {
		return false
	}
	select {
	case <-r.done:
		return false
	default:
		return true
	}
}
func (s *server) discardInactivePassword() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pending != nil && !s.activeSession(s.pending.session) {
		s.clearPending()
	}
}
func (s *server) connect(payload []byte) (any, error) {
	var a sshArgs
	if json.Unmarshal(payload, &a) != nil {
		return nil, errors.New("连接参数无效")
	}
	if !a.UseSavedPassword && !a.RememberPassword {
		return s.engine.connect(a)
	}
	if s.vault == nil {
		return nil, errVaultUnavailable
	}
	useSaved := a.UseSavedPassword && !a.RememberPassword && a.Password == ""
	saveNew := a.RememberPassword && !a.UseSavedPassword && a.Password != ""
	if a.ProfileID == "" || len(a.ProfileID) > 256 || a.Pin == "" || a.Pin != strings.TrimSpace(a.Pin) || a.Port < 1 || a.Port > 65535 || a.Key != "" || a.Passphrase != "" ||
		(!useSaved && !saveNew) {
		return nil, errors.New("请检查登录方式，密码保存仅支持已核验的密码登录")
	}
	if a.UseSavedPassword {
		s.mu.Lock()
		p, err := s.passwordProfile(a.ProfileID)
		s.mu.Unlock()
		if err != nil || !matches(a, p) {
			return nil, errPasswordIdentity
		}
	}
	var problem error
	requested := false
	defer func() {
		a.Password = ""
		a.passwordHook = nil
	}()
	// Go SSH invokes this callback after HostKeyCallback has accepted the pin.
	a.passwordHook = func() (string, error) {
		if !a.UseSavedPassword {
			requested = true
			return a.Password, nil
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		p, err := s.passwordProfile(a.ProfileID)
		if err != nil || !matches(a, p) {
			problem = errPasswordIdentity
			return "", problem
		}
		buf, err := s.vault.Read(passwordTarget(p))
		defer clear(buf)
		if errors.Is(err, errNoPassword) {
			problem = errNoPassword
		} else if err != nil || len(buf) == 0 || !utf8.Valid(buf) {
			problem = errVaultUnavailable
		}
		if problem != nil {
			return "", problem
		}
		return string(buf), nil
	}
	out, err := s.engine.connect(a)
	if problem != nil {
		return nil, problem
	}
	if err != nil {
		return nil, err
	}
	info, ok := out.(resultMap)
	if !ok {
		return out, nil
	}
	session, _ := info["session"].(string)
	if a.RememberPassword && requested && session != "" && info["pin"] == a.Pin {
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.activeSession(session) {
			return nil, staleSession
		}
		s.clearPending()
		p := &pendingLogin{target: passwordTarget(loginProfile(a)), session: session, secret: []byte(a.Password)}
		p.timer = time.AfterFunc(45*time.Second, func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.pending == p {
				s.clearPending()
			}
		})
		s.pending = p
	}
	return out, nil
}

func (s *server) passwordAction(op string, body []byte) (any, error) {
	var a sshArgs
	if len(body) > 4096 || json.Unmarshal(body, &a) != nil {
		return nil, errPasswordIdentity
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if op == "passwordStatus" && (s.vault == nil || a.ProfileID == "") {
		return resultMap{"available": s.vault != nil, "saved": false}, nil
	}
	if s.vault == nil {
		return nil, errVaultUnavailable
	}
	p, err := s.passwordProfile(a.ProfileID)
	if err != nil {
		return nil, err
	}
	target := passwordTarget(p)
	switch op {
	case "passwordStatus":
		buf, err := s.vault.Read(target)
		defer clear(buf)
		if err != nil && !errors.Is(err, errNoPassword) {
			return nil, errVaultUnavailable
		}
		return resultMap{"available": true, "saved": err == nil && len(buf) > 0}, nil
	case "forgetPassword":
		if !matches(a, p) {
			return nil, errPasswordIdentity
		}
		if s.pending != nil && s.pending.target == target {
			s.clearPending()
		}
		if err := s.vault.Delete(target); err != nil && !errors.Is(err, errNoPassword) {
			return nil, errPasswordDelete
		}
		return true, nil
	case "commitPassword":
		pending := s.pending
		if pending == nil || pending.session != a.Session || pending.target != target || !s.activeSession(a.Session) {
			return nil, errPasswordWrite
		}
		defer s.clearPending()
		if err := s.vault.Write(target, pending.secret); err != nil {
			return nil, errPasswordWrite
		}
		return true, nil
	}
	return nil, errors.New("不支持的凭据操作")
}
