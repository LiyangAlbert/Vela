# One trusted, ephemeral program per SSH channel. No shell path arguments.
# stdin is a line protocol. An interrupted operation may only remove its own
# unpublished staging entries. Source removal requires separate clean requests.
import ctypes
import errno
import json
import os
import secrets
import stat
import sys
import time
from contextlib import contextmanager

CHUNK = 4 << 20
READ = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
DIRECTORY = READ | os.O_DIRECTORY
MAX_SAFE = (1 << 53) - 1


class Refused(Exception):
    pass


def check(condition, message="路径已变化，请刷新后重试"):
    if not condition:
        raise Refused(message)


def send(value):
    print(json.dumps(value, ensure_ascii=True, separators=(",", ":")), flush=True)


def receive():
    line = sys.stdin.buffer.readline(262144)
    if not line:
        raise EOFError()
    return json.loads(line)


def valid(name):
    return (name not in ("", ".", "..") and "/" not in name and
            all(ord(c) >= 32 and not 127 <= ord(c) <= 159 and
                not 0xd800 <= ord(c) <= 0xdfff and c != "\ufffd" for c in name))


def split(path):
    parts = path.split("/")
    check(len(parts) > 1 and parts[0] == "" and len(path) <= 16384 and all(map(valid, parts[1:])))
    return parts[1:]


def identity(info):
    return info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode)


def version(info):
    return identity(info), info.st_size, info.st_mtime_ns, info.st_ctime_ns


def info_at(parent, name):
    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
    check(stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode), "目录包含链接或特殊文件，已停止复制")
    return info


@contextmanager
def folder(root, parts, known=None, side=0):
    fd = os.dup(root)
    try:
        for i, part in enumerate(parts):
            sub = os.open(part, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = sub
            if known is not None:
                expected = known[tuple(parts[1:i+1])][side]
                check(identity(os.fstat(fd)) == identity(expected))
        yield fd
    finally:
        os.close(fd)


def mount_id(fd):
    # st_dev alone does not distinguish Linux bind mounts.
    with open("/proc/self/fdinfo/" + str(fd), "r", encoding="ascii") as f:
        for line in f:
            if line.startswith("mnt_id:"):
                return int(line.split()[1])
    raise Refused("无法确认挂载边界，请保留原件")


def rename_function():
    fn = ctypes.CDLL(None, use_errno=True).renameat2
    fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    fn.restype = ctypes.c_int
    return fn


def local_copy(left, right, size):
    # In-kernel copy when supported. Fall back to bounded server-local I/O
    # on different filesystems, old kernels or unsupported network mounts.
    fast = getattr(os, "copy_file_range", None)
    count = 0
    while count < size:
        n = min(CHUNK, size-count)
        if fast:
            try:
                written = fast(left, right, n)
            except OSError as e:
                if e.errno not in (errno.EXDEV, errno.EINVAL, errno.ENOSYS, errno.EOPNOTSUPP, errno.EPERM):
                    raise
                written = 0
            if not written:
                fast = None
                continue
        else:
            data = memoryview(os.read(left, n))
            written = len(data)
            check(written, "读取源文件时文件变短")
            while data:
                sent = os.write(right, data)
                check(sent > 0, "目标文件写入不完整")
                data = data[sent:]
        count += written
        yield written


def equal_blocks(left, right, size):
    # Buffered readers handle short reads without treating them as EOF.
    with os.fdopen(os.dup(left), "rb") as a, os.fdopen(os.dup(right), "rb") as b:
        while size:
            n = min(size, CHUNK)
            block = a.read(n)
            check(len(block) == n and block == b.read(n), "文件内容不一致，已停止操作")
            size -= n
            yield n


class Job:
    def __init__(self, config, source, target, src, dst, publish):
        self.src, self.dst = src, dst
        self.source, self.target = source, target
        self.move = config.get("move") is True
        self.rename = publish
        self.initial = info_at(src, source)
        hint = config["expected"]
        check(hint["size"] == self.initial.st_size and hint["mtime"] == self.initial.st_mtime_ns // 10**9
              and hint["dir"] == stat.S_ISDIR(self.initial.st_mode))
        self.src_id, self.dst_id = identity(os.fstat(src)), identity(os.fstat(dst))
        self.mount = mount_id(src) if self.move else None
        self.origin, self.dest = split(config["path"]), split(config["to"])
        self.stage = ".vela-copy-" + secrets.token_hex(16)
        self.tree = {}
        self.created = []
        self.total = self.files = self.completed = self.done = 0
        self.published = False
        self.last = 0
        self.phase = "scan"
        self.name = ""

    def update(self, phase=None):
        if phase:
            self.phase, self.done, self.name = phase, 0, ""
        self.last = time.monotonic()
        return dict(phase=self.phase, done=self.done, total=self.total, files=self.files,
                    completed=self.completed, name=self.name)

    def tick(self):
        if time.monotonic()-self.last >= 0.35:
            yield self.update()

    def roots(self):
        for parts, key in [(self.origin, self.src_id), (self.dest, self.dst_id)]:
            with folder(ROOT, parts[:-1]) as parent:
                check(identity(os.fstat(parent)) == key)

    def parent(self, suffix, side):
        root = self.src if not side else self.dst
        base = self.source if not side else self.target if self.published else self.stage
        return folder(root, ([base]+list(suffix))[:-1], self.tree, side)

    def leaf(self, suffix, side):
        if suffix:
            return suffix[-1]
        return self.source if not side else self.target if self.published else self.stage

    def same_mount(self, p, name):
        if self.move:
            fd = os.open(name, os.O_PATH | os.O_NOFOLLOW, dir_fd=p)
            try:
                check(mount_id(fd) == self.mount, "源目录包含挂载点，请改用复制并保留原件")
            finally:
                os.close(fd)

    def scan(self):
        todo = [()]
        seen = set()
        chars = 0
        for key in todo:
            with self.parent(key, 0) as p:
                name = self.leaf(key, 0)
                st = info_at(p, name)
                self.same_mount(p, name)
                if not key:
                    check(version(st) == version(self.initial))
                self.tree[key] = [st, None]
                if stat.S_ISDIR(st.st_mode):
                    check(identity(st) != self.dst_id and identity(st) not in seen, "不能向子目录或重复挂载的目录复制")
                    seen.add(identity(st))
                    with folder(p, [name]) as fd:
                        check(version(os.fstat(fd)) == version(st))
                        with os.scandir(fd) as items:
                            for i, item in enumerate(items):
                                sub = key + (item.name,)
                                chars += sum(len(x)+1 for x in sub)
                                check(valid(item.name), "目录内包含不支持的文件名")
                                check(i < 20000 and len(todo) < 50000 and len(sub) <= 128
                                      and chars <= 8388608, "目录过大或过深，请分批操作")
                                todo.append(sub)
                                if i % 256 == 0:
                                    yield from self.tick()
                else:
                    self.total += st.st_size
                    self.files += 1
                    check(self.total <= MAX_SAFE, "文件总大小超出范围")
                    if self.move:
                        check(st.st_nlink == 1, "源文件有多个硬链接，请改用复制并保留原件")
            yield from self.tick()

    def pair(self, key, copying=False, remove=False):
        st, saved = self.tree[key]
        self.name = "/".join(key) or self.source
        a, b = self.leaf(key, 0), self.leaf(key, 1)
        with self.parent(key, 0) as p, self.parent(key, 1) as q:
            if stat.S_ISDIR(st.st_mode):
                check(identity(info_at(p, a)) == identity(st))
                if copying:
                    os.mkdir(b, 0o700, dir_fd=q)
                    self.tree[key][1] = info_at(q, b)
                    self.created.append(key)
                else:
                    check(identity(info_at(q, b)) == identity(saved))
                    if remove:
                        self.same_mount(p, a)
                        os.rmdir(a, dir_fd=p)
                yield from self.tick()
                return
            l = os.open(a, READ, dir_fd=p)
            try:
                check(version(os.fstat(l)) == version(st), "源文件已改变，请停止写入后重试")
                if copying:
                    r = os.open(b, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                                0o600 | (st.st_mode & 0o100), dir_fd=q)
                else:
                    r = os.open(b, READ, dir_fd=q)
                try:
                    if copying:
                        self.tree[key][1] = os.fstat(r)
                        self.created.append(key)
                        stream = local_copy(l, r, st.st_size)
                    else:
                        check(version(os.fstat(r)) == version(saved), "目标副本已改变")
                        stream = equal_blocks(l, r, st.st_size)
                    for n in stream:
                        self.done += n
                        yield from self.tick()
                    if copying:
                        os.fsync(r)
                        check(os.fstat(r).st_size == st.st_size, "目标副本大小不完整")
                        self.tree[key][1] = os.fstat(r)
                        self.completed += 1
                    check(version(os.fstat(l)) == version(st) == version(info_at(p, a)), "源文件在操作中已改变")
                    check(version(os.fstat(r)) == version(self.tree[key][1]) == version(info_at(q, b)), "目标副本在操作中已改变")
                    if remove:
                        # A large comparison may span several requests. The
                        # directory descriptors may still refer to a tree
                        # since moved elsewhere. Resolve both names afresh.
                        self.roots()
                        with self.parent(key, 0) as left, self.parent(key, 1) as right:
                            check(version(info_at(left, a)) == version(st) and
                                  version(info_at(right, b)) == version(saved),
                                  "文件位置或内容已变化，已保留原件")
                        self.same_mount(p, a)
                        os.unlink(a, dir_fd=p)
                finally:
                    os.close(r)
            finally:
                os.close(l)
        yield from self.tick()

    def prepare(self):
        yield from self.scan()
        yield self.update("transfer")
        for key in self.tree:
            yield from self.pair(key, copying=True)
        yield self.update("compare")
        for key, pair in self.tree.items():
            if stat.S_ISDIR(pair[0].st_mode):
                with self.parent(key, 1) as q:
                    info = info_at(q, self.leaf(key, 1))
                    check(identity(info) == identity(pair[1]))
                    if self.move:
                        with folder(q, [self.leaf(key, 1)]) as fd:
                            os.fsync(fd)
                    pair[1] = info
            yield from self.pair(key)
        yield self.update("ready")

    def publish(self):
        self.roots()
        for key, pair in self.tree.items():
            for side in (0, 1):
                with self.parent(key, side) as p:
                    check(version(info_at(p, self.leaf(key, side))) == version(pair[side]),
                          "发布前源文件或副本已改变，已停止操作")
        result = self.rename(self.dst, os.fsencode(self.stage), self.dst, os.fsencode(self.target), 1)
        if result != 0:
            e = ctypes.get_errno()
            raise OSError(e, os.strerror(e))
        self.published = True
        if self.move:
            os.fsync(self.dst)
        # rename changes the root ctime, but must preserve inode and contents.
        old = self.tree[()][1]
        new = info_at(self.dst, self.target)
        check(identity(old) == identity(new) and old.st_size == new.st_size and old.st_mtime_ns == new.st_mtime_ns)
        self.tree[()][1] = new

    def clean(self):
        for key in reversed(self.tree):
            self.roots()
            yield from self.pair(key, remove=True)

    def rollback(self):
        if self.published:
            return
        for key in reversed(self.created):
            try:
                with self.parent(key, 1) as p:
                    b = self.leaf(key, 1)
                    info = info_at(p, b)
                    if identity(info) == identity(self.tree[key][1]):
                        (os.rmdir if stat.S_ISDIR(info.st_mode) else os.unlink)(b, dir_fd=p)
            except (OSError, Refused):
                pass

    def run(self, proof):
        prepare = self.prepare()
        clean = self.clean()
        try:
            send(dict(phase="hello", proof=proof))
            while True:
                action = receive()["action"]
                # Budget disk work independently of SSH round-trip time
                # and time paused by the user.
                self.last = time.monotonic()
                if action == "cancel" and not self.published:
                    return dict(phase="cancelled")
                if action == "next" and not self.published and self.phase != "ready":
                    send(next(prepare))
                elif action == "publish" and self.phase == "ready" and not self.published:
                    self.publish()
                    if not self.move:
                        return dict(phase="done")
                    send(self.update("saved"))
                elif action == "clean" and self.move and self.published:
                    if self.phase == "saved":
                        self.update("cleanup")
                    result = next(clean, None)
                    if result is None:
                        return dict(phase="done")
                    send(result)
                else:
                    raise Refused("操作顺序无效，已停止")
        finally:
            prepare.close()
            clean.close()
            self.rollback()


def run():
    config = receive()
    a, b, m = (split(config[k]) for k in ("path", "to", "marker"))
    check(a != b and b[:len(a)] != a and a[:len(b)] != b and b[:-1] == m[:-1])
    check(m[-1].startswith(".vela-proof-"))
    with folder(ROOT, a[:-1]) as src, folder(ROOT, b[:-1]) as dst:
        with os.fdopen(os.open(m[-1], READ, dir_fd=dst), "rb") as f:
            check(stat.S_ISREG(os.fstat(f.fileno()).st_mode))
            proof = f.read(128).decode("ascii")
        job = Job(config, a[-1], b[-1], src, dst, rename_function())
        return job.run(proof)


MESSAGES = {errno.ENOSPC: "目标磁盘空间不足", errno.EDQUOT: "目标磁盘配额不足",
            errno.EACCES: "源或目标目录权限不足", errno.EPERM: "服务器拒绝操作",
            errno.EEXIST: "目标已存在，未覆盖", errno.EROFS: "文件系统为只读",
            errno.ENOENT: "文件或目录已改变", errno.ENOTEMPTY: "源目录出现新内容，保留剩余原件",
            errno.ELOOP: "路径包含符号链接，已停止操作"}


if __name__ == "__main__":
    os.umask(0o077)
    ROOT = os.open("/", DIRECTORY)
    try:
        try:
            answer = run()
        except EOFError:
            sys.exit(0)
        except Refused as error:
            answer = dict(phase="error", message=str(error))
        except OSError as error:
            answer = dict(phase="error", message=MESSAGES.get(error.errno, "服务器读写失败，错误号 %s" % error.errno))
        except Exception:
            answer = dict(phase="error", message="服务器无法完成本次操作")
        send(answer)
    finally:
        os.close(ROOT)
