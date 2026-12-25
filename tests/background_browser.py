"""Exercise the production UI with session-local mocks for detached transfers."""
import gzip
import json
import os
import time
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


assets = Path(__file__).resolve().parents[1] / 'native/static'
root = '/demo'
profile = dict(id='test', user='tester', root=root, pin='fixture', host='demo', name='实验服务器', port=22)
jobs, events, errors = {}, [], []
version = 0
files = {root + '/归档': True, root + '/模型': True, root + '/归档/README.md': False}


def info(path):
    return dict(name=path.split('/')[-1], size=4096, dir=files[path], link=False, mtime=123,
                mode='drwx------' if files[path] else '-rw-------', exists=True)


def rpc(op, b):
    events.append(op)
    if op == 'session':
        return dict(sftp=True, backgroundCopy=True)
    if op == 'load':
        return [profile]
    if op == 'theme':
        return 'auto'
    if op == 'exec':
        return dict(code=0, err='', out='VELA1:ok:eWVz\nVELA1:jobs:\n')
    if op in ('list', 'stat', 'copyCheck', 'bgStart', 'bgList', 'bgControl'):
        assert b['session'] == 'tab-' + str(version)
    if op == 'list':
        return dict(entries=[info(x) for x in files if x.rsplit('/', 1)[0] == b['path']])
    if op == 'stat':
        return info(b['path']) if b['path'] in files else dict(exists=False)
    if op == 'copyCheck':
        assert not b.get('commit')
        return dict(**info(b['path']), fastCopy=True, backgroundCopy=True)
    if op == 'bgList':
        return dict(jobs=list(jobs.values()))
    if op == 'bgStart':
        assert b['path'] == '/demo/模型' and b['to'] == '/demo/归档/模型' and not b['move']
        now = int(time.time()*1000)
        key = b['id']
        assert len(key) == 32 and key not in jobs
        job = dict(id=key, path=b['path'], to=b['to'], dir=True, move=False, renameOnly=False, kept=False,
                   started=now, updated=now, ended=0, total=1024**3, done=0, files=527, completed=0,
                   current='', error='', speed=0, phase='scan', status='queued')
        jobs[key] = job
        return dict(job=job)
    if op == 'bgControl':
        job = jobs[b['id']]
        action = b['action']
        if action == 'forget':
            del jobs[job['id']]
            return dict(ok=True)
        job.update(status={'pause': 'paused', 'resume': 'running', 'cancel': 'cancelled'}[action],
                   updated=job['updated']+1)
        return dict(job=job)
    assert op not in ('fastOpen', 'fastStep', 'copyBlock', 'removeVerified', 'move', 'remove')
    return {}


def handle(route):
    path = route.request.url.removeprefix('http://localhost/')
    if path in ('', 'vela.png'):
        return route.fulfill(path=assets / (path or 'index.html'))
    if path in ('app.js', 'app.css'):
        return route.fulfill(body=gzip.decompress((assets / (path+'.gz')).read_bytes()),
                             content_type='text/css' if path.endswith('css') else 'text/javascript')
    if path != 'rpc':
        return route.abort()
    req = route.request.post_data_json
    return route.fulfill(json={'result': rpc(req['op'], req.get('body') or {})})


def connect(browser):
    global version
    version += 1
    page = browser.new_page(viewport={'width': 1280, 'height': 800}, locale='zh-CN')
    page.route('**/*', handle)
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    data = json.dumps(dict(profile, session='tab-'+str(version)))
    page.add_init_script('sessionStorage.connection=JSON.stringify(' + data + ')')
    page.goto('http://localhost/')
    page.wait_for_selector('#bar [data-act=transfers]')
    return page


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = connect(browser)
    page.click('#rail [data-val=files]')
    page.click('.vf-row[data-name="模型"] [data-act=vfOpen]')
    page.keyboard.press('Control+c')
    page.dblclick('.vf-row[data-name="归档"] [data-act=vfOpen]')
    page.wait_for_selector('.vf-row[data-name="README.md"]')
    page.keyboard.press('Control+v')
    badge = '#bar [data-act=transfers] .tq-badge'
    queue = '#bar [data-act=transfers]'
    expect(page.locator(badge)).to_have_text('1')
    assert len(jobs) == 1 and events.count('bgStart') == 1
    job = next(iter(jobs.values()))
    row = '.tq-item[data-background="'+job['id']+'"]'
    page.click(queue)
    expect(page.locator(row+' .tq-route')).to_have_text('服务器后台')
    expect(page.locator(row)).not_to_contain_text('复制完成')
    page.keyboard.press('Escape')
    # An acknowledged server job must not block disconnect.
    assert page.evaluate("window.dispatchEvent(new Event('beforeunload',{cancelable:true}))")
    page.click('#rail [data-act=servers]')
    page.click('[data-act=leave]')
    page.click('.dialog [data-act=yes]')
    page.wait_for_selector('#statusHint[data-state=offline]')
    assert 'disconnect' in events and 'bgControl' not in events
    page.close()

    job.update(status='running', phase='transfer', done=512*1024**2, current='mvml/data.mat',
               speed=8*1024**2, completed=170, updated=job['updated']+1)
    page = connect(browser)
    expect(page.locator(badge)).to_have_text('1')
    page.click(queue)
    expect(page.locator(row+' .tq-pct')).to_have_text('50%')
    expect(page.locator(row)).to_contain_text('mvml/data.mat')
    page.locator(row+' .tq-pause').click()
    expect(page.locator(row)).to_have_attribute('data-paused', 'true')
    page.close()
    page = connect(browser)
    page.click(queue)
    expect(page.locator(row)).to_have_attribute('data-paused', 'true')
    page.locator(row+' .tq-pause').click()
    expect(page.locator(row)).to_have_attribute('data-paused', 'false')
    page.close()

    job.update(status='success', phase='done', done=job['total'], completed=527, current='',
               speed=0, updated=job['updated']+1, ended=int(time.time()*1000))
    files[job['to']] = True
    page = connect(browser)
    page.click(queue)
    expect(page.locator(row)).to_have_attribute('data-status','success')
    expect(page.locator(row)).to_contain_text('复制完成')
    expect(page.locator(row)).to_contain_text('527 / 527')
    expect(page.locator(badge)).to_have_count(0)
    page.locator(row+' [data-act=tqForget]').click()
    expect(page.locator(row)).to_have_count(0)
    assert not jobs and files[job['to']] and files[job['path']]
    assert events.count('bgStart') == 1 and events.count('bgControl') == 3
    assert not errors, errors
    browser.close()
    print('Passed: confirmed submit, disconnect, restore, pause/resume, reopen, completion and forget.')
