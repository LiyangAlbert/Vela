package main

import (
	"bufio"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// All paths, options and control requests travel on stdin. The shell
// commands are constants built from Vela's embedded, isolated Python helpers.
//
//go:embed server_copy.py
var serverCopyScript string

var fastCommand = "exec python3 -I -S -u -X utf8 -c " + shLiteral(serverCopyScript)

const fastIdle = 10 * time.Minute

type fastWorker struct {
	mu       sync.Mutex
	id       string
	session  *ssh.Session
	exited   <-chan error
	in       io.WriteCloser
	out      *bufio.Reader
	move     bool
	deleting bool
	next     string
	idle     *time.Timer
}

// Exactly one bounded JSON response per request. A closed channel or malformed
// response never causes an action to be retried, especially after publication.
func (w *fastWorker) exchange(request resultMap) (resultMap, error) {
	return w.exchangeBounded(request, 128<<10)
}

func (w *fastWorker) exchangeBounded(request resultMap, limit int) (resultMap, error) {
	enc := json.NewEncoder(w.in)
	enc.SetEscapeHTML(false) // Plain stdin, not an HTML document.
	if err := enc.Encode(request); err != nil {
		return nil, err
	}
	var line []byte
	for {
		chunk, err := w.out.ReadSlice('\n')
		if len(chunk) > limit-len(line) {
			return nil, errors.New("服务器返回的传输信息过长")
		}
		if len(line) == 0 && err == nil {
			line = chunk
			break
		}
		line = append(line, chunk...)
		if err == nil {
			break
		}
		if err != bufio.ErrBufferFull {
			return nil, err
		}
	}
	var status resultMap
	if err := json.Unmarshal(line, &status); err != nil {
		return nil, err
	}
	return status, nil
}

// An unrelated file, directory or link may have taken the marker's place.
// Never recursively clean the parent, and leave any changed entry untouched.
func (r *remoteClient) removeProof(marker, expected string) bool {
	info, err := plainEntry(r.files, marker)
	if err != nil || !info.Mode().IsRegular() || info.Size() != int64(len(expected)) {
		return false
	}
	if expected != "" {
		fd, err := r.files.Open(marker)
		if err != nil {
			return false
		}
		contents, err := io.ReadAll(io.LimitReader(fd, int64(len(expected))+1))
		if closeErr := fd.Close(); err != nil || closeErr != nil || string(contents) != expected {
			return false
		}
	}
	return r.files.Remove(marker) == nil
}

// All calls hold w.mu or own an unpublished worker. Sending EOF first lets
// the helper clean its private staging area on abandoned operations.
func (r *remoteClient) releaseCopy(w *fastWorker) {
	r.fastMu.Lock()
	delete(r.copies, w.id)
	r.fastMu.Unlock()
	if w.idle != nil {
		w.idle.Stop()
		w.idle = nil
	}
	w.close()
}

func (w *fastWorker) close() {
	if w.in != nil {
		_ = w.in.Close()
		w.in = nil
	}
	if w.session != nil {
		_ = w.session.Close()
		w.session = nil
	}
}

func (r *remoteClient) stopCopies() {
	r.fastMu.Lock()
	var workers []*fastWorker
	for _, w := range r.copies {
		if w != nil {
			workers = append(workers, w)
		}
	}
	r.fastMu.Unlock()
	for _, w := range workers {
		w.mu.Lock()
		r.releaseCopy(w)
		w.mu.Unlock()
	}
}

func (r *remoteClient) watchCopy(w *fastWorker) {
	w.idle = time.AfterFunc(fastIdle, func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		r.releaseCopy(w)
	})
}

func (r *remoteClient) openCopyStream(w *fastWorker, background bool) error {
	command := fastCommand
	if background {
		command = backgroundCommand
	}
	return r.openWorkerStream(w, command)
}

func (r *remoteClient) openWorkerStream(w *fastWorker, command string) error {
	s, err := r.newSession()
	if err != nil {
		return err
	}
	w.session = s
	guard := time.AfterFunc(25*time.Second, func() { _ = s.Close() })
	defer guard.Stop()
	w.in, err = s.StdinPipe()
	if err != nil {
		return err
	}
	stream, err := s.StdoutPipe()
	if err != nil {
		return err
	}
	w.out = bufio.NewReaderSize(stream, 128<<10)
	if err := s.Start(command); err != nil {
		return err
	}
	done := make(chan error, 1)
	w.exited = done
	go func() { done <- s.Wait() }()
	return nil
}

// Check that SSH and SFTP see the same destination. The random marker name
// alone is sent to Python, which must read back a separate secret via its
// local filesystem. Only private marker bytes are ever sent over SFTP.
func (r *remoteClient) copyHandshake(w *fastWorker, a sshArgs, background bool) (ok bool, failure error) {
	marker, secret, err := r.createProof(path.Dir(a.To))
	if err != nil {
		return false, nil
	}
	defer func() {
		if !r.removeProof(marker, secret) {
			ok = false
		}
	}()
	return r.copyHello(w, a, background, marker, secret)
}

func (r *remoteClient) createProof(parent string) (string, string, error) {
	marker := path.Join(parent, ".vela-proof-"+rand.Text())
	secret := rand.Text()
	f, err := r.files.OpenFile(marker, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return "", "", err
	}
	written := 0
	err = f.Chmod(0600)
	if err == nil {
		written, err = io.WriteString(f, secret)
	}
	if closeErr := f.Close(); err != nil || closeErr != nil || written != len(secret) {
		r.removeProof(marker, secret[:written])
		return "", "", errors.New("无法写入目录验证文件")
	}
	return marker, secret, nil
}

func (r *remoteClient) copyHello(w *fastWorker, a sshArgs, background bool, marker, secret string) (bool, error) {
	if err := r.openCopyStream(w, background); err != nil {
		return false, nil
	}
	session := w.session
	guard := time.AfterFunc(25*time.Second, func() { _ = session.Close() })
	defer guard.Stop()
	request := resultMap{
		"path": a.Path, "to": a.To, "move": a.Move, "marker": marker,
		"expected": resultMap{"dir": a.Expected.Dir, "size": *a.Expected.Size, "mtime": *a.Expected.Mtime},
	}
	if background {
		request["op"], request["id"] = "start", a.ID
		request["renameOnly"], request["kept"], request["limit"] = a.RenameOnly, a.Kept, a.Limit
	}
	info, err := w.exchange(request)
	if background {
		if err := backgroundFailure(info); err != nil {
			return false, err
		}
	}
	return err == nil && info["phase"] == "hello" && info["proof"] == secret, nil
}

func (r *remoteClient) copyPreflight(a sshArgs) error {
	if a.Commit || a.Replace || !separatePaths(a) || a.Expected == nil ||
		a.Expected.Size == nil || *a.Expected.Size < 0 || a.Expected.Mtime == nil {
		return errors.New("请刷新后选择不同的源路径和目标路径")
	}
	if _, err := checkRemotePair(r.files, a); err != nil {
		return err
	}
	for _, name := range []string{a.Path, a.To} {
		if err := plainBranch(r.files, name); err != nil {
			return err
		}
	}
	return nil
}

func (r *remoteClient) fastOpen(a sshArgs) (resultMap, error) {
	if err := r.copyPreflight(a); err != nil {
		return nil, err
	}
	w := &fastWorker{id: rand.Text(), move: a.Move, next: "next"}
	if err := r.reserveWorker(w); err != nil {
		return nil, err
	}

	if ok, _ := r.copyHandshake(w, a, false); !ok {
		r.releaseCopy(w)
		select {
		case <-r.done:
			return nil, staleSession
		default:
			// No copy step has run. SFTP is still safe to use.
			return resultMap{"available": false}, nil
		}
	}
	if err := r.publishWorker(w); err != nil {
		r.releaseCopy(w)
		return nil, err
	}
	return resultMap{"available": true, "id": w.id}, nil
}

func (r *remoteClient) reserveWorker(w *fastWorker) error {
	r.fastMu.Lock()
	defer r.fastMu.Unlock()
	if len(r.copies) >= 4 {
		return errors.New("服务器文件操作过多，请稍后再试")
	}
	if r.copies == nil {
		r.copies = make(map[string]*fastWorker)
	}
	r.copies[w.id] = nil // Reserve the slot while proving the shared directory.
	return nil
}

func (r *remoteClient) publishWorker(w *fastWorker) error {
	r.fastMu.Lock()
	defer r.fastMu.Unlock()
	select {
	case <-r.done:
		return staleSession
	default:
	}
	r.watchCopy(w)
	r.copies[w.id] = w
	return nil
}

func (r *remoteClient) fastStep(a sshArgs) (resultMap, error) {
	r.fastMu.Lock()
	w := r.copies[a.ID]
	r.fastMu.Unlock()
	if w == nil || w.deleting {
		return nil, errors.New("服务器复制任务已结束或超时，请核对文件位置")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if a.Action != "cancel" && a.Action != w.next {
		return nil, errors.New("复制步骤无效，请检查任务状态")
	}
	if w.idle == nil || !w.idle.Stop() {
		return nil, errors.New("复制任务已失效，请检查文件位置")
	}
	guard := time.AfterFunc(180*time.Second, r.close)
	defer guard.Stop()
	reply, err := w.exchange(resultMap{"action": a.Action})
	phase, _ := reply["phase"].(string)
	switch {
	case err != nil:
		r.releaseCopy(w)
		return nil, errors.New("服务器复制连接中断，请核对两处路径后再操作")
	case phase == "error",
		phase == "cancelled" && a.Action == "cancel",
		phase == "done" && (a.Action == "clean" || (!w.move && a.Action == "publish")):
		r.releaseCopy(w)
		return reply, nil
	case a.Action == "next" && (phase == "transfer" || phase == "scan" || phase == "compare"):
		w.next = "next"
	case a.Action == "next" && phase == "ready":
		w.next = "publish"
	case w.move && a.Action == "publish" && phase == "saved":
		w.next = "clean"
	case w.move && a.Action == "clean" && phase == "cleanup":
		w.next = "clean"
	default:
		r.releaseCopy(w)
		return nil, errors.New("服务器复制状态异常，请核对两处路径")
	}
	r.watchCopy(w)
	return reply, nil
}
