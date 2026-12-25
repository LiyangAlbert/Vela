package main

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	treeBatchMax     = 8
	treeDirEntries   = 3000
	treeBatchEntries = 6000
)

// Cache only for one read-only batch. A rename or link substitution between
// requests must not inherit the result of a previous directory check.
func sharedAncestorStats(stat func(string) (os.FileInfo, error)) func(string) (os.FileInfo, error) {
	var mu sync.Mutex
	seen := make(map[string]func() (os.FileInfo, error))
	return func(name string) (os.FileInfo, error) {
		mu.Lock()
		read := seen[name]
		if read == nil {
			read = sync.OnceValues(func() (os.FileInfo, error) { return stat(name) })
			seen[name] = read
		}
		mu.Unlock()
		return read()
	}
}

type treeListing struct {
	files     []os.FileInfo
	truncated bool
	err       error
}

func (r *remoteClient) treeDirectory(ctx context.Context, name string, stat func(string) (os.FileInfo, error)) treeListing {
	select {
	case r.treeSlots <- struct{}{}:
		defer func() { <-r.treeSlots }()
	case <-r.done:
		return treeListing{err: staleSession}
	case <-ctx.Done():
		return treeListing{err: ctx.Err()}
	}
	// Strict top-down LSTAT on the branch, then a separate REALPATH and LSTAT
	// on each leaf. Only ordinary directories may be opened.
	if err := checkAncestors(name, stat); err != nil {
		return treeListing{err: err}
	}
	fi, err := plainEntry(r.files, name)
	if err != nil {
		return treeListing{err: err}
	}
	if !fi.IsDir() {
		return treeListing{err: errors.New("文件类型已改变，请刷新目录")}
	}
	files, err := r.files.ReadDirContext(ctx, name)
	if err != nil {
		return treeListing{err: err}
	}
	if len(files) > treeDirEntries {
		// Drop references to excess metadata before waiting for slower siblings.
		return treeListing{files: append([]os.FileInfo(nil), files[:treeDirEntries]...), truncated: true}
	}
	return treeListing{files: files}
}

func treeResults(paths []string, listings []treeListing) resultMap {
	remaining := treeBatchEntries
	results := make([]resultMap, len(paths))
	// Budget in request order so racing responses cannot change which subtree
	// receives the final available entries.
	for i, dir := range listings {
		if dir.err != nil {
			message := dir.err.Error()
			switch {
			case errors.Is(dir.err, context.DeadlineExceeded):
				message = "读取文件树超时，请重试此目录"
			case errors.Is(dir.err, os.ErrPermission):
				message = "没有访问该目录的权限"
			case errors.Is(dir.err, os.ErrNotExist):
				message = "目录已移动或不存在，请刷新"
			}
			results[i] = resultMap{"path": paths[i], "error": message}
			continue
		}
		limit := min(remaining, len(dir.files))
		entries := make([]resultMap, limit)
		for j, fi := range dir.files[:limit] {
			entries[j] = remoteInfo(fi)
		}
		remaining -= limit
		results[i] = resultMap{"path": paths[i], "entries": entries, "truncated": dir.truncated || limit < len(dir.files)}
	}
	return resultMap{"results": results}
}

func (r *remoteClient) treeList(paths []string) (resultMap, error) {
	if len(paths) == 0 || len(paths) > treeBatchMax {
		return nil, errors.New("一次可读取 1 至 8 个目录")
	}
	seen := make(map[string]bool, len(paths))
	for _, name := range paths {
		if !cleanSFTPPath(name) || strings.ContainsRune(name, '\ufffd') || seen[name] {
			return nil, errors.New("目录路径无效或重复")
		}
		seen[name] = true
	}
	// ReadDirContext can release slow enumeration first. REALPATH, LSTAT and
	// CLOSE are synchronous in the SFTP library, so retain the same final
	// watchdog as a normal list request if the connection stops responding.
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	guard := time.AfterFunc(180*time.Second, r.close)
	defer guard.Stop()
	stat := sharedAncestorStats(r.files.Lstat)
	listings := make([]treeListing, len(paths))
	var wg sync.WaitGroup
	for i, name := range paths {
		wg.Go(func() { listings[i] = r.treeDirectory(ctx, name, stat) })
	}
	wg.Wait()
	select {
	case <-r.done:
		return nil, staleSession
	default:
		return treeResults(paths, listings), nil
	}
}
