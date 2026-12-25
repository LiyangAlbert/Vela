package main

import (
	"crypto/rand"
	_ "embed"
	"errors"
	"io"
	"os"
	"path"
	"strings"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// The command contains only the embedded program. All paths and confirmations
// travel via stdin. A disconnected client cannot resume this deletion.
//
//go:embed delete_tree.py
var deleteTreeScript string
var deleteCommand = "exec python3 -I -S -u -X utf8 -c " + shLiteral(deleteTreeScript)

type deleteEntry struct {
	Name  string `json:"name"`
	Dir   bool   `json:"dir"`
	Link  bool   `json:"link"`
	Size  *int64 `json:"size"`
	Mtime *int64 `json:"mtime"`
}

func checkDeletePath(name, project string) error {
	if !cleanSFTPPath(project) || !cleanSFTPPath(name) || name == "/" || strings.ContainsRune(project, '\ufffd') || strings.ContainsRune(name, '\ufffd') {
		return errors.New("删除路径无效，请刷新目录")
	}
	if name == project || strings.HasPrefix(project, name+"/") {
		return errors.New("不能删除当前项目目录或其上级目录")
	}
	return nil
}

// SFTP v3 does not expose mount IDs. Reject known volume boundaries when
// statvfs is advertised. The Linux worker uses mnt_id even for bind mounts.
func checkDeleteMount(f *sftp.Client, name string) error {
	if _, ok := f.HasExtension("statvfs@openssh.com"); !ok {
		return nil
	}
	left, err := f.StatVFS(path.Dir(name))
	if err != nil {
		return err
	}
	right, err := f.StatVFS(name)
	if err != nil {
		return err
	}
	if left.Fsid != 0 && right.Fsid != 0 && left.Fsid != right.Fsid {
		return errors.New("选中目录位于挂载边界，请分开处理")
	}
	return nil
}

// The browser supplies one postorder entry per call over SFTP. This method
// never expands that selection, including on an unexpected nonempty folder.
func removeChecked(f *sftp.Client, a sshArgs) (resultMap, error) {
	if err := checkDeletePath(a.Path, a.Project); err != nil {
		return nil, err
	}
	s := a.Expected
	if s == nil || s.Size == nil || *s.Size < 0 || s.Mtime == nil || (s.Link && s.Dir) {
		return nil, errors.New("删除前请重新核对文件信息")
	}
	if err := plainBranch(f, a.Path); err != nil {
		return nil, err
	}
	parent := path.Dir(a.Path)
	real, err := f.RealPath(parent)
	if err != nil {
		return nil, err
	}
	if real != parent {
		return nil, errors.New("删除路径包含别名或链接")
	}
	st, err := f.Lstat(a.Path)
	if err != nil {
		return nil, err
	}
	if s.Dir {
		// A parent directory changes size and mtime as its children disappear.
		// RMDIR, never recursive removal, guards against any additional entries.
		if !st.IsDir() {
			return nil, &moveError{"changed"}
		}
		if err := checkDeleteMount(f, a.Path); err != nil {
			return nil, err
		}
		if err = f.RemoveDirectory(a.Path); err != nil {
			if errors.Is(err, os.ErrPermission) {
				return nil, err
			}
			return nil, errors.New("无法删除此目录，请刷新检查新增文件、权限或挂载状态")
		}
	} else {
		if (s.Link && st.Mode()&os.ModeSymlink == 0) || (!s.Link && !st.Mode().IsRegular()) ||
			st.Size() != *s.Size || st.ModTime().Unix() != *s.Mtime {
			return nil, &moveError{"changed"}
		}
		if err = f.Remove(a.Path); err != nil {
			return nil, err
		}
	}
	return resultMap{"ok": true}, nil
}

func validateDeletion(a sshArgs) error {
	if !cleanSFTPPath(a.Path) || len(a.Entries) == 0 || len(a.Entries) > 20000 {
		return errors.New("请选择同一目录中的有效项目")
	}
	names := make(map[string]bool, len(a.Entries))
	for _, e := range a.Entries {
		if e.Name == "" || e.Name == "." || e.Name == ".." || strings.Contains(e.Name, "/") || names[e.Name] ||
			e.Size == nil || *e.Size < 0 || e.Mtime == nil || (e.Dir && e.Link) {
			return errors.New("删除清单无效，请刷新后重新选择")
		}
		if err := checkDeletePath(path.Join(a.Path, e.Name), a.Project); err != nil {
			return err
		}
		names[e.Name] = true
	}
	return nil
}

func (r *remoteClient) deleteOpen(a sshArgs) (resultMap, error) {
	if err := validateDeletion(a); err != nil {
		return nil, err
	}
	guard := time.AfterFunc(180*time.Second, r.close)
	defer guard.Stop()
	if err := plainBranch(r.files, a.Path); err != nil {
		return nil, err
	}
	st, err := plainEntry(r.files, a.Path)
	if err != nil {
		return nil, err
	}
	if !st.IsDir() {
		return nil, errors.New("请打开真实目录")
	}
	w := &fastWorker{id: rand.Text(), deleting: true, next: "commit"}
	if err := r.reserveWorker(w); err != nil {
		return nil, err
	}
	published := false
	defer func() {
		if !published {
			r.releaseCopy(w)
		}
	}()

	// SFTP-only accounts may have no exec or Python. Only the pre-hello
	// absence of a worker allows fallback. A failed proof never does.
	unavailable := func() (resultMap, error) {
		select {
		case <-r.done:
			return nil, staleSession
		default:
		}
		return resultMap{"available": false}, nil
	}
	if err := r.openWorkerStream(w, deleteCommand); err != nil {
		return unavailable()
	}
	marker, secret, err := r.createProof(a.Path)
	if err != nil {
		return nil, errors.New("无法验证删除目录，请检查父目录的写入权限")
	}
	reply, err := w.exchange(resultMap{"dir": a.Path, "marker": marker, "entries": a.Entries})
	if !r.removeProof(marker, secret) {
		return nil, errors.New("无法清理目录验证文件，已停止删除")
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrClosedPipe) {
		// Distinguish a missing/restricted interpreter from a failed proof,
		// a crashed worker or a dropped SSH channel.
		select {
		case waitErr := <-w.exited:
			var status *ssh.ExitError
			if errors.As(waitErr, &status) && (status.ExitStatus() == 126 || status.ExitStatus() == 127) {
				return unavailable()
			}
		case <-time.After(2 * time.Second):
		}
	}
	if err == nil && reply["phase"] == "unavailable" {
		return unavailable()
	}
	if err != nil {
		return nil, errors.New("未收到服务器删除检查响应")
	}
	if err = backgroundFailure(reply); err != nil {
		return nil, err
	}
	if reply["phase"] != "hello" || reply["proof"] != secret {
		return nil, errors.New("无法确认 SSH 和 SFTP 的目录一致，已停止删除")
	}

	reply, err = w.exchange(resultMap{"action": "scan"})
	if err != nil {
		return nil, errors.New("目录检查中断，未执行删除")
	}
	if err = backgroundFailure(reply); err != nil {
		return nil, err
	}
	if reply["phase"] != "ready" {
		return nil, errors.New("目录检查结果不完整，未执行删除")
	}
	for _, key := range []string{"files", "dirs", "links", "hidden", "bytes"} {
		n, ok := reply[key].(float64)
		if !ok || n < 0 || n >= 1<<53 || n != float64(int64(n)) {
			return nil, errors.New("目录统计无效，未执行删除")
		}
	}
	total := reply["files"].(float64) + reply["dirs"].(float64) + reply["links"].(float64)
	if total < float64(len(a.Entries)) || total > 100000 || reply["hidden"].(float64) > total {
		return nil, errors.New("目录数量无效，未执行删除")
	}
	if err := r.publishWorker(w); err != nil {
		return nil, err
	}
	published = true
	reply["available"], reply["id"] = true, w.id
	return reply, nil
}

func (r *remoteClient) deleteStep(a sshArgs) (resultMap, error) {
	r.fastMu.Lock()
	w := r.copies[a.ID]
	r.fastMu.Unlock()
	if w == nil || !w.deleting {
		return nil, errors.New("删除计划已失效，请重新选择")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if a.Action != "cancel" && a.Action != w.next {
		return nil, errors.New("删除步骤无效，请核对任务状态")
	}
	if w.idle == nil || !w.idle.Stop() {
		return nil, errors.New("删除计划已过期，请重新选择")
	}
	if a.Action == "cancel" {
		r.releaseCopy(w)
		return resultMap{"phase": "cancelled"}, nil
	}
	guard := time.AfterFunc(180*time.Second, r.close)
	defer guard.Stop()
	reply, err := w.exchange(resultMap{"action": a.Action})
	if err != nil {
		r.releaseCopy(w)
		return nil, errors.New("服务器删除响应丢失，请刷新核对剩余文件，勿直接重试")
	}
	phase, _ := reply["phase"].(string)
	switch phase {
	case "error", "done":
		r.releaseCopy(w)
	case "checking", "progress":
		w.next = "next"
		r.watchCopy(w)
	default:
		r.releaseCopy(w)
		return nil, errors.New("服务器删除进度异常，请刷新核对剩余文件")
	}
	return reply, nil
}
