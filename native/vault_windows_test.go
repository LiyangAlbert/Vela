package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"strings"
	"testing"
	"unsafe"
)

func TestWinCredentialLayout(t *testing.T) {
	var c winCredential
	size, sizeOffset, ptrOffset, persistOffset := uintptr(80), uintptr(32), uintptr(40), uintptr(48)
	if unsafe.Sizeof(uintptr(0)) == 4 {
		size, sizeOffset, ptrOffset, persistOffset = 52, 24, 28, 32
	}
	if unsafe.Sizeof(c) != size || unsafe.Offsetof(c.blobSize) != sizeOffset ||
		unsafe.Offsetof(c.blob) != ptrOffset || unsafe.Offsetof(c.persist) != persistOffset {
		t.Fatal("unexpected CREDENTIALW alignment")
	}
}

func TestWinCredentialInput(t *testing.T) {
	target := "Vela/SSH/v1/" + strings.Repeat("a", 64)
	if _, err := winCredTarget(target); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{"", "other", target[1:], target + "0", strings.ToUpper(target), target[:len(target)-1] + "X", target[:len(target)-1] + "\x00"} {
		if _, err := winCredTarget(invalid); err == nil {
			t.Fatal("accepted invalid credential target")
		}
	}
	for _, invalid := range [][]byte{nil, make([]byte, winCredMaxBlob+1)} {
		if err := (windowsVault{}).Write(target, invalid); !errors.Is(err, errVaultUnavailable) {
			t.Fatal("accepted invalid credential length")
		}
	}
}

// Opt in on a Windows desktop. Use only a fresh random target and disposable
// test data. Never overwrite or remove an existing credential.
func TestWinCredentialRoundTrip(t *testing.T) {
	if os.Getenv("VELA_TEST_CREDENTIALS") != "1" {
		t.Skip("set VELA_TEST_CREDENTIALS=1 to exercise Windows Credential Manager")
	}
	v := systemVault()
	if v == nil {
		t.Fatal("Windows Credential Manager unavailable")
	}
	var digest [32]byte
	rand.Read(digest[:])
	target := "Vela/SSH/v1/" + hex.EncodeToString(digest[:])
	if _, err := v.Read(target); !errors.Is(err, errNoPassword) {
		t.Fatal("test target is not available")
	}
	t.Cleanup(func() {
		if err := v.Delete(target); err != nil {
			t.Error("could not remove temporary test credential")
		}
	})
	for _, sample := range [][]byte{[]byte("  Vela 测试 🔐  "), bytes.Repeat([]byte("a"), winCredMaxBlob)} {
		if err := v.Write(target, sample); err != nil {
			t.Fatal(err)
		}
		got, err := v.Read(target)
		equal := bytes.Equal(got, sample)
		clear(got)
		if err != nil || !equal {
			t.Fatal("password did not round-trip")
		}
	}
	if err := v.Delete(target); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Read(target); !errors.Is(err, errNoPassword) {
		t.Fatal("credential still available after delete")
	}
}
