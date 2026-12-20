"""Exercise the exact embedded Web bundle with in-memory sample data only."""
import base64, gzip, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright

assets=Path(__file__).resolve().parents[1]/'native'/'static'
profile=dict(id='demo',port=22,host='lab',user='local',pin='test',name='演示节点',root='/workspace')
model='NVIDIA A100-PCIE-40GB'
mode='idle'
calls=0

def handle(route):
    global calls
    url=route.request.url
    if url=='http://localhost/rpc':
        req=route.request.post_data_json
        if req['op']!='exec':
            return route.fulfill(json={'result':{'load':[profile],'session':{'sftp':True}}.get(req['op'],{})})
        fields={'ok':'yes','jobs':''}
        if 'cpu_read' in req['body']['cmd']:
            calls+=1
            if mode=='fail':
                return route.fulfill(json={'error':'Temporary error'})
            lines=[]
            for i in range(0 if mode=='none' else 1 if mode=='one' else 8):
                name='<b>GPU</b>' if mode=='mixed' and i==2 else model
                util=0 if mode=='idle' else (31*i+calls*7)%101
                used=0 if mode=='idle' else (7-i)*4950
                lines.append(f'{i}, {name}, {used}, 40960, {util}, {32+i+util//3}')
            fields.update(host='gpu-lab',os='Ubuntu 22.04.5 LTS',cores='80',ram='8090 645018',
                          cpu='0.4',disk='12',gpu='\n'.join(reversed(lines)))
        out=''.join('VELA1:'+k+':'+base64.b64encode(v.encode()).decode()+'\n' for k,v in fields.items())
        return route.fulfill(json={'result':dict(out=out,err='',code=0)})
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
    page=b.new_page(viewport={'width':1366,'height':768},locale='zh-CN')
    page.set_default_timeout(4000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',handle)
    page.add_init_script('sessionStorage.session="local";sessionStorage.connection=JSON.stringify('+json.dumps(dict(profile,session='sample'))+')')
    page.goto('http://localhost/')
    page.click('#rail [data-val=monitor]')
    rows=page.locator('.rm-row')
    rows.last.wait_for()
    page.wait_for_timeout(260)
    assert rows.count()==8 and page.locator('#view').inner_text().count(model)==1
    assert rows.first.get_attribute('data-val')=='0'
    for width,height in [(1366,768),(1280,720),(1024,650),(980,600),(1536,864)]:
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(100)
        bbox=rows.last.bounding_box()
        bottom=round(bbox['height']+bbox['y'],1)
        over=page.evaluate('''()=>[...document.querySelectorAll("#view,.rm-row td,.rm-table thead th")].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth])''')
        print(width,height,'last row bottom',bottom,'overflow',over[:2],flush=True)
        if os.environ.get('SNAP') and width==1366:
            page.screenshot(path=os.environ['SNAP'])
        assert bottom<=height and not over
    def refresh():
        with page.expect_response(lambda r:r.url.endswith('/rpc')):
            page.click('[data-act=rmRefresh]')
        page.wait_for_function('!document.querySelector("[data-act=rmRefresh]").disabled')
    mode='live'
    refresh()
    page.click('.rm-free button')
    assert rows.first.get_attribute('data-val')=='7'
    rows.first.click()
    page.wait_for_selector('#rm-history-7')
    refresh()
    assert page.locator('#rm-history-7 svg').count()==2
    page.click('.rm-index button[data-val="7"]')
    assert page.locator('.rm-detail').count()==0
    rows.last.locator('button').press('Enter')
    assert page.locator('#rm-history-0').count()==1
    page.click('.rm-free button')
    assert rows.first.get_attribute('data-val')=='0'
    assert page.locator('#rm-history-0').count()==1
    mode='fail'
    refresh()
    assert '更新失败' in page.locator('.rm-stamp').inner_text() and rows.count()==8
    mode='mixed'
    refresh()
    assert page.locator('.rm-mixed').count()==1 and page.locator('.rm-index small b').count()==0
    assert '<b>GPU</b>' in page.locator('#view').inner_text()
    mode='one'
    refresh()
    assert rows.count()==1
    mode='none'
    refresh()
    assert rows.count()==0 and page.locator('.rm-no-gpu').count()==1
    assert page.locator('#toasts').inner_text()==''
    assert not errors,errors
    b.close()
    print('Resource monitor checks passed.')
