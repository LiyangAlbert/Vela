package main

import (
	"bytes"
	"runtime"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	winCredGeneric = 1 // CRED_TYPE_GENERIC
	winCredLocal   = 2 // CRED_PERSIST_LOCAL_MACHINE for the current user
	winCredMaxBlob = 5 * 512
)

// CREDENTIALW from wincred.h. Pointer fields use native alignment.
type winCredential struct {
	flags, kind    uint32
	target         *uint16
	comment        *uint16
	lastWritten    windows.Filetime
	blobSize       uint32
	blob           *byte
	persist, count uint32
	attributes     uintptr
	alias, user    *uint16
}

var (
	winCredDLL    = windows.NewLazySystemDLL("advapi32.dll")
	winCredRead   = winCredDLL.NewProc("CredReadW")
	winCredWrite  = winCredDLL.NewProc("CredWriteW")
	winCredDelete = winCredDLL.NewProc("CredDeleteW")
	winCredFree   = winCredDLL.NewProc("CredFree")
)

type windowsVault struct{}

func systemVault() passwordVault {
	for _, proc := range []*windows.LazyProc{winCredRead, winCredWrite, winCredDelete, winCredFree} {
		if proc.Find() != nil {
			return nil
		}
	}
	return windowsVault{}
}

// Accept only the native app's hashed identity. WinCred target names are
// case insensitive, so reject alternate spellings as well as foreign targets.
func winCredTarget(target string) (*uint16, error) {
	digest, ok := strings.CutPrefix(target, "Vela/SSH/v1/")
	if !ok || len(digest) != 64 || strings.Trim(digest, "0123456789abcdef") != "" {
		return nil, errVaultUnavailable
	}
	return windows.UTF16PtrFromString(target)
}

func (windowsVault) Read(target string) ([]byte, error) {
	name, err := winCredTarget(target)
	if err != nil {
		return nil, err
	}
	var c *winCredential
	ok, _, code := winCredRead.Call(uintptr(unsafe.Pointer(name)), winCredGeneric, 0, uintptr(unsafe.Pointer(&c)))
	if ok == 0 {
		if code == windows.ERROR_NOT_FOUND {
			return nil, errNoPassword
		}
		return nil, errVaultUnavailable
	}
	if c == nil {
		return nil, errVaultUnavailable
	}
	defer winCredFree.Call(uintptr(unsafe.Pointer(c)))
	if c.blob == nil || c.blobSize == 0 || c.blobSize > winCredMaxBlob {
		return nil, errVaultUnavailable
	}
	// CredRead returns a single writable allocation. Wipe the OS-owned
	// password before releasing that allocation. The caller owns the copy.
	raw := unsafe.Slice(c.blob, c.blobSize)
	defer clear(raw)
	if c.kind != winCredGeneric || c.persist != winCredLocal || c.target == nil ||
		windows.UTF16PtrToString(c.target) != target {
		return nil, errVaultUnavailable
	}
	return bytes.Clone(raw), nil
}

func (windowsVault) Write(target string, secret []byte) error {
	name, err := winCredTarget(target)
	if err != nil || len(secret) == 0 || len(secret) > winCredMaxBlob {
		return errVaultUnavailable
	}
	label, _ := windows.UTF16PtrFromString("Vela SSH")
	// Generic blobs are application-defined bytes. Do not transcode, trim
	// or NUL-terminate an SSH password. No profile metadata goes in the label.
	c := winCredential{
		kind: winCredGeneric, target: name, persist: winCredLocal, user: label,
		blob: &secret[0], blobSize: uint32(len(secret)),
	}
	ok, _, _ := winCredWrite.Call(uintptr(unsafe.Pointer(&c)), 0)
	runtime.KeepAlive(c)
	if ok == 0 {
		return errVaultUnavailable
	}
	return nil
}

func (windowsVault) Delete(target string) error {
	name, err := winCredTarget(target)
	if err != nil {
		return err
	}
	ok, _, code := winCredDelete.Call(uintptr(unsafe.Pointer(name)), winCredGeneric, 0)
	if ok == 0 && code != windows.ERROR_NOT_FOUND {
		return errVaultUnavailable
	}
	return nil
}
