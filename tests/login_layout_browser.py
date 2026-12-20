"""Exercise the bundled password switch with local assets and a synthetic profile."""
import gzip
import os
import time
from pathlib import Path

from playwright.sync_api import sync_playwright


ASSETS = Path(__file__).resolve().parents[1] / 'native' / 'static'
URL = 'http://localhost/'
VIEWS = os.getenv('LOGIN_VIEWS')
DESKTOP = {'width': 1280, 'height': 850}
IDENTITY = dict(host='lab.example', port=22, user='tester', pin='SHA256:fixture')
PROFILE = dict(IDENTITY, id='a0efe527-7be8-4927-884d-40d79e53dca0',
               name='Research', auth='password', root='/work/demo')
errors = []


def handle(route):
    global saved
    target = route.request.url
    if target == URL + 'rpc':
        request = route.request.post_data_json
        op, body = request['op'], request['body']
        if op == 'theme':
            result = theme
        elif op == 'load':
            result = [PROFILE]
        elif op == 'passwordStatus':
            assert body['profileId'] == PROFILE['id']
            if theme == 'dark':
                # Exercise the status reply arriving after the modal focus timer.
                time.sleep(0.14)
            result = dict(available=True, saved=saved)
        elif op == 'forgetPassword':
            assert saved and body == dict(IDENTITY, profileId=PROFILE['id'], session='')
            saved = False
            result = True
        elif op in ('health', 'pagehide'):
            result = {}
        else:
            raise AssertionError(f'Unexpected RPC: {op}')
        return route.fulfill(json={'result': result})
    if target in (URL, URL + 'vela.png'):
        return route.fulfill(path=ASSETS / ('index.html' if target == URL else 'vela.png'))
    for name, mime in [('app.js', 'text/javascript'), ('app.css', 'text/css')]:
        if target == URL + name:
            data = gzip.decompress((ASSETS / (name + '.gz')).read_bytes())
            return route.fulfill(body=data, content_type=mime)
    return route.fulfill(status=404)


def open_login():
    page.click('#rail [data-act=servers]')
    page.click('.picker [data-id]')
    page.wait_for_selector('#storedLogin' if saved else '#rememberPassword')
    expected = '[data-act=signin]' if saved else '#cpass'
    page.wait_for_function("selector => document.activeElement.matches(selector)",
                           arg=expected)


def layout(stage, focus):
    """Allow vertical scrolling in the form, never horizontal clipping."""
    for width, height in [(320, 568), (760, 380), (DESKTOP['width'], DESKTOP['height'])]:
        page.set_viewport_size(dict(width=width, height=height))
        page.locator(focus).scroll_into_view_if_needed()
        issues = page.locator('.dialog.connection').evaluate("""(dialog, selector) => {
            const body = dialog.querySelector('.dbody').getBoundingClientRect()
            const row = dialog.querySelector(selector).getBoundingClientRect()
            const problems = []
            if (row.top < body.top - 1 || row.bottom > body.bottom + 1)
              problems.push('control clipped vertically')
            const selectors = '.dbody,.login,#authFields,#manualLogin,#passwordOptions,' +
                '#storedLogin,#rememberLabel,button,footer'
            for (const el of [dialog, ...dialog.querySelectorAll(selectors)]) {
              const box = el.getBoundingClientRect()
              if (!box.width) continue
              if (box.left < -1 || box.right > innerWidth + 1 ||
                  (el.clientWidth && el.scrollWidth > el.clientWidth + 1))
                problems.push(el.id || el.className || el.tagName)
            }
            const controls = dialog.querySelectorAll(
              '#passwordOptions,#useStored,#replaceStored,#forgetStored')
            const visible = [...controls].map(e=>e.getBoundingClientRect()).filter(b=>b.width)
            for (const [i,b] of visible.entries()) {
              if (b.left < body.left - 1 || b.right > body.right + 1)
                problems.push('control outside dialog')
              for (const r of visible.slice(i+1))
                if (Math.min(b.right,r.right) > Math.max(b.left,r.left)+1 &&
                    Math.min(b.bottom,r.bottom) > Math.max(b.top,r.top)+1)
                  problems.push('overlapping controls')
            }
            return problems
        }""", focus)
        assert not issues, (theme, stage, width, height, issues)
        if VIEWS:
            assert not page.input_value('#cpass')
            page.mouse.move(0, 0)
            page.locator('.dialog.connection').screenshot(
                path=Path(VIEWS) / f'{theme}-{stage}-{width}x{height}.png', animations='disabled')


def test_switch():
    switch = page.locator('#rememberPassword')
    assert switch.evaluate("""e => e.matches('input[type=checkbox][role=switch]') &&
        getComputedStyle(e).appearance === 'none' && e.getBoundingClientRect().width > 0 &&
        e.labels[0].contains(document.querySelector('#rememberLabel'))""")
    assert page.get_by_role('switch', name='记住密码').is_visible()
    assert not switch.is_checked()
    layout('off', '#passwordOptions')

    # Traverse the password visibility button using the browser's real Tab order.
    page.focus('#cpass')
    for _ in range(3):
        page.keyboard.press('Tab')
        if switch.evaluate("e => e.matches(':focus-visible')"):
            break
    assert switch.evaluate("e => e === document.activeElement && e.matches(':focus-visible')")
    assert switch.evaluate("e => parseFloat(getComputedStyle(e).outlineWidth) >= 1")
    note = page.inner_text('#passwordNote')
    for checked in (True, False):
        page.keyboard.press('Space')
        assert switch.is_checked() == checked
        assert (page.inner_text('#passwordNote') != note) == checked
        assert switch.evaluate("e => e === document.activeElement && e.matches(':focus-visible')")
    page.click('#rememberLabel')
    assert switch.is_checked()
    label = page.locator('label#passwordOptions:has(#rememberLabel)')
    label.click(position={'x': 2, 'y': label.bounding_box()['height'] / 2})
    assert not switch.is_checked()
    page.click('#passwordNote')
    assert switch.is_checked()
    layout('on', '#passwordOptions')

    for field, replacement in [('chost', 'other.example'), ('cport', '2022'), ('cuser', 'guest')]:
        page.fill('#cpass', 'test-only')
        page.fill('#' + field, replacement)
        assert not switch.is_checked() and not page.input_value('#cpass')
        switch.click()
    page.click('[data-login=key]')
    assert not switch.count() and page.is_visible('#phrase')
    page.click('[data-login=password]')
    assert switch.is_visible() and not switch.is_checked()
    page.keyboard.press('Escape')


def test_stored():
    assert page.is_disabled('#cpass') and not page.is_visible('#passwordOptions')
    layout('stored', '#storedLogin')
    page.click('#replaceStored')
    switch = page.locator('#rememberPassword')
    assert switch.is_checked() and page.is_visible('#useStored')
    assert page.locator('#cpass:focus').count() == 1
    assert '更新' in page.inner_text('#rememberLabel')
    layout('replace', '#passwordOptions')
    page.click('#rememberLabel')
    assert not switch.is_checked()
    page.click('#useStored')
    assert page.is_visible('#storedLogin')
    page.click('#forgetStored')
    page.click('.dialog.small [data-act=yes]')
    switch.wait_for(state='visible')
    assert not saved and not switch.is_checked() and not page.is_visible('#useStored')
    assert page.get_by_role('switch', name='记住密码').is_visible()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM') or None)
    if VIEWS:
        Path(VIEWS).mkdir(parents=True, exist_ok=True)
    for theme in ('light', 'dark'):
        page = browser.new_page(viewport=DESKTOP, locale='zh-CN', service_workers='block')
        page.set_default_timeout(5000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', handle)
        saved = False
        page.goto(URL + '#mock-token')
        page.wait_for_selector(f'html[data-theme="{theme}"]')
        open_login()
        test_switch()
        saved = True
        open_login()
        test_stored()
        assert not errors, errors
        page.close()
    browser.close()
    print('Login switch, keyboard, saved login and responsive dialogs passed in both themes')
