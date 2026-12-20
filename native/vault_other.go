//go:build !windows

package main

// Never substitute local files for a missing operating system credential store.
func systemVault() passwordVault { return nil }
