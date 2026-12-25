"""Race and path regression checks for the offline file browser."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


repo = Path(__file__).resolve().parents[1]
version = json.loads((repo / 'package.json').read_text())['version']
demo = repo.parent / 'out' / f'Vela-Files-{version}.html'
root = '/data/projects/MVML'

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page = browser.new_page(viewport=dict(width=1320, height=850), locale='zh-CN')
    page.set_default_timeout(5000)
    errors, network = [], []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda req: network.append(req.url) if req.url.startswith('http') else None)
    page.goto(demo.as_uri())
    find = page.locator

    def tree(suffix):
        return find(f'.ft-row[data-path="{root}{suffix}"]')

    def row(name):
        return find(f'#vf-list .vf-row[data-name="{name}"]')

    def current(suffix):
        expect(find('.vf-path nav button').last).to_have_attribute('data-val', root + suffix)
        expect(find('.vf-path [data-act=vfCopy]')).to_have_attribute('data-val', root + suffix)
        assert page.evaluate("nav.shell === document.querySelector('.fm-browser')")

    row('train.py').wait_for()
    tree('/outputs').wait_for()
    page.evaluate("""root=>{
        const upstream = window.fetch
        const n = window.nav = {
            shell:document.querySelector('.fm-browser'), reads:[], published:[], copied:[],
            slow:false, changed:false
        }
        Object.defineProperty(navigator,'clipboard',{value:{
            writeText:async s=>n.copied.push(s)
        }})
        const gate = new Promise(done=>n.release=done)
        window.fetch = async (url, init)=>{
            const {op,body}=JSON.parse(init.body)
            if(op==='move')n.published.push(body.to)
            if(op!=='list' && op!=='treeList')return upstream(url,init)
            const paths=body.paths||[body.path]
            n.reads.push(...paths)
            const slow=!n.slow && paths.includes(root+'/outputs')
            // The guard also keeps the first request pending on slow test hosts.
            if(slow){
                n.slow=true
                await Promise.all([new Promise(done=>setTimeout(done,500)),gate])
            }
            const response = await upstream(url,init)
            const payload = await response.json()
            if(n.changed && paths.includes(root+'/src')){
                const list = op==='list'?payload.result:
                    payload.result.results.find(item=>item.path===root+'/src')
                list.entries = [{...list.entries[0],name:'replacement.py'}]
            }
            if(slow)document.documentElement.dataset.slowReply='complete'
            return {ok:true,json:async()=>payload}
        }
    }""", root)

    # A late reply must not replace a newer directory or steal its selection.
    # Hover is free. A mouse press starts a single read, but only release navigates.
    tree('/outputs').locator('.ft-main').hover()
    assert not page.evaluate('nav.slow')
    page.mouse.down()
    assert page.evaluate('nav.slow')
    current('')
    page.mouse.up()
    current('/outputs')
    assert page.evaluate("nav.reads.filter(p=>p.endsWith('/outputs')).length") == 1
    tree('/src').locator('.ft-main').click()
    row('model.py').wait_for()
    tree('/src/model.py').locator('.ft-main').click()
    page.evaluate('nav.release()')
    expect(find('html')).to_have_attribute('data-slow-reply', 'complete')
    page.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
    current('/src')
    expect(find('#vf-list .fm-checked')).to_have_attribute('data-name', 'model.py')
    expect(row('metrics.csv')).to_have_count(0)
    find('#fm-info .fm-info-path').click()
    assert page.evaluate('nav.copied') == [root + '/src/model.py']

    # A force-refresh invalidates the selection and synchronizes both panes.
    before = page.evaluate("nav.reads.filter(p=>p.endsWith('/src')).length")
    page.evaluate('nav.changed=true')
    find('#vf-list').focus()
    page.keyboard.press('Control+r')
    row('replacement.py').wait_for()
    tree('/src/replacement.py').wait_for()
    expect(row('model.py')).to_have_count(0)
    expect(tree('/src/model.py')).to_have_count(0)
    expect(find('.vf-row.fm-checked')).to_have_count(0)
    expect(find('#fm-info .fm-info-path')).to_have_attribute('data-val', root + '/src')
    assert page.evaluate("nav.reads.filter(p=>p.endsWith('/src')).length") == before + 1

    # Two folders have a metrics.csv. Always resolve it against the displayed path.
    find('.vf-path nav [data-val="' + root + '"]').click()
    row('train.py').wait_for()
    expect(find('#vf-list')).not_to_have_attribute('aria-busy', 'true')
    current('')
    row('outputs').locator('.fm-title').dblclick()
    row('seed-1').wait_for()
    expect(find('#vf-list')).not_to_have_attribute('aria-busy', 'true')
    current('/outputs')
    row('metrics.csv').locator('.fm-title').click()
    find('#vf-list').focus()
    page.keyboard.press('Control+Shift+c')
    assert page.evaluate('nav.copied.at(-1)') == root + '/outputs/metrics.csv'

    # Expired rows can paint, but remain inert until the guarded read finishes.
    find('.vf-path [data-act=vfBack]').click()
    row('train.py').wait_for()
    expect(find('#vf-list')).not_to_have_attribute('aria-busy', 'true')
    page.evaluate("""()=>{
        const now=performance.now.bind(performance)
        performance.now=()=>now()+7500
        const read=window.fetch
        const gate=new Promise(done=>nav.resume=done)
        window.fetch=async(url, init)=>{
            const {op,body}=JSON.parse(init.body)
            if(op==='list' && body.path.endsWith('/outputs')){
                nav.guarded=body.noFollow
                await gate
            }
            return read(url,init)
        }
    }""")
    tree('/outputs').locator('.ft-main').click()
    expect(row('seed-1')).to_be_visible()
    expect(find('#vf-list')).to_have_attribute('aria-busy','true')
    assert page.evaluate("nav.guarded && document.querySelector('#vf-list').inert")
    page.evaluate('nav.resume()')
    expect(find('#vf-list')).not_to_have_attribute('aria-busy','true')
    assert not find('#vf-list').evaluate('node=>node.inert')
    current('/outputs')

    # The shell and its drag handlers survive navigation. A local drop must
    # still target the displayed folder and submit the upload only once.
    page.evaluate("""()=>{
        const data=new DataTransfer()
        data.items.add(new File(['test'],'nav-check.txt'))
        document.querySelector('#vf-list').dispatchEvent(new DragEvent('drop',{
            bubbles:true,cancelable:true,dataTransfer:data
        }))
    }""")
    row('nav-check.txt').wait_for()
    assert page.evaluate('nav.published') == [root + '/outputs/nav-check.txt']
    find('.vf-path [data-act=vfBack]').click()
    row('train.py').wait_for()
    current('')
    expect(row('nav-check.txt')).to_have_count(0)
    assert not errors and not network, (errors, network)
    browser.close()
    print('Passed press, shell reuse, out-of-order replies, expired rows, refresh and upload path.')
