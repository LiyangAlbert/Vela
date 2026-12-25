"""Exercise the Linux helper on disposable files only, without an SSH server."""
import json
import os
from pathlib import Path
import secrets
import select
import stat
import subprocess
import sys
import tempfile
from contextlib import contextmanager


HELPER = Path(__file__).resolve().parents[1] / "native" / "delete_tree.py"


def meta(path):
    st = path.lstat()
    return dict(name=path.name, dir=stat.S_ISDIR(st.st_mode), link=stat.S_ISLNK(st.st_mode),
                mtime=st.st_mtime_ns // 10**9, size=st.st_size)


@contextmanager
def client(parent, names, *, update=None, denied=False, substitute_mount=False):
    proof = secrets.token_hex(13)
    marker = parent / (".vela-proof-" + secrets.token_hex(10))
    marker.write_text(proof)
    request = dict(dir=str(parent), entries=[meta(parent / n) for n in names], marker=str(marker))
    if update:
        update(request)
    source = HELPER.read_text(encoding="utf8")
    if substitute_mount:
        # Exercise a mount-ID mismatch under the temporary parent. This does
        # not need mount privileges and never binds an actual filesystem.
        source = source.replace('return int(line.split()[1])',
            'return -1 if os.readlink("/proc/self/fd/%d" % fd).endswith("/nested") else int(line.split()[1])')
    with subprocess.Popen([sys.executable, "-I", "-S", "-u", "-X", "utf8", "-c", source],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          cwd=parent) as proc:
        def exchange(packet):
            if isinstance(packet, str):
                packet = dict(action=packet)
            proc.stdin.write(json.dumps(packet).encode() + b"\n")
            proc.stdin.flush()
            assert select.select([proc.stdout], [], [], 10)[0]
            line = proc.stdout.readline()
            assert line, proc.stderr.read()
            return json.loads(line)
        try:
            hello = exchange(request)
            marker.unlink()
            if denied:
                assert hello["phase"] == "error" and hello["done"] == 0, hello
            else:
                assert hello == dict(phase="hello", proof=proof), hello
            yield exchange
        finally:
            proc.stdin.close()
            if proc.wait(timeout=5) != 0:
                raise AssertionError(proc.stderr.read())
            assert not proc.stderr.read()


def commit(call):
    result = call("commit")
    while result["phase"] in ("progress", "checking"):
        result = call("next")
    return result


def basic(root):
    outside = root / "untouched"
    outside.mkdir()
    kept = outside / "kept.txt"
    kept.write_text("keep")
    folder = root / "index"
    sub = folder / "索引 ' & $"
    sub.mkdir(parents=True)
    (sub / "train.mat").write_bytes(b"123")
    (sub / "empty").mkdir()
    (sub / ".dot").write_bytes(b"1")
    (folder / "back").symlink_to(folder)
    (folder / "external").symlink_to(outside)
    (folder / "dangling").symlink_to("gone")
    (root / "alias").symlink_to(outside)
    (root / "another.txt").write_text("xx")
    os.link(kept, sub / "hard1")
    os.link(kept, sub / "hard2")
    names = ["index", "alias", "another.txt"]
    with client(root, names) as call:
        assert call("scan") == dict(phase="ready", files=5, dirs=3, links=4, hidden=1, bytes=14)
        # Disconnect from the preview without sending commit.
    assert (sub / ".dot").read_bytes() == b"1"
    with client(root, names) as call:
        assert call("scan")["phase"] == "ready"
        assert call("next")["phase"] == "error"
    with client(root, names) as call:
        assert call("commit")["phase"] == "error"
    assert folder.is_dir() and kept.read_text() == "keep"
    with client(root, names) as call:
        assert call("scan")["phase"] == "ready"
        assert commit(call) == dict(phase="done", done=12)
    assert list(root.iterdir()) == [outside] and kept.read_text() == "keep"


def verify_changes(root):
    before = root / "before"
    before.write_text("kept")
    folder = root / "index"
    sub = folder / "nested"
    sub.mkdir(parents=True)
    file = sub / "model.py"
    file.write_bytes(b"a")
    names = ["before", "index"]
    with client(root, names) as call:
        assert call("scan")["phase"] == "ready"
        file.write_bytes(b"changed")
        result = commit(call)
        assert result["phase"] == "error" and result["done"] == 0, result
    with client(root, names) as call:
        assert call("scan")["phase"] == "ready"
        (sub / ".new").touch()
        result = commit(call)
        assert result["phase"] == "error" and result["done"] == 0, result
    rival = root / "other"
    with client(root, names) as call:
        assert call("scan")["phase"] == "ready"
        sub.rename(rival)
        sub.symlink_to(rival)
        result = commit(call)
        assert result["phase"] == "error" and result["done"] == 0, result
    assert before.is_file() and (rival / "model.py").read_bytes() == b"changed"
    sub.unlink()
    rival.rename(sub)
    with client(root, names, substitute_mount=True) as call:
        result = call("scan")
        assert result["phase"] == "error" and "挂载点" in result["message"], result
    os.mkfifo(sub / "fifo")
    with client(root, names) as call:
        result = call("scan")
        assert result["phase"] == "error" and "特殊" in result["message"], result
    assert before.is_file() and file.is_file()


def invalid(root):
    name = "before"
    for bad in ("", ".", "..", "/", "../before", "before/x", "unsafe\n"):
        with client(root, [name], update=lambda c: c["entries"][0].update(name=bad), denied=True):
            pass
    with client(root, [name, name], denied=True):
        pass
    alias = root / "symlink"
    alias.symlink_to(root)
    with client(alias, [name], denied=True):
        pass
    with client(root, [name], update=lambda c: c["entries"][0].update(mtime=0)) as call:
        assert call("scan")["phase"] == "error"
    assert (root / name).is_file()


def chunks(root):
    large = root / "large"
    large.mkdir()
    for i in range(600):
        (large / str(i)).touch()
    with client(root, ["large", "before"]) as call:
        assert call("scan")["files"] == 601
        reply = call("commit")
        while reply["phase"] == "checking":
            reply = call("next")
        assert reply["phase"] == "progress" and 0 < reply["done"] <= 512, reply
        # Closing while awaiting the next chunk does not delete other entries.
    count = len(list(large.iterdir()))
    assert count == 600 - reply["done"]
    assert (root / "before").is_file()
    with client(root, ["large"]) as call:
        assert call("scan")["files"] == count
        assert commit(call) == dict(phase="done", done=count + 1)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp).resolve()
        basic(home)
        verify_changes(home)
        invalid(home)
        chunks(home)
    print("Passed guarded recursive delete, links, changes, mount boundaries, batch ordering and disconnect.")
