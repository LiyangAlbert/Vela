"""Exercise the bundled file manager against a local, in-memory SFTP bridge."""
import base64
import gzip
import io
import json
import os
import posixpath
import tempfile
import zipfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


assets = Path(__file__).resolve().parents[1] / 'native' / 'static'
root = '/data/实验 & 复现'
target = root + '/归档'
volume = root + '/另一分区'
relocations = {'cancel': '取消.txt', 'copy': '保留原件.txt', 'move': '校验移动.bin'}
profile = dict(id='test', name='GPU Lab', port=22, host='lab', user='guest', pin='test', root=root)
tree = {
    '实验记录': None,
    '实验记录/空目录': None,
    '实验记录/logs': None,
    '实验记录/logs/曲线.csv': b'step,loss\n1,0.2\n',
    '实验记录/.meta': b'{}',
    '实验记录/empty.txt': b'',
}
# Directories are None, files are byte strings, links hold their target as str.
fs = {
    root: None, root + '/train.py': b'print(42)\n', root + '/结果.csv': b'new',
    target: None, target + '/marker.txt': b'already here', target + '/结果.csv': b'original',
    volume: None, volume + '/volume.txt': b'mounted',
    root + '/' + relocations['cancel']: b'cancel',
    root + '/' + relocations['copy']: b'keep',
    root + '/' + relocations['move']: b'x' * (4 * 1024 * 1024) + b'last block',
    **{root + '/' + name: data for name, data in tree.items()},
}
calls = []
errors = []


class CrossDeviceError(Exception):
    pass


def info(path):
    if path not in fs:
        return {'exists': False}
    data = fs[path]
    if isinstance(data, str):
        return dict(name=posixpath.basename(path), exists=True, dir=False, link=True, mtime=1700000000,
                    size=len(data.encode()), mode='Lrwxrwxrwx')
    return dict(name=posixpath.basename(path), exists=True, dir=data is None, link=False, mtime=1700000000,
                size=len(data or b''), mode='drwxr-xr-x' if data is None else '-rw-r--r--')


def rpc(op, body):
    path = body.get('path')
    to = body.get('to')
    if op not in ('list', 'stat', 'mkdir', 'write', 'move', 'read', 'copyCheck', 'copyBlock', 'remove',
                  'compareBlock', 'removeVerified', 'removeChecked', 'deleteOpen'):
        return {'theme': 'auto', 'load': [profile], 'session': {'sftp': True},
                'exec': {'code': 0, 'err': '', 'out': 'VELA1:ok:eWVz\nVELA1:jobs:\n'}}.get(op, {})
    calls.append((op, path, to))
    assert body.get('session') == 'mock'
    for name in (path, to):
        if name is not None:
            assert name == posixpath.normpath(name) and (name == root or name.startswith(root + '/'))
    if op == 'deleteOpen':
        assert body['project'] == root
        return {'available': False}
    if op == 'removeChecked':
        assert body['project'] == root and path != root and path in fs
        assert body['noFollow'] and body['link'] == info(path)['link']
        for key in ('dir', 'link', 'size', 'mtime'):
            assert body['expected'][key] == info(path)[key]
        assert not any(p.startswith(path + '/') for p in fs)
        del fs[path]
        return {'ok': True}
    if op == 'stat':
        return info(path)
    if op == 'list':
        assert fs[path] is None
        return {'entries': [info(p) for p in fs if posixpath.dirname(p) == path], 'truncated': False}
    if op == 'mkdir':
        assert fs[posixpath.dirname(path)] is None
        if path in fs:
            raise FileExistsError(path)
        fs[path] = None
        return {'ok': True}
    if op == 'read':
        data = fs[path]
        start = body['offset']
        part = data[start:start + body['length']]
        return {'data': base64.b64encode(part).decode(), 'size': len(data), 'mtime': info(path)['mtime']}
    if op in ('copyCheck', 'copyBlock', 'compareBlock', 'removeVerified'):
        assert path in fs and fs[posixpath.dirname(to)] is None
        for key, value in body.get('expected', {}).items():
            assert info(path)[key] == value
    if op in ('compareBlock', 'removeVerified'):
        assert fs[path] == fs[to]
        for key, value in (body.get('destination') or {}).items():
            assert info(to)[key] == value
        if op == 'compareBlock':
            return {'size': body['offset'] + body['length'], 'destination': info(to)}
        assert body['expected'] and body['destination']
        del fs[path]
        return {'ok': True}
    if op in ('copyBlock', 'write'):
        offset = body['offset']
        if op == 'copyBlock':
            part = fs[path][offset:offset + body['length']]
        else:
            part = base64.b64decode(body['data'])
            to = path
        assert fs[posixpath.dirname(to)] is None
        if offset == 0:
            assert to not in fs
        assert len(fs.get(to, b'')) == offset
        fs[to] = fs.get(to, b'') + part
        return {'size': len(fs[to])}
    if op == 'copyCheck' and not body.get('commit'):
        assert to not in fs
        return info(path)
    if op == 'remove':
        assert not any(p.startswith(path + '/') for p in fs)
        del fs[path]
        return {'ok': True}
    assert op in ('copyCheck', 'move') and path in fs and to not in fs
    assert fs[posixpath.dirname(to)] is None
    if path.startswith(volume + '/') != to.startswith(volume + '/'):
        raise CrossDeviceError()
    for old in list(fs):
        if old == path or old.startswith(path + '/'):
            fs[to + old[len(path):]] = fs.pop(old)
    return {'ok': True}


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
    try:
        result = rpc(request['op'], request.get('body') or {})
    except FileExistsError:
        return route.fulfill(json={'error': '目录已存在'})
    except CrossDeviceError:
        return route.fulfill(json={'error': '无法直接移动', 'errorKind': 'cross-device'})
    return route.fulfill(json={'result': result})


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = browser.new_page(viewport={'width': 1366, 'height': 800}, locale='zh-CN')
    page.route('**/*', handle)
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script('sessionStorage.connection=JSON.stringify(' + json.dumps(dict(profile, session='mock')) + ');' + """
        window.showSaveFilePicker = async ({suggestedName}) => {
          const parts = []
          return {name: suggestedName, createWritable: async () => ({
            write: async data => parts.push(new Uint8Array(data).slice()),
            close: async () => {
              const data = new Uint8Array(await new Blob(parts).arrayBuffer())
              window.saved = {name: suggestedName, data: btoa(String.fromCharCode(...data))}
            },
            abort: async () => {window.failedSave = true}
          })}
        }
    """)
    page.goto('http://localhost/')
    page.click('#rail [data-val=files]')
    press = page.keyboard.press

    def item(name):
        return page.locator(f'.vf-row[data-name="{name}"] [data-act=vfOpen]')

    # Use the bundled explorer and production RPC bridge shape, including nested
    # names and a directory that isn't present in the current filtered listing.
    item('归档').wait_for()
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      configurable:true, value:{writeText:async text=>{window.copiedTree=text}}
    })""")
    # This fixture emulates an SFTP bridge with no treeList capability.
    sidebar = page.locator('#vela-files .fm-tree')
    expect(sidebar).to_be_visible()
    expect(page.locator('.veil')).to_have_count(0)
    tree_calls = len(calls)
    page.locator('#vf-query').fill('train.py')
    page.locator('#vf-list').focus()
    press('Alt+t')
    expect(sidebar).to_be_hidden()
    page.locator('#vf-list').focus()
    press('Alt+t')
    expect(sidebar).to_be_visible()
    expect(page.locator('.veil')).to_have_count(0)
    assert len(calls) == tree_calls
    page.click('.fm-tree [data-depth="all"]')
    expect(page.locator('.fm-tree .ft-copy')).to_be_enabled()
    page.click('.fm-tree .ft-copy')
    exported = page.evaluate('copiedTree')
    assert exported.startswith(root + '/') and '曲线.csv' in exported and '.meta' not in exported
    page.click('.fm-tree [data-tree="hidden"]')
    page.click('.fm-tree .ft-copy')
    assert '.meta' in page.evaluate('copiedTree')
    assert sorted(c[1] for c in calls[tree_calls:]) == sorted(
        path for path, data in fs.items() if data is None and path != root)
    assert all(c[0] == 'list' for c in calls[tree_calls:])
    page.locator('.fm-tree .ft-scroll').focus()
    press('Escape')
    expect(sidebar).to_be_hidden()
    expect(page.locator('#vf-query')).to_have_value('train.py')
    page.locator('#vf-query').fill('')
    page.evaluate('delete navigator.clipboard')

    # Exercise the actual bundled entry point and its guarded commit path.
    item('归档').click()
    page.click('#fm-info [data-act=vfPair]')
    page.locator('.pair-row[data-val="结果.csv"]').wait_for()
    page.click('[data-act=vfFilter][data-val=changed]')
    expect(page.locator('.vf-row')).to_have_count(1)
    expect(item('结果.csv')).to_contain_text('大小不同')
    page.click('[data-act=vfFilter][data-val=only]')
    expect(item('归档')).to_have_count(0)
    item('train.py').click()
    press('Space')
    expect(page.locator('.fp-stage')).to_contain_text('print(42)')
    press('Escape')
    page.click('[data-act=vfSend][data-val=copy]')
    page.locator('.pair-row[data-val="train.py"]').wait_for()
    assert fs[target+'/train.py']==fs[root+'/train.py']
    page.click('.vf-path [data-act=vfPair]')
    item('train.py').click()
    item('结果.csv').click(modifiers=['Control'])
    press('F2')
    page.click('[data-rule=affix]')
    page.fill('.rn-dialog input[name=prefix]', '新_')
    fs[root+'/新_结果.csv']=b'old'
    before=dict(fs)
    page.click('.rn-submit')
    expect(page.locator('.rn-warning')).to_contain_text('名称已存在')
    assert fs==before  # conflict on one item must prevent all initial writes
    del fs[root+'/新_结果.csv']
    page.click('.rn-submit')
    item('新_train.py').wait_for()
    item('新_结果.csv').wait_for()
    for name in ('train.py','结果.csv'):
        fs[root+'/'+name]=fs.pop(root+'/新_'+name)
    del fs[target+'/train.py']
    page.click('[data-act=vfRefresh]')
    item('train.py').wait_for()
    assert ('read', root+'/train.py', None) in calls  # explicit quick look
    calls.clear()  # subsequent transfer-only assertions exclude the preview

    # Selecting the first row must not move the list under the pointer before
    # the second click of a double-click. Exercise the no-clipboard state.
    item('归档').dblclick()
    item('marker.txt').wait_for()
    press('Backspace')

    # Same-directory paste gets a non-destructive name and uses remote
    # blocks. No file bytes should be loaded into the web page to copy.
    item('train.py').click()
    press('Control+c')
    expect(page.locator('[data-act=vfPaste]:visible').first).to_be_enabled()
    press('Control+v')
    item('train - 副本.py').wait_for()
    assert fs[root + '/train - 副本.py'] == fs[root + '/train.py'] == b'print(42)\n'

    # A multi-selection survives navigation. Existing targets cannot be
    # overwritten silently; keep both original CSV files and all subfolders.
    item('实验记录').click()
    item('结果.csv').click(modifiers=['Control'])
    expect(page.locator('#fm-actions .fm-n')).to_contain_text('已选 2 项')
    press('Control+c')
    item('归档').dblclick()
    item('marker.txt').wait_for()
    press('Control+v')
    page.click('[data-choice=keep]')
    item('结果 - 副本.csv').wait_for()
    item('实验记录').wait_for()
    assert fs[target + '/结果.csv'] == b'original'
    assert fs[target + '/结果 - 副本.csv'] == fs[root + '/结果.csv'] == b'new'
    for name, data in tree.items():
        assert fs[target + '/' + name] == fs[root + '/' + name] == data
    assert any(op == 'copyBlock' for op, _, _ in calls)
    assert not any(op == 'read' for op, _, _ in calls)

    # Parse the actual ZIP generated by the application, including its CRCs,
    # Unicode names, hidden files, an empty folder and a zero-byte file.
    item('实验记录').click()
    page.locator('[data-act=vfGet]:visible').first.click()
    page.wait_for_function('!!window.saved')
    saved = page.evaluate('window.saved')
    assert saved['name'] == '实验记录.zip'
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(saved['data']))) as archive:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted(name + ('/' if data is None else '') for name, data in tree.items())
        for name, data in tree.items():
            if data is not None:
                assert archive.read(name) == data

    # Browsers without a save picker receive one actual browser download,
    # even when the selection covers several files.
    page.evaluate('window.showSaveFilePicker = undefined')
    item('marker.txt').click()
    item('结果.csv').click(modifiers=['Control'])
    with page.expect_download() as download:
        page.locator('[data-act=vfGet]:visible').first.click()
    with zipfile.ZipFile(download.value.path()) as archive:
        assert sorted(archive.namelist()) == ['marker.txt', '结果.csv']
        assert archive.read('marker.txt') == b'already here'
        assert archive.read('结果.csv') == b'original'

    # Cut is deferred until successful publication, and uses one remote
    # rename rather than transferring the data and deleting the source.
    press('Backspace')
    item('train - 副本.py').click()
    press('Control+x')
    item('归档').click()
    press('Enter')
    item('marker.txt').wait_for()
    old, new = root + '/train - 副本.py', target + '/train - 副本.py'
    assert old in fs and new not in fs
    start = len(calls)
    press('Control+v')
    item('train - 副本.py').wait_for()
    assert old not in fs and fs[new] == fs[root + '/train.py']
    assert not any(op in ('copyBlock', 'read', 'remove', 'write') for op, _, _ in calls[start:])
    page.locator(f'[data-act=vfDir][data-val="{root}"]:visible').first.click()
    item('归档').wait_for()
    expect(item('train - 副本.py')).to_have_count(0)

    # A typed cross-device rejection must pause before the first write. Each
    # paste has its own decision, and the default action keeps the source.
    for choice, name in relocations.items():
        old, new = root + '/' + name, volume + '/' + name
        item(name).click()
        press('Control+x')
        clip = page.locator('#fm-actions .fm-clip')
        expect(clip).to_contain_text('待移动 1 项')
        item('另一分区').dblclick()
        item('volume.txt').wait_for()
        start = len(calls)
        before = fs.copy()
        press('Control+v')
        dialog = page.locator('.fm-relocation')
        expect(dialog).to_have_accessible_name('跨文件系统移动')
        expect(dialog.locator('dd')).to_have_text([old, new])
        expect(dialog.locator('footer button')).to_have_text(['取消', '校验后移动', '复制并保留原件'])
        expect(dialog.locator('[data-choice=copy]')).to_be_focused()
        expect(page.locator('#toasts')).to_be_hidden()
        if choice == 'cancel':
            previous = page.viewport_size
            for width in (360, 414):
                page.set_viewport_size(dict(width=width, height=740))
                assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                for button in dialog.locator('footer button').all():
                    button.click(trial=True)
            page.set_viewport_size(previous)
        assert fs == before and ('copyCheck', old, new) in calls[start:]
        assert not any(op in ('copyBlock', 'removeVerified', 'remove') for op, _, _ in calls[start:])
        with page.expect_response(lambda r: r.url.endswith('/rpc') and r.request.post_data_json['op'] == 'list'
                                  and r.request.post_data_json['body']['path'] == volume):
            dialog.locator(f'[data-choice={choice}]').click()
        expect(dialog).to_have_count(0)
        ops = [op for op, _, _ in calls[start:]]
        if choice == 'cancel':
            assert fs == before and 'copyBlock' not in ops and 'removeVerified' not in ops
            expect(item(name)).to_have_count(0)
            expect(clip).to_contain_text('待移动 1 项')
        else:
            expect(item(name)).to_be_visible()
            expect(clip).to_have_count(0)
            assert fs[new] == before[old]
            assert ops.index('copyBlock') < ops.index('compareBlock')
            if choice == 'copy':
                assert fs[old] == before[old] and 'removeVerified' not in ops
                expect(page.get_by_text('已复制并保留原件 1 项', exact=True)).to_be_visible()
            else:
                assert old not in fs and ops.index('compareBlock') < ops.index('removeVerified')
                # The first chunk is rechecked against the published path.
                # The bridge verifies the final chunk during removeVerified.
                assert ops.count('copyBlock') >= 2
                assert calls[start:].index(('compareBlock', old, new)) < ops.index('removeVerified')
                assert calls[start:][ops.index('removeVerified')] == ('removeVerified', old, new)
        assert not any('/.vela-' in path for path in fs)
        press('Backspace')
        item('归档').wait_for()
        expect(item(name)).to_have_count(0 if choice == 'move' else 1)

    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp) / '本地项目'
        (folder / 'data').mkdir(parents=True)
        uploads = {'train.py': b'import json\n', 'data/data.mat': b'\x00\x01\xff', 'data/empty': b''}
        for name, data in uploads.items():
            (folder / name).write_bytes(data)
        page.click('[data-act=vfUploadMenu]')
        with page.expect_file_chooser() as event:
            page.click('[data-act=vfUploadDir]')
        event.value.set_files(folder)
        item(folder.name).wait_for()
        for name, data in uploads.items():
            assert fs[root + '/' + folder.name + '/' + name] == data

        # Exercise a real directory drag (the picker cannot report empty
        # directories). Send it through Chromium's native drag event store.
        dropped = Path(temp) / '拖入文件夹'
        (dropped / '空文件夹').mkdir(parents=True)
        (dropped / 'note.txt').write_bytes(b'drag')
        box = page.locator('#vela-files').bounding_box()
        drag = dict(x=box['x'] + box['width']/2, y=box['y'] + box['height']/2,
                    data=dict(items=[], files=[str(dropped)], dragOperationsMask=1))
        cdp = page.context.new_cdp_session(page)
        for event_type in ('dragEnter', 'dragOver', 'drop'):
            cdp.send('Input.dispatchDragEvent', dict(type=event_type, **drag))
        cdp.detach()
        item(dropped.name).wait_for()
        assert fs[root + '/拖入文件夹/空文件夹'] is None
        assert fs[root + '/拖入文件夹/note.txt'] == b'drag'

    # A local clipboard File should be uploaded, not interpreted as a string
    # containing a local path, or a second request to move the last selection.
    page.evaluate("""() => {
        const data = new DataTransfer()
        data.items.add(new File(['clipboard data'], 'clipboard.txt'))
        document.querySelector('#vf-list').dispatchEvent(
            new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: data}))
    }""")
    item('clipboard.txt').wait_for()
    assert fs[root + '/clipboard.txt'] == b'clipboard data'

    # The same keyboard shortcut has different scopes in the search field
    # and on the file list. Select only the filtered result after refocusing.
    query = page.locator('#vf-query')
    query.fill('clipboard')
    press('Control+a')
    expect(page.locator('#fm-actions .fm-n')).to_have_count(0)
    page.locator('#vf-list').focus()
    press('Control+a')
    expect(page.locator('.vf-row.fm-checked')).to_have_count(1)
    expect(page.locator('.vf-row.fm-checked')).to_have_attribute('data-name', 'clipboard.txt')
    press('Escape')
    expect(page.locator('.vf-row.fm-checked')).to_have_count(0)

    query.fill('')
    page.set_viewport_size(dict(width=390,height=740))
    page.click('[data-act=vfDisplay][data-val=grid]')
    item('clipboard.txt').click()
    page.click('[data-act=vfDisplay][data-val=list]')
    item('train.py').dblclick()
    page.locator('.cm-content').click()
    press('Control+a')
    press('Control+c')
    press('Control+x')
    expect(page.locator('#vf-save-state')).to_have_text('未保存')
    expect(page.locator('#fm-actions [data-act=vfPaste]')).to_have_count(0)
    press('Control+z')
    expect(page.locator('#vf-save-state')).to_have_text('已同步')
    page.locator('[data-act=vfClose]').click()
    expect(page.locator('#vf-editor')).to_be_hidden()
    page.set_viewport_size(dict(width=1200,height=768))
    item('clipboard.txt').click(button='right')
    page.locator('.fm-pop [data-act=vfRename]').click()
    page.fill('#answer','notes.txt')
    page.locator('.dialog [data-act=yes]').click()
    item('notes.txt').wait_for()
    assert fs[root+'/notes.txt']==b'clipboard data'
    item('notes.txt').click()
    press('Delete')
    page.locator('.dialog footer [data-act=dismiss]').click()
    assert root+'/notes.txt' in fs
    item('notes.txt').click()
    press('Delete')
    page.locator('.dialog [data-act=yes]').click()
    expect(item('notes.txt')).to_have_count(0)
    assert root+'/notes.txt' not in fs
    assert not any('/.vela-' in path for path in fs)

    # The server only provides SFTP. A real nonempty selection must be
    # confirmed explicitly, even when dot files are hidden in the browser.
    index = root + '/index'
    outside = root + '/保留'
    source = {
        index: None, index + '/.hidden': b'private', index + '/子目录': None,
        index + '/子目录/曲线.csv': b'1,2', index + '/子目录/空文件夹': None,
        index + '/外部链接': outside,
    }
    fs.update(source)
    fs[outside] = None
    fs[outside + '/still-here'] = b'untouched'
    fs[root + '/另选.txt'] = b'extra'
    page.click('[data-act=vfRefresh]')
    item('index').click(button='right')
    page.click('.fm-pop [data-act=vfDelete]')
    dialog = page.locator('.fm-delete')
    confirm = dialog.locator('footer [data-act=yes]')
    cancel = dialog.locator('footer [data-act=dismiss]')
    expect(confirm).to_be_enabled()
    expect(cancel).to_be_focused()
    expect(dialog.locator('.fd-summary')).to_contain_text('3 个文件夹 · 2 个文件 · 1 个链接')
    expect(dialog).to_contain_text('index')
    expect(dialog).to_contain_text('隐藏')
    expect(dialog).to_contain_text('链接')
    previous = page.viewport_size
    page.set_viewport_size(dict(width=360, height=640))
    assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    cancel.click()
    page.set_viewport_size(previous)
    assert all(fs.get(p, False) == v for p, v in source.items())

    # A new file arriving between preview and confirmation must not be
    # implicitly included, even if directory mtime is unchanged.
    item('index').click()
    press('Delete')
    expect(confirm).to_be_enabled()
    incoming = index + '/子目录/未确认.txt'
    fs[incoming] = b'new'
    before = dict(fs)
    confirm.click()
    expect(dialog.locator('.fd-error')).to_be_visible()
    assert fs == before
    dialog.locator('.dhead [data-act=dismiss]').click()
    del fs[incoming]

    # Mixed selection, child-before-parent order, no symlink traversal,
    # no download of the file data, and no use of unchecked cleanup RPC.
    start = len(calls)
    item('index').click()
    item('另选.txt').click(modifiers=['Control'])
    page.click('#fm-actions [data-act=vfDelete]')
    expect(confirm).to_be_enabled()
    expect(dialog).to_contain_text('另选.txt')
    expect(dialog.locator('.fd-summary')).to_contain_text('3 个文件夹 · 3 个文件 · 1 个链接')
    confirm.click()
    expect(dialog).to_have_count(0)
    expect(item('index')).to_have_count(0)
    expect(item('另选.txt')).to_have_count(0)
    removed = [p for op, p, _ in calls[start:] if op == 'removeChecked']
    assert sorted(removed) == sorted([*source, root+'/另选.txt'])
    assert all(p not in fs for p in removed)
    assert not any(op in ('remove', 'read') or op == 'list' and p in (outside, index + '/外部链接')
                   for op, p, _ in calls[start:])
    assert fs[outside + '/still-here'] == b'untouched'

    # Simulate the server-side worker using the same preflight and UI. A
    # cancelled handle must be released. A failure after commit is terminal
    # and must not trigger a second, SFTP-based deletion.
    fs[index] = None
    fs[index + '/sample'] = b'abc'
    page.click('[data-act=vfRefresh]')
    item('index').wait_for()
    steps = []
    worker_id = 'QHME3BFA47A2QDKVJH5CRLPK6E'

    def direct_delete(route):
        request = route.request.post_data_json
        op, body = request['op'], request['body']
        if op == 'deleteOpen':
            assert body['path'] == body['project'] == root
            assert [entry['name'] for entry in body['entries']] == ['index']
            for key in ('dir', 'link', 'size', 'mtime'):
                assert body['entries'][0][key] == info(index)[key]
            return route.fulfill(json={'result': dict(available=True, id=worker_id, phase='ready',
                                                       files=1, dirs=1, links=0, hidden=0, bytes=3)})
        if op != 'deleteStep':
            return route.fallback()
        assert body['id'] == worker_id
        action = body['action']
        steps.append(action)
        if action == 'cancel':
            result = dict(phase='cancelled', done=0)
        elif simulate_error:
            assert action == 'commit'
            result = dict(phase='error', message='权限不足', current='index/sample', done=0)
        elif action == 'commit':
            del fs[index + '/sample']
            result = dict(phase='progress', done=1, current='index/sample')
        else:
            assert action == 'next'
            del fs[index]
            result = dict(phase='done', done=2)
        return route.fulfill(json={'result': result})

    page.route('**/rpc', direct_delete)
    start = len(calls)
    simulate_error = True
    item('index').click()
    press('Delete')
    expect(confirm).to_be_enabled()
    with page.expect_response(lambda r: r.url.endswith('/rpc') and r.request.post_data_json['op'] == 'deleteStep'):
        cancel.click()
    assert steps == ['cancel'] and fs[index + '/sample'] == b'abc'
    item('index').click()
    press('Delete')
    confirm.click()
    expect(dialog.locator('.fd-error')).to_contain_text('权限不足')
    assert steps.count('commit') == 1 and fs[index + '/sample'] == b'abc'
    dialog.locator('.dhead [data-act=dismiss]').click()
    simulate_error = False
    item('index').click()
    press('Delete')
    confirm.click()
    expect(dialog).to_have_count(0)
    expect(item('index')).to_have_count(0)
    assert steps[-2:] == ['commit', 'next'] and index not in fs
    assert not any(op in ('remove', 'removeChecked') for op, _, _ in calls[start:])
    page.unroute('**/rpc', direct_delete)

    # Advertise on-host copying for one file only. Hold two acknowledgements
    # so the running queue and its history can be inspected deterministically.
    sample = '训练矩阵.mat'
    duplicate = '训练矩阵 - 副本.mat'
    src, dst = root + '/' + sample, root + '/' + duplicate
    fs[src] = b'x' * 1048576
    page.click('[data-act=vfRefresh]')
    item(sample).wait_for()
    start = len(calls)
    pending, steps = [], []
    size = len(fs[src])
    sequence = [('transfer', 0, 0), ('transfer', size // 2, 0), ('compare', 0, 1), ('ready', 0, 1)]
    replies = iter(sequence)
    uncertain = False

    def direct_copy(route):
        request = route.request.post_data_json
        op, body = request['op'], request.get('body') or {}
        if op == 'copyCheck' and body.get('path') == src and not body.get('commit'):
            return route.fulfill(json={'result': dict(info(src), fastCopy=True)})
        if op == 'fastOpen':
            assert body['path'] == src and body['to'] == dst
            return route.fulfill(json={'result': dict(available=True, id='test')})
        if op != 'fastStep':
            return route.fallback()
        assert body['id'] == 'test'
        steps.append(body['action'])
        if body['action'] == 'publish':
            assert dst not in fs
            fs[dst] = fs[src]
            if uncertain:
                return route.fulfill(json={'error': '确认丢失'})
            return route.fulfill(json={'result': dict(phase='done')})
        if body['action'] == 'cancel':
            return route.fulfill(json={'result': dict(phase='cancelled')})
        assert body['action'] == 'next'
        phase, done, count = next(replies)
        response = dict(phase=phase, files=1, completed=count, name=sample if done else '', total=size, done=done)
        if not uncertain and phase in ('compare', 'ready'):
            return pending.append((route, response))
        return route.fulfill(json={'result': response})

    def release(phase):
        for _ in range(100):
            if pending:
                break
            page.wait_for_timeout(20)
        assert len(pending) == 1
        route, reply = pending.pop()
        assert reply['phase'] == phase
        route.fulfill(json={'result': reply})

    page.route('**/rpc', direct_copy)
    item(sample).click()
    press('Control+c')
    press('Control+v')
    page.click('#bar [data-act=transfers]')
    direct = page.locator('#queue .tq-item').filter(has_text=duplicate)
    expect(direct.locator('.tq-route')).to_have_text('服务器内复制')
    expect(page.locator('#queue .tq-route').filter(has_text='本机中转 · SFTP').first).to_be_visible()
    expect(direct.locator('.tq-pct')).to_have_text('50%')
    expect(direct.locator('.tq-speed-label')).to_have_text('复制速度')
    direct.locator('.tq-pause').click()
    expect(direct).to_contain_text('已暂停')
    assert dst not in fs
    for width in (360, 410, 1200):
        page.set_viewport_size(dict(width=width, height=740))
        assert direct.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        expect(direct.locator('.tq-route')).to_be_visible()
    direct.locator('.tq-pause').click()
    release('compare')
    expect(direct.locator('.tq-speed-label')).to_have_text('校验速度')
    assert dst not in fs
    release('ready')
    expect(direct).to_have_attribute('data-status', 'success')
    expect(direct.locator('.tq-route')).to_have_text('服务器内复制')
    expect(direct).to_contain_text('平均复制速度')
    assert steps == ['next'] * 4 + ['publish'] and fs[dst] == fs[src]
    assert not any(op in ('copyBlock', 'compareBlock', 'read', 'write') for op, _, _ in calls[start:])

    # A lost acknowledgement must never offer a one-click duplicate write.
    page.click('.dialog.tq .dhead [data-act=dismiss]')
    item(duplicate).wait_for()
    uncertain = True
    replies = iter(sequence)
    duplicate = '训练矩阵 - 副本 2.mat'
    dst = root + '/' + duplicate
    item(sample).click()
    press('Control+c')
    press('Control+v')
    item(duplicate).wait_for()
    page.click('#bar [data-act=transfers]')
    direct = page.locator('#queue .tq-item').filter(has_text=duplicate)
    expect(direct).to_have_attribute('data-status', 'failed')
    expect(direct).to_contain_text('确认丢失')
    expect(direct.locator('[data-act=tqRetry]')).to_have_count(0)
    assert fs[dst] == fs[src] and steps.count('publish') == 2
    assert not errors, errors
    browser.close()
    print('Explorer shortcuts, server and SFTP copies/deletion, queue, cross-device choices, conflict, ZIP, picker, drag, paste and search passed.')
