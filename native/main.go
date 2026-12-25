package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const version = "0.5.10"

//go:embed static/*
var resources embed.FS

type server struct {
	host, token, store string
	engine             Engine
	vault              passwordVault
	pending            *pendingLogin
	last               atomic.Int64
	mu                 sync.Mutex
	quit               chan struct{}
	pages              pageTracker
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
	if r.Host != s.host {
		http.Error(w, "Bad host", 403)
		return
	}
	if r.Method == "GET" {
		target, t := "", ""
		switch r.URL.Path {
		case "/":
			target = "index.html"
			t = "text/html; charset=utf-8"
		case "/app.js":
			target = "app.js"
			t = "text/javascript; charset=utf-8"
		case "/app.css":
			target = "app.css"
			t = "text/css; charset=utf-8"
		case "/vela.png":
			target = "vela.png"
			t = "image/png"
		case "/Vela-Quickstart.zip":
			target = "Vela-Quickstart.zip"
			t = "application/zip"
		default:
			http.NotFound(w, r)
			return
		}
		if strings.HasSuffix(target, "js") || strings.HasSuffix(target, "css") {
			target += ".gz"
			h.Set("Content-Encoding", "gzip")
		}
		data, e := resources.ReadFile("static/" + target)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		if target == "index.html" {
			data = bytes.Replace(data, []byte("<title>Vela · 远程工作台</title>"), []byte("<title>"+workspaceTitle(s.host)+"</title>"), 1)
		}
		h.Set("Content-Type", t)
		w.Write(data)
		return
	}
	if r.Method != "POST" || r.URL.Path != "/rpc" || r.Header.Get("Origin") != "http://"+s.host || r.Header.Get("Content-Type") != "application/json" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Vela-Token")), []byte(s.token)) != 1 {
		http.Error(w, "Forbidden", 403)
		return
	}
	var req struct {
		Op   string          `json:"op"`
		Body json.RawMessage `json:"body"`
	}
	b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 7<<20))
	defer clear(b)
	if e != nil || json.Unmarshal(b, &req) != nil {
		http.Error(w, "Invalid request", 400)
		return
	}
	defer clear(req.Body)
	now := time.Now()
	s.last.Store(now.Unix())
	s.pages.update(req.Op, r.Header.Get("X-Vela-Page"), now)
	var res any
	switch req.Op {
	case "pagehide":
		res = true
	case "health":
		res = map[string]string{"version": version}
	case "quit":
		select {
		case s.quit <- struct{}{}:
		default:
		}
		res = true
	case "theme":
		res, e = s.theme(req.Body)
	case "connect":
		res, e = s.connect(req.Body)
		s.discardInactivePassword()
	case "disconnect":
		res, e = s.engine.Call(req.Op, req.Body)
		s.discardInactivePassword()
	case "passwordStatus", "forgetPassword", "commitPassword":
		res, e = s.passwordAction(req.Op, req.Body)
	case "load", "save":
		res, e = s.profiles(req.Op, req.Body)
	default:
		res, e = s.engine.Call(req.Op, req.Body)
	}
	h.Set("Content-Type", "application/json; charset=utf-8")
	enc := json.NewEncoder(w)
	if e != nil {
		message := map[string]any{"error": e.Error()}
		var move *moveError
		if errors.As(e, &move) {
			message["errorKind"] = move.Kind
		}
		enc.Encode(message)
	} else {
		enc.Encode(map[string]any{"result": res})
	}
}
func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	action, valid := launchCommand(args)
	if !valid {
		return launchError
	}
	ctrl, code, err := instanceControl(action)
	if err != nil {
		if action == openInstance {
			showError(err.Error())
		}
		return launchError
	}
	if ctrl == nil {
		return code
	}
	defer ctrl.close()
	if err := servePrimary(ctrl); err != nil {
		showError(err.Error())
		return launchError
	}
	return launchOK
}

func servePrimary(ctrl instance) error {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer l.Close()
	key := make([]byte, 32)
	if _, err = rand.Read(key); err != nil {
		return err
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	s := &server{vault: systemVault(), host: l.Addr().String(), token: hex.EncodeToString(key), store: filepath.Join(dir, "Vela", "servers.json"), quit: make(chan struct{}, 1)}
	s.last.Store(time.Now().Unix())
	h := &http.Server{Handler: s, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 45 * time.Second, WriteTimeout: 12 * time.Minute, IdleTimeout: 55 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0)}
	go func() {
		h.Serve(l)
		select {
		case s.quit <- struct{}{}:
		default:
		}
	}()
	defer func() {
		// Stop accepting RPCs and release SSH channels. Drain pending local
		// responses (including a requested quit) without a fixed sleep.
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = l.Close()
		s.engine.Shutdown()
		_ = h.Shutdown(ctx)
		s.mu.Lock()
		s.clearPending()
		s.mu.Unlock()
		_ = h.Close()
	}()
	launchURL := "http://" + s.host + "/#" + s.token
	if err := openUI(launchURL); err != nil {
		return err
	}
	lastLaunch := time.Now()
	go ctrl.serve(func(action byte) int {
		switch action {
		case openInstance:
			if focusUI(workspaceTitle(s.host)) || time.Since(lastLaunch) < 2*time.Second {
				return launchOK
			}
			if err := openUI(launchURL); err != nil {
				return launchError
			}
			lastLaunch = time.Now()
			s.pages.reopening()
			s.last.Store(lastLaunch.Unix())
			return launchOK
		case stopForUpdate:
			if !approveUpdate() {
				return launchDeclined
			}
			select {
			case s.quit <- struct{}{}:
			default:
			}
			return launchOK
		default:
			return launchError
		}
	})
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-s.quit:
			return nil
		case now := <-tick.C:
			if now.Unix()-s.last.Load() > 190 || s.pages.gone(now) {
				return nil
			}
		}
	}
}
