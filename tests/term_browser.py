"""Exercise local terminal interactions with an in-memory PTY. No SSH required."""
import os
import tempfile
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
entry="""
import './web/base.css'
import './web/term.js'
import {actions,state} from './web/ui.js'
const env={kind:'conda',path:'/opt/conda/envs/mvml',name:'mvml'}
Object.assign(state,{online:true,root:'/work/MVML',cwd:'/work/MVML',p:{root:'/work/MVML',projects:[{path:'/work/MVML',env}]}})
window.calls=[]
window.fetch=async(url,request)=>{
 const {op,body}=JSON.parse(request.body)
 window.calls.push({op,body})
 let result={}
 if(op==='ptyOpen')result.id=crypto.randomUUID()
 if(op==='ptyRead'){
   if(window.calls.filter(c=>c.op===op&&c.body.id===body.id).length>1)return new Promise(()=>{})
   result.data=btoa('  $ python train.py --dataset Corel5k --device auto\\r\\n    Device: CUDA 0     Dataset: Corel5k\\r\\n    Epoch 1 / 50    AP  0.37384\\r\\n    Epoch 2 / 50    AP  0.40926\\r\\n')
 }
 return new Response(JSON.stringify({result}))
}
window.actions=actions
actions.terminal()
"""
def run(tmp):
    subprocess.run(['node','--input-type=module','-e',
      "import {build} from 'esbuild'; await build({stdin:{contents:process.argv[1],resolveDir:process.cwd()},bundle:true,outfile:process.argv[2]})",
      entry,str(tmp/'app.js')],cwd=root,check=True)
    html=(root/'web/index.html').read_text(encoding='utf-8')
    def handle(route):
        name=route.request.url.rsplit('/',1)[-1]
        if not name:
            return route.fulfill(content_type='text/html',body=html)
        if name in ('app.css','app.js'):
            return route.fulfill(path=tmp/name)
        return route.fulfill(status=404)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
        page=browser.new_page(viewport={'width':1280,'height':768},locale='zh-CN')
        page.set_default_timeout(3500)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.goto('http://localhost/')
        panel=page.locator('#tty')
        def click(action):
            page.locator('[data-act="'+action+'"]:visible').first.click()
        page.wait_for_selector('.term-ind.open')
        page.wait_for_function("document.querySelector('.xterm-rows')?.innerText.includes('Epoch')")
        if os.environ.get('TERM_SNAP'):
            panel.screenshot(path=os.environ['TERM_SNAP'])
        page.keyboard.press('Control+Shift+f')
        q=page.locator('.term-search input')
        q.fill('missingtext')
        page.wait_for_selector('.term-search small:text("无匹配")')
        q.fill('Epoch')
        q.press('Enter')
        assert not page.locator('.term-search small').inner_text()
        q.press('Shift+Enter')
        q.press('Escape')
        assert not q.is_visible()
        click('termMore')
        click('termLarger')
        assert '15 px' in page.locator('#term-menu').inner_text()
        click('termReset')
        assert '14 px' in page.locator('#term-menu').inner_text()
        page.keyboard.press('Escape')
        before=panel.bounding_box()['height']
        page.locator('.grip').press('ArrowUp')
        assert panel.bounding_box()['height']==before+24
        box=panel.bounding_box()
        x,y=box['x']+90,box['y']+1
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x,y-21)
        page.mouse.up()
        assert panel.bounding_box()['height']==before+45
        click('termGrow')
        assert panel.bounding_box()['height']>650
        click('termGrow')
        page.evaluate("""()=>{document.documentElement.dataset.theme='dark';window.dispatchEvent(new Event('vela-theme'))}""")
        assert page.evaluate('calls.filter(c=>c.op==="ptyOpen").length')==1
        for w in (840,570,400,320):
            page.set_viewport_size({'width':w,'height':680})
            page.evaluate("document.body.classList.add('fold')")
            page.wait_for_timeout(270)
            assert page.evaluate("document.querySelector('.ttop').scrollWidth<=document.querySelector('.ttop').clientWidth"),w
        page.set_viewport_size({'width':1024,'height':700})
        click('termProject')
        assert '/opt/conda/envs/mvml' in page.locator('.dbody').inner_text()
        click('openPlannedTerm')
        page.wait_for_selector('.term-ind.open:has-text("mvml")')
        assert '/opt/conda/envs/mvml' in page.evaluate('calls.filter(c=>c.op==="ptyOpen").at(-1).body.init')
        assert page.evaluate('calls.filter(c=>c.op==="ptyClose").length')==1
        click('terminal')
        assert not panel.is_visible()
        page.evaluate('actions.terminal()')
        click('termMore')
        click('termEnd')
        click('yes')
        assert not panel.is_visible()
        page.evaluate('actions.projectTerminal()')
        click('openPlannedTerm')
        page.wait_for_selector('.term-ind.open:has-text("mvml")')
        assert not errors,errors
        assert page.evaluate('calls.filter(c=>c.op==="ptyWrite").length')==0
        print('Terminal search, zoom, resize, theme, narrow layouts, SSH and project session boundaries passed.')
        browser.close()
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp))
