package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// Optional end-to-end transfer over a real loopback SSH connection. The
// browser's file planner calls the Go bridge, including its SFTP preflight.
func TestFastWeb(t *testing.T) {
	if os.Getenv("VELA_COPY_INTEGRATION") != "1" || runtime.GOOS != "linux" {
		t.Skip("set VELA_COPY_INTEGRATION=1 on Linux with Node 22+, Python 3 and 160 MiB free in /dev/shm")
	}
	js := `
import {createInterface} from "node:readline"
import assert from "node:assert/strict"
import {copyRemote,moveRemote} from "../web/remote-ops.js"
const [src,to,choice]=process.argv.slice(1)
const replies=createInterface({input:process.stdin})[Symbol.asyncIterator]()
let route, stages=[], controller=new AbortController()
const api=async(op,body)=>{
  console.log(JSON.stringify({op,body}))
  const response=JSON.parse((await replies.next()).value)
  if(response.error)throw Object.assign(Error(response.error),{kind:response.kind})
  return response.result
}
const work=choice==='move'?moveRemote:copyRemote
const job=work(api,src,to,{
  onBlocked:async()=>choice,
  onRoute:x=>route=x,
  signal:controller.signal,
  onPlan:({files})=>assert.equal(files,527),
  onPhase:phase=>{
    stages.push(phase)
    if(choice==='cancel'&&phase==='compare')controller.abort()
  },
})
if(choice==='cancel')await assert.rejects(job,{name:'AbortError'})
else assert.equal(await job,to)
assert.equal(route,'server')
assert.ok(stages.includes('transfer')&&stages.includes('compare'))
assert.equal(stages.includes('cleanup'),choice==='move')
process.stdin.destroy()
`
	src := filepath.Join(t.TempDir(), "测试 ' $(foo) & 项目")
	if err := os.MkdirAll(filepath.Join(src, "mvml", "data"), 0700); err != nil {
		t.Fatal(err)
	}
	fileSize, destinationRoot := 256<<10, "/dev/shm"
	scenarios := []string{"cancel", "copy", "move"}
	if os.Getenv("VELA_COPY_LARGE") == "1" {
		// 6.3 GiB of non-sparse random data on the same filesystem.
		// TMPDIR must have room for the original and the destination.
		fileSize, destinationRoot = 12835813, os.TempDir()
		scenarios = []string{"copy"}
	}
	payload := make([]byte, fileSize)
	for i := 0; i < 527; i++ {
		rand.Read(payload)
		if err := os.WriteFile(filepath.Join(src, "mvml", "data", fmt.Sprintf("%d.mat", i)), payload, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, mode := range scenarios {
		t.Run(mode, func(t *testing.T) {
			e, session, count := fastFixture(t, mode)
			parent, err := os.MkdirTemp(destinationRoot, "vela-")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { os.RemoveAll(parent) })
			dst := filepath.Join(parent, "目标")
			cmd := exec.Command("node", "--input-type=module", "-e", js, src, dst, mode)
			cmd.Stderr = os.Stderr
			output, _ := cmd.StdoutPipe()
			input, _ := cmd.StdinPipe()
			now := time.Now()
			if err = cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer cmd.Process.Kill()
			encode := json.NewEncoder(input)
			scan := bufio.NewScanner(output)
			for scan.Scan() {
				var req struct {
					Op   string
					Body resultMap
				}
				if err = json.Unmarshal(scan.Bytes(), &req); err != nil {
					t.Fatal(err)
				}
				req.Body["session"] = session
				raw, _ := json.Marshal(req.Body)
				result, callErr := e.Call(req.Op, raw)
				resp := resultMap{"result": result}
				if callErr != nil {
					resp["error"] = callErr.Error()
					var me *moveError
					if errors.As(callErr, &me) {
						resp["kind"] = me.Kind
					}
				}
				if err = encode.Encode(resp); err != nil {
					t.Fatal(err)
				}
			}
			if err = cmd.Wait(); err != nil {
				t.Fatal(err)
			}
			t.Logf("527 files, %.2f MiB, %s, %d bytes of SFTP traffic", 527.0*float64(fileSize)/(1<<20), time.Since(now), count.Load())
			if count.Load() > 64<<10 {
				t.Fatal("unexpected SFTP traffic")
			}
			files, err := os.ReadDir(parent)
			if err != nil || (mode == "cancel" && len(files) != 0) || (mode != "cancel" && len(files) != 1) {
				t.Fatal("unexpected staging residue or missing target")
			}
			if _, err := os.Stat(src); os.IsNotExist(err) != (mode == "move") {
				t.Fatal("unexpected source status")
			}
			if mode != "cancel" {
				if mode == "copy" {
					for i := 0; i < 527; i++ {
						rel := filepath.Join("mvml", "data", fmt.Sprintf("%d.mat", i))
						a, er := os.ReadFile(filepath.Join(src, rel))
						b, er2 := os.ReadFile(filepath.Join(dst, rel))
						if er != nil || er2 != nil || len(a) != fileSize || !bytes.Equal(a, b) {
							t.Fatal("incorrect data", i)
						}
					}
				}
				last, err := os.ReadFile(filepath.Join(dst, "mvml", "data", "526.mat"))
				if err != nil || !bytes.Equal(last, payload) {
					t.Fatal("incorrect data")
				}
			}
		})
	}
}
