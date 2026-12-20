package main

import (
	"golang.org/x/sys/windows"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
)

func openUI(url string) error {
	// Use only installed Edge in a system folder. No command shell, scripts or remote UI.
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles"} {
		base := os.Getenv(env)
		if !filepath.IsAbs(base) {
			continue
		}
		path := filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe")
		if _, e := os.Stat(path); e == nil {
			cmd := exec.Command(path, "--app="+url, "--window-size=1380,900")
			if e = cmd.Start(); e == nil {
				_ = cmd.Process.Release()
				return nil
			}
		}
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if e := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); e == nil || e == syscall.Errno(1) {
		defer windows.CoUninitialize()
	}
	u, _ := windows.UTF16PtrFromString(url)
	return windows.ShellExecute(0, nil, u, nil, nil, windows.SW_SHOWNORMAL)
}
func showError(err string) {
	text, _ := windows.UTF16PtrFromString("Vela 无法打开工作台。请检查浏览器或本机网络权限。\n" + err)
	title, _ := windows.UTF16PtrFromString("Vela")
	windows.MessageBox(0, text, title, windows.MB_ICONERROR)
}
