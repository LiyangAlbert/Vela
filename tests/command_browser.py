"""Local command composer browser checks. No shell command is submitted to a server."""
import os
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
entry="""
import './web/base.css'
import './web/runs.js'
import {actions,state} from './web/ui.js'
const env={kind:'conda',path:'/opt/conda/envs/mvml',name:'mvml'}
Object.assign(state,{online:true,page:'focus',root:'/work/research/MVML',cwd:'/work/research/MVML',p:{name:'GPU Lab',root:'/work/research/MVML',projects:[{path:'/work/research/MVML',env}]}})
window.calls=[]
window.fetch=async(url,request)=>{
 const {op,body}=JSON.parse(request.body)
 window.calls.push(op)
 if(op!=='exec')throw Error(op)
 return new Response(JSON.stringify({result:{out:'VELA1:ok:'+btoa(String(Date.now()))+'\\n',err:'',code:0}}))
}
window.openRun=()=>actions.run(null,{onSubmitted:job=>window.submitted=job})
actions.nav=(_,name)=>window.destination=name
window.state=state
window.openRun()
"""
def run(tmp):
    subprocess.run(['node','--input-type=module','-e',
      "import {build} from 'esbuild';await build({stdin:{contents:process.argv[1],resolveDir:process.cwd()},bundle:true,outfile:process.argv[2]})",
      entry,str(tmp/'app.js')],cwd=root,check=True)
    def handle(route):
        name=route.request.url.rsplit('/',1)[-1]
        if not name:
            return route.fulfill(content_type='text/html',path=root/'web/index.html')
        if name in ('app.css','app.js'):
            return route.fulfill(path=tmp/name)
        return route.fulfill(status=404)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
        page=browser.new_page(viewport={'width':810,'height':640},locale='zh-CN')
        page.set_default_timeout(4000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',handle)
        page.goto('http://localhost/')
        page.wait_for_function('document.activeElement.id==="jcmd"')
        field=page.locator('#jcmd')
        run_button=page.locator('[data-act=confirmJob]')
        assert run_button.is_disabled()
        def shot(name):
            if os.environ.get('COMMAND_SNAP'):
                page.wait_for_timeout(280)
                page.screenshot(path=os.environ['COMMAND_SNAP']+'-'+name+'.png')
        shot('blank')
        command='python3 -u train.py --dataset Corel5k --device auto'
        page.evaluate("""text=>Object.defineProperty(navigator,'clipboard',{value:{
            readText:async()=>text,
            writeText:async x=>window.copied=x
        }})""",'\x60\x60\x60bash\n'+command+'\n\x60\x60\x60')
        page.click('[data-act=vc-paste]')
        assert run_button.is_disabled()
        page.keyboard.press('Control+Enter')
        assert not page.evaluate('window.calls')
        page.click('[data-act=vc-extract]')
        assert field.input_value()==command
        page.click('[data-act=vc-copy]')
        assert page.evaluate('window.copied')==command
        page.evaluate('document.documentElement.dataset.theme="dark"')
        shot('dark')
        page.click('.vc-name-toggle')
        page.fill('#jlabel','MVML')
        page.click('.vc-help-toggle')
        for width in (660,410,375,320):
            page.set_viewport_size({'width':width,'height':560})
            assert page.evaluate("""()=>[...document.querySelectorAll('.vc-command,.vc-command .dbody,.vc-command footer,.vc-locations')].every(el=>el.scrollWidth<=el.clientWidth+1)""")
        page.set_viewport_size({'width':810,'height':640})
        field.press('Enter')
        field.press('Control+Shift+Enter')
        assert not page.evaluate('window.calls')
        field.press('Control+Enter')
        page.wait_for_function('!!window.submitted')
        assert page.evaluate('window.submitted.label')=='MVML'
        assert page.evaluate('window.submitted.cmd').strip()==command
        assert page.evaluate('window.destination') is None
        page.evaluate("window.state.page='home';window.openRun()")
        field.fill('python3 -u train.py')
        run_button.click()
        page.wait_for_function('window.destination==="jobs"')
        assert len(page.evaluate('window.calls'))==2
        assert not errors,errors
        browser.close()
        print('Command editor, explicit fence extraction, keyboard and focus-mode routing passed.')
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp))
