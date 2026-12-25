// Vela SSH transport. Only the authenticated local web client may call these methods.
package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"hash/maphash"
	"io"
	"net"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

const (
	blockMax    = 4 << 20
	captureMax  = 2 << 20
	terminalMax = 2 << 20
)

type Engine struct {
	mu         sync.Mutex
	current    *remoteClient
	generation uint64
	connecting bool
}

type remoteClient struct {
	session   string
	cli       *ssh.Client
	files     *sftp.Client
	done      chan struct{}
	once      sync.Once
	slots     chan struct{}
	treeSlots chan struct{}
	termMu    sync.Mutex
	terms     map[string]*interactive
	fastMu    sync.Mutex
	copies    map[string]*fastWorker
	fileMu    [64]sync.Mutex
	seed      maphash.Seed
}

type sshArgs struct {
	ProfileID                                  string
	UseSavedPassword, RememberPassword         bool
	passwordHook                               func() (string, error)
	Session                                    string
	Host, User, Password, Key, Passphrase, Pin string
	Port                                       int
	Cmd, Path, To, Data, ID, Init              string
	Action                                     string
	Preview                                    string
	Move, RenameOnly, Kept                     bool
	Limit                                      int
	Timeout                                    float64
	Offset                                     int64
	Length, Cols, Rows                         int
	Replace, Exclusive                         bool
	Mode                                       *uint32
	NoFollow, Commit                           bool
	Project                                    string
	Entries                                    []deleteEntry
	Paths                                      []string
	Expected                                   *copySnapshot
	Destination                                *copySnapshot
}

type resultMap map[string]any

// Shutdown is only for the native process's own teardown. Browser requests
// must match their connection so a stale tab can never close a newer session.
func (e *Engine) Shutdown() {
	e.mu.Lock()
	old := e.current
	e.current = nil
	e.generation++
	e.mu.Unlock()
	old.close()
}

var staleSession = errors.New("SSH 会话已改变，请在当前窗口重新连接")

func (e *Engine) Call(op string, b json.RawMessage) (any, error) {
	var a sshArgs
	if len(b) > 0 {
		if err := json.Unmarshal(b, &a); err != nil {
			return nil, errors.New("请求格式错误")
		}
	}
	switch op {
	case "disconnect":
		e.mu.Lock()
		old := e.current
		if old == nil || old.session != a.Session {
			e.mu.Unlock()
			return nil, staleSession
		}
		e.generation++
		e.current = nil
		e.mu.Unlock()
		old.close()
		return resultMap{"ok": true}, nil
	case "connect":
		return e.connect(a)
	}
	e.mu.Lock()
	r := e.current
	e.mu.Unlock()
	if r == nil {
		return nil, errors.New("请先连接服务器")
	}
	// Use this captured immutable connection for the entire call, even
	// when a later request switches the current server concurrently.
	if a.Session == "" || a.Session != r.session {
		return nil, staleSession
	}
	select {
	case <-r.done:
		return nil, errors.New("SSH 连接已断开，请重新连接")
	default:
	}
	if op == "session" {
		return resultMap{"sftp": r.files != nil, "backgroundCopy": true}, nil
	}
	select {
	case r.slots <- struct{}{}:
		defer func() { <-r.slots }()
	default:
		return nil, errors.New("并发请求过多，请稍后重试")
	}
	switch op {
	case "exec":
		return r.run(a)
	case "ptyOpen", "ptyRead", "ptyWrite", "ptyResize", "ptyClose":
		return r.terminal(op, a)
	case "fastStep":
		return r.fastStep(a)
	case "deleteStep":
		return r.deleteStep(a)
	case "bgList", "bgControl":
		return r.backgroundQuery(op, a)
	case "stat", "list", "treeList", "read", "write", "move", "mkdir", "remove", "copyCheck", "copyBlock", "compareBlock", "removeVerified", "fastOpen", "bgStart", "deleteOpen", "removeChecked":
		if r.files == nil {
			return nil, errors.New("服务器未启用 SFTP，仍可使用 SSH 终端")
		}
		if op == "treeList" {
			return r.treeList(a.Paths)
		}
		if op == "deleteOpen" {
			return r.deleteOpen(a)
		}
		return r.fileOp(op, a)
	default:
		return nil, errors.New("不支持的操作")
	}
}

func (e *Engine) connect(a sshArgs) (any, error) {
	e.mu.Lock()
	if e.connecting {
		e.mu.Unlock()
		return nil, errors.New("正在连接服务器，请稍候")
	}
	e.connecting = true
	e.generation++
	g := e.generation
	e.mu.Unlock()
	next, resp, err := openRemote(a)
	e.mu.Lock()
	e.connecting = false
	if g != e.generation {
		e.mu.Unlock()
		next.close()
		return nil, errors.New("连接已取消")
	}
	if next == nil {
		e.mu.Unlock()
		return resp, err
	}
	old := e.current
	next.session = rand.Text()
	resp["session"] = next.session
	e.current = next
	e.mu.Unlock()
	old.close()
	go next.keepAlive()
	return resp, nil
}

// The first handshake stops at key verification. The server never receives
// authentication data until the caller presents the independently trusted pin.
func openRemote(a sshArgs) (*remoteClient, resultMap, error) {
	host, user := strings.TrimSpace(a.Host), strings.TrimSpace(a.User)
	if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		host = host[1 : len(host)-1]
	}
	if host == "" || user == "" || len(host) > 255 || len(user) > 255 || strings.ContainsAny(host, "/\\@ \x00\n\r\t") || strings.ContainsAny(user, "\x00\r\n") {
		return nil, nil, errors.New("请填写有效的服务器地址和用户名")
	}
	if a.Port == 0 {
		a.Port = 22
	}
	if a.Port < 1 || a.Port > 65535 {
		return nil, nil, errors.New("端口范围应为 1–65535")
	}
	pin := strings.TrimSpace(a.Pin)
	var seen, algo string
	allowed := ssh.SupportedAlgorithms()
	conf := &ssh.ClientConfig{
		User:              user,
		Config:            ssh.Config{KeyExchanges: allowed.KeyExchanges, Ciphers: allowed.Ciphers, MACs: allowed.MACs},
		HostKeyAlgorithms: allowed.HostKeys,
		HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
			current := ssh.FingerprintSHA256(k)
			if seen == "" {
				seen, algo = current, k.Type()
			}
			if current != pin {
				return errors.New("主机密钥未经验证")
			}
			return nil
		},
	}
	if pin != "" {
		if a.Key != "" {
			if len(a.Key) > 256<<10 {
				return nil, nil, errors.New("私钥文件过大")
			}
			raw := []byte(strings.TrimPrefix(a.Key, "\ufeff"))
			defer clear(raw)
			var signer ssh.Signer
			var err error
			if a.Passphrase != "" {
				signer, err = ssh.ParsePrivateKeyWithPassphrase(raw, []byte(a.Passphrase))
			} else {
				signer, err = ssh.ParsePrivateKey(raw)
			}
			if err != nil {
				return nil, nil, errors.New("无法读取私钥，请确认 OpenSSH/PEM 格式及私钥口令")
			}
			conf.Auth = append(conf.Auth, ssh.PublicKeys(signer))
		}
		if a.passwordHook != nil {
			conf.Auth = append(conf.Auth, ssh.PasswordCallback(a.passwordHook))
		} else if a.Password != "" {
			conf.Auth = append(conf.Auth, ssh.Password(a.Password))
		}
	}
	addr := net.JoinHostPort(host, strconv.Itoa(a.Port))
	socket, err := net.DialTimeout("tcp", addr, 12*time.Second)
	if err != nil {
		return nil, nil, fmt.Errorf("无法连接 %s · %w", addr, err)
	}
	_ = socket.SetDeadline(time.Now().Add(25 * time.Second))
	conn, chans, reqs, err := ssh.NewClientConn(socket, addr, conf)
	clear(conf.Auth)
	conf.Auth = nil
	if err != nil {
		socket.Close()
		if seen != "" && pin == "" {
			return nil, resultMap{"verify": true, "pin": seen, "algo": algo}, nil
		}
		if seen != "" && pin != seen {
			return nil, nil, fmt.Errorf("主机密钥已变更，已拒绝连接。请与管理员核验新指纹 %s", seen)
		}
		if strings.Contains(err.Error(), "unable to authenticate") {
			return nil, nil, errors.New("SSH 认证失败，请检查用户名、密码或私钥")
		}
		return nil, nil, fmt.Errorf("SSH 握手失败 · %w", err)
	}
	_ = socket.SetDeadline(time.Time{})
	r := &remoteClient{
		cli: ssh.NewClient(conn, chans, reqs), slots: make(chan struct{}, 16),
		treeSlots: make(chan struct{}, treeBatchMax),
		terms:     make(map[string]*interactive), done: make(chan struct{}), seed: maphash.MakeSeed(),
	}
	guard := time.AfterFunc(25*time.Second, r.close)
	home := ""
	r.files, err = sftp.NewClient(r.cli, sftp.UseConcurrentWrites(true), sftp.MaxConcurrentRequestsPerFile(32))
	if err == nil {
		home, err = r.files.Getwd()
	}
	if err != nil || !path.IsAbs(home) {
		if sess, err := r.cli.NewSession(); err == nil {
			var buf capture
			sess.Stdout = &buf
			if sess.Run(`printf '%s' "$HOME"`) == nil {
				home, _ = buf.snapshot()
			}
			sess.Close()
		}
		if !path.IsAbs(home) || strings.ContainsAny(home, "\r\n\x00") {
			home = "/"
		}
	}
	if !guard.Stop() {
		r.close()
		return nil, nil, errors.New("读取服务器工作目录超时")
	}
	return r, resultMap{"home": home, "host": host, "user": user, "pin": seen, "algo": algo, "sftp": r.files != nil, "backgroundCopy": true}, nil
}

func (r *remoteClient) close() {
	if r == nil {
		return
	}
	r.once.Do(func() {
		close(r.done)
		_ = r.cli.Close()
		r.stopCopies()
	})
}

func (r *remoteClient) keepAlive() {
	go func() { _ = r.cli.Wait(); r.close() }()
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.done:
			return
		case <-ticker.C:
			// OpenSSH can answer "unsupported"; any reply establishes liveness.
			guard := time.AfterFunc(25*time.Second, r.close)
			_, _, err := r.cli.SendRequest("keepalive@openssh.com", true, nil)
			guard.Stop()
			if err != nil {
				r.close()
				return
			}
		}
	}
}

type capture struct {
	mu        sync.Mutex
	data      bytes.Buffer
	truncated bool
}

func (c *capture) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := min(len(p), captureMax-c.data.Len())
	_, _ = c.data.Write(p[:n])
	c.truncated = c.truncated || n < len(p)
	return len(p), nil
}
func (c *capture) snapshot() (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.data.String(), c.truncated
}

func (r *remoteClient) newSession() (*ssh.Session, error) {
	guard := time.AfterFunc(25*time.Second, r.close)
	defer guard.Stop()
	return r.cli.NewSession()
}

func (r *remoteClient) run(a sshArgs) (any, error) {
	if strings.TrimSpace(a.Cmd) == "" || strings.ContainsRune(a.Cmd, 0) || len(a.Cmd) > 512<<10 {
		return nil, errors.New("命令无效或过长")
	}
	timeout := a.Timeout
	if timeout <= 0 {
		timeout = 30
	}
	timer := time.NewTimer(time.Duration(min(timeout, 600) * float64(time.Second)))
	defer timer.Stop()
	s, err := r.newSession()
	if err != nil {
		return nil, err
	}
	var out, stderr capture
	s.Stdout = &out
	s.Stderr = &stderr
	done := make(chan error, 1)
	go func() { done <- s.Run(a.Cmd) }()
	code := 0
	timedOut := false
	select {
	case err = <-done:
		s.Close()
		if err != nil {
			var exit *ssh.ExitError
			if !errors.As(err, &exit) {
				return nil, err
			}
			code = exit.ExitStatus()
		}
	case <-timer.C:
		timedOut = true
		code = 124
		go func() { _ = s.Signal(ssh.SIGTERM); _ = s.Close() }()
	}
	o, ot := out.snapshot()
	se, et := stderr.snapshot()
	if timedOut {
		se += "\n执行超时，已请求结束本次会话。请核查远程进程状态。"
	}
	return resultMap{"out": o, "err": se, "code": code, "truncated": ot || et, "timedOut": timedOut}, nil
}

func validRemote(pathname string) bool {
	return path.IsAbs(pathname) && len(pathname) <= 16384 && !strings.ContainsRune(pathname, 0)
}

func (r *remoteClient) fileOp(op string, a sshArgs) (any, error) {
	f := r.files
	pair := op == "move" || op == "copyCheck" || op == "copyBlock" || op == "compareBlock" || op == "removeVerified" || op == "fastOpen" || op == "bgStart"
	if !validRemote(a.Path) || (pair && !validRemote(a.To)) {
		return nil, errors.New("请使用服务器的绝对路径")
	}
	if a.Offset < 0 || a.Offset > 1<<60 {
		return nil, errors.New("文件偏移超出范围")
	}
	if op != "read" && op != "list" && op != "stat" {
		if path.Clean(a.Path) == "/" || (pair && path.Clean(a.To) == "/") {
			return nil, errors.New("禁止更改根目录")
		}
		// Independent uploads can run concurrently. Lock both sides of a rename
		// in a fixed order so that a competing upload cannot mutate either side.
		stripe := func(name string) uint64 { return maphash.String(r.seed, path.Clean(name)) % uint64(len(r.fileMu)) }
		first := stripe(a.Path)
		second := first
		if pair {
			second = stripe(a.To)
			if second < first {
				first, second = second, first
			}
		}
		r.fileMu[first].Lock()
		defer r.fileMu[first].Unlock()
		if second != first {
			r.fileMu[second].Lock()
			defer r.fileMu[second].Unlock()
		}
	}
	guard := time.AfterFunc(180*time.Second, r.close)
	defer guard.Stop()
	if a.NoFollow && (op == "list" || op == "read" || op == "mkdir" || op == "remove") {
		name := a.Path
		if op == "list" {
			if !cleanSFTPPath(name) {
				return nil, errors.New("目录路径无效")
			}
			if err := plainBranch(f, name); err != nil {
				return nil, err
			}
		}
		if op == "mkdir" {
			if !cleanSFTPPath(name) {
				return nil, errors.New("目录路径无效")
			}
			name = path.Dir(name)
		}
		st, err := plainEntry(f, name)
		if err != nil {
			return nil, err
		}
		if (op == "list" || op == "mkdir") && !st.IsDir() || (op == "read" && st.IsDir()) {
			return nil, errors.New("文件类型已改变，请刷新目录")
		}
		if op == "list" && a.Project != "" {
			if err := checkDeletePath(name, a.Project); err != nil {
				return nil, err
			}
			if err := checkDeleteMount(f, name); err != nil {
				return nil, err
			}
		}
	}
	switch op {
	case "fastOpen":
		return r.fastOpen(a)
	case "bgStart":
		return r.backgroundStart(a)
	case "copyCheck":
		info, err := checkRemotePair(f, a)
		if err == nil && !a.Commit {
			info["fastCopy"] = true
			info["backgroundCopy"] = true
		}
		return info, err
	case "copyBlock":
		return copyRemoteBlock(f, a)
	case "compareBlock":
		return compareRemoteBlock(f, a)
	case "removeVerified":
		return removeVerified(f, a)
	case "stat":
		fi, err := f.Lstat(a.Path)
		if os.IsNotExist(err) {
			return resultMap{"exists": false}, nil
		}
		if err != nil {
			return nil, err
		}
		info := remoteInfo(fi)
		info["exists"] = true
		// Opt in only for an explicit editor open. Ordinary metadata lookups
		// (including listing, copy and save preflights) never fetch contents.
		text := a.Preview == "text" && fi.Size() >= 0 && fi.Size() <= 2<<20
		image := a.Preview == "image" && fi.Size() >= 24 && fi.Size() <= 8<<20
		if (text || image) && fi.Mode().IsRegular() && cleanSFTPPath(a.Path) {
			block, err := readRemoteBlock(f, a.Path, 0, blockMax, fi)
			if err != nil {
				info["previewError"] = err.Error()
			} else {
				info["previewBlock"] = block
			}
		}
		return info, nil
	case "list":
		files, err := f.ReadDir(a.Path)
		if err != nil {
			return nil, err
		}
		limit := min(len(files), 20000)
		entries := make([]resultMap, 0, limit)
		for _, fi := range files[:limit] {
			entries = append(entries, remoteInfo(fi))
		}
		return resultMap{"entries": entries, "truncated": limit < len(files), "treeList": true}, nil
	case "read":
		if a.Length == 0 {
			a.Length = blockMax
		}
		if a.Length < 0 || a.Length > blockMax {
			return nil, errors.New("单次读取上限 4 MiB")
		}
		return readRemoteBlock(f, a.Path, a.Offset, a.Length, nil)
	case "write":
		if len(a.Data) > base64.StdEncoding.EncodedLen(blockMax) {
			return nil, errors.New("单次写入上限 4 MiB")
		}
		data, err := base64.StdEncoding.DecodeString(a.Data)
		if err != nil || len(data) > blockMax {
			return nil, errors.New("无效的文件分块")
		}
		flags := os.O_WRONLY
		if a.Offset == 0 {
			flags |= os.O_CREATE
			if a.Exclusive {
				flags |= os.O_EXCL
			} else {
				flags |= os.O_TRUNC
			}
		}
		st, err := f.Lstat(a.Path)
		if err == nil && !st.Mode().IsRegular() {
			return nil, errors.New("不会覆盖链接、目录或特殊文件")
		}
		if err != nil && !os.IsNotExist(err) {
			return nil, err
		}
		fd, err := f.OpenFile(a.Path, flags)
		if err != nil {
			return nil, err
		}
		if a.Offset == 0 && a.Exclusive && a.Mode != nil {
			if err = fd.Chmod(os.FileMode(*a.Mode & 0777)); err != nil {
				fd.Close()
				return nil, err
			}
		}
		if a.Offset > 0 {
			st, err = fd.Stat()
			if err != nil || st.Size() != a.Offset {
				fd.Close()
				return nil, errors.New("目标文件大小已改变，请重新传输")
			}
		}
		n, err := fd.WriteAt(data, a.Offset)
		if err != nil || n != len(data) {
			// Parallel SFTP packets can finish out of order. Do not let a
			// failed chunk leave holes that might be mistaken for valid data.
			_ = fd.Truncate(a.Offset)
		}
		closeErr := fd.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
		if n != len(data) {
			return nil, io.ErrShortWrite
		}
		return resultMap{"size": a.Offset + int64(n)}, nil
	case "move":
		var before os.FileInfo
		if a.Expected != nil {
			// Verify the staged file under the same path locks as the rename.
			fi, err := f.Lstat(a.Path)
			if err != nil || !a.Expected.matches(fi) {
				return nil, errors.New("临时文件已改变，未覆盖目标")
			}
			before = fi
		}
		if a.Replace {
			if _, ok := f.HasExtension("posix-rename@openssh.com"); ok {
				return resultMap{"ok": true}, f.PosixRename(a.Path, a.To)
			}
		}
		if _, err := f.Lstat(a.To); err == nil {
			if a.Replace {
				return nil, errors.New("此服务器不支持原子替换，请另存为新文件")
			}
			return nil, &moveError{"exists"}
		} else if !os.IsNotExist(err) {
			return nil, err
		}
		return resultMap{"ok": true}, renameNoReplace(f, a.Path, a.To, before)
	case "mkdir":
		if err := f.Mkdir(a.Path); err != nil {
			return nil, err
		}
		if a.NoFollow && a.Mode != nil && *a.Mode == 0700 {
			// Keep staging directories private before writing any children.
			if err := f.Chmod(a.Path, 0700); err != nil {
				_ = f.RemoveDirectory(a.Path)
				return nil, err
			}
		}
		return resultMap{"ok": true}, nil
	case "remove":
		st, err := f.Lstat(a.Path)
		if err != nil {
			return nil, err
		}
		if st.IsDir() {
			err = f.RemoveDirectory(a.Path)
		} else {
			err = f.Remove(a.Path)
		}
		return resultMap{"ok": true}, err
	case "removeChecked":
		return removeChecked(f, a)
	}
	return nil, errors.New("无效的文件操作")
}

func readRemoteBlock(f *sftp.Client, name string, offset int64, length int, expected os.FileInfo) (resultMap, error) {
	fd, err := f.Open(name)
	if err != nil {
		return nil, err
	}
	defer fd.Close()
	st, err := fd.Stat()
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, errors.New("请选择普通文件")
	}
	if expected != nil && (expected.Size() != st.Size() || !expected.ModTime().Equal(st.ModTime())) {
		return nil, errors.New("打开时远端文件发生变化，请重试")
	}
	data := make([]byte, min(int64(length), max(0, st.Size()-offset)))
	n, err := fd.ReadAt(data, offset)
	if err != nil && err != io.EOF {
		return nil, err
	}
	if expected != nil && n != len(data) {
		return nil, errors.New("读取不完整，请重试")
	}
	return resultMap{"data": base64.StdEncoding.EncodeToString(data[:n]), "size": st.Size(), "mtime": st.ModTime().Unix(), "perm": st.Mode().Perm()}, nil
}

func remoteInfo(fi os.FileInfo) resultMap {
	return resultMap{"name": fi.Name(), "dir": fi.IsDir(), "link": fi.Mode()&os.ModeSymlink != 0, "size": fi.Size(), "mtime": fi.ModTime().Unix(), "mode": fi.Mode().String(), "perm": fi.Mode().Perm()}
}

type interactive struct {
	session  *ssh.Session
	in       io.WriteCloser
	sendMu   sync.Mutex
	outputMu sync.Mutex
	buf      bytes.Buffer
	dropped  int64
	closed   bool
	notify   chan struct{}
}

func (t *interactive) signal() {
	select {
	case t.notify <- struct{}{}:
	default:
	}
}

func (t *interactive) Write(p []byte) (int, error) {
	t.outputMu.Lock()
	defer t.outputMu.Unlock()
	n := len(p)
	if lost := t.buf.Len() + n - terminalMax; lost > 0 {
		t.dropped += int64(lost)
		lost -= len(t.buf.Next(lost))
		p = p[lost:]
	}
	_, _ = t.buf.Write(p)
	t.signal()
	return n, nil
}
func (t *interactive) read() resultMap {
	select {
	case <-t.notify:
	case <-time.After(500 * time.Millisecond):
	}
	t.outputMu.Lock()
	defer t.outputMu.Unlock()
	data := base64.StdEncoding.EncodeToString(t.buf.Next(128 << 10))
	more := t.buf.Len() != 0
	if more {
		t.signal()
	}
	dropped := t.dropped
	t.dropped = 0
	return resultMap{"data": data, "closed": t.closed && !more, "dropped": dropped}
}
func shLiteral(v string) string { return "'" + strings.ReplaceAll(v, "'", "'\"'\"'") + "'" }

// Only an explicitly opened interactive SSH session can use this startup
// fragment. Keep it out of stdin so it cannot reach a foreground application.
func interactiveStart(pathname, init string) (string, error) {
	if pathname != "" && !validRemote(pathname) {
		return "", errors.New("终端目录应为绝对路径")
	}
	if len(init) > 8192 || strings.ContainsRune(init, 0) {
		return "", errors.New("终端初始化命令无效或过长")
	}
	init = strings.TrimSpace(init)
	if pathname == "" && init == "" {
		return "", nil
	}
	prefix := "cd \"$HOME\""
	if pathname != "" {
		prefix = "cd " + shLiteral(pathname)
	}
	if init != "" {
		prefix += " && {\n" + init + "\n}"
	}
	return prefix + " && exec \"${SHELL:-/bin/sh}\" -i", nil
}
func (r *remoteClient) terminal(op string, a sshArgs) (any, error) {
	if a.Cols <= 0 {
		a.Cols = 100
	}
	if a.Rows <= 0 {
		a.Rows = 30
	}
	if a.Cols > 2000 || a.Rows > 1000 {
		return nil, errors.New("终端尺寸过大")
	}
	if op == "ptyOpen" {
		command, err := interactiveStart(a.Path, a.Init)
		if err != nil {
			return nil, err
		}
		id := rand.Text()
		t := &interactive{notify: make(chan struct{}, 1)}
		r.termMu.Lock()
		if len(r.terms) >= 4 {
			r.termMu.Unlock()
			return nil, errors.New("最多同时打开四个终端")
		}
		r.terms[id] = nil
		r.termMu.Unlock()
		ok := false
		defer func() {
			if !ok {
				if t.session != nil {
					_ = t.session.Close()
				}
				r.termMu.Lock()
				delete(r.terms, id)
				r.termMu.Unlock()
			}
		}()
		s, err := r.newSession()
		if err != nil {
			return nil, err
		}
		t.session = s
		guard := time.AfterFunc(25*time.Second, r.close)
		defer guard.Stop()
		t.in, err = s.StdinPipe()
		if err != nil {
			return nil, err
		}
		s.Stdout = t
		s.Stderr = t
		if err = s.RequestPty("xterm-256color", a.Rows, a.Cols, ssh.TerminalModes{ssh.ECHO: 1, ssh.TTY_OP_ISPEED: 38400, ssh.TTY_OP_OSPEED: 38400}); err != nil {
			return nil, err
		}
		if command == "" {
			err = s.Shell()
		} else {
			err = s.Start(command)
		}
		if err != nil {
			return nil, err
		}
		ok = true
		r.termMu.Lock()
		r.terms[id] = t
		r.termMu.Unlock()
		go func() {
			_ = s.Wait()
			_ = s.Close()
			t.outputMu.Lock()
			t.closed = true
			t.signal()
			t.outputMu.Unlock()
			time.AfterFunc(45*time.Second, func() { r.termMu.Lock(); delete(r.terms, id); r.termMu.Unlock() })
		}()
		return resultMap{"id": id}, nil
	}
	r.termMu.Lock()
	t := r.terms[a.ID]
	if op == "ptyClose" {
		delete(r.terms, a.ID)
	}
	r.termMu.Unlock()
	if t == nil {
		if op == "ptyClose" {
			return resultMap{"ok": true}, nil
		}
		if op == "ptyRead" {
			return resultMap{"data": "", "closed": true}, nil
		}
		return nil, errors.New("终端已关闭")
	}
	switch op {
	case "ptyRead":
		out := t.read()
		if out["closed"] == true {
			r.termMu.Lock()
			delete(r.terms, a.ID)
			r.termMu.Unlock()
		}
		return out, nil
	case "ptyClose":
		_ = t.session.Close()
		return resultMap{"ok": true}, nil
	case "ptyResize":
		t.sendMu.Lock()
		defer t.sendMu.Unlock()
		return resultMap{"ok": true}, t.session.WindowChange(a.Rows, a.Cols)
	case "ptyWrite":
		if len(a.Data) > 2<<20 {
			return nil, errors.New("粘贴内容过大，请改用上传")
		}
		data, err := base64.StdEncoding.DecodeString(a.Data)
		if err != nil {
			return nil, errors.New("无效的终端输入")
		}
		t.sendMu.Lock()
		defer t.sendMu.Unlock()
		guard := time.AfterFunc(30*time.Second, func() { _ = t.session.Close() })
		defer guard.Stop()
		n, err := t.in.Write(data)
		if err == nil && n != len(data) {
			err = io.ErrShortWrite
		}
		return resultMap{"ok": err == nil}, err
	}
	return nil, errors.New("终端请求无效")
}
