package main

import (
	"errors"
	"io"
	"os"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/pkg/sftp"
)

// A metadata guard for the regular file opened on each bounded copy request.
// The publishing rename can check the staged size without a source timestamp.
type copySnapshot struct {
	Dir         bool
	Link        bool
	Size, Mtime *int64
}

func (s *copySnapshot) matches(fi os.FileInfo) bool {
	return s != nil && s.Dir == fi.IsDir() &&
		(fi.IsDir() || fi.Mode().IsRegular()) &&
		(s.Size == nil || *s.Size == fi.Size()) &&
		(s.Mtime == nil || *s.Mtime == fi.ModTime().Unix())
}

func cleanSFTPPath(name string) bool {
	return validRemote(name) && utf8.ValidString(name) && path.Clean(name) == name &&
		strings.IndexFunc(name, unicode.IsControl) < 0
}

// SFTP v3 lacks openat/O_NOFOLLOW. Resolve aliases before accessing data,
// lstat the leaf, and recheck each file handle rather than following a link
// discovered during recursive traversal.
func plainEntry(f *sftp.Client, name string) (os.FileInfo, error) {
	if !cleanSFTPPath(name) {
		return nil, errors.New("文件路径无效")
	}
	real, err := f.RealPath(name)
	if err != nil {
		return nil, err
	}
	if real != name {
		return nil, errors.New("路径包含别名或链接，请打开真实目录")
	}
	fi, err := f.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !fi.IsDir() && !fi.Mode().IsRegular() {
		return nil, errors.New("不支持符号链接或特殊文件")
	}
	return fi, nil
}

// Some SFTP implementations return a lexical REALPATH. Walk the ancestors
// once at the start and once before committing to detect intermediate links
// on those servers too. The per-block path still uses REALPATH and LSTAT.
func plainBranch(f *sftp.Client, name string) error {
	return checkAncestors(name, f.Lstat)
}

func checkAncestors(name string, lstat func(string) (os.FileInfo, error)) error {
	// Check top down, before issuing any request through an intermediate link.
	if !cleanSFTPPath(name) {
		return errors.New("路径无效")
	}
	for i := 1; i < len(name); i++ {
		if name[i] != '/' {
			continue
		}
		st, err := lstat(name[:i])
		if err != nil {
			return err
		}
		if !st.IsDir() {
			return errors.New("路径包含别名或链接，请打开真实目录")
		}
	}
	return nil
}

func checkRemotePair(f *sftp.Client, a sshArgs) (resultMap, error) {
	if a.Replace || !cleanSFTPPath(a.To) || a.To == a.Path || strings.HasPrefix(a.To, a.Path+"/") {
		return nil, errors.New("目标路径无效，不能粘贴到自身或子目录")
	}
	src, err := plainEntry(f, a.Path)
	if err != nil {
		return nil, err
	}
	if (a.Commit || a.Expected != nil) && !a.Expected.matches(src) {
		return nil, &moveError{"changed"}
	}
	if a.Commit || a.Expected == nil {
		if err := plainBranch(f, a.Path); err != nil {
			return nil, err
		}
		if err := plainBranch(f, path.Dir(a.To)); err != nil {
			return nil, err
		}
	}
	destination, err := plainEntry(f, path.Dir(a.To))
	if err != nil {
		return nil, err
	}
	if !destination.IsDir() {
		return nil, errors.New("目标目录无效")
	}
	if _, err = f.Lstat(a.To); err == nil {
		return nil, &moveError{"exists"}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	if a.Commit {
		// Only v3 RENAME (no replace). Never emulate cross-volume moves
		// by deleting the source, and never use posix-rename's overwrite.
		if err = renameNoReplace(f, a.Path, a.To, src); err != nil {
			return nil, err
		}
		return resultMap{"ok": true}, nil
	}
	return remoteInfo(src), nil
}

// Transfer a bounded chunk directly between SFTP handles without moving the
// file contents through browser memory or JSON. Only a staging path is
// writable. The first chunk exclusively creates it, all later chunks append
// at a verified offset. Drop potentially unsafe permission bits on copies.
func copyRemoteBlock(f *sftp.Client, a sshArgs) (resultMap, error) {
	s := a.Expected
	if s == nil || s.Dir || s.Size == nil || s.Mtime == nil ||
		*s.Size < a.Offset || a.Length < 0 || a.Length > blockMax ||
		int64(a.Length) > *s.Size-a.Offset || (a.Length == 0 && *s.Size != 0) ||
		!cleanSFTPPath(a.To) || a.Path == a.To || !strings.Contains(a.To, "/.vela-copy-") {
		return nil, errors.New("无效的复制分块")
	}
	changed := errors.New("源文件已改变，请刷新后重试")
	src, err := plainEntry(f, a.Path)
	if err != nil {
		return nil, err
	}
	if !s.matches(src) {
		return nil, changed
	}
	data := make([]byte, a.Length)
	in, err := f.Open(a.Path)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	if st, err := in.Stat(); err != nil || !s.matches(st) {
		return nil, changed
	}
	if len(data) > 0 {
		if n, err := in.ReadAt(data, a.Offset); err != nil && err != io.EOF {
			return nil, err
		} else if n != len(data) {
			return nil, io.ErrUnexpectedEOF
		}
	}
	if st, err := in.Stat(); err != nil || !s.matches(st) {
		return nil, changed
	}
	flags := os.O_WRONLY
	if a.Offset == 0 {
		parent, err := plainEntry(f, path.Dir(a.To))
		if err != nil {
			return nil, err
		}
		if !parent.IsDir() {
			return nil, errors.New("临时目录无效")
		}
		flags |= os.O_CREATE | os.O_EXCL
	} else {
		dst, err := plainEntry(f, a.To)
		if err != nil {
			return nil, err
		}
		if !dst.Mode().IsRegular() || dst.Size() != a.Offset {
			return nil, errors.New("临时文件已改变")
		}
	}
	out, err := f.OpenFile(a.To, flags)
	if err != nil {
		return nil, err
	}
	err = func() error {
		if a.Offset == 0 {
			if err := out.Chmod(0600 | (src.Mode().Perm() & 0100)); err != nil {
				return err
			}
		}
		if st, err := out.Stat(); err != nil || !st.Mode().IsRegular() || st.Size() != a.Offset {
			return errors.New("临时文件已改变")
		}
		if len(data) > 0 {
			if n, err := out.WriteAt(data, a.Offset); err != nil {
				return err
			} else if n != len(data) {
				return io.ErrShortWrite
			}
		}
		if st, err := out.Stat(); err != nil || st.Size() != a.Offset+int64(a.Length) {
			return errors.New("临时文件写入不完整")
		}
		return nil
	}()
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		if a.Offset == 0 {
			_ = f.Remove(a.To)
		}
		return nil, err
	}
	return resultMap{"size": a.Offset + int64(a.Length)}, nil
}
