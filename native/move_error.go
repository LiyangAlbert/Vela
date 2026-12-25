package main

import (
	"errors"
	"os"
	"path"

	"github.com/pkg/sftp"
)

// Never send raw server error text or private paths in the short UI message.
type moveError struct{ Kind string }

func (e *moveError) Error() string {
	switch e.Kind {
	case "cross-device":
		return "源目录和目标目录位于不同文件系统，服务器不支持直接移动。"
	case "mount":
		return "源目录与上级目录位于不同文件系统，可能是挂载点。请勿直接移动挂载点。"
	case "permission":
		return "服务器拒绝操作，请检查源目录和目标目录的写入与访问权限。"
	case "readonly":
		return "源目录或目标目录所在的文件系统为只读。"
	case "exists":
		return "目标已存在，请保留两个文件或跳过。"
	case "missing":
		return "找不到源项目或目标目录，请刷新后检查。"
	case "changed":
		return "源项目已改变，请刷新后重新选择。"
	case "rejected":
		return "服务器拒绝重命名或移动。源项目仍在，目标不存在，请检查目录权限、挂载边界与服务器限制。"
	default:
		return "无法确认操作结果，请刷新源目录与目标目录，确认文件位置后再操作。"
	}
}

// One non-overwriting rename only. A lost response does not imply a failed
// rename. Never repeat the request, switch to PosixRename, or delete anything.
func renameNoReplace(f *sftp.Client, from, to string, before os.FileInfo) error {
	if before == nil {
		before, _ = f.Lstat(from)
	}
	err := f.Rename(from, to)
	if err == nil {
		return nil
	}
	return diagnoseRename(f, from, to, before, err)
}

// Only permit read-only probes when investigating an ambiguous response.
type moveProbe interface {
	Lstat(string) (os.FileInfo, error)
	RealPath(string) (string, error)
	HasExtension(string) (string, bool)
	StatVFS(string) (*sftp.StatVFS, error)
}

func diagnoseRename(f moveProbe, from, to string, before os.FileInfo, cause error) *moveError {
	var status *sftp.StatusError
	if errors.Is(cause, os.ErrPermission) {
		return &moveError{"permission"}
	}
	if !errors.Is(cause, os.ErrNotExist) && !errors.Is(cause, os.ErrExist) &&
		(!errors.As(cause, &status) || status.FxCode() != sftp.ErrSSHFxFailure) {
		return &moveError{"uncertain"}
	}
	if !cleanSFTPPath(from) || !cleanSFTPPath(to) {
		return &moveError{"uncertain"}
	}
	src, srcErr := f.Lstat(from)
	_, dstErr := f.Lstat(to)
	if errors.Is(srcErr, os.ErrNotExist) && errors.Is(dstErr, os.ErrNotExist) {
		return &moveError{"missing"}
	}
	if srcErr != nil || (dstErr != nil && !errors.Is(dstErr, os.ErrNotExist)) {
		return &moveError{"uncertain"}
	}
	if dstErr == nil {
		return &moveError{"exists"}
	}
	if before == nil {
		return &moveError{"uncertain"}
	}
	if before.Mode().Type() != src.Mode().Type() || before.Size() != src.Size() || !before.ModTime().Equal(src.ModTime()) {
		return &moveError{"changed"}
	}
	left, right := path.Dir(from), path.Dir(to)
	for _, parent := range []string{left, right} {
		dir, err := f.Lstat(parent)
		if errors.Is(err, os.ErrNotExist) {
			return &moveError{"missing"}
		}
		if err != nil || !dir.IsDir() {
			return &moveError{"uncertain"}
		}
		// Different textual parent names can resolve to the very same folder.
		if real, err := f.RealPath(parent); err != nil || real != parent {
			return &moveError{"uncertain"}
		}
	}
	if _, ok := f.HasExtension("statvfs@openssh.com"); ok {
		read := func(name string) sftp.StatVFS {
			if st, err := f.StatVFS(name); err == nil && st != nil {
				return *st
			}
			return sftp.StatVFS{}
		}
		a := read(left)
		b := a
		if left != right {
			b = read(right)
		}
		if src.IsDir() && a.Fsid != 0 {
			if real, err := f.RealPath(from); err != nil || real != from {
				return &moveError{"uncertain"}
			}
			if dir := read(from); dir.Fsid != 0 && dir.Fsid != a.Fsid {
				return &moveError{"mount"}
			}
		}
		// SSH_FXE_STATVFS_ST_RDONLY = 1. Zero FSIDs are common placeholders.
		if (a.Flag|b.Flag)&1 != 0 {
			return &moveError{"readonly"}
		}
		if a.Fsid != 0 && b.Fsid != 0 && a.Fsid != b.Fsid {
			return &moveError{"cross-device"}
		}
	}
	return &moveError{"rejected"}
}
