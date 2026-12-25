"""Offline test of the assembled Windows UI. No remote actions, credentials or network."""
import base64,gzip,json,os,time
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
assets=root/'native'/'static'
path='/work/research/MVML'
prefix='/opt/conda/envs/mvml'
env={'path':prefix,'name':'mvml','kind':'conda','python':'3.11.4'}
profiles=[dict(id='demo',host='gpu-lab',port=22,user='research',pin='demo',name='GPU Lab',root=path,rules='保留三个原始划分',projects=[dict(path=path,env=env,rules='保留三个原始划分'),dict(path='/work/research/Corel5k',rules='核对指标'),dict(path='/work/research/Pascal07')])]
theme='light'
now=int(time.time()*1000)
jobs=''
job_ids=[]
for ix,label in enumerate(['Corel5k · Seed 1','Pascal07 · 评估','OBJECT · 消融实验']):
    start=str(now-600000-(ix*5800000))
    job_ids.append(start+'-0123456789abcdef')
    jobs+='\0'.join([job_ids[-1],'running' if not ix else 'success','' if not ix else '0',start,label,'python train.py --dataset '+label.split(' ')[0]+' --device auto'+('' if ix else ' --seed 1'),'.','0','conda',prefix+'/bin/python',''])
# Synthetic output only. Distinct logs ensure reload restores the selected job,
# rather than silently falling back to the most recent running job.
training_log="""MVML   /   Corel5k                                        seed 1

  Runtime    PyTorch 2.9.1+cu126       Python 3.11.4
  Device     NVIDIA A100-PCIE-40GB     cuda:0
  Dataset    4,500 train · 500 test    6 views

  Epoch         Loss       mAP       Micro-F1       LR          Elapsed
  01 / 50     0.2573    0.3762         0.4431       1.0e-3        01:05
  02 / 50     0.1985    0.3950         0.4598       1.0e-3        02:10
  03 / 50     0.1594    0.4117         0.4702       1.0e-3        03:14
  04 / 50     0.1441    0.4192         0.4783       1.0e-3        04:19
  05 / 50     0.1317    0.4256         0.4837       1.0e-3        05:21
  06 / 50     0.1194    0.4331         0.4891       1.0e-3        06:27
  07 / 50     0.1138    0.4373         0.4927       1.0e-3        07:30
  08 / 50     0.1091    0.4425         0.4963       1.0e-3        08:34
  09 / 50     0.1042    0.4478         0.5029       1.0e-3        09:38

  Best mAP   0.4478 at epoch 09        saved checkpoints/best.pt
  Epoch 10   34 / 100 batches          loss 0.1016"""
logs=dict(zip(job_ids,[training_log,'Pascal07 evaluation complete · mAP 0.8517','OBJECT ablation complete']))
dirs=[x['path'] for x in profiles[0]['projects']]
opened=0
def reply(op,d):
    global profiles,theme,opened
    if op=='theme':
        theme=d.get('mode',theme)
        return theme
    if op=='passwordStatus':return dict(available=True,saved=False)
    if op=='load':return profiles
    if op=='save':
        profiles=d
        return True
    if op=='session':return {'sftp':True}
    if op in ('health','pagehide','ptyResize','ptyClose','ptyWrite'):return {}
    if op=='ptyOpen':
        opened+=1
        return dict(id='pty-test-'+str(opened))
    if op=='stat':
        return {'exists':d['path'] in dirs,'dir':d['path'] in dirs}
    if op=='list':return {'entries':[{'name':'data','dir':True},{'name':'model.py','size':12345},{'name':'train.py','size':2583}]}
    if op=='mkdir':
        dirs.append(d['path'])
        return True
    if op=='exec':
        cmd=d['cmd']
        assert 'nohup' not in cmd
        if 'VELA1:log:' in cmd:
            job_id=next(k for k in job_ids if cmd.endswith("'"+k+"'"))
            log=base64.b64encode(logs[job_id].encode()).decode()
            return dict(out=f'VELA1:log:{log}\nVELA1:ok:eWVz\n',err='',code=0)
        if 'VELA_RUNTIME_CHECK' in cmd:
            info={'base':'3.11.4','python':'3.11.4','venv':True,'ready':True,'pip':True,'hasVenv':True,'ensurePip':True,'packages':{'pip':'24.0','torch':'2.9.1+cu126'}}
            return dict(out='VELA_RUNTIME '+json.dumps(info),err='',code=0)
        gpu='\n'.join(f'{i}, NVIDIA A100-PCIE-40GB, {u*340}, 40960, {u}, {int(34+u*.38)}' for i,u in enumerate([95,83,0,65,78,0,1,46]))
        external=prefix in cmd
        fields=dict(ok='yes',host='gpu-lab',os='Ubuntu 22.04.5 LTS',cores='80',ram='158090 645018',cpu='23.6',disk='12',gpu=gpu,
            python='Python 3.11.4',executable=(prefix if external else path+'/.venv')+'/bin/python',kind='conda' if external else 'venv',
            project='no' if external else 'yes',packages='h5py==3.12.1\nmatplotlib==3.10.0\nnumpy==2.2.1\npandas==2.2.3\npip==24.0\nscikit-learn==1.6.1\nscipy==1.14.1\ntorch==2.9.1+cu126\ntqdm==4.67.1',
            conda=json.dumps({'envs':[prefix,'/opt/conda/envs/vision']}),cuda='CUDA Version: 12.8',jobs=jobs)
        return dict(out=''.join('VELA1:'+k+':'+base64.b64encode(v.encode()).decode()+'\n' for k,v in fields.items()),err='',code=0)
    raise Exception(op)

def handle(route):
    url=route.request.url
    if url=='http://localhost/rpc':
        req=route.request.post_data_json
        return route.fulfill(json={'result':reply(req['op'],req['body'])})
    if url=='http://localhost/':
        return route.fulfill(path=assets/'index.html')
    if url in ('http://localhost/app.js','http://localhost/app.css'):
        data=gzip.decompress((assets/(url.split('/')[-1]+'.gz')).read_bytes())
        return route.fulfill(body=data,content_type='text/css' if url.endswith('.css') else 'text/javascript')
    if url=='http://localhost/vela.png':
        return route.fulfill(path=assets/'vela.png')
    return route.fulfill(status=404)

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
    page=b.new_page(viewport={'width':1376,'height':872},locale='zh-CN')
    page.set_default_timeout(4000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.on('console',lambda m:print('console',m.text[:200]) if m.type=='error' else None)
    page.route('**/*',handle)
    page.add_init_script('sessionStorage.session="local";sessionStorage.connection=JSON.stringify('+json.dumps(dict(profiles[0],session='sample'))+')')
    page.add_init_script(r"""{
        const orig=window.fetch
        let sent=false
        window.fetch=async (url,req)=>{
          const {op}=JSON.parse(req.body)
          if(op==='ptyOpen') sent=false
          if(op!=='ptyRead')return orig(url,req)
          if(sent)return new Promise(()=>{})
          sent=true
          if(window.focusTtyLog)return new Response(JSON.stringify({result:{data:window.focusTtyLog}}))
          const data='\x1b[38;5;116m(mvml)\x1b[0m research@gpu-lab \x1b[38;5;111m/work/research/MVML\x1b[0m\r\n$ python train.py --dataset Corel5k --device auto --seed 1\r\n\r\n  \x1b[38;5;110mPyTorch\x1b[0m  2.9.1+cu126     \x1b[38;5;110mDevice\x1b[0m  NVIDIA A100-PCIE-40GB\r\n  \x1b[38;5;110mDataset\x1b[0m  Corel5k         \x1b[38;5;110mViews\x1b[0m   6\r\n\r\n  Epoch   1 / 50    loss  0.2573    AP  0.3762\r\n  Epoch   2 / 50    loss  0.1985    AP  0.3950\r\n  Epoch   3 / 50    loss  0.1594    AP  \x1b[38;5;116m0.4117\x1b[0m\r\n'
          return new Response(JSON.stringify({result:{data:btoa(data)}}))
        }
    }""")
    def snap(key):
        page.wait_for_timeout(300)
        assert page.locator('#bar [data-act=run]').count()==0,key
        if os.environ.get('VIEWS'):
            page.screenshot(timeout=20000,path=str(Path(os.environ['VIEWS'])/(key+'.png')))
        assert not errors,errors
        assert page.locator('#view').evaluate('e=>e.scrollWidth<=e.clientWidth+1'),key
    go=page.click
    def nav(k):go('#rail [data-val="'+k+'"]')
    page.goto('http://localhost/')
    page.wait_for_selector('#kpis')
    page.wait_for_selector('#homeJobs .jobrow')
    assert '1 项' in page.inner_text('#kpis')
    snap('light')
    def check_marks(dark):
        assert page.locator('#rail .servermark[data-state=online] .server-shape').is_visible()
        assert page.locator('#rail [data-val=git] .branch-shape circle').count() == 3
        symbol = page.locator('#rail .servermark[data-state=online] .server-shape')
        assert symbol.locator('path.cloud').is_visible()
        assert symbol.locator('path.prompt').is_visible()
        # Only the cloud face is shaded. The outline and prompt remain solid.
        assert page.locator('#server-paint linearGradient').count() == 2
        assert symbol.locator('path').count() == 2
        assert symbol.locator('.cloud').evaluate("""(e,dark) => {
            const id='vela-cloud-face'+(dark?'-dark':'')
            const paint=getComputedStyle(e)
            return paint.fill.includes('#'+id) && !paint.stroke.includes('url(')
                && document.querySelectorAll('#'+id+' stop').length === 2
        }""", dark)
        assert page.locator('.hero .eyebrow .server-shape path').count() == 2
        assert symbol.evaluate('e=>getComputedStyle(e.querySelector(".cloud")).stroke !== getComputedStyle(e.querySelector(".prompt")).stroke')
        assert page.locator('.hero .eyebrow .server-shape .prompt').is_visible()
        assert page.locator('#rail [data-val=git] .branch-shape .tip circle').count() == 1
        assert page.locator('#rail [data-val=git] .branch-shape .tip .fork').is_visible()
        assert page.locator('.hero .eyebrow').evaluate("""e=>{
            const mid=el=>{const b=el.getBoundingClientRect();return b.top+b.height/2}
            return Math.abs(mid(e.querySelector('svg'))-mid(e.querySelector('span')))<1
        }""")
        nav('git')
        page.wait_for_selector('.vg .emptyico .branch-shape')
        assert page.locator('#rail .nav.active .branch-shape .tip').count() == 1
        page.mouse.move(1, 1)
        snap('git-night' if dark else 'git')
        go('#rail [data-act=servers]')
        page.wait_for_selector('.host-list .host-symbol .server-shape')
        page.mouse.move(1, 1)
        snap('hosts-night' if dark else 'hosts')
        # Simulate the state classes on both surfaces without changing the SSH session.
        assert page.evaluate('''() => {
            const rail=document.querySelector('.servermark[data-state=online]')
            const row=document.querySelector('.host-list .current')
            const label=row.querySelector('.here .link-mark.online')
            const ink=el=>getComputedStyle(el.querySelector('.server-shape .prompt')).stroke
            const normal=ink(rail)
            if (normal !== ink(row)) return false
            try {
                rail.dataset.state='error'
                label.classList.replace('online','error')
                return normal !== ink(rail) && ink(row) === ink(rail) && ink(row) === getComputedStyle(label).color
            } finally {
                rail.dataset.state='online'
                label.classList.replace('error','online')
            }
        }''')
        page.keyboard.press('Escape')
        nav('home')
        page.wait_for_selector('#kpis')
        page.wait_for_selector('#homeJobs .jobrow')
    check_marks(False)
    def check_files(dark):
        nav('files')
        page.wait_for_selector('#fm-info .fm-visual .fa-art')
        page.wait_for_selector('.vf-row')
        page.wait_for_selector('#toasts .toast',state='detached')
        page.mouse.move(1,1)
        snap('files-night' if dark else 'files-day')
        assert page.locator('#fm-info .fm-visual .fa-art').count()==1
        assert page.locator('.vf-path [data-act=vfCreate]').is_visible()
        assert page.locator('.vf-path [data-act=upload]').is_visible()
        assert page.locator('.brand svg[aria-label=Vela]').count()==1
        assert page.locator('.brand').evaluate('e => e.scrollWidth <= e.offsetWidth + 1')
        nav('home')
        page.wait_for_selector('#kpis')
    check_files(False)
    go('.appearance-toggle')
    snap('night')
    check_marks(True)
    check_files(True)
    assert theme=='dark'
    page.reload()
    page.wait_for_selector('html[data-theme=dark] #homeEnv')
    assert 'mvml' in page.inner_text('#homeEnv')
    go('#bar [data-act=terminal]')
    page.wait_for_selector('.xterm-screen')
    snap('terminal')
    go('.appearance-toggle')
    assert opened==1
    go('#bar [data-act=terminal]')
    nav('env')
    page.wait_for_selector('.vm-identity h2')
    snap('env')
    go('[data-val=mvml]')
    page.check('input[value=cu128]')
    snap('preset')
    go('.dialog footer [data-act=dismiss]')
    go('.appearance-toggle')
    snap('envdark')
    nav('kit')
    snap('kit')
    go('.prj-switch')
    snap('projects')
    page.fill('#prj-query','Pascal07')
    assert page.locator('.prj-entry').count()==1
    go('[data-act=prj-pin]')
    assert next(x for x in profiles[0]['projects'] if 'Pascal07' in x['path'])['pinned']
    page.fill('#prj-query','Corel')
    go('.prj-open')
    go('[data-act=yes]') # An open terminal requires confirmation even while collapsed.
    page.wait_for_selector('#vela-files')
    assert profiles[0]['rules']=='核对指标'
    snap('files')
    go('.prj-switch')
    page.fill('#prj-query','MVML')
    go('.prj-open')
    page.wait_for_function("!document.querySelector('.prj-list')")
    assert profiles[0]['rules']=='保留三个原始划分' and profiles[0]['projects'][0]['env']==env
    go('.prj-switch')
    go('[data-act=prjCreate]')
    page.fill('#prj-name','Test 2026')
    go('[data-act=prj-confirm]')
    page.wait_for_function("!document.querySelector('.prj-list')")
    assert profiles[0]['root']==path+'/Test 2026' and not profiles[0]['rules']
    nav('monitor')
    page.wait_for_selector('.rm-row')
    snap('monitor')
    nav('home')
    go('[data-act=servers]')
    go('[data-act=newConn]')
    page.wait_for_selector('#rememberPassword')
    assert not page.is_checked('#rememberPassword')
    page.wait_for_selector('#toasts .toast',state='detached')
    snap('password')
    go('[data-login=key]')
    snap('login')

    # Return to the MVML project and verify the command editor belongs to home.
    page.keyboard.press('Escape')
    go('.prj-switch')
    page.fill('#prj-query','MVML')
    go('.prj-entry:not(.current) .prj-open')
    page.wait_for_selector('#vela-files')
    assert profiles[0]['root']==path
    nav('home')
    page.wait_for_selector('#homeJobs .jobrow')
    go('.appearance-toggle')
    page.wait_for_selector('html[data-theme=light]')
    go('#view [data-act=run]')
    command='python -u train.py --dataset Corel5k --device auto --seed 2'
    page.fill('.dialog #jcmd',command)
    assert path in page.inner_text('.dialog')
    page.wait_for_selector('#toasts .toast',state='detached')
    snap('run')
    page.keyboard.press('Escape')

    # The main composer stages a single fenced command without submitting it.
    go('#rail [data-act=nav][data-val=focus]')
    editor=page.locator('#view textarea#focusInput')
    editor.wait_for()
    def expect_log(text):
        page.wait_for_function("text=>document.querySelector('#view pre#focusLog')?.textContent.includes(text)",arg=text)
    expect_log('0.4478 at epoch 09')
    editor.fill('```bash\n'+command+'\n```')
    go('#view [data-act=focusExtract]')
    assert editor.input_value()==command
    assert page.locator('#view [data-act=focusSubmit]').is_enabled()
    snap('focus')
    go('.appearance-toggle')
    page.wait_for_selector('html[data-theme=dark]')
    snap('focusdark')
    for width,height in [(1024,640),(695,500),(390,760),(328,550)]:
        page.set_viewport_size(dict(width=width,height=height))
        page.wait_for_timeout(100)
        for selector in ['#view','#bar','.f-bottom','.f-edge','.f-task','.f-line','.f-input']:
            assert page.locator(selector).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(width,selector)
        assert editor.is_visible() and page.locator('[data-act=focusSubmit]').is_visible()
    page.set_viewport_size(dict(width=1376,height=872))
    editor.fill('')
    prompt='\x1b[38;5;116m(mvml)\x1b[0m research@gpu-lab \x1b[38;5;111m'+path+'\x1b[0m\n$ python train.py --dataset Corel5k --device auto --seed 1\n\n'
    tty_log=training_log.replace('  Epoch         Loss','\x1b[38;5;111m  Epoch         Loss').replace('Elapsed\n','Elapsed\x1b[0m\n').replace('0.4478','\x1b[38;5;116m0.4478\x1b[0m')
    page.evaluate('s=>window.focusTtyLog=s',base64.b64encode((prompt+tty_log).replace('\n','\r\n').encode()).decode())
    go('#bar [data-act=focusMode][data-val=tty]')
    page.wait_for_selector('.xterm-screen')
    snap('focuspty')
    assert opened>=2
    go('#bar [data-act=focusMode][data-val=batch]')
    editor.wait_for()

    # Select an older job. Its ID and the page must survive a fresh UI boot.
    go('[data-act=focusHistory]')
    go(f'.dialog [data-act=focusSelect][data-val="{job_ids[1]}"]')
    expect_log(logs[job_ids[1]])
    for _ in range(80):
        project=next(x for x in profiles[0]['projects'] if x['path']==path)
        if project.get('lastJob')==job_ids[1] and project.get('lastView')=='focus':break
        page.wait_for_timeout(50)
    else:
        raise AssertionError('project job and page were not saved')
    assert command not in json.dumps(profiles) and logs[job_ids[1]] not in json.dumps(profiles,ensure_ascii=False)
    page.reload()
    editor.wait_for()
    expect_log(logs[job_ids[1]])
    assert page.locator('#bar [data-act=run]').count()==0
    assert not errors,errors
    b.close()
    print('Theme, terminal, projects, command dialog, focus modes and history restoration passed.')
