"""Exercise the inline file tree and responsive names after node tests/build-preview.mjs."""
import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

repo = Path(__file__).resolve().parents[1]
version = json.loads((repo / 'package.json').read_text())['version']
demo = repo.parent / 'out' / f'Vela-Files-{version}.html'
root = '/data/projects/MVML'
long_name = 'MVML_实验 & 结果_' + 'long_view_label_' * 8 + 'seed-007.tar.gz'

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = browser.new_page(viewport=dict(width=1140, height=780), locale='zh-CN', color_scheme='light')
    page.set_default_timeout(5000)
    errors, network = [], []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda req: network.append(req.url) if req.url.startswith('http') else None)
    page.add_init_script("""
        window.writes = []
        Object.defineProperty(navigator, 'clipboard', {
            value: {writeText: async text => {window.writes.push(text)}}
        })
    """)
    page.goto(demo.as_uri())
    find = page.locator
    press = page.keyboard.press
    tree = find('#vela-files .fm-tree')
    toolbar = find('#vela-files [data-act=vfTree]').first
    root_row = tree.locator(f'.ft-row[data-path="{root}"]')

    def item(name):
        return find(f'.vf-row[data-name="{name}"] .fm-title')

    def node(rel):
        return tree.locator(f'.ft-row[data-path="{root}/{rel}"]')

    menu = find('.ft-menu[role=menu]')

    def more(row):
        row.hover()
        row.locator('.ft-more').click()
        expect(menu).to_be_in_viewport(ratio=1)
        return menu

    def inline():
        expect(tree).to_be_visible()
        expect(find('#vf-list')).to_be_visible()
        expect(find('.veil,.fm-tree[role=dialog]')).to_have_count(0)
        assert len(page.context.pages) == 1

    def columns():
        offsets = page.evaluate("""() => {
            const box = selector => document.querySelector(selector).getBoundingClientRect()
            const offsets = {}
            for (const cell of ['.fm-check','.fm-title','.fm-size','.fm-type','.fm-time']) {
                const head = box('#fm-cols ' + cell)
                const row = box('#vf-list .vf-row ' + cell)
                if (head.width || row.width) offsets[cell] = Math.abs(head.left - row.left)
            }
            return offsets
        }""")
        assert '.fm-title' in offsets and max(offsets.values()) <= 2, (page.viewport_size, offsets)

    def expand(level):
        tree.locator(f'[data-depth="{level}"]').click()
        expect(tree.locator('.ft-copy')).to_be_enabled()

    def twist(rel):
        node(rel).locator('.ft-twist').click()
        expect(tree.locator('.ft-copy')).to_be_enabled()

    def clipboard(action):
        page.evaluate('writes.length = 0')
        action()
        page.wait_for_function('writes.length > 0')
        data, = page.evaluate('writes')
        return data

    def abbreviated(container):
        label = container.locator('bdi.vf-name vf-label')
        expect(label).to_have_text(long_name)
        expect(label.locator('xpath=ancestor-or-self::*[@title][1]')).to_have_attribute(
            'title', re.compile(re.escape(long_name)))
        expect(label).to_have_attribute('data-visible', re.compile('^MV.*….*gz$'))
        shortened = label.get_attribute('data-visible')
        start, end = shortened.split('…')
        assert long_name.startswith(start) and long_name.endswith(end), shortened
        assert len(shortened) < len(long_name)
        return shortened

    # The sidebar starts inline on a desktop, with an adjustable divider.
    item('results.zip').wait_for()
    inline()
    expect(node('outputs')).to_be_visible()
    rect = tree.bounding_box()
    assert rect['x'] + rect['width'] <= find('#vf-list').bounding_box()['x'] + 1
    grip = find('#vela-files .ft-grip')
    handle = grip.bounding_box()
    x, y = handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 36, y, steps=6)
    page.mouse.up()
    assert tree.bounding_box()['width'] > rect['width'] + 10
    toolbar.click()
    expect(tree).to_be_hidden()
    item('results.zip').click()
    press('F2')
    find('#answer').fill(long_name)
    find('[data-act=yes]').click()
    grid_name = abbreviated(item(long_name))
    expect(item('train.py').locator('vf-label[data-visible]')).to_have_count(0)
    find('[data-act=vfDisplay][data-val=list]').click()
    columns()
    assert len(abbreviated(item(long_name))) > len(grid_name)
    item(long_name).click()
    assert clipboard(lambda: press('Control+Shift+C')) == root + '/' + long_name
    press('F2')
    expect(find('#answer')).to_have_value(long_name)
    press('Escape')
    press('F6')
    abbreviated(find(f'.pair-row[data-val="{long_name}"]'))
    press('F6')
    press('Escape')

    # A tree export must reuse the current listing and never read file content.
    page.evaluate("""() => {
        window.calls = []
        const upstream = window.fetch
        window.fetch = (url, init) => {
            const {op, body} = JSON.parse(init.body)
            calls.push([op, body.paths || [body.path]])
            return upstream(url, init)
        }
    }""")
    toolbar.click()
    inline()
    columns()
    expand('1')
    expect(node('outputs')).to_be_visible()
    expect(node('outputs/seed-1')).to_have_count(0)
    expect(node('.gitignore')).to_have_count(0)
    page.mouse.move(0, 0)
    before_hover = abbreviated(node(long_name))
    node(long_name).hover()
    expect(node(long_name).locator('.ft-more')).to_have_css('pointer-events', 'auto')
    assert abbreviated(node(long_name)) == before_hover
    copy_tree = tree.locator('.ft-copy').click
    shallow = clipboard(copy_tree)
    assert root in shallow and long_name in shallow and 'seed-1' not in shallow
    assert '├──' in shallow and '└──' in shallow and '.gitignore' not in shallow
    assert 'import json' not in shallow
    assert page.evaluate('calls') == []

    # Opening the disclosure triangle changes the tree but keeps the directory.
    twist('outputs')
    expect(item('train.py')).to_be_visible()
    expect(node('outputs/seed-1')).to_be_visible()
    expect(node('outputs/seed-1/metrics.json')).to_have_count(0)
    twist('outputs/seed-1')
    nested = node('outputs/seed-1/metrics.json')
    assert clipboard(more(nested).locator('.ft-path').click) == root + '/outputs/seed-1/metrics.json'
    expect(menu).to_be_hidden()
    # Opening the row menu by mouse or keyboard must leave the main list alone.
    node('outputs').locator('.ft-main').click(button='right')
    expect(menu).to_be_in_viewport(ratio=1)
    expect(find('.fm-pop:not(.ft-menu)')).to_have_count(0)
    press('Escape')
    expect(menu).to_be_hidden()
    expect(tree.locator('.ft-scroll')).to_be_focused()
    press('Shift+F10')
    expect(menu).to_be_visible()
    press('End')
    expect(menu.locator('[role=menuitem]').last).to_be_focused()
    press('Home')
    expect(menu.locator('[role=menuitem]').first).to_be_focused()
    expect(item('train.py')).to_be_visible()
    branch = clipboard(menu.locator('.ft-branch').click)
    assert root + '/outputs' in branch and 'metrics.json' in branch
    assert long_name not in branch and 'train.py' not in branch
    twist('outputs')
    expect(nested).to_have_count(0)
    expand('2')
    expect(node('src/model.py')).to_be_visible()
    expect(nested).to_have_count(0)
    expand('3')
    expect(nested).to_be_visible()
    expand('all')
    calls = page.evaluate('calls')
    assert all(op in ('list', 'treeList') and len(paths) <= 8 and
               all(p.startswith(root + '/') for p in paths) for op, paths in calls), calls
    assert any(op == 'treeList' and len(paths) > 1 for op, paths in calls), calls
    # Re-expanding a previously read branch and bulk expansion must be local.
    expand('1')
    expand('all')
    expect(nested).to_be_visible()
    assert page.evaluate('calls') == calls
    tree.locator('[data-tree=hidden]').click()
    expect(node('.gitignore')).to_be_visible()
    expanded = clipboard(copy_tree)
    assert '.gitignore' in expanded and long_name in expanded and expanded.count('metrics.json') == 2
    assert 'datasets/' in expanded and 'features.bin' in expanded
    tree.locator('[data-tree=text]').click()
    text = tree.locator('textarea.ft-text')
    expect(text).to_have_value(expanded)
    assert clipboard(copy_tree) == expanded
    tree.locator('[data-tree=text]').click()
    tree.locator('.ft-scroll').focus()
    press('Escape')
    expect(tree).to_be_hidden()
    find('#vf-list').focus()
    press('Alt+t')
    inline()
    expand('all')
    expect(nested).to_be_visible()
    assert page.evaluate('calls') == calls

    # Folder names open the adjacent listing. The root, expanded branches
    # and active path remain available throughout navigation.
    node('outputs/seed-1').locator('.ft-main').click()
    expect(item('metrics.json')).to_be_visible()
    expect(item('train.py')).to_have_count(0)
    inline()
    expect(root_row).to_be_visible()
    expect(node('src/model.py')).to_be_visible()
    nested.locator('.ft-main').click()
    expect(find('.vf-row.fm-checked[data-name="metrics.json"]')).to_be_visible()
    tree.locator('.ft-scroll').focus()
    press('Delete')
    expect(find('.fm-delete')).to_have_count(0)
    root_row.locator('.ft-main').click()
    expect(item('train.py')).to_be_visible()
    expect(nested).to_be_visible()
    inline()

    # Vela's file clipboard and the system's plain-text tree clipboard are separate.
    expand('2')
    more(node('src/model.py')).locator('.ft-clip').click()
    expect(menu).to_be_hidden()
    inline()
    expect(find('#fm-actions [data-act=vfPaste]')).to_be_visible()
    expect(item('model.py')).to_have_count(0)
    find('#vf-list').focus()
    press('Control+v')
    expect(item('model.py')).to_be_visible()
    expect(node('model.py')).to_be_visible()
    assert page.evaluate('writes') == [expanded]
    press('Escape')

    # The folder menu scopes the inline tree to a branch without changing cwd.
    find('[data-act=toggle]').click()
    expect(find('html')).to_have_attribute('data-theme', 'dark')
    item('outputs').click(button='right')
    # A pending scroll event from the preceding selection must not close
    # a menu that opened after the scroll position had already changed.
    find('#vf-list').dispatch_event('scroll')
    find('.fm-pop [data-act=vfTree]').click()
    inline()
    expect(item('train.py')).to_be_visible()
    expand('all')
    expect(nested).to_be_visible()
    standalone = clipboard(copy_tree)
    assert root + '/outputs' in standalone and standalone.count('metrics.json') == 2
    assert 'train.py' not in standalone
    for width, height in [(920, 610), (390, 750), (328, 630)]:
        page.set_viewport_size(dict(width=width, height=height))
        inline()
        columns()
        expect(tree.locator('.ft-copy')).to_be_in_viewport()
        for selector in ('#vela-files', '.fm-tree'):
            assert find(selector).evaluate('e => e.scrollWidth <= e.clientWidth + 2'), (selector, width)
        more(nested)
        press('Escape')
        expect(menu).to_be_hidden()
        inline()
        assert clipboard(copy_tree) == standalone
    page.set_viewport_size(dict(width=1120, height=780))
    more(nested).locator('.ft-reveal').click()
    inline()
    expect(item('metrics.json')).to_be_visible()
    expect(item('train.py')).to_have_count(0)

    # A bounded virtual list should copy the full loaded range, including offscreen rows.
    page.reload()
    item('outputs').wait_for()
    if not tree.is_visible():
        toolbar.click()
    page.evaluate("""() => {
        const upstream = window.fetch
        window.fetch = (url, init) => {
            const {op, body} = JSON.parse(init.body)
            if (!['list', 'treeList'].includes(op)) return upstream(url, init)
            const entries = Array.from({length:3400}, (_,i) => ({
                name:'run-'+i+'.csv', dir:false, link:false, size:4, mtime:1
            }))
            const result = op === 'list' ? {entries} : {
                results:body.paths.map(path => ({path,entries}))
            }
            return {ok:true, json:async () => ({result})}
        }
    }""")
    tree.locator('[data-tree=refresh]').click()
    expect(node('run-0.csv')).to_be_visible()
    assert tree.locator('.ft-row').count() < 100
    tree.locator('.ft-scroll').focus()
    press('End')
    expect(node('run-2999.csv')).to_be_in_viewport(ratio=1)
    assert clipboard(lambda: press('Control+Shift+c')) == root + '/run-2999.csv'
    large = clipboard(lambda: press('Control+c')).splitlines()
    assert len(large) == 3001 and '清单不完整' in large[0]
    assert 'run-0.csv' in large[1] and 'run-2999.csv' in large[-1]
    press('Home')
    expect(node('run-0.csv')).to_be_in_viewport()
    assert not errors, errors
    assert not network, network
    browser.close()
    print('Passed inline tree, batch requests, cached reopening, sticky navigation, keyboard, copies, responsive layout and long names.')
