"""Exercise the Linux detached copy helper with disposable files and no SSH."""
import ctypes
import json
import os
from pathlib import Path
import secrets
import select
import subprocess
import sys
import tempfile
import time


NATIVE = Path(__file__).resolve().parents[1] / 'native'
FINISHED = {'success', 'failed', 'interrupted', 'cancelled'}


def helper(slow=False, interrupt=False):
    code = (NATIVE / 'server_copy.py').read_text(encoding='utf8')
    worker = (NATIVE / 'background_copy.py').read_text(encoding='utf8')
    if interrupt:
        # Crash only the disposable worker, after its launch was acknowledged.
        assert worker.count('self.worker()') == 1
        worker = worker.replace('self.worker()', 'os._exit(42)')
    if slow:
        # Let the tiny synthetic input span several progress updates.
        assert code.count('        yield written\n') == 1
        code = code.replace('        yield written\n', '        time.sleep(0.13)\n        yield written\n')
    return "__name__='vela_transfer'\n" + code + "\n__name__='__main__'\n" + worker


def reap():
    """Only the stand-alone test runner's own adopted workers are awaited."""
    while True:
        try:
            if os.waitpid(-1, os.WNOHANG)[0] == 0:
                return False
        except ChildProcessError:
            return True


class Client:
    def __init__(self, home):
        self.home = home
        self.ids = set()

    def call(self, request, marker=None, proof=None, slow=False, disconnect=False, interrupt=False):
        # Each call is a fresh connection. In particular, the parent process
        # and all three of its pipes must close before polling the next state.
        reap()
        env = {'HOME': str(self.home), 'TMPDIR': str(self.home), 'PATH': os.defpath}
        with subprocess.Popen([sys.executable, '-I', '-S', '-u', '-X', 'utf8', '-c', helper(slow, interrupt)],
                              cwd=self.home, env=env, stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
            try:
                packet = json.dumps(request).encode() + b'\n'
                if marker is not None:
                    proc.stdin.write(packet)
                    proc.stdin.flush()
                    assert select.select([proc.stdout], [], [], 5)[0], 'no handshake'
                    line = proc.stdout.readline()
                    if not line:
                        raise AssertionError(proc.communicate(timeout=2))
                    hello = json.loads(line)
                    assert hello.get('phase') == 'hello' and hello.get('proof') == proof, hello
                    marker.unlink()
                    packet = b'' if disconnect else b'{"action":"submit"}\n'
                out, err = proc.communicate(packet, timeout=5)
                assert not proc.returncode and not err, (proc.returncode, out, err)
                if disconnect:
                    assert not out
                    return
                return json.loads(out)
            finally:
                if proc.poll() is None:
                    proc.kill()

    def submit(self, source, target, *, move=False, rename=False, slow=False, disconnect=False, interrupt=False):
        job_id = secrets.token_hex(16)
        self.ids.add(job_id)
        st = source.lstat()
        proof = secrets.token_hex(16)
        marker = target.parent / ('.vela-proof-' + secrets.token_hex(16))
        with os.fdopen(os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
            f.write(proof)
        config = dict(op='start', id=job_id, path=str(source), to=str(target), move=move,
                      expected=dict(dir=source.is_dir(), size=st.st_size, mtime=st.st_mtime_ns // 10**9),
                      marker=str(marker), limit=1, kept=False, renameOnly=rename)
        reply = self.call(config, marker, proof, slow, disconnect, interrupt)
        if not disconnect:
            assert reply.get('job', {}).get('id') == job_id, reply
        return job_id

    def jobs(self):
        reply = self.call(dict(op='list'))
        jobs = reply['jobs']
        by_id = {job['id']: job for job in jobs}
        assert len(by_id) == len(jobs) and by_id.keys() <= self.ids, reply
        return by_id

    def control(self, job_id, action):
        result = self.call(dict(op='control', id=job_id, action=action))
        assert result.get('ok') or result.get('job', {}).get('id') == job_id, result
        return result

    def until(self, job_id, status):
        deadline = time.monotonic() + 15
        while True:
            job = self.jobs()[job_id]
            if status == 'transferring':
                if job['phase'] == 'transfer' and 0 < job['done'] < job['total']:
                    return job
            elif job['status'] == status:
                return job
            assert job['status'] not in FINISHED and time.monotonic() < deadline, (status, job)
            time.sleep(0.05)

    def close(self):
        if reap():
            return
        try:
            for job in self.jobs().values():
                if job['status'] not in FINISHED:
                    self.call(dict(op='control', id=job['id'], action='cancel'))
        finally:
            deadline = time.monotonic() + 10
            while not reap():
                assert time.monotonic() < deadline, 'worker did not exit'
                time.sleep(0.05)


def exercise(client):
    source = client.home / "项目名 ' 01"
    source.mkdir()
    target = client.home / '目标目录'
    target.mkdir()
    (source / 'empty').mkdir()
    (source / '.hidden').touch()
    payload = os.urandom((4 << 20) + 519)
    (source / 'data.mat').write_bytes(payload)
    assert not client.jobs()
    assert client.submit(source, target / 'never', disconnect=True) not in client.jobs()
    assert not list(target.iterdir())
    interrupted = client.submit(source, target / 'lost', interrupt=True)
    assert client.until(interrupted, 'interrupted')['error']
    assert client.jobs()[interrupted]['status'] == 'interrupted'
    assert not list(target.iterdir())

    copied = target / 'copy'
    job_id = client.submit(source, copied)
    job = client.until(job_id, 'success')
    assert job['total'] == len(payload) and job['done'] == len(payload), job
    assert (source / 'data.mat').read_bytes() == (copied / 'data.mat').read_bytes() == payload
    assert (copied / 'empty').is_dir() and (copied / '.hidden').read_bytes() == b''
    client.control(job_id, 'forget')
    assert job_id not in client.jobs() and (copied / 'data.mat').exists()

    moved = target / 'moved'
    client.until(client.submit(source, moved, move=True), 'success')
    assert not source.exists() and (moved / 'data.mat').read_bytes() == payload
    inode = moved.stat().st_ino
    renamed = target / 'renamed'
    client.until(client.submit(moved, renamed, move=True, rename=True), 'success')
    assert not moved.exists() and renamed.stat().st_ino == inode
    assert (renamed / 'data.mat').read_bytes() == payload

    # One job stays busy long enough to prove the submit process exited,
    # pause, reconnect separately, observe no movement and resume the copy.
    large = client.home / 'large.mat'
    with large.open('wb') as f:
        for _ in range(14):
            f.write(payload)
    resumed = target / 'resumed'
    job_id = client.submit(large, resumed, slow=True)
    client.until(job_id, 'transferring')
    # limit=1. Cancelling a waiting item must not touch the active one.
    queued = client.submit(copied, target / 'waiting')
    assert client.jobs()[queued]['status'] == 'queued'
    client.control(queued, 'cancel')
    client.control(job_id, 'pause')
    paused = client.until(job_id, 'paused')
    client.until(queued, 'cancelled')
    assert not (target / 'waiting').exists()
    time.sleep(0.5)
    assert client.jobs()[job_id]['done'] == paused['done'] and not resumed.exists()
    client.control(job_id, 'resume')
    client.until(job_id, 'success')
    with resumed.open('rb') as f:
        for _ in range(14):
            assert f.read(len(payload)) == payload
        assert f.read(1) == b''

    # Every adverse case must leave a recoverable original and no published
    # partial file, including collisions after admission to the queue.
    for name in ('cancel', 'conflict', 'changed'):
        dst = target / name
        job_id = client.submit(large, dst, slow=True, move=True)
        client.until(job_id, 'transferring')
        if name == 'cancel':
            client.control(job_id, 'cancel')
            client.until(job_id, 'cancelled')
        else:
            if name == 'changed':
                with large.open('r+b') as f:
                    f.write(bytes([payload[0] ^ 1]))
            else:
                dst.write_bytes(b'other')
            assert client.until(job_id, 'failed')['error']
        assert large.exists()
        if name == 'conflict':
            assert dst.read_bytes() == b'other'
        else:
            assert not dst.exists()
        with large.open('rb') as f:
            assert f.read(1) == bytes([payload[0] ^ (name == 'changed')])
        assert not list(target.glob('.vela-*'))

    (copied / 'link').symlink_to(large)
    bad = target / 'unsafe'
    assert client.until(client.submit(copied, bad), 'failed')['error']
    assert not bad.exists() and (copied / 'link').is_symlink() and not list(target.glob('.vela-*'))


if __name__ == '__main__':
    if sys.platform != 'linux':
        raise SystemExit('This test requires Linux.')
    # Become a subreaper so even double-forked helpers can be reaped by this
    # temporary test runner instead of relying on the container's PID 1.
    assert ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) == 0
    with tempfile.TemporaryDirectory(prefix='vela-background-') as temporary:
        instance = Client(Path(temporary).resolve())
        try:
            exercise(instance)
        finally:
            instance.close()
    print('Detached copy, move, rename, reconnect, pause/resume, cancellation and failure handling passed.')
