"""Check the embedded GPU monitor with local, in-memory RPC fixtures only."""
import base64
import gzip
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


assets = Path(__file__).resolve().parents[1] / 'native' / 'static'
profile = dict(id='test', name='GPU lab', port=22, host='lab', user='guest', pin='test', root='/work')
gpu0 = 'GPU-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
gpu2 = 'GPU-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
worker = 'ray::WorkerDict.actor_rollout.update_actor'
cwd = '/data/研究 & "实验" /<em>项目</em>/' + 'a' * 85
mode = 'live'
probes = []


def handle(route):
    path = route.request.url.removeprefix('http://localhost/')
    if path in ('', 'vela.png'):
        return route.fulfill(path=assets / (path or 'index.html'))
    if path in ('app.js', 'app.css'):
        data = gzip.decompress((assets / (path + '.gz')).read_bytes())
        return route.fulfill(body=data, content_type='text/css' if path.endswith('.css') else 'text/javascript')
    if path != 'rpc':
        return route.abort()
    req = route.request.post_data_json
    if req['op'] != 'exec':
        replies = {'load': [profile], 'session': {'sftp': True}, 'theme': 'auto'}
        return route.fulfill(json={'result': replies.get(req['op'], {})})
    cmd = req['body']['cmd']
    fields = dict(ok='yes', jobs='')
    if 'cpu_read' in cmd:
        probes.append('stats')
        fields.update(host='lab', os='Linux', cores='80', ram='8090 645018', cpu='5', disk='12',
                      gpu='2, NVIDIA A100, 2048, 40960, 25, 42\n0, NVIDIA A100, 11571, 40960, 100, 33')
    if '--query-compute-apps=' in cmd:
        probes.append('process')
        fields['cards'] = f'0, {gpu0}, 75, 29124\n2, {gpu2}, 31, 38400'
        if mode == 'live':
            fields.update(apps=f'{gpu2}, 900001, 2048\n{gpu0}, 853949, 10547\n{gpu0}, 853950, 512\n'
                               f'{gpu0}, 853951, 384\n{gpu0}, 853952, 128',
                          names=f'853949\t{worker}\t{cwd}\n900001\t<b>python</b>\t/work/train\n')
        elif mode == 'empty':
            fields['apps'] = ''
    out = ''.join('VELA1:' + key + ':' + base64.b64encode(value.encode()).decode() + '\n'
                  for key, value in fields.items())
    return route.fulfill(json={'result': dict(out=out, err='', code=0)})


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = browser.new_page(viewport={'width': 1366, 'height': 768}, locale='zh-CN')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(4500)
    page.route('**/*', handle)
    page.clock.install()
    page.add_init_script('sessionStorage.connection=JSON.stringify(' + json.dumps(dict(profile, session='sample')) + ');'
                         'Object.defineProperty(navigator, "clipboard", {value:{writeText:async v=>window.copied=v}})')
    page.goto('http://localhost/')
    expect(page.locator('#kpis')).to_contain_text('62.5%')
    assert 'process' not in probes
    page.click('#rail [data-val=monitor]')
    expect(page.locator('.rm-row[data-val="0"] .rm-count')).to_have_text('4')
    page.click('.rm-count button')
    page.click('.rm-count button')
    expect(page.locator('.rm-row').first).to_have_attribute('data-val', '2')
    page.click('.rm-row[data-val="0"]')
    detail = page.locator('.rm-detail')
    expect(detail).to_contain_text(worker)
    for text in (cwd, '853949', '853950'):
        expect(detail).to_contain_text(text)
    expect(detail.locator('.rm-detail-charts')).to_be_visible()
    page.click('[data-act=rmMode][data-val=process]')
    cards = page.locator('.rm-gpu-card')
    expect(cards).to_have_count(2)
    expect(cards.first).to_have_attribute('data-gpu','0')
    first = page.locator('.rm-gpu-card[data-gpu="0"]')
    second = page.locator('.rm-gpu-card[data-gpu="2"]')
    for text in (worker, '853949', '853950', '10.3', '28.4 GiB', '75 W', cwd, '目录不可见'):
        expect(first).to_contain_text(text)
    expect(first).not_to_contain_text('900001')
    expect(second).to_contain_text('900001')
    expect(second).to_contain_text('<b>python</b>')
    expect(second).not_to_contain_text('853949')
    assert not cards.locator('em').count()
    expect(first.locator('[data-act=browse]')).to_have_attribute('data-val', cwd)
    expect(first.locator('.rm-process')).to_have_count(3)
    first.locator('[data-act=rmMore]').click()
    expect(first.locator('.rm-process')).to_have_count(4)
    first.locator('[data-act=rmCopyPid][data-val="853952"]').click()
    assert page.evaluate('window.copied') == '853952'
    first.locator('[data-act=rmMore]').click()
    expect(first.locator('.rm-process')).to_have_count(3)
    first.locator('[data-act=rmCopyPath]').click()
    assert page.evaluate('window.copied') == cwd
    for theme, width in [('dark', 390), ('light', 1024), ('dark', 1366)]:
        page.emulate_media(color_scheme=theme)
        page.set_viewport_size({'width': width, 'height': 768})
        expect(page.locator('html')).to_have_attribute('data-theme', theme)
        if width == 390:
            expect(page.locator('body')).to_have_class('fold')
        assert page.evaluate('''() => [...document.querySelectorAll('#view,.rm-gpu-card')]
            .every(el=>el.clientWidth+2>=el.scrollWidth)'''), (theme, width)
    mode = 'empty'
    page.click('[data-act=rmRefresh]')
    expect(first).to_contain_text('暂无可见计算进程')
    expect(first).not_to_contain_text('853949')
    expect(cards.locator('[data-act=rmCopyPath]')).to_have_count(0)
    mode = 'unavailable'
    page.clock.fast_forward(9000)
    expect(first).to_contain_text('无法读取计算进程')
    expect(first).not_to_contain_text('暂无可见计算进程')
    page.click('[data-act=rmMode][data-val=table]')
    expect(page.locator('.rm-row')).to_have_count(2)
    page.click('#rail [data-val=home]')
    page.locator('#kpis').wait_for()
    before = len(probes)
    with page.expect_response(lambda r: 'cpu_read' in (r.request.post_data or '')):
        page.clock.fast_forward(9000)
    assert probes[before:] == ['stats'], probes
    assert not errors, errors
    browser.close()
    print('GPU process cards, details, copying, refresh and monitor-only polling passed.')
