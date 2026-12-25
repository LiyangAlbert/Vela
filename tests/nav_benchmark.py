"""Reproducible Vela UI navigation benchmark using the self-contained demo.
Put matching HTML builds under ../out, then run python3 tests/nav_benchmark.py 0.5.8 0.5.9
"""
from playwright.sync_api import sync_playwright
from pathlib import Path
from statistics import median
from collections import defaultdict, Counter
from os import environ
from sys import argv
import json

repo=Path(__file__).resolve().parents[1]
version_now=json.loads((repo/'package.json').read_text())['version']

executable=environ.get('CHROMIUM') or None
N=int(environ.get('REPS','5'))
init="""
const actualTime=performance.now.bind(performance), realDate=Date.now.bind(Date);
let extra=0;
performance.now=()=>actualTime()+extra;
Date.now=()=>realDate()+extra;
window.jump=ms=>extra+=ms;
window.actualTime=actualTime;
"""
mock="""
n=>{
const orig=window.fetch
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const q=s=>document.querySelector(s)
const row=name=>'.vf-row[data-name="'+name+'"]'
const tree=name=>'.ft-row[data-path="/data/projects/MVML'+name+'"] .ft-main'
const toggle='.fm-tools [data-act=vfTree]'
const parent=row('outputs'), child=row('seed-1')
const calls=[], entries=Array.from({length:n},(_,i)=>({
name:'train_item_'+String(i).padStart(5,'0')+'.py',size:i+500,dir:false,link:false,exists:true,mode:'-rw-r--r--',mtime:1712345678
}))
window.fetch=async(url,opts)=>{
const {op,body}=JSON.parse(opts.body)
calls.push([op,body.path||body.paths,actualTime()])
// Add 98 ms to the 22 ms demo response, not to real SSH traffic.
await wait(98)
const res=await orig(url,opts)
const inject=(entry,path)=>{
if (n && path==='/data/projects/MVML/outputs') entry.entries.push(...entries)
}
const payload=await res.json()
if(!payload.error) {
if(op==='list')inject(payload.result,body.path);
if(op==='treeList')payload.result.results.forEach(r=>inject(r,r.path))
}
return {...res,json:async()=>payload}
}
const frame=()=>new Promise(r=>requestAnimationFrame(r))
async function one(sel,end,mode='click'){
await frame()
const node=q(sel); if(!node) throw Error('missing '+sel);
const idx=calls.length, at=actualTime()
if(mode==='dblclick') {
for (const detail of [1,2])node.dispatchEvent(new MouseEvent('click',{bubbles:true,detail}));node.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}))
}else node.click()
const sync=actualTime()-at
for(;;){
await frame()
const target=q(end)
if(target && target.getBoundingClientRect().height>0 && (!end.includes('.cm-content') || target.textContent.includes('pathlib')))break;
if(actualTime()-at>4500)throw Error('timeout waiting for '+end+' after '+sel+'; '+JSON.stringify(calls)+'; '+q('#vf-list').innerText.slice(0,120))
}
const dt=actualTime()-at
const rpc=calls.slice(idx).map(x=>x[0])
while(q('#vf-list').inert) {
 if(actualTime()-at>4500)throw Error('list never interactive')
 await frame()
}
const active=actualTime()-at
if(!q(end)?.getBoundingClientRect().height)throw Error('incorrect final directory')
await wait(150)
return {dt,active,sync,rpc,all:calls.slice(idx).map(x=>x[0])}
}
window.series=async()=>{
const out={}
out.first=await one(tree('/outputs'),child)
if(n && !q(row('train_item_00000.py')))throw Error('large data missing')
out.treeClose=await one(toggle, '.fm-tree[hidden]+.ft-grip+.fm-content')
out.treeOpen=await one(toggle,tree('/outputs'))
out.back=await one(tree(''),parent)
out.warm=await one(tree('/outputs'),child)
out.back2=await one(tree(''),parent)
jump(7250)
out.stale=await one(tree('/outputs'),child)
out.staleBack=await one(tree(''),parent)
if(!n)out.editor=await one(row('train.py')+' .fm-title','#vf-editor .cm-content','dblclick')
return out
}
}
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=executable)
    for version in argv[1:] or [version_now]:
        for size in map(int,environ.get('SIZES','0,2400').split(',')):
            stats=defaultdict(list)
            for i in range(N):
                page=browser.new_page(viewport=dict(width=1410,height=920),locale='zh-CN',color_scheme='dark')
                page.add_init_script(init)
                page.set_default_timeout(4000)
                errors=[]
                page.on('pageerror',lambda err:errors.append(str(err)))
                page.on('request',lambda r:errors.append(r.url) if r.url.startswith('http') else None)
                page.goto((repo.parent/'out'/('Vela-Files-'+version+'.html')).resolve().as_uri())
                page.locator('.vf-row[data-name="outputs"]').wait_for()
                page.locator('[data-act=vfDisplay][data-val=list]').click()
                page.wait_for_timeout(100)
                page.evaluate(mock,size)
                data=page.evaluate('window.series()')
                assert not errors,errors
                page.close()
                for key,record in data.items():
                    stats[key].append(record)
                if i==0:print(version,'size',size+3,'first run',[(k,round(r['dt']),r['rpc']) for k,r in data.items()],flush=True)
            print(version,'size',size+3,'runs',N)
            for k,v in stats.items():
                print(k, f"{median([r['dt'] for r in v]):.1f}ms / interactive {median([r['active'] for r in v]):.1f}ms / sync {median([r['sync'] for r in v]):.1f}ms",Counter(tuple(r['rpc']) for r in v), 'incl. background',Counter(tuple(r['all']) for r in v),flush=True)
    browser.close()
