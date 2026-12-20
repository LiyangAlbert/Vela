package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const profileLimit = 2 << 20

// Only these fields cross the persistence boundary. Login secrets, process
// state, environment variables and unrecognized fields are never copied.
type Profile struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Host     string    `json:"host"`
	User     string    `json:"user"`
	Port     int       `json:"port"`
	Root     string    `json:"root"`
	Pin      string    `json:"pin"`
	Auth     string    `json:"auth"`
	Rules    string    `json:"rules"`
	Cmd      string    `json:"cmd"`
	Projects []Project `json:"projects,omitempty"`
}

type Project struct {
	Path     string      `json:"path"`
	Name     string      `json:"name,omitempty"`
	Pinned   bool        `json:"pinned,omitempty"`
	Rules    string      `json:"rules,omitempty"`
	Env      *ProjectEnv `json:"env,omitempty"`
	LastJob  string      `json:"lastJob,omitempty"`
	LastView string      `json:"lastView,omitempty"`
}

type ProjectEnv struct {
	Path   string `json:"path"`
	Kind   string `json:"kind"`
	Python string `json:"python,omitempty"`
	Name   string `json:"name,omitempty"`
}

// Project directories are on the Linux server. Use POSIX path semantics
// even when the local application runs on Windows.
func validProjectPath(p string) bool {
	return len(p) <= 4096 && path.IsAbs(p) && path.Clean(p) == p &&
		strings.IndexFunc(p, func(r rune) bool { return r < 32 || r == 127 }) < 0
}

// Resume only by opaque job ID. Commands and output stay on the server.
func validJobID(id string) bool {
	return len(id) == 30 && id[13] == '-' &&
		strings.Trim(id[:13], "0123456789") == "" &&
		strings.Trim(id[14:], "0123456789abcdef") == ""
}

func (p Profile) valid() bool {
	if len(p.Name) > 2048 {
		return false
	}
	seen := make(map[string]bool, len(p.Projects))
	for _, project := range p.Projects {
		if !validProjectPath(project.Path) || seen[project.Path] || len(project.Name) > 2048 || len(project.Rules) > 32<<10 {
			return false
		}
		seen[project.Path] = true
		if project.LastJob != "" && !validJobID(project.LastJob) {
			return false
		}
		switch project.LastView {
		case "", "focus", "jobs", "home":
		default:
			return false
		}
		if env := project.Env; env != nil {
			if (env.Kind != "venv" && env.Kind != "conda") || !validProjectPath(env.Path) || env.Path == "/" || strings.Contains(env.Path, ":") || len(env.Name) > 2048 || len(env.Python) > 256 {
				return false
			}
		}
	}
	return true
}

func (s *server) profiles(op string, payload []byte) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.profilesLocked(op, payload)
}

func (s *server) profilesLocked(op string, payload []byte) (any, error) {
	if op == "load" {
		data, err := readSetting(s.store, profileLimit)
		if os.IsNotExist(err) {
			return []Profile{}, nil
		}
		if err != nil {
			return nil, err
		}
		payload = data
	}
	var profiles []Profile
	if len(payload) > profileLimit || json.Unmarshal(payload, &profiles) != nil || profiles == nil || len(profiles) > 150 {
		return nil, errors.New("配置文件无效或过大")
	}
	for _, p := range profiles {
		if !p.valid() {
			return nil, errors.New("项目路径、环境或恢复设置无效")
		}
	}
	if op == "load" {
		return profiles, nil
	}
	encoded, err := json.Marshal(profiles)
	if err != nil || len(encoded) > profileLimit {
		return nil, errors.New("配置文件过大")
	}
	if s.vault != nil {
		if err = s.retirePasswords(profiles); err != nil {
			return nil, err
		}
	}
	if err = writeSetting(s.store, encoded); err != nil {
		return nil, err
	}
	return true, nil
}

// The HTTP origin changes with every launch. Store theme separately so
// switching it cannot replace a newer list of servers or projects.
func (s *server) theme(payload []byte) (string, error) {
	var req struct {
		Mode json.RawMessage `json:"mode"`
	}
	if len(payload) > 4096 || json.Unmarshal(payload, &req) != nil {
		return "", errors.New("主题设置无效")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file := filepath.Join(filepath.Dir(s.store), "theme.txt")
	if len(req.Mode) == 0 {
		data, err := readSetting(file, 16)
		if os.IsNotExist(err) {
			return "auto", nil
		}
		if err != nil {
			return "", err
		}
		if mode := string(data); validTheme(mode) {
			return mode, nil
		}
		return "auto", nil
	}
	var mode string
	if json.Unmarshal(req.Mode, &mode) != nil || !validTheme(mode) {
		return "", errors.New("主题设置无效")
	}
	if err := writeSetting(file, []byte(mode)); err != nil {
		return "", err
	}
	return mode, nil
}

func validTheme(mode string) bool {
	return mode == "light" || mode == "dark" || mode == "auto"
}

func readSetting(file string, limit int64) ([]byte, error) {
	f, err := os.Open(file)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("配置文件过大")
	}
	return bytes.TrimSpace(data), nil
}

func writeSetting(file string, data []byte) error {
	dir := filepath.Dir(file)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "settings-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closed := f.Close()
	if err != nil {
		return err
	}
	if closed != nil {
		return closed
	}
	return os.Rename(f.Name(), file)
}
