package main

import (
	"bytes"
	"compress/zlib"
	_ "embed"
	"encoding/base64"
	"errors"
	"io"
	"strings"
	"time"
)

//go:embed background_copy.py
var backgroundHelper string

// Keep both entry points in one immutable program. Compress only the bundled
// source, once per app process, so polling on a slow link remains inexpensive.
// The SSH command never contains user data. All arguments are JSON on stdin.
var backgroundScript = "__name__='vela_transfer'\n" + serverCopyScript +
	"\n__name__='__main__'\n" + backgroundHelper

var backgroundBootstrap = func() string {
	var compressed bytes.Buffer
	z := zlib.NewWriter(&compressed)
	_, _ = io.WriteString(z, backgroundScript)
	_ = z.Close()
	source := base64.StdEncoding.EncodeToString(compressed.Bytes())
	return "import base64,zlib;exec(zlib.decompress(base64.b64decode('" + source + "')))"
}()

var backgroundCommand = "exec python3 -I -S -u -X utf8 -c " + shLiteral(backgroundBootstrap)

const backgroundLimit = 4 << 20

func validBackgroundID(id string) bool {
	return len(id) == 32 && strings.Trim(id, "0123456789abcdef") == ""
}

func backgroundFailure(reply resultMap) error {
	if msg, ok := reply["error"].(string); ok && msg != "" {
		return errors.New(msg)
	}
	if reply["phase"] == "error" {
		if msg, ok := reply["message"].(string); ok && msg != "" {
			return errors.New(msg)
		}
		return errors.New("服务器无法处理此传输请求")
	}
	return nil
}

// Only the start handshake uses SFTP. From the submit message onward a job
// might be running independently, including when its acknowledgement is lost.
// Do not register detached jobs with the interactive worker shutdown logic.
func (r *remoteClient) backgroundStart(a sshArgs) (resultMap, error) {
	if !validBackgroundID(a.ID) || (a.RenameOnly && !a.Move) || (a.Move && a.Kept) {
		return nil, errors.New("后台传输参数无效")
	}
	if a.Limit == 0 {
		a.Limit = 2
	}
	if a.Limit < 1 || a.Limit > 3 {
		return nil, errors.New("后台传输并发数应为 1 至 3")
	}
	if err := r.copyPreflight(a); err != nil {
		return nil, err
	}
	w := new(fastWorker)
	defer w.close()
	ready, err := r.copyHandshake(w, a, true)
	if err != nil {
		return nil, err
	}
	select {
	case <-r.done:
		return nil, staleSession
	default:
	}
	if !ready {
		return resultMap{"available": false}, nil
	}
	reply, err := w.exchangeBounded(resultMap{"action": "submit"}, backgroundLimit)
	if err != nil {
		return nil, &moveError{"uncertain"}
	}
	if err = backgroundFailure(reply); err != nil {
		return nil, err
	}
	if reply["available"] == false && reply["job"] == nil {
		return resultMap{"available": false}, nil
	}
	job, ok := reply["job"].(map[string]any)
	if !ok || job["id"] != a.ID || job["path"] != a.Path || job["to"] != a.To {
		return nil, &moveError{"uncertain"}
	}
	return resultMap{"job": job}, nil
}

// A single list request covers all jobs. Each control request uses its own
// short-lived SSH channel and is never replayed on a lost reply.
func (r *remoteClient) backgroundQuery(op string, a sshArgs) (resultMap, error) {
	request := resultMap{"op": "list"}
	if op == "bgControl" {
		if !validBackgroundID(a.ID) {
			return nil, errors.New("后台传输编号无效")
		}
		switch a.Action {
		case "pause", "resume", "cancel", "forget":
			request = resultMap{"op": "control", "id": a.ID, "action": a.Action}
		default:
			return nil, errors.New("不支持此后台传输操作")
		}
	}
	guard := time.AfterFunc(60*time.Second, r.close)
	defer guard.Stop()
	w := new(fastWorker)
	defer w.close()
	if err := r.openCopyStream(w, true); err != nil {
		if op == "bgList" {
			return resultMap{"available": false}, nil
		}
		return nil, errors.New("无法连接后台传输服务，请刷新任务列表")
	}
	reply, err := w.exchangeBounded(request, backgroundLimit)
	if err != nil {
		if op == "bgList" && (errors.Is(err, io.EOF) || errors.Is(err, io.ErrClosedPipe)) {
			return resultMap{"available": false}, nil
		}
		return nil, errors.New("未收到后台传输状态，请重新查看任务列表")
	}
	if err := backgroundFailure(reply); err != nil {
		return nil, err
	}
	if op == "bgList" {
		if reply["available"] == false || reply["phase"] == "unavailable" {
			return resultMap{"available": false}, nil
		}
		if jobs, ok := reply["jobs"].([]any); ok {
			return resultMap{"jobs": jobs}, nil
		}
	} else if a.Action == "forget" && reply["ok"] == true {
		return resultMap{"ok": true}, nil
	} else if job, ok := reply["job"].(map[string]any); ok && job["id"] == a.ID {
		return resultMap{"job": job}, nil
	}
	return nil, errors.New("后台传输返回状态无效，请重新查看任务列表")
}
