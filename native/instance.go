package main

import (
	"net"
	"sync"
	"time"
)

const (
	launchOK            = 0
	launchError         = 2
	launchDeclined      = 3
	openInstance   byte = 1
	stopForUpdate  byte = 2
)

// Neither the protocol handler nor this executable accepts a host, URL,
// script or project as a launch argument. The installer is the sole caller
// of the dedicated local update command.
func launchCommand(args []string) (byte, bool) {
	if len(args) == 0 || len(args) == 1 && args[0] == "--open" {
		return openInstance, true
	}
	if len(args) == 1 && args[0] == "--shutdown-for-update" {
		return stopForUpdate, true
	}
	return 0, false
}

type instance interface {
	serve(func(byte) int)
	close()
}

func workspaceTitle(host string) string {
	_, port, err := net.SplitHostPort(host)
	title := "Vela · 远程工作台"
	if err == nil {
		title += " · " + port
	}
	return title
}

// Explicit page departure starts a short grace period, independent of the
// heartbeat. Navigation/reload or a second tab cancels that grace immediately.
type pageTracker struct {
	mu         sync.Mutex
	open       map[string]time.Time
	lastClosed time.Time
}

func (p *pageTracker) update(op, id string, now time.Time) {
	if len(id) < 8 || len(id) > 80 {
		return
	}
	if op != "health" && op != "load" && op != "pagehide" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if op == "pagehide" {
		if _, ok := p.open[id]; !ok {
			return
		}
		delete(p.open, id)
		if len(p.open) == 0 {
			p.lastClosed = now
		}
		return
	}
	if p.open == nil {
		p.open = make(map[string]time.Time)
	}
	if _, ok := p.open[id]; !ok && len(p.open) >= 64 {
		return
	}
	p.open[id] = now
	p.lastClosed = time.Time{}
}
func (p *pageTracker) reopening() {
	p.mu.Lock()
	p.lastClosed = time.Time{}
	p.mu.Unlock()
}
func (p *pageTracker) gone(now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for id, t := range p.open {
		if now.Sub(t) > 190*time.Second {
			delete(p.open, id)
		}
	}
	return len(p.open) == 0 && !p.lastClosed.IsZero() && now.Sub(p.lastClosed) >= 12*time.Second
}
