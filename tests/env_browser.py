"""In-memory reviews, verified selection and revert. No install or SSH access."""
from pathlib import Path
import base64, os, tempfile, subprocess, json
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
bundle="""
import './web/base.css'
import {state} from './web/ui.js'
import {renderEnv} from './web/monitor.js'
Object.assign(state,{page:'env',online:true,root:'/workspace/mvml',epoch:1,profiles:[{root:'/workspace/mvml',name:'test',projects:[]}]})
state.p=state.profiles[0]
renderEnv()
"""
path='/opt/miniconda3/envs/mvml'
saved=[]
def reply(req):
    if req['op']=='save':
        saved.append(req['body'][0]['projects'][0].get('env'))
        return {}
    assert req['op']=='exec'
    cmd=req['body']['cmd']
    assert 'VELA_INIT' not in cmd and 'nohup' not in cmd
    if 'VELA_RUNTIME_CHECK' in cmd:
        info={'base':'3.11.4','python':'3.11.4','venv':True,'ready':True,'pip':True,'hasVenv':True,'packages':{'pip':'24.0','torch':'2.9.1+cu126'}}
        return {'out':'VELA_RUNTIME '+json.dumps(info),'err':'','code':0}
    external=path in cmd
    data={'python':'Python 3.11.4','executable':(path if external else '/workspace/mvml/.venv')+'/bin/python',
          'project':'no' if external else 'yes','kind':'conda' if external else 'venv','cuda':'CUDA Version: 12.8',
          'packages':'torch==2.9.1+cu126\npip==24.0\nnumpy==2.2.1\nscipy==1.14','conda':json.dumps({'envs':[path]}),'ok':'yes'}
    return {'out':''.join('VELA1:'+k+':'+base64.b64encode(v.encode()).decode()+'\n' for k,v in data.items()),'err':'','code':0}

def check(folder):
    subprocess.run(['node','--input-type=module','-e',
        "import {build} from 'esbuild';await build({bundle:true,stdin:{contents:process.argv[1], resolveDir:process.cwd()},outfile:process.argv[2]})",
        bundle,str(folder/'app.js')],cwd=ROOT,check=True)
    def route(req):
        url=req.request.url
        if url.endswith('/rpc'):
            return req.fulfill(json={'result':reply(req.request.post_data_json)})
        if url.endswith(('/app.js','/app.css')):
            return req.fulfill(path=folder/url.split('/')[-1])
        if url=='http://localhost/':
            return req.fulfill(content_type='text/html',path=ROOT/'web/index.html')
        return req.fulfill(status=404)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
        p=browser.new_page(viewport={'width':1280,'height':820},locale='zh-CN')
        p.set_default_timeout(4000)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.route('**/*',route)
        p.goto('http://localhost/')
        p.wait_for_selector('.vm-profiles')
        p.wait_for_selector('.vm-identity h2')
        if os.environ.get('SNAP_ENV'):
            p.wait_for_timeout(260)
            p.screenshot(path=os.environ['SNAP_ENV']+'-light.png')
        p.evaluate("document.documentElement.dataset.theme='dark'")
        assert p.locator('.vm-search input').evaluate('e=>parseInt(getComputedStyle(e).paddingLeft)>=30')
        p.fill('.vm-search input','torch')
        assert p.locator('.vm-results .vm-item').count()==1
        for width in (1090,850,680,375):
            p.set_viewport_size({'width':width,'height':820})
            assert p.locator('#view').evaluate('v=>v.scrollWidth<=v.clientWidth+1')
        p.set_viewport_size({'width':1280,'height':820})
        p.click('[data-act=vm-verify]')
        assert 'VELA_CHECK_ENV' in p.locator('#jcmd').input_value()
        p.click('.dialog footer [data-act=dismiss]')
        p.click('[data-val=mvml]')
        assert 'spec="cpu"' in p.locator('.vm-preview pre').text_content()
        p.check('input[value=cu126]')
        assert 'spec="cu126"' in p.locator('.vm-preview pre').text_content()
        if os.environ.get('SNAP_ENV'):
            p.wait_for_timeout(300)
            p.screenshot(path=os.environ['SNAP_ENV'])
        p.click('.dialog footer [data-act=dismiss]')
        p.click('[data-act=vm-switch]')
        p.click('[data-choice="'+path+'"]')
        assert not saved
        p.click('[data-act=vm-select]')
        p.wait_for_selector('.vm-identity h2:has-text("Conda")')
        assert saved[-1]=={'kind':'conda','path':path,'name':'mvml','python':'3.11.4'}
        p.click('[data-act=vm-switch]')
        p.click('[data-choice=""]')
        p.click('[data-act=vm-select]')
        p.wait_for_selector('.vm-identity h2:has-text(".venv")')
        assert saved[-1] is None
        assert not errors,errors
        browser.close()
        print("Environment selection, confirmation, profiles and reset passed.")

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp))
