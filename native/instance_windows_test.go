package main

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// Uses this test binary's own image path. No Vela installation, browser,
// saved server, account or active user application is involved.
func TestLocalInstanceChannel(t *testing.T) {
	const childFlag = "VELA_TEST_IPC_CHILD"
	if os.Getenv(childFlag) == "1" {
		primary, _, err := instanceControl(openInstance)
		if err != nil || primary == nil {
			t.Fatalf("cannot become test owner: %v", err)
		}
		defer primary.close()
		quit := make(chan struct{}, 1)
		go func() {
			declined := false
			primary.serve(func(action byte) int {
				if action == stopForUpdate {
					if !declined {
						declined = true
						return launchDeclined
					}
					quit <- struct{}{}
				}
				return launchOK
			})
		}()
		fmt.Println("READY")
		select {
		case <-quit:
		case <-time.After(20 * time.Second):
			t.Fatal("IPC child timed out")
		}
		return
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "-test.run=^TestLocalInstanceChannel$")
	cmd.Env = append(os.Environ(), childFlag+"=1")
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	reaped := false
	defer func() {
		if !reaped {
			cancel()
			_ = cmd.Wait()
		}
	}()
	r := bufio.NewScanner(out)
	if !r.Scan() || r.Text() != "READY" {
		t.Fatal("child failed to start")
	}
	for _, step := range []struct {
		action byte
		code   int
	}{
		{openInstance, launchOK}, {openInstance, launchOK},
		{stopForUpdate, launchDeclined}, {openInstance, launchOK},
		{stopForUpdate, launchOK},
	} {
		secondary, rc, err := instanceControl(step.action)
		if secondary != nil {
			secondary.close()
			t.Fatal("duplicate owner")
		}
		if err != nil || rc != step.code {
			t.Fatalf("IPC %d returned %d: %v", step.action, rc, err)
		}
	}
	err = cmd.Wait()
	reaped = true
	if err != nil {
		t.Fatal(err)
	}
	if _, rc, err := instanceControl(stopForUpdate); rc != launchOK || err != nil {
		t.Fatal("missing owner should be a no-op")
	}
}

func TestWindowsInstanceScope(t *testing.T) {
	id, err := processIdentity(windows.CurrentProcess(), windows.GetCurrentProcessId())
	if err != nil {
		t.Fatal(err)
	}
	key := windows.UTF16PtrToString(id.name())
	for _, other := range []instanceID{
		{sid: id.sid + "x", image: id.image, desktop: id.desktop},
		{sid: id.sid, image: id.image + ".old", desktop: id.desktop},
		{sid: id.sid, image: id.image, desktop: id.desktop + 1},
	} {
		if key == windows.UTF16PtrToString(other.name()) {
			t.Error("cross-identity collision")
		}
	}
}
