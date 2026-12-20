package main

import "fmt"

// Test builds print a local, ephemeral launch URL to the developer's terminal.
func openUI(url string) error { fmt.Println(url); return nil }
func showError(s string)      { fmt.Println(s) }

// Linux is used for isolated integration tests. Each run owns its listener.
type localInstance struct{}

func (localInstance) serve(func(byte) int) {}
func (localInstance) close()               {}
func instanceControl(action byte) (instance, int, error) {
	if action == stopForUpdate {
		return nil, launchOK, nil
	}
	return localInstance{}, launchOK, nil
}
func focusUI(string) bool { return false }
func approveUpdate() bool { return false }
