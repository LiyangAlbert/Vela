"""Run real upload/download UI against isolated, controlled SFTP replies."""
import base64
import gzip
import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'native' / 'static'
root = '/data/实验 & 复现/' + 'long-project-' * 6
profile = dict(id='test', name='GPU lab', port=22, host='lab', user='guest', pin='test', root=root)
main = 'iaprtc12_six_view.mat'
queued = 'cancelled-' + 'data-' * 23 + '.zip'
failed = 'checkpoint.pt'
empty = 'empty.json'
remote = '结果.csv'
error_message = '磁盘空间不足 <em>fail</em>'
chunk = 1024 * 1024
files = [(main, b'a' * (2 * chunk + 8)), (queued, b'never'), (failed, b'error'), (empty, b'')]
held = []
moved = []
writes = []


def handle(route):
    path = route.request.url.removeprefix('http://localhost/')
    if path in ('', 'vela.png'):
        return route.fulfill(path=assets / (path or 'index.html'))
    if path in ('app.js', 'app.css'):
        data = gzip.decompress((assets / (path + '.gz')).read_bytes())
        return route.fulfill(body=data, content_type='text/css' if path.endswith('.css') else 'text/javascript')
    if path != 'rpc':
        return route.abort()
    request = route.request.post_data_json
    op, body = request['op'], request.get('body') or {}
    initial = {'theme': 'auto', 'load': [profile], 'session': {'sftp': True},
               'list': {'entries': [{'name': remote, 'size': 3}]},
               'stat': {'exists': False}, 'read': {'size': 3, 'mtime': 123, 'data': 'Y3N2'},
               'exec': {'code': 0, 'err': '', 'out': 'VELA1:ok:eWVz\nVELA1:jobs:\n'}}
    result = initial.get(op, {})
    if op == 'write':
        block = base64.b64decode(body['data'])
        writes.append((body['offset'], len(block)))
        if block == b'error':
            return route.fulfill(json={'error': error_message})
        result = {'size': body['offset'] + len(block)}
        # Stop precisely after the first MiB. The test releases the second
        # block only after it has used the queue, regardless of machine speed.
        if body['offset'] == chunk:
            held.append((route, result))
            return
    if op == 'move':
        moved.append(body['to'])
    return route.fulfill(json={'result': result})


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = browser.new_page(viewport={'width': 1366, 'height': 768}, locale='zh-CN')
    page.clock.install()
    page.route('**/*', handle)
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script('sessionStorage.connection=JSON.stringify(' + json.dumps(dict(profile, session='mock')) + ');' + """
        Object.defineProperty(navigator, 'clipboard', {value:{writeText:async s=>window.copied=s}})
        window.showSaveFilePicker=async()=>({name:'local.csv',createWritable:async()=>({
          write:async data=>window.saved=new TextDecoder().decode(data),close:async()=>{},abort:async()=>{}
        })})
    """)
    page.goto('http://localhost/')
    page.click('#rail [data-val=files]')
    with page.expect_file_chooser() as event:
        page.click('#vela-files [data-act=upload]')
    with page.expect_request(lambda r: r.url.endswith('/rpc') and r.post_data_json['op'] == 'write'
                             and r.post_data_json['body']['offset'] == chunk):
        event.value.set_files([dict(name=name, mimeType='application/octet-stream', buffer=data)
                               for name, data in files])
    open_queue = page.locator('#bar [data-act=transfers]')
    open_queue.click()
    queue = page.locator('#queue')
    expect(queue).to_contain_text(main)
    assert len(held) == 1
    rows = queue.locator('.tq-item')

    def row(name):
        return rows.filter(has=page.locator('.tq-name').filter(has_text=name))

    def status(name, state):
        expect(row(name)).to_have_attribute('data-status', state)

    status(main, 'running')
    status(queued, 'queued')
    status(failed, 'queued')
    expect(rows).to_have_count(4)
    # Only the first block has been acknowledged. Do not count the next
    # outstanding 1 MiB toward progress or predict an ETA indefinitely.
    page.clock.fast_forward(1200)
    expect(row(main).locator('.tq-pct')).to_contain_text('50%')
    expect(row(main).locator('.tq-left')).to_contain_text('剩余 1.0 MB')
    expect(row(main).get_by_role('progressbar')).to_have_attribute('aria-valuenow', '50')
    expect(row(main).locator('.tq-speed')).to_contain_text(re.compile(r'[1-9].*B/s'))
    expect(row(main).locator('.tq-eta')).to_contain_text(re.compile(r'[1-9].*秒'))
    page.clock.fast_forward(6500)
    expect(row(main).locator('.tq-eta')).not_to_contain_text(re.compile(r'\d'))
    expect(row(main).locator('.tq-pct')).to_contain_text('50%')
    row(main).locator('.tq-pause').click()
    expect(row(main)).to_contain_text('已暂停')
    expect(row(main).locator('.tq-eta')).to_have_text('—')
    row(main).locator('.tq-pause').click()
    expect(row(main)).to_contain_text('正在上传')
    for theme, width in [('dark', 390), ('light', 768), ('dark', 1366)]:
        page.emulate_media(color_scheme=theme)
        page.set_viewport_size({'width': width, 'height': 768})
        expect(page.locator('html')).to_have_attribute('data-theme', theme)
        assert page.evaluate("""()=>[...document.querySelectorAll('.dialog,.dbody,#queue,.tq-item')]
             .every(el=>el.scrollWidth<=el.clientWidth+2)"""), (theme, width)

    # Complete another transfer while the original one is still blocked.
    # The cancel control must still affect the intended queued file.
    page.click('.dhead [data-act=dismiss]')
    page.click('#vf-list [data-act=vfMore]')
    page.click('.vf-menu [data-act=download]')
    page.wait_for_function('window.saved==="csv"')
    open_queue.click()
    status(remote, 'success')
    expect(row(remote)).to_contain_text('local.csv')
    status(main, 'running')
    row(queued).locator('[data-act=cancelTransfer]').click()
    status(queued, 'cancelled')
    status(failed, 'queued')
    status(main, 'running')
    route, result = held.pop()
    route.fulfill(json={'result': result})
    status(main, 'success')
    status(queued, 'cancelled')
    status(failed, 'failed')
    status(empty, 'success')
    expect(row(main)).to_contain_text('上传完成')
    expect(row(main)).to_contain_text('平均')
    expect(row(failed)).to_contain_text(error_message)
    assert not queue.locator('em').count()
    assert moved == [root + '/' + main, root + '/' + empty], moved
    assert writes == [(0, chunk), (chunk, chunk), (2*chunk, 8), (0, 5), (0, 0)], writes
    row(failed).locator('.tq-retry').click()
    expect(row(failed)).to_have_count(2)
    expect(queue.locator('[data-status=failed]')).to_have_count(2)
    assert writes[-1] == (0, 5)
    for name in (main, remote):
        row(name).locator('[data-act=tqCopy]').click()
        assert page.evaluate('window.copied') == root + '/' + name
    page.click('[data-act=tqClear]')
    expect(rows).to_have_count(0)
    # A larger batch should reveal more rows on demand. Cancelling the
    # currently active file must not prevent the next queued upload.
    page.click('.dhead [data-act=dismiss]')
    with page.expect_file_chooser() as event:
        page.click('#vela-files [data-act=upload]')
    with page.expect_request(lambda r: r.url.endswith('/rpc') and r.post_data_json['op'] == 'write'
                             and r.post_data_json['body']['offset'] == chunk):
        event.value.set_files([dict(name=main, mimeType='application/octet-stream', buffer=files[0][1])] +
                              [dict(name=f'part-{i:02}.txt', mimeType='text/plain', buffer=b'x') for i in range(43)])
    open_queue.click()
    expect(rows).to_have_count(41)
    queue.locator('[data-act=tqMore][data-val=wait]').click()
    expect(rows).to_have_count(44)
    row('part-42.txt').locator('[data-act=cancelTransfer]').click()
    status('part-42.txt', 'cancelled')
    queue.locator('[data-act=tqClear]').click()
    expect(rows).to_have_count(43)
    row(main).locator('[data-act=cancelTransfer]').click()
    expect(row(main)).to_contain_text('正在取消')
    route, result = held.pop()
    route.fulfill(json={'result': result})
    expect(row('part-41.txt')).to_have_attribute('data-status','success',timeout=15000)
    expect(rows).to_have_count(40)
    queue.locator('[data-act=tqMore][data-val=past]').click()
    expect(rows).to_have_count(43)
    status(main,'cancelled')
    assert moved[2:] == [root + f'/part-{i:02}.txt' for i in range(42)]
    assert not errors, errors
    browser.close()
    print('Transfer queue, mixed uploads/downloads, cancellation, error, clipboard and layout passed.')
