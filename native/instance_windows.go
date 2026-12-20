package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The control pipe exchanges one action byte and one status byte. No local
// browser URL, HTTP token, SSH session, credentials or paths cross this pipe.
type instanceID struct {
	sid     string
	image   string
	desktop uint32
}

func processIdentity(h windows.Handle, pid uint32) (instanceID, error) {
	var id instanceID
	var tok windows.Token
	if err := windows.OpenProcessToken(h, windows.TOKEN_QUERY, &tok); err != nil {
		return id, err
	}
	defer tok.Close()
	u, err := tok.GetTokenUser()
	if err != nil {
		return id, err
	}
	id.sid = u.User.Sid.String()
	if id.sid == "" {
		return id, errors.New("无法验证当前登录用户")
	}
	if err = windows.ProcessIdToSessionId(pid, &id.desktop); err != nil {
		return id, err
	}
	name := make([]uint16, 32768)
	n := uint32(len(name))
	if err = windows.QueryFullProcessImageName(h, 0, &name[0], &n); err != nil {
		return id, err
	}
	id.image = strings.ToLower(filepath.Clean(windows.UTF16ToString(name[:n])))
	return id, nil
}

func (id instanceID) name() *uint16 {
	sum := sha256.Sum256([]byte(fmt.Sprintf("Vela/1/%s/%d/%s", id.sid, id.desktop, id.image)))
	name, _ := windows.UTF16PtrFromString(`\\.\pipe\Vela.Workspace.` + hex.EncodeToString(sum[:]))
	return name
}

func (id instanceID) peer(h windows.Handle, server bool) (windows.Handle, uint32, error) {
	var pid uint32
	getPID := windows.GetNamedPipeClientProcessId
	if server {
		getPID = windows.GetNamedPipeServerProcessId
	}
	if err := getPID(h, &pid); err != nil {
		return 0, 0, err
	}
	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return 0, 0, err
	}
	actual, err := processIdentity(process, pid)
	if err != nil || id != actual {
		windows.CloseHandle(process)
		return 0, 0, errors.New("正在运行的实例不属于本次登录或当前安装目录")
	}
	return process, pid, nil
}

type winInstance struct {
	id     instanceID
	pipe   windows.Handle
	closed atomic.Bool
}

func instanceControl(action byte) (instance, int, error) {
	id, err := processIdentity(windows.CurrentProcess(), windows.GetCurrentProcessId())
	if err != nil {
		return nil, launchError, err
	}
	name := id.name()
	if action == openInstance {
		acl, err := windows.SecurityDescriptorFromString("D:P(A;;GA;;;" + id.sid + ")")
		if err != nil {
			return nil, launchError, err
		}
		sa := &windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: acl}
		h, err := windows.CreateNamedPipe(name, windows.PIPE_ACCESS_DUPLEX|windows.FILE_FLAG_FIRST_PIPE_INSTANCE, windows.PIPE_TYPE_BYTE|windows.PIPE_WAIT|windows.PIPE_REJECT_REMOTE_CLIENTS, 1, 64, 64, 1000, sa)
		runtime.KeepAlive(acl)
		if err == nil {
			return &winInstance{pipe: h, id: id}, launchOK, nil
		}
		if err != windows.ERROR_ACCESS_DENIED && err != windows.ERROR_PIPE_BUSY {
			return nil, launchError, err
		}
	}
	// The updater never creates a listener, nor does it enumerate or kill
	// processes. Connections from another user or installation fail closed.
	deadline := time.Now().Add(5 * time.Second)
	for {
		h, err := windows.CreateFile(name, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, windows.SECURITY_SQOS_PRESENT|windows.SECURITY_IDENTIFICATION, 0)
		if err == nil {
			defer windows.CloseHandle(h)
			rc, err := id.request(h, action)
			return nil, rc, err
		}
		if err == windows.ERROR_FILE_NOT_FOUND && action == stopForUpdate {
			return nil, launchOK, nil
		}
		if err != windows.ERROR_PIPE_BUSY || time.Now().After(deadline) {
			return nil, launchError, err
		}
		time.Sleep(70 * time.Millisecond)
	}
}

func (id instanceID) request(h windows.Handle, action byte) (int, error) {
	peer, pid, err := id.peer(h, true)
	if err != nil {
		return launchError, err
	}
	defer windows.CloseHandle(peer)
	allowForeground.Call(uintptr(pid))
	var n uint32
	if err = windows.WriteFile(h, []byte{action}, &n, nil); err != nil || n != 1 {
		return launchError, errors.New("无法发送窗口请求")
	}
	var b [1]byte
	err = windows.ReadFile(h, b[:], &n, nil)
	if action == stopForUpdate {
		if err == nil && n == 1 && b[0] == launchDeclined {
			return launchDeclined, nil
		}
		// The primary can finish teardown before the OS delivers its ACK.
		// Require the exact verified process to have exited in either case.
		result, waitErr := windows.WaitForSingleObject(peer, 10000)
		if waitErr == nil && result == windows.WAIT_OBJECT_0 {
			return launchOK, nil
		}
		return launchError, errors.New("旧版本尚未关闭")
	}
	if err != nil || n != 1 || b[0] != launchOK {
		return launchError, errors.New("无法唤起工作台窗口")
	}
	return launchOK, nil
}

func (c *winInstance) serve(handle func(byte) int) {
	for !c.closed.Load() {
		err := windows.ConnectNamedPipe(c.pipe, nil)
		if c.closed.Load() {
			return
		}
		if err == nil || err == windows.ERROR_PIPE_CONNECTED {
			c.receive(handle)
		} else if err != windows.ERROR_NO_DATA {
			time.Sleep(80 * time.Millisecond)
		}
		_ = windows.DisconnectNamedPipe(c.pipe)
	}
}

func (c *winInstance) receive(handle func(byte) int) {
	peer, _, err := c.id.peer(c.pipe, false)
	if err != nil {
		return
	}
	defer windows.CloseHandle(peer)
	var b [1]byte
	var n uint32
	if err = windows.ReadFile(c.pipe, b[:], &n, nil); err != nil || n != 1 {
		return
	}
	if b[0] != openInstance && b[0] != stopForUpdate {
		return
	}
	rc := handle(b[0])
	if windows.WriteFile(c.pipe, []byte{byte(rc)}, &n, nil) == nil {
		_ = windows.FlushFileBuffers(c.pipe)
	}
}

func (c *winInstance) close() {
	if !c.closed.Swap(true) {
		_ = windows.CancelIoEx(c.pipe, nil)
		_ = windows.DisconnectNamedPipe(c.pipe)
		_ = windows.CloseHandle(c.pipe)
	}
}

var (
	user32          = windows.NewLazySystemDLL("user32.dll")
	allowForeground = user32.NewProc("AllowSetForegroundWindow")
	getCaption      = user32.NewProc("GetWindowTextW")
	isMinimized     = user32.NewProc("IsIconic")
	showAsync       = user32.NewProc("ShowWindowAsync")
	setForeground   = user32.NewProc("SetForegroundWindow")
	enumerateWindow = windows.NewCallback(findWorkspace)
)

type windowQuery struct {
	title string
	found windows.HWND
}

func findWorkspace(hwnd windows.HWND, q *windowQuery) uintptr {
	if !windows.IsWindowVisible(hwnd) {
		return 1
	}
	var buf [384]uint16
	size, _, _ := getCaption.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if size == 0 {
		return 1
	}
	text := windows.UTF16ToString(buf[:size])
	if text != q.title && !strings.HasPrefix(text, q.title+" - ") && !strings.HasPrefix(text, q.title+" — ") {
		return 1
	}
	var pid uint32
	if _, err := windows.GetWindowThreadProcessId(hwnd, &pid); err != nil {
		return 1
	}
	p, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return 1
	}
	defer windows.CloseHandle(p)
	who, err := processIdentity(p, pid)
	if err != nil {
		return 1
	}
	switch filepath.Base(who.image) {
	case "msedge.exe", "chrome.exe", "firefox.exe", "brave.exe":
		q.found = hwnd
		return 0
	}
	return 1
}

func focusUI(title string) bool {
	q := &windowQuery{title: title}
	_ = windows.EnumWindows(enumerateWindow, unsafe.Pointer(q))
	if q.found == 0 {
		return false
	}
	h := uintptr(q.found)
	if v, _, _ := isMinimized.Call(h); v != 0 {
		showAsync.Call(h, windows.SW_RESTORE)
	}
	setForeground.Call(h)
	return true
}

func approveUpdate() bool {
	msg, _ := windows.UTF16PtrFromString("要退出当前 Vela 以继续安装或卸载吗？\n\n请先保存未提交的编辑，等待上传下载结束。交互终端与 SSH 连接会关闭。\n\n选择“否”可返回工作台。")
	title, _ := windows.UTF16PtrFromString("Vela · 退出工作台")
	answer, err := windows.MessageBox(0, msg, title, windows.MB_YESNO|windows.MB_DEFBUTTON2|windows.MB_ICONWARNING|windows.MB_SETFOREGROUND)
	return err == nil && answer == 6 // IDYES
}
