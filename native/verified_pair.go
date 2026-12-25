package main

import (
	"bytes"
	"errors"
	"io"
	"strings"

	"github.com/pkg/sftp"
)

func separatePaths(a sshArgs) bool {
	return cleanSFTPPath(a.Path) && cleanSFTPPath(a.To) &&
		a.Path != "/" && a.To != "/" && a.Path != a.To &&
		!strings.HasPrefix(a.Path, a.To+"/") && !strings.HasPrefix(a.To, a.Path+"/")
}

func completeFile(s *copySnapshot) bool {
	return s != nil && !s.Dir && s.Size != nil && *s.Size >= 0 && s.Mtime != nil
}

// Never copy data through JSON during verification. Each invocation reads
// at most two bounded chunks; the caller pins the returned destination
// snapshot for subsequent blocks and for final cleanup.
func compareRemoteBlock(f *sftp.Client, a sshArgs) (resultMap, error) {
	src, dst := a.Expected, a.Destination
	if !separatePaths(a) || !completeFile(src) || a.Offset < 0 || a.Offset > *src.Size ||
		a.Length < 0 || a.Length > blockMax || int64(a.Length) > *src.Size-a.Offset ||
		(a.Length == 0 && *src.Size != 0) ||
		(dst != nil && (!completeFile(dst) || *dst.Size != *src.Size)) {
		return nil, errors.New("校验分块或文件信息无效")
	}
	for _, name := range []string{a.Path, a.To} {
		if err := plainBranch(f, name); err != nil {
			return nil, err
		}
	}
	fi, err := plainEntry(f, a.Path)
	if err != nil {
		return nil, err
	}
	if !src.matches(fi) {
		return nil, errors.New("校验时源文件已改变")
	}
	target, err := plainEntry(f, a.To)
	if err != nil {
		return nil, err
	}
	if dst == nil {
		mt := target.ModTime().Unix()
		dst = &copySnapshot{Size: src.Size, Mtime: &mt}
	}
	if !dst.matches(target) {
		return nil, errors.New("校验时目标文件已改变或大小不一致")
	}
	left, err := f.Open(a.Path)
	if err != nil {
		return nil, err
	}
	right, err := f.Open(a.To)
	if err != nil {
		_ = left.Close()
		return nil, err
	}
	unchanged := func() bool {
		l, err := left.Stat()
		if err != nil || !src.matches(l) {
			return false
		}
		r, err := right.Stat()
		return err == nil && dst.matches(r)
	}
	compare := func() error {
		if !unchanged() {
			return errors.New("校验前文件已改变")
		}
		first, second := make([]byte, a.Length), make([]byte, a.Length)
		if a.Length != 0 {
			if _, err := io.ReadFull(io.NewSectionReader(left, a.Offset, int64(a.Length)), first); err != nil {
				return err
			}
			if _, err := io.ReadFull(io.NewSectionReader(right, a.Offset, int64(a.Length)), second); err != nil {
				return err
			}
		}
		if !unchanged() || !bytes.Equal(first, second) {
			return errors.New("文件内容不一致或校验期间发生变化")
		}
		return nil
	}
	if err = errors.Join(compare(), left.Close(), right.Close()); err != nil {
		return nil, err
	}
	return resultMap{"size": a.Offset + int64(a.Length), "destination": remoteInfo(target)}, nil
}

// Called only after the web client has verified every file in the manifest.
// Remove exactly one source entry, never the target or a newly added child.
// The bridge holds both paths' locks through the final checks and removal.
func removeVerified(f *sftp.Client, a sshArgs) (resultMap, error) {
	src, dst := a.Expected, a.Destination
	if !separatePaths(a) || src == nil || dst == nil || src.Dir != dst.Dir ||
		(!src.Dir && (!completeFile(src) || !completeFile(dst) || *src.Size != *dst.Size)) {
		return nil, errors.New("原件与副本的校验信息不完整")
	}
	if !src.Dir {
		// The browser rechecks each preceding block after publication.
		// Compare the last block here, under the same locks as the unlink.
		// This also handles zero-length and single-block files.
		a.Offset = max(*src.Size-1, 0) / blockMax * blockMax
		a.Length = int(*src.Size - a.Offset)
		if _, err := compareRemoteBlock(f, a); err != nil {
			return nil, err
		}
	} else {
		for _, name := range []string{a.Path, a.To} {
			if err := plainBranch(f, name); err != nil {
				return nil, err
			}
		}
	}
	to, err := plainEntry(f, a.To)
	if err != nil || !dst.matches(to) {
		return nil, errors.New("副本已变化或无法读取，未移除原件")
	}
	from, err := plainEntry(f, a.Path)
	if err != nil || !src.matches(from) {
		return nil, errors.New("原件已变化或无法读取，停止移除")
	}
	if src.Dir {
		err = f.RemoveDirectory(a.Path)
	} else {
		err = f.Remove(a.Path)
	}
	if err != nil {
		return nil, err
	}
	return resultMap{"ok": true}, nil
}
