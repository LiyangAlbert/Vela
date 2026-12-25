"""One Linux SSH channel, one read-only plan, one explicit commit.

All names come from JSON or scandir, never shell arguments. EOF is a stop
request. The worker never resumes or expands a committed plan.
"""
import errno
import json
import os
import stat
import sys
import time
from contextlib import contextmanager


class Refused(Exception):
    pass


def check(ok, message="文件或目录已变化，请刷新后重新确认"):
    if not ok:
        raise Refused(message)


def send(**reply):
    print(json.dumps(reply, ensure_ascii=True, separators=(",", ":")), flush=True)


def receive(limit=1024):
    raw = sys.stdin.buffer.readline(limit + 1)
    if not raw or not raw.endswith(b"\n"):
        raise EOFError()
    check(len(raw) <= limit, "删除请求过大，请分批操作")
    return json.loads(raw)


def expect(action):
    check(receive().get("action") == action, "已停止删除")


def valid(name):
    check(isinstance(name, str) and name not in ("", ".", "..") and "/" not in name and
          all(ord(c) >= 32 and not 127 <= ord(c) <= 159 and not 0xd800 <= ord(c) <= 0xdfff
              and c != "\ufffd" for c in name), "不支持此文件名，请检查目录")


def mount(fd):
    # A bind mount can have the same st_dev as the selected directory.
    with open("/proc/self/fdinfo/%d" % fd, encoding="ascii") as f:
        for line in f:
            if line.startswith("mnt_id:"):
                return int(line.split()[1])
    raise Refused("无法确认挂载边界，已停止删除")


def version(st):
    return (st.st_dev, st.st_ino, st.st_mode, st.st_size, st.st_mtime_ns,
            st.st_ctime_ns, st.st_nlink)


@contextmanager
def handle(parent, name, flags):
    fd = os.open(name, flags | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


class Plan:
    def __init__(self):
        self.done = self.count = self.chars = 0
        self.current = ""
        self.totals = dict(files=0, dirs=0, links=0, bytes=0, hidden=0)
        # Dict insertion order is postorder, within the original group order.
        self.tree = {}
        self.hardlinks = {}

    @contextmanager
    def parent(self, key=()):
        # Resolve from the namespace root again, even after a progress pause.
        # Holding an old descriptor alone would also permit deleting a tree
        # moved elsewhere while awaiting confirmation.
        flags = os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW
        fd = os.open("/", flags)
        try:
            for name in self.parts:
                sub = os.open(name, flags, dir_fd=fd)
                os.close(fd)
                fd = sub
            st = os.fstat(fd)
            identity = st.st_dev, st.st_ino, mount(fd)
            if self.anchor is None:
                self.anchor = identity
            check(self.anchor == identity)
            for i, name in enumerate(key):
                sub = os.open(name, flags, dir_fd=fd)
                os.close(fd)
                fd = sub
                check(version(os.fstat(fd)) == self.tree[key[:i+1]])
                self.same_mount(fd)
            yield fd
        finally:
            os.close(fd)

    def same_mount(self, fd):
        check(mount(fd) == self.anchor[2], "选中项包含挂载点，请分开处理")

    def handshake(self, config):
        directory = config["dir"]
        check(directory.startswith("/") and len(directory) <= 16384, "无效的父目录")
        self.parts = directory[1:].split("/") if directory != "/" else []
        for name in self.parts:
            valid(name)
        marker = config["marker"]
        name = os.path.basename(marker)
        valid(name)
        check(marker == os.path.join(directory, name) and name.startswith(".vela-proof-"),
              "无法核对服务器上的目录")
        self.entries = config["entries"]
        check(isinstance(self.entries, list) and 0 < len(self.entries) <= 100000, "请选择有效的项目")
        names = {name}
        for entry in self.entries:
            leaf = entry["name"]
            valid(leaf)
            check(leaf not in names, "请勿重复选择同一路径")
            names.add(leaf)
        self.anchor = None
        with self.parent() as parent, handle(parent, name, os.O_RDONLY | os.O_NONBLOCK) as fd:
            self.same_mount(fd)
            st = os.fstat(fd)
            check(stat.S_ISREG(st.st_mode) and 0 < st.st_size <= 128 and st.st_nlink == 1)
            proof = os.read(fd, 128).decode("ascii")
        send(phase="hello", proof=proof)
        expect("scan")

    def checkpoint(self, phase):
        send(phase=phase, done=self.done, current=self.current)
        expect("next")
        self.tick = time.monotonic()

    def visit(self, parent, key, verify, hint=None):
        self.count += 1
        self.current = "/".join(key)
        self.chars += len(os.fsencode(self.current))
        check(len(key) <= 128 and self.count <= 100000 and self.chars <= 16 << 20,
              "文件夹过大或层级过深，请分批删除")
        with handle(parent, key[-1], os.O_PATH) as fd:
            self.same_mount(fd)
            st = os.fstat(fd)
            before = version(st)
            directory, link = stat.S_ISDIR(st.st_mode), stat.S_ISLNK(st.st_mode)
            check(directory or link or stat.S_ISREG(st.st_mode), "包含特殊文件，请单独处理")
            if hint is not None:
                check(hint["dir"] is directory and hint["link"] is link and
                      hint["size"] == st.st_size and hint["mtime"] == st.st_mtime_ns // 10**9)
            if verify:
                check(self.tree.get(key) == before)
                if time.monotonic() - self.tick >= .35:
                    self.checkpoint("checking")
            else:
                self.totals["dirs" if directory else "links" if link else "files"] += 1
                self.totals["hidden"] += key[-1].startswith(".")
                if not directory and not link:
                    self.totals["bytes"] += st.st_size
                    check(self.totals["bytes"] < 1 << 53, "文件总大小超出范围")
            if directory:
                with handle(fd, ".", os.O_RDONLY | os.O_DIRECTORY) as listing, os.scandir(listing) as items:
                    for item in items:
                        valid(item.name)
                        self.visit(fd, key + (item.name,), verify)
                check(version(os.fstat(fd)) == before)
            if not verify:
                self.tree[key] = before

    def scan(self, verify):
        self.count = self.chars = 0
        self.tick = time.monotonic()
        with self.parent() as parent:
            for entry in self.entries:
                self.visit(parent, (entry["name"],), verify, entry)
        check(self.count == len(self.tree))

    def commit(self):
        self.scan(True)
        self.tick = time.monotonic()
        for key, saved in self.tree.items():
            self.current = "/".join(key)
            with self.parent(key[:-1]) as parent, handle(parent, key[-1], os.O_PATH) as fd:
                self.same_mount(fd)
                st = os.fstat(fd)
                check(version(st) == self.hardlinks.get(saved[:2], saved))
                if stat.S_ISDIR(st.st_mode):
                    os.rmdir(key[-1], dir_fd=parent)
                else:
                    os.unlink(key[-1], dir_fd=parent)
                self.done += 1
                # Removing a child changes the immediate parent. Unlinking a
                # hard link changes the inode's nlink/ctime for its other names.
                if len(key) > 1:
                    self.tree[key[:-1]] = version(os.fstat(parent))
                if not stat.S_ISDIR(st.st_mode) and st.st_nlink > 1:
                    self.hardlinks[saved[:2]] = version(os.fstat(fd))
            if self.done < len(self.tree) and (self.done % 512 == 0 or time.monotonic()-self.tick >= .30):
                self.checkpoint("progress")
        send(phase="done", done=self.done)


MESSAGES = {
    errno.EACCES: "权限不足，请检查目录的读写与执行权限",
    errno.EPERM: "服务器拒绝删除，请检查权限和文件属性",
    errno.ENOENT: "文件或目录已不存在，请刷新后重试",
    errno.ENOTEMPTY: "目录中出现新内容，已保留剩余项目",
    errno.ENOTDIR: "目录类型已变化或路径包含链接",
    errno.ELOOP: "路径包含符号链接，已停止删除",
    errno.EBUSY: "目录是挂载点或正被占用",
    errno.EROFS: "文件系统为只读",
}


def main():
    plan = Plan()
    try:
        config = receive(7 << 20)
        if not sys.platform.startswith("linux") or not hasattr(os, "O_PATH"):
            return send(phase="unavailable")
        plan.handshake(config)
        plan.scan(False)
        send(phase="ready", **plan.totals)
        expect("commit")
        plan.commit()
        return
    except (EOFError, BrokenPipeError):
        return
    except Refused as exc:
        message = str(exc)
    except OSError as exc:
        message = MESSAGES.get(exc.errno, "服务器访问失败，错误号 %s" % exc.errno)
    except Exception:
        message = "无法确认删除范围，操作已停止"
    send(phase="error", message=message, done=plan.done, current=plan.current)


if __name__ == "__main__":
    main()
