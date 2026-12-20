"""Check Vela handoff using an isolated browser page and in-memory example RPC replies."""
import base64
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
bundle="""
import './web/base.css'
import {state} from './web/ui.js'
import {renderKit} from './web/kit.js'
Object.assign(state,{page:"kit",online:true,root:"/home/alice/lab",cwd:"/home/alice/lab",project:"lab",p:{root:"/home/alice/lab",user:"alice",host:"compute.local",rules:"验证 AP"},sftp:true})
window.exampleState=state
renderKit()
"""
def reply(op,args):
    if op=='save':return True
    assert op in ('list','stat','exec'),op
    if op=='list':
        return {"entries":[{"name":"train.py"},{"name":".env"},{"name":"data","dir":True},{"name":"secret.py"}]}
    if op=='stat':
        return {"dir":True,"exists":True}
    cmd=args["cmd"]
    if "VELA_RUNTIME_CHECK" in cmd:
        return {"out":'VELA_RUNTIME {"ready":true,"venv":true,"python":"3.11.1","packages":{"numpy":"2.0.0","pip":"24.0"}}\n',"err":"","code":0}
    fields={"python":"Python 3.11.1","host":"compute.local","os":"Linux","gpu":"A100, 0, 40960, 0, 43","cores":"8",
        "ram":"100 32768","packages":"torch==2.5.0\nsecret_sdk==1.3","ok":"yes"}
    if 'VELA1:log:' in cmd:fields.update(log='AP=0.1 token=example-secret')
    assert '/opt/old-env' not in cmd
    if '/opt/conda/envs/mvml' in cmd:
        fields.update(kind='conda',executable='/opt/conda/envs/mvml/bin/python',python='Python 3.12.4',packages='torch==2.6.0+cu124')
    out="".join("VELA1:"+k+":"+base64.b64encode(v.encode()).decode()+"\n" for k,v in fields.items())
    return {"out":out,"err":"","code":0}

def run(folder):
    subprocess.run(["node", "--input-type=module", "-e",
        "import {build} from 'esbuild';await build({bundle:true, stdin:{contents:process.argv[1], resolveDir:process.cwd()}, outfile:process.argv[2]})",
        bundle,str(folder/'app.js')],cwd=ROOT,check=True)
    html=(ROOT/'web/index.html').read_text(encoding='utf8')
    def handle(route):
        url=route.request.url
        if url.endswith("/rpc"):
            req=route.request.post_data_json
            return route.fulfill(json={"result":reply(req['op'],req['body'])})
        if url.endswith('/app.js') or url.endswith('/app.css'):
            return route.fulfill(path=folder/url.split('/')[-1])
        if url=='http://localhost/':
            return route.fulfill(content_type="text/html",body=html)
        return route.fulfill(status=404)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
        page=browser.new_page()
        page.set_default_timeout(5000)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.route('**/*',handle)
        page.goto('http://localhost/')
        page.evaluate("""() => {
           const write=async items=>{const blob=await items[0].getType('text/plain');window.copied=await blob.text()}
           const writeText=async s=>{window.copied=s}
           Object.defineProperty(navigator,'clipboard',{value:{write,writeText},configurable:true})
        }""")
        page.locator('[data-act=context]').click()
        page.wait_for_function('!!window.copied')
        assert page.locator('.veil').count()==0
        text=page.evaluate('window.copied')
        for phrase in ['/home/alice/lab','/home/alice/lab/.venv/bin/python','A100','torch==2.5.0','numpy==2.0.0','VELA_OUTPUT_DIR','train.py','data/','AP','vela_runtime','vela.json']:
            assert phrase in text,phrase
        for phrase in ['alice@','compute.local','secret.py','secret_sdk']:
            assert phrase not in text,phrase
        page.locator('[data-act=contextPreview]').click()
        assert page.locator('#shareText').input_value()==text
        page.locator('[data-act=dismiss]').click()
        page.evaluate("""() => {
            const s=window.exampleState
            s.p.projects=[{path:s.root,env:{path:'/opt/conda/envs/mvml',kind:'conda'}}]
            s.cwd=s.root+'/.vela/releases/20261215-115911-abcde12345/src'
        }""")
        page.locator('[data-act=contextPreview]').click()
        other=page.locator('#shareText').input_value()
        for phrase in ['/opt/conda/envs/mvml/bin/python','Conda','20261215-115911-abcde12345/src','torch==2.6.0+cu124','Python 3.12.4']:
            assert phrase in other,phrase
        assert 'numpy==2.0.0' not in other
        page.locator('[data-act=dismiss]').click()
        page.locator('[data-act=contextOptions]').click()
        page.locator('#withAbsolute').uncheck()
        page.locator('[data-act=generate]').click()
        hidden=page.locator('#shareText').input_value()
        assert '/home/' not in hidden and '/opt/conda' not in hidden
        assert 'torch==2.6.0+cu124' in hidden
        page.locator('[data-act=dismiss]').click()
        page.locator('[data-act=feedback]').click()
        page.locator('#raw').fill('manual log AP=0.24')
        page.locator('[data-act=manual]').click()
        manual=page.locator('#shareText').input_value()
        for phrase in ['manual log','/opt/conda/envs/mvml/bin/python','torch==2.6.0+cu124']:
            assert phrase in manual,phrase
        page.locator('[data-act=dismiss]').click()
        page.evaluate("""() => {
            const s=window.exampleState,id='1780529000000-aabb1234eeff7788'
            s.jobs=[{id,label:'baseline',started:1780529000000,status:'failed',code:1,cmd:'python3 train.py',
               cwd:s.root,outputDir:s.root+'/outputs/'+id,environment:{kind:'venv',path:'/opt/old-env',executable:'/opt/old-env/bin/python'}}]
        }""")
        page.locator('[data-act=feedback]').click()
        page.locator('[data-act=feedbackNext]').click()
        history=page.locator('#shareText').input_value()
        for phrase in ['AP=0.1','/opt/old-env/bin/python','/outputs/1780529000000-aabb1234eeff7788','退出码 1']:
            assert phrase in history,phrase
        for phrase in ['example-secret','/opt/conda/envs/mvml','torch==2.6.0+cu124']:
            assert phrase not in history,phrase
        page.locator('[data-act=dismiss]').click()
        page.evaluate("""() => {
          window.copied=''
          Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true})
          document.execCommand=()=>false
          window.exampleState.online=false
        }""")
        page.locator('[data-act=context]').click()
        page.wait_for_function('document.querySelector("#shareText")?.selectionEnd>0')
        assert '离线说明' in page.locator('#shareText').input_value()
        assert not errors,errors
        browser.close()
        print("One-click handoff, optional preview and blocked-clipboard fallback passed.")

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        run(Path(temp))
