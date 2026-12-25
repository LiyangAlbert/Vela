package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestEditorPreview(t *testing.T) {
	e, session := treeFixture(t)
	dir := t.TempDir()
	stat := func(name, preview string) resultMap {
		t.Helper()
		req, _ := json.Marshal(resultMap{"session": session, "path": name, "preview": preview})
		response, err := e.Call("stat", req)
		if err != nil {
			t.Fatal(err)
		}
		return response.(resultMap)
	}
	file := filepath.Join(dir, "训练.py")
	content := bytes.Repeat([]byte("a"), (1<<20)+9)
	if err := os.WriteFile(file, content, 0600); err != nil {
		t.Fatal(err)
	}
	link := file + ".link"
	if err := os.Symlink(file, link); err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{file, ""}, {file, "unknown"}, {dir, "text"}, {link, "text"}, {link, "image"}, {file + ".gone", "text"}} {
		info := stat(pair[0], pair[1])
		if info["previewBlock"] != nil || info["previewError"] != nil {
			t.Fatal("unexpected read", pair)
		}
	}
	info := stat(file, "text")
	block, ok := info["previewBlock"].(resultMap)
	if !ok || block["size"] != info["size"] || block["mtime"] != info["mtime"] || block["data"] != base64.StdEncoding.EncodeToString(content) {
		t.Fatal("preview did not match fresh metadata and bytes")
	}
	stale, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(file, (2<<20)+1); err != nil {
		t.Fatal(err)
	}
	if stat(file, "text")["previewBlock"] != nil {
		t.Fatal("oversized text read")
	}
	if _, err := readRemoteBlock(e.current.files, file, 0, 10, stale); err == nil {
		t.Fatal("accepted changed file")
	}
	if err := os.Truncate(file, (8<<20)+1); err != nil {
		t.Fatal(err)
	}
	if stat(file, "image")["previewBlock"] != nil {
		t.Fatal("oversized image read")
	}
	if err := os.Truncate(file, 0); err != nil {
		t.Fatal(err)
	}
	if stat(file, "image")["previewBlock"] != nil {
		t.Fatal("empty image read")
	}
	info = stat(file, "text")
	if b, ok := info["previewBlock"].(resultMap); !ok || b["data"] != "" {
		t.Fatal("empty text lost")
	}
}
