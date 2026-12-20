"""Offline Playwright regression for the bundled login UI. Mock every RPC."""
import gzip
import json
import os
import secrets
from pathlib import Path

from playwright.sync_api import sync_playwright


assets = Path(__file__).resolve().parents[1] / 'native' / 'static'
url = 'http://localhost/'
identity = dict(host='gpu-lab', user='tester', port=22, pin='SHA256:fixture')
passwords = [' 密码-' + secrets.token_hex(12) + ' ' for _ in range(3)]
profiles = []
events = []
errors = []
saved_id = None
available = True
fail_saved = False
session = 0


def check_clean(data):
    text = json.dumps(data, ensure_ascii=False)
    assert all(p.strip() not in text for p in passwords), 'plaintext stored outside login'


def rpc(op, body):
    global profiles, saved_id, session
    if op != 'connect':
        check_clean(body)
    if op == 'theme':
        return 'light'
    if op == 'load':
        return profiles
    if op == 'passwordStatus':
        return dict(available=available, saved=bool(saved_id and body['profileId'] == saved_id))
    if op == 'connect':
        if not body.get('pin'):
            assert body == {k: identity[k] for k in ('host', 'user', 'port')}
            events.append('probe')
            return dict(verify=True, pin=identity['pin'], algo='ssh-ed25519')
        profile_id = body['profileId']
        if profiles:
            assert profile_id == profiles[0]['id']
        expected = dict(identity, profileId=profile_id)
        if body.get('useSavedPassword'):
            assert profile_id == saved_id and body == dict(expected, useSavedPassword=True)
            events.append('reuse')
            if fail_saved:
                raise ValueError('认证失败')
        else:
            secret_index = passwords.index(body['password'])
            remember = body['rememberPassword']
            assert body == dict(expected, password=passwords[secret_index], rememberPassword=remember)
            events.append(('manual', secret_index, remember))
        session += 1
        return dict(session=f's{session}', home='/home/tester', sftp=True)
    if op == 'save':
        assert len(body) == 1 and all(body[0][k] == v for k, v in identity.items())
        assert not {'password', 'rememberPassword', 'useSavedPassword'} & body[0].keys()
        profiles = body
        events.append('save')
        return True
    if op == 'commitPassword':
        assert body == dict(profileId=profiles[0]['id'], session=f's{session}')
        saved_id = body['profileId']
        events.append('commit')
        return True
    if op == 'forgetPassword':
        assert saved_id and body == dict(identity, profileId=saved_id, session='')
        saved_id = None
        events.append('forget')
        return True
    if op == 'stat':
        return dict(exists=True, dir=True)
    if op == 'exec':
        return dict(out='VELA1:ok:eWVz\nVELA1:jobs:\n', err='', code=0)
    if op in ('pagehide', 'health'):
        return {}
    raise AssertionError(f'unexpected operation: {op}')


def handle(route):
    target = route.request.url
    if target == url + 'rpc':
        req = route.request.post_data_json
        try:
            result = rpc(req['op'], req['body'])
        except ValueError as e:
            if str(e) != '认证失败':
                raise
            return route.fulfill(json={'error': str(e)})
        return route.fulfill(json={'result': result})
    if target in (url, url + 'vela.png'):
        return route.fulfill(path=assets / ('index.html' if target == url else 'vela.png'))
    for file, mime in [('app.js', 'text/javascript'), ('app.css', 'text/css')]:
        if target == url + file:
            return route.fulfill(body=gzip.decompress((assets / (file + '.gz')).read_bytes()),
                                 content_type=mime)
    return route.fulfill(status=404)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv('CHROMIUM') or None)
    context = browser.new_context(locale='zh-CN', service_workers='block', viewport={'width':1376,'height':872})
    context.grant_permissions(['clipboard-read', 'clipboard-write'],origin=url)
    context.route('**/*', handle)
    context.set_default_timeout(5000)

    def check_storage():
        check_clean(context.storage_state(indexed_db=True))
        check_clean(page.evaluate('() => ({...sessionStorage})'))
        assert not errors, errors

    def open_login():
        # New tab deliberately has no previous SSH session. Keep browser storage.
        global page
        if context.pages:
            check_storage()
            page.close()
        page = context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url + '#mock-token')
        page.click('#rail [data-act=servers]')
        page.click('.picker [data-id]' if profiles else '[data-act=newConn]')
        page.wait_for_selector('#storedLogin' if saved_id else '#rememberPassword')
        events.clear()

    def connected(expected):
        page.wait_for_selector('#kpis')
        assert events == expected, events
        assert not page.locator('#cpass').count()
        check_storage()

    def manual(index, remember):
        page.fill('#cpass', passwords[index])
        page.set_checked('#rememberPassword', remember)
        check_storage()
        page.click('[data-act=signin]')

    open_login()
    assert not page.is_checked('#rememberPassword')
    assert page.locator('.connection .ssh-logo .server-shape').is_visible()
    assert page.locator('.manage-hosts .server-shape').count() == 1
    assert page.locator('.connection .ssh-logo').evaluate('e=>getComputedStyle(e).boxShadow === "none" && getComputedStyle(e).backgroundImage === "none"')
    # Validate and correct a field before trying to connect.
    page.click('[data-act=signin]')
    page.wait_for_selector('#chost[aria-invalid=true]')
    assert page.locator('#chost:focus').count() and not events
    page.fill('#chost', identity['host'])
    assert not page.is_visible('#connectErr')
    assert not page.locator('#chost[aria-invalid]').count()
    page.fill('#cuser', identity['user'])
    page.fill('#cname', 'GPU Lab')
    page.fill('#croot', '/work/MVML')
    page.click('#rememberLabel')
    page.mouse.move(0, 0)
    if os.getenv('LOGIN_PREVIEW'):
        dest = Path(os.environ['LOGIN_PREVIEW'])
        dest.mkdir(exist_ok=True,parents=True)
        assert not page.input_value('#cpass')
        page.wait_for_timeout(350)
        page.locator('.dialog.connection').screenshot(path=dest/'login.png',animations='disabled')
        page.screenshot(path=dest/'password.png',animations='disabled')
    page.click('#rememberLabel')
    page.fill('#cpass', passwords[0])
    page.click('.eye')
    assert page.get_attribute('#cpass', 'type') == 'text'
    page.click('#chost')
    assert page.get_attribute('#cpass', 'type') == 'password'
    manual(0, False)
    page.wait_for_selector('[data-act=trust]')
    assert events == ['probe']
    page.wait_for_selector('.trust-host-dialog footer [data-act=dismiss]:focus')
    assert page.inner_text('.finger') == identity['pin']
    page.click('.copy-pin')
    assert page.evaluate('navigator.clipboard.readText()') == identity['pin']
    assert events == ['probe']
    page.click('[data-act=trust]')
    connected(['probe', ('manual', 0, False), 'save'])

    open_login()
    assert not page.is_checked('#rememberPassword')
    manual(1, True)
    connected([('manual', 1, True), 'save', 'commit'])

    open_login()
    assert page.is_disabled('#cpass') and not page.input_value('#cpass')
    for field, change in [('chost', 'other-lab'), ('cuser', 'other'), ('cport', '2222')]:
        selector = '#' + field
        original = page.input_value(selector)
        page.fill(selector, change)
        assert page.is_visible('#cpass') and not page.is_visible('#useStored')
        assert not page.is_checked('#rememberPassword') and not page.input_value('#cpass')
        page.click('[data-act=signin]')
        page.wait_for_selector('#connectErr')
        assert not events, events
        page.fill(selector, original)
        page.wait_for_selector('#storedLogin')
    page.click('[data-login=key]')
    assert not page.locator('#rememberPassword').count()
    page.click('[data-login=password]')
    page.click('[data-act=signin]')
    connected(['reuse', 'save'])

    open_login()
    page.click('#replaceStored')
    assert page.is_checked('#rememberPassword')
    page.fill('#cpass', passwords[2])
    page.click('#useStored')
    assert page.is_disabled('#cpass') and not page.input_value('#cpass')
    page.click('#replaceStored')
    manual(2, True)
    connected([('manual', 2, True), 'save', 'commit'])

    open_login()
    fail_saved = True
    page.click('[data-act=signin]')
    page.wait_for_selector('#connectErr')
    assert page.is_visible('#cpass') and not page.is_checked('#rememberPassword')
    assert events == ['reuse'] and not page.input_value('#cpass')
    fail_saved = False
    page.click('#useStored')
    page.click('#forgetStored')
    page.click('.dialog.small footer [data-act=dismiss]')
    assert not events[1:] and page.is_visible('#storedLogin')
    page.click('#forgetStored')
    page.click('[data-act=yes]')
    page.wait_for_selector('#rememberPassword')
    assert events == ['reuse', 'forget'] and not page.is_checked('#rememberPassword')

    open_login()
    assert page.is_visible('#cpass') and not page.input_value('#cpass')
    assert not page.is_visible('#storedLogin')
    check_storage()
    page.keyboard.press('Escape')
    page.click('#rail [data-act=options]')
    assert page.locator('#poll[role=switch]').is_checked()
    page.click('label:has(#poll)')
    assert not page.locator('#poll').is_checked()
    page.click('[data-act=saveOpts]')
    page.click('#rail [data-act=options]')
    assert not page.locator('#poll').is_checked()
    page.keyboard.press('Escape')
    # Search without any live SSH session. Synthetic names only.
    profiles = [dict(profiles[0],id=str(i),host=f'server-{i}.example',name=f'Lab {i}',user=f'user{i}') for i in range(6)]
    page.reload()
    page.click('#rail [data-act=servers]')
    page.wait_for_selector('#filterHosts')
    for value in ['lab 3', 'SERVER-3', 'user3']:
        page.fill('#filterHosts', value)
        assert page.locator('.host-row:visible').count() == 1
        assert page.locator('.host-row:visible [data-id="3"]').count()
    page.fill('#filterHosts', 'absent')
    assert page.is_visible('.no-host')
    page.fill('#filterHosts', '')
    assert page.locator('.host-row:visible').count() == 6
    assert not page.is_visible('.no-host')
    page.set_viewport_size({'width': 320,'height': 568})
    assert page.locator('.host-list .dbody').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    check_storage()
    browser.close()
    print('Password browser regression passed')
