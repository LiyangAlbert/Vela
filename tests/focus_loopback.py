"""Linux E2E. Build native/static first. Run as a regular user with
VELA_LOOPBACK_SSH=1 CHROMIUM=... python tests/focus_loopback.py
Requires Go, Playwright and OpenSSH. No external server or saved credentials.
"""
import json
import os
import pwd
import re
import socket
import subprocess as sp
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

STUDIO = Path(__file__).resolve().parents[1]
HOST = '127.0.0.1'
COMMAND = '''set -eu
echo one >> launches
wait_for() {
  for ((i=0; i<600; i++)); do
    [ -d "$VELA_PROJECT_ROOT" ] || exit 1
    [ -e "$1" ] && return 0
    sleep 0.1
  done
  exit 2
}
echo "stage 1 ready"
wait_for offline
echo '{"step":2}' > "$VELA_OUTPUT_DIR/metrics.json"
echo "stage 2 offline"
wait_for finish
echo "stage 3 done"'''


def wait_for(test, name, timeout=6):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if test():
            return
        time.sleep(.05)
    raise AssertionError('Timed out waiting for ' + name)


@contextmanager
def ssh_server(tmp):
    user = pwd.getpwuid(os.getuid()).pw_name
    assert os.getuid() and re.fullmatch('[a-zA-Z0-9_-]+', user)
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    for name in ['host', 'login']:
        sp.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', tmp/name], check=True)
    pin = sp.check_output(['ssh-keygen', '-lf', tmp/'host.pub', '-E', 'sha256'], text=True).split()[1]
    conf = tmp/'sshd_config'
    conf.write_text(f'''ListenAddress {HOST}:{port}
PidFile {tmp}/pid
HostKey {tmp}/host
AuthorizedKeysFile {tmp}/login.pub
AllowUsers {user}
PermitRootLogin no
DisableForwarding yes
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
AuthenticationMethods publickey
Subsystem sftp internal-sftp
LogLevel ERROR
''')
    server = '/usr/sbin/sshd'
    sp.run([server, '-t', '-f', conf], check=True)
    with sp.Popen([server, '-D', '-e', '-f', conf]) as sshd:
        try:
            pidfile = tmp/'pid'
            wait_for(lambda: pidfile.exists() and pidfile.read_text().strip() == str(sshd.pid), 'sshd')
            yield {'chost': HOST, 'cport': str(port), 'cuser': user,
                   'cname': 'Focus lab', 'croot': str(tmp/'项目 test')}, pin
        finally:
            sshd.terminate()


@contextmanager
def workspace(browser, tmp, fields, pin, first=False):
    env = dict(os.environ, HOME=str(tmp), XDG_CONFIG_HOME=str(tmp))
    with sp.Popen([tmp/'vela'], cwd=tmp, env=env, stdout=sp.PIPE, text=True) as bridge:
        try:
            url = bridge.stdout.readline().strip()
            origin = urlsplit(url)
            assert origin.hostname == HOST and origin.scheme == 'http'
            # A new browser context and bridge each time. Only the profile file
            # can provide information about the previous workspace.
            page = browser.new_page(locale='zh-CN', viewport={'width': 1400, 'height': 900})
            page.set_default_timeout(7500)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.route('**/*', lambda route: route.continue_()
                       if urlsplit(route.request.url).netloc == origin.netloc else route.abort())
            page.goto(url)
            page.click('.hero-tools [data-act=connect].dark')
            for name, value in fields.items():
                field = page.locator('#'+name)
                if first:
                    field.fill(value)
                else:
                    expect(field).to_have_value(value)
            if first:
                page.click('[data-login=key]')
            picker = page.locator('#ckey')
            expect(picker).to_be_attached()
            assert picker.evaluate('e=>e.files.length') == 0
            picker.set_input_files(tmp/'login')
            page.click('[data-act=signin]')
            if first:
                expect(page.locator('.finger')).to_have_text(pin)
                page.click('[data-act=trust]')
                expect(page.locator('.hero-path')).to_have_text(fields['croot'])
                page.click('#rail [data-act=nav][data-val=focus]')
            expect(page.locator('#focusInput')).to_be_visible()
            expect(page.locator('#focusDir bdi')).to_have_text(fields['croot'])
            assert not page.locator('#bar [data-act=run]').count()
            yield page, bridge
            assert not errors, errors
            page.close()
        finally:
            if bridge.poll() is None:
                bridge.kill()


def quit_vela(page, bridge):
    page.click('#bar [data-act=search]')
    page.fill('#cmdq', '工作台设置')
    page.press('#cmdq', 'Enter')
    page.click('[data-act=quit]')
    page.click('[data-act=yes]')
    assert bridge.wait(timeout=6) == 0


def exercise(browser, tmp, fields, pin):
    project = Path(fields['croot'])
    project.mkdir()
    profile = tmp/'Vela/servers.json'
    with workspace(browser, tmp, fields, pin, first=True) as (page, bridge):
        page.fill('#focusInput', COMMAND)
        page.press('#focusInput', 'Control+Enter')
        expect(page.locator('#focusLog')).to_have_text('stage 1 ready', timeout=9000)
        expect(page.locator('.f-task .status.running')).to_be_visible()
        expect(page.locator('#focusInput')).to_have_value('')
        job = page.locator('#focusLog').get_attribute('data-id')
        assert re.fullmatch(r'\d{13}-[0-9a-f]{16}', job)
        record = json.loads(profile.read_text())[0]['projects'][0]
        assert record.get('lastView') == 'focus' and record.get('lastJob') == job
        assert not any(word in profile.read_text() for word in ['PRIVATE KEY', 'stage 1', 'launches'])
        bridge.kill()
        bridge.wait(timeout=5)
    print('Connected from UI with verified host key. Ctrl+Enter launched one task. Connector killed.')
    jobdir = project/'.vela/jobs'/job
    (project/'offline').touch()
    wait_for(lambda: 'stage 2 offline' in (jobdir/'log').read_text(), 'offline output')
    assert json.loads((project/'outputs'/job/'metrics.json').read_text()) == {'step': 2}
    with workspace(browser, tmp, fields, pin) as (page, bridge):
        expect(page.locator('#focusLog')).to_have_attribute('data-id', job)
        expect(page.locator('#focusLog')).to_have_text('stage 1 ready\nstage 2 offline')
        expect(page.locator('#focusShownCmd')).to_have_text(COMMAND)
        expect(page.locator('#focusInput')).to_have_value('')
        expect(page.locator('.f-task .status.running')).to_be_visible()
        quit_vela(page, bridge)
    print('Fresh login restored active task automatically, with data produced while offline. Quit via UI.')
    (project/'finish').touch()
    wait_for(lambda: (jobdir/'result').exists(), 'offline completion')
    assert (jobdir/'result').read_text().strip() == '0 0'
    with workspace(browser, tmp, fields, pin) as (page, bridge):
        expect(page.locator('#focusLog')).to_have_attribute('data-id', job)
        expect(page.locator('#focusLog')).to_have_text('stage 1 ready\nstage 2 offline\nstage 3 done')
        expect(page.locator('#focusInput')).to_have_value('')
        expect(page.locator('.f-task .status.success')).to_be_visible()
        expect(page.locator('.f-time')).to_contain_text('退出码 0')
        quit_vela(page, bridge)
    assert list((project/'.vela/jobs').iterdir()) == [jobdir]
    assert (project/'launches').read_text() == 'one\n'
    print('Third fresh login restored full log and success with exit 0. Exactly one launch.')


def main():
    if os.environ.get('VELA_LOOPBACK_SSH') != '1':
        print('Skipped. Set VELA_LOOPBACK_SSH=1 to run the Linux browser integration test.')
        return
    with tempfile.TemporaryDirectory(prefix='vela-focus-', dir='/tmp') as directory:
        tmp = Path(directory)
        sp.run(['go', 'build', '-buildvcs=false', '-o', tmp/'vela', '.'], cwd=STUDIO/'native', check=True)
        with ssh_server(tmp) as (fields, pin), sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
            try:
                exercise(browser, tmp, fields, pin)
            finally:
                browser.close()


if __name__ == '__main__':
    main()
