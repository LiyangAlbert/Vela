# Appended to server_copy.py by the native bridge. Each task owns exactly
# one set of open directory handles and a unique live lock. History is data,
# never an instruction to restart a job or delete a file.
import fcntl
import re
import select
import signal

ACTIVE = ("queued", "paused", "running")
LOCKED = ("finalize", "cleanup")
HISTORY = 100
ID = re.compile("[a-f0-9]{32}")


def ms():
    return time.time_ns() // 1000000


def lookup_id(value):
    check(isinstance(value, str) and ID.fullmatch(value), "后台任务编号无效")
    return value


def state_directory(create):
    home = os.path.realpath(os.path.expanduser("~"))
    check(home.startswith("/"))
    path = home
    for index, entry in enumerate((".vela", "transfers-v1")):
        path = os.path.join(path, entry)
        if create:
            try:
                os.mkdir(path, 0o700)
            except FileExistsError:
                pass
        st = os.lstat(path)
        check(stat.S_ISDIR(st.st_mode) and st.st_uid == os.geteuid()
              and not st.st_mode & (0o077 if index else 0o022), "后台记录目录权限不符合要求")
    return path


@contextmanager
def registry():
    # Open independently on both sides of fork. Atomic small JSON records are
    # replaced only while this directory lock is held.
    fd = os.open(STORE, DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def filename(key, ending=".json"):
    return os.path.join(STORE, lookup_id(key) + ending)


def read_state(key):
    with os.fdopen(os.open(filename(key), READ), "rb") as f:
        st = os.fstat(f.fileno())
        check(stat.S_ISREG(st.st_mode) and st.st_size <= 196608 and st.st_uid == os.geteuid())
        row = json.load(f)
        check(row["id"] == key)
        return row


def write_state(row):
    destination = filename(row["id"])
    temporary = destination + "." + secrets.token_hex(6)
    with open(temporary, "x", encoding="utf-8") as f:
        try:
            json.dump(row, f, ensure_ascii=False, separators=(",", ":"))
            f.flush()
            if row["status"] not in ACTIVE or row["phase"] in LOCKED:
                os.fsync(f.fileno())
            os.replace(temporary, destination)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise


def missing_worker(key):
    try:
        fd = os.open(filename(key, ".live"), READ)
    except FileNotFoundError:
        return True
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True
    finally:
        os.close(fd)


def drop_lock(key):
    try:
        os.unlink(filename(key, ".live"))
    except FileNotFoundError:
        pass


def reconcile(row):
    if row["status"] in ACTIVE and missing_worker(row["id"]):
        row.update(status="interrupted", speed=0, ended=ms(), updated=ms(), request="",
                   error="服务器进程已结束，结果未确认。请核对源目录和目标目录，不会自动重试。")
        write_state(row)
        drop_lock(row["id"])
    return row


def all_records(prune=False):
    rows = []
    for name in os.listdir(STORE):
        if not name.endswith(".json") or not ID.fullmatch(name[:-5]):
            continue
        try:
            rows.append(reconcile(read_state(name[:-5])))
        except (ValueError, KeyError, TypeError, Refused):
            continue
    rows.sort(key=lambda r: (r["started"], r["id"]), reverse=True)
    if prune:
        past = [r for r in rows if r["status"] not in ACTIVE]
        for row in past[HISTORY:]:
            os.unlink(filename(row["id"]))
            drop_lock(row["id"])
            rows.remove(row)
    return rows


def control(config):
    key, action = lookup_id(config["id"]), config["action"]
    with registry():
        row = reconcile(read_state(key))
        if action == "forget":
            check(row["status"] not in ACTIVE, "任务仍在执行，无法清除记录")
            os.unlink(filename(key))
            drop_lock(key)
            return {"ok": True}
        check(action in ("pause", "resume", "cancel"), "未知的后台操作")
        if row["status"] in ACTIVE:
            check(row["phase"] not in LOCKED, "正在保存或清理原件，不能再取消或暂停")
            if row.get("request") != "cancel":
                row["request"] = action
                write_state(row)
        return {"job": row}


class Cancelled(Exception):
    pass


def error_text(e):
    if isinstance(e, Refused):
        return str(e)
    if isinstance(e, OSError):
        return MESSAGES.get(e.errno, "服务器读写失败，错误号 %s" % e.errno)
    return "服务器未能完成操作，请核对两处路径"


class Background:
    def __init__(self, config, job):
        self.key = lookup_id(config["id"])
        self.job = job
        self.limit = max(1, min(3, int(config.get("limit", 2))))
        self.rename = config.get("renameOnly") is True
        self.last_phase, self.last_done, self.last_at = "", 0, 0
        self.row = dict(id=self.key, path=config["path"], to=config["to"],
                        move=config.get("move") is True, renameOnly=self.rename,
                        kept=config.get("kept") is True, dir=stat.S_ISDIR(job.initial.st_mode),
                        status="queued", phase="scan", started=ms(), updated=ms(), ended=0,
                        files=0, completed=0, done=0, total=0, current="", speed=0, error="", request="")

    def reserve(self):
        row = self.row
        with registry():
            if os.path.lexists(filename(self.key)):
                raise Refused("任务编号已提交，请在传输队列查看原记录")
            rows = all_records(True)
            active = [r for r in rows if r["status"] in ACTIVE]
            check(len(active) < 32, "后台队列已满，请等部分任务结束后再提交")
            def overlap(a, b):
                return a == b or a.startswith(b + "/") or b.startswith(a + "/")
            for other in active:
                check(not (overlap(other["to"], row["to"]) or overlap(other["to"], row["path"])
                           or overlap(other["path"], row["to"]) or
                           ((other["move"] or row["move"]) and overlap(other["path"], row["path"]))),
                      "相关路径已有后台传输，请等待完成后再操作")
            lock = os.open(filename(self.key, ".live"), os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                write_state(row)
            except BaseException:
                os.close(lock)
                drop_lock(self.key)
                raise
            return lock

    def slot(self):
        active = [r for r in all_records() if r["status"] in ACTIVE and r["id"] != self.key]
        before = [r for r in active if r["status"] == "running" or
                  (r["status"] == "queued" and (r["started"], r["id"]) < (self.row["started"], self.key))]
        return len(before) < self.limit

    def progress(self, phase):
        row, job = self.row, self.job
        done = job.done if phase in ("transfer", "compare", "cleanup") else 0
        when = time.monotonic()
        rate = 0
        if phase == self.last_phase and done > self.last_done:
            rate = int((done-self.last_done)/max(0.001, when-self.last_at))
        self.last_phase, self.last_done, self.last_at = phase, done, when
        row.update(phase=phase, files=job.files, total=job.total, done=done,
                   completed=job.completed, current=job.name[-512:], speed=rate, updated=ms())

    def checkpoint(self, phase):
        row = self.row
        self.progress(phase)
        while True:
            with registry():
                old = read_state(self.key)
                request = old.get("request", "")
                if request == "cancel":
                    raise Cancelled()
                status = old["status"]
                if request == "pause":
                    status = "paused"
                elif request == "resume" and status == "paused":
                    status = "queued"
                if status == "queued" and self.slot():
                    status = "running"
                if status != "running":
                    self.last_phase, row["speed"] = "", 0
                    # A pause may have arrived just before the publishing
                    # boundary. Keep it controllable until work is resumed.
                    if phase in LOCKED:
                        row.update(phase=old["phase"], done=old["done"], current=old["current"])
                else:
                    row["phase"] = phase
                if request or status == "running" or status != old["status"] or ms()-old["updated"] > 15000:
                    row.update(status=status, request="", updated=ms())
                    write_state(row)
                if status == "running":
                    return
            time.sleep(0.55 if status == "queued" else 0.8)

    def instant_move(self):
        j = self.job
        self.checkpoint("finalize")
        j.roots()
        check(version(info_at(j.src, j.source)) == version(j.initial))
        if j.rename(j.src, os.fsencode(j.source), j.dst, os.fsencode(j.target), 1):
            e = ctypes.get_errno()
            raise OSError(e, os.strerror(e))
        j.published = True
        if stat.S_ISREG(j.initial.st_mode):
            j.total = j.initial.st_size
            j.completed = j.files = 1

    def execute(self):
        job = self.job
        self.checkpoint("scan")
        if self.rename:
            self.instant_move()
            return
        job.last = time.monotonic()
        for update in job.prepare():
            phase = update["phase"]
            self.checkpoint("finalize" if phase == "ready" else phase)
            job.last = time.monotonic()
        job.publish()
        if job.move:
            job.update("cleanup")
            self.checkpoint("cleanup")
            for _ in job.clean():
                self.checkpoint("cleanup")
                job.last = time.monotonic()

    def worker(self):
        row, job = self.row, self.job
        status, error = "success", ""
        try:
            self.execute()
        except Cancelled:
            status = "cancelled"
        except Exception as ex:
            status, error = "failed", error_text(ex)
            if job.published:
                error = "目标已保存，请核对两处路径，原件可能仍有部分保留。" + error
        finally:
            job.rollback()
        row.update(status=status, error=error, request="", speed=0, updated=ms(), ended=ms())
        if status == "success":
            row.update(phase="done", done=job.total, total=job.total, files=job.files,
                       completed=job.completed, current="")
        with registry():
            write_state(row)
            drop_lock(self.key)

    def launch(self):
        # Parent replies only after the detached process owns the job. No SSH
        # descriptors, controlling tty or pending stdin commands are needed.
        lock = self.reserve()
        try:
            rx, tx = os.pipe()
            try:
                pid = os.fork()
            except BaseException:
                os.close(rx)
                os.close(tx)
                raise
            if pid == 0:
                try:
                    os.close(rx)
                    signal.signal(signal.SIGHUP, signal.SIG_IGN)
                    os.setsid()
                    os.chdir("/")
                    null = os.open(os.devnull, os.O_RDWR)
                    for fd in (0, 1, 2):
                        os.dup2(null, fd)
                    os.close(null)
                    # Lost start receipts must not turn a submitted operation
                    # into an automatic retry or cancel the confirmed intent.
                    try:
                        os.write(tx, b"1")
                    except BrokenPipeError:
                        pass
                    os.close(tx)
                    self.worker()
                finally:
                    os._exit(0)
            os.close(tx)
            try:
                if not select.select([rx], [], [], 10)[0] or os.read(rx, 1) != b"1":
                    raise Refused("未收到后台进程确认，请重连查看记录，勿重复提交")
            finally:
                os.close(rx)
        finally:
            os.close(lock)
        return {"job": self.row}


def submit(config):
    a, b, m = (split(config[k]) for k in ("path", "to", "marker"))
    check(a != b and b[:len(a)] != a and a[:len(b)] != b and b[:-1] == m[:-1])
    check(m[-1].startswith(".vela-proof-"))
    renaming = config.get("renameOnly") is True
    check(not renaming or config.get("move") is True)
    if (not hasattr(os, "fork") or not sys.platform.startswith("linux") or
            not hasattr(ctypes.CDLL(None), "renameat2")):
        return {"phase": "unavailable"}
    with folder(ROOT, a[:-1]) as src, folder(ROOT, b[:-1]) as dst:
        if renaming:
            try:
                if mount_id(src) != mount_id(dst):
                    return {"phase": "unavailable"}
            except (OSError, Refused):
                return {"phase": "unavailable"}
        with os.fdopen(os.open(m[-1], READ, dir_fd=dst), "rb") as f:
            check(stat.S_ISREG(os.fstat(f.fileno()).st_mode))
            proof = f.read(128).decode("ascii")
        job = Job(config, a[-1], b[-1], src, dst, rename_function())
        for key in ("path", "to"):
            p = config[key]
            check(p != STORE and not p.startswith(STORE+"/") and not STORE.startswith(p+"/"),
                  "无法在后台传输任务记录目录或其上级目录")
        task = Background(config, job)
        send({"phase": "hello", "proof": proof})
        check(receive().get("action") == "submit", "未确认后台操作")
        try:
            return task.launch()
        except Exception as ex:
            return {"error": error_text(ex)}


def background_main():
    global ROOT, STORE
    os.umask(0o077)
    ROOT = os.open("/", DIRECTORY)
    try:
        config = receive()
        op = config["op"]
        try:
            STORE = state_directory(op == "start")
        except FileNotFoundError:
            if op == "list":
                return {"jobs": []}
            return {"phase": "unavailable"}
        except (OSError, Refused):
            return {"phase": "unavailable", "available": False}
        if op == "start":
            return submit(config)
        if op == "list":
            with registry():
                return {"jobs": all_records(True)}
        if op == "control":
            return control(config)
        raise Refused("未知的后台操作")
    except EOFError:
        sys.exit(0)
    except Exception as ex:
        return {"phase": "error", "error": error_text(ex), "message": error_text(ex)}
    finally:
        os.close(ROOT)


if __name__ == "__main__":
    send(background_main())
