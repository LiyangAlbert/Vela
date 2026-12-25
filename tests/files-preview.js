// Standalone, ephemeral preview. This entry point is never part of the app.
import '../web/base.css'
import '../web/surfaces.css'
import {$,actions,ic,btn,toast,up,base,state as s} from '../web/ui.js'
import {renderFiles,dirty} from '../web/files.js'
import mark from '../assets/wordmark.svg'
import {zipSync} from 'fflate'

const root='/data/projects/MVML',fs=new Map()
const enc=new TextEncoder()
function put(name,data=null){
  fs.set(name,{data:typeof data==='string'?enc.encode(data):data,mtime:Math.floor(Date.now()/1000)})
}
for(const path of ['/','/data','/data/projects','/data/archive',root])put(path)
for(const name of ['checkpoints','datasets','outputs','src','outputs/seed-1','outputs/seed-2'])put(root+'/'+name)
const seed={
 'README.md':'# MVML · 文件管理演示\n\n这是一个临时示例项目。双击目录或文件进入。\n\n- Ctrl + C 复制，Ctrl + X 剪切，Ctrl + V 粘贴。\n- Ctrl + Shift + C 复制路径。\n- 在右键菜单中创建、下载或重命名文件。\n\n刷新后恢复初始数据。\n',
 'train.py':'from pathlib import Path\nimport json\n\n\ndef load_config():\n    path = Path(__file__).with_name("config.json")\n    return json.loads(path.read_text(encoding="utf-8"))\n\n\nif __name__ == "__main__":\n    print(load_config())\n',
 'src/model.py':'class MultiViewModel:\n    def __init__(self, views=6):\n        self.views = views\n',
 'config.json':JSON.stringify({project:'MVML',views:6,device:'auto',seed:[1,2,3],output:'outputs'},null,2),
 'metrics.csv':'实验,随机种子,轮次,AP,验证损失\n示例 A,1,20,0.438,0.172\n示例 A,2,20,0.443,0.169\n示例 B,1,20,0.462,0.151\n示例 B,2,20,0.459,0.153\n',
 'outputs/metrics.csv':'实验,随机种子,轮次,AP,验证损失\n示例 A,1,20,0.438,0.172\n',
 'run.sh':'#!/usr/bin/env bash\npython3 train.py\n',
 'train.log':Array.from({length:2800},(_,i)=>'Demo · epoch '+(1+Math.floor(i/140))+'   step '+(i%140+1)+'   loss '+(100/(i+94)).toFixed(4)).join('\n'),
 'analysis.ipynb':JSON.stringify({cells:[],metadata:{},nbformat:4,nbformat_minor:5}),
 'checkpoints/示例权重.pt':new Uint8Array(0),
 'checkpoints/MVML_Corel5k_六视图训练_shared_private_representation_missing_rate_0.5_seed_003_epoch_120_best.pth.tar':new Uint8Array(0),
 'checkpoints/说明.txt':'此处的权重只用于展示文件类型，实际文件为空。\n',
 'datasets/说明.txt':'本目录仅含演示文件，无法用于实际训练。\n',
 'datasets/features.bin':new Uint8Array(3*1024*1024+15),
 'outputs/seed-1/metrics.json':'{"demo":true,"epoch":10}',
 'outputs/seed-2/metrics.json':'{"demo":true,"epoch":20}',
 'requirements.txt':'numpy\nscipy\ntorch\n',
 'results.zip':zipSync({'example.csv':enc.encode('step,loss\n1,0.2\n2,0.14\n')}),
 'datasets/train.csv':'sample,view,label\n1,front,0\n2,side,1\n',
 'datasets/test.csv':'sample,view,label\n3,front,1\n4,side,0\n',
 '.gitignore':'*.pyc\n__pycache__/\n'
}
for(const [name,data] of Object.entries(seed))put(root+'/'+name,data)
const meta=p=>{
  const f=fs.get(p)
  return f?{name:base(p),exists:true,dir:f.data===null,link:false,size:f.data?.length||0,mtime:f.mtime,mode:f.data===null?'drwx------':'-rw-------'}:{exists:false}
}
function rpc(op,b){
  let {path,to,offset=0,length=0}=b
  const f=fs.get(path)
  if(op==='stat'){
    const info=meta(path)
    if(f?.data&&((b.preview==='text'&&info.size<=2<<20)||
      (b.preview==='image'&&info.size>=24&&info.size<=8<<20))){
      info.previewBlock=rpc('read',{path,length:4<<20})
    }
    return info
  }
  if(op==='treeList'){
    return {results:b.paths.map(path=>{
      try{return {path,...rpc('list',{path})}}
      catch(e){return {path,error:e.message}}
    })}
  }
  if(op==='list'){
    if(f?.data!==null)throw Error('演示目录不存在')
    return {treeList:true,entries:[...fs.keys()].filter(k=>k!==path&&up(k)===path).map(meta)}
  }
  if(op==='mkdir'){
    if(f)throw Error('已有同名项目')
    put(path);return {ok:true}
  }
  if(op==='read'){
    if(!f?.data)throw Error('文件不存在')
    const bytes=f.data.subarray(offset,offset+length)
    let text=''
    for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384))
    return {...meta(path),data:btoa(text)}
  }
  if(op==='copyBlock'||op==='write'){
    const dest=op==='write'?path:to
    const chunk=op==='write'?Uint8Array.from(atob(b.data),c=>c.charCodeAt(0)):f.data.slice(offset,offset+length)
    if(offset===0&&fs.has(dest))throw Error('文件已存在')
    if(offset+chunk.length>16*1024*1024)throw Error('离线演示仅支持 16 MiB 以内的示例文件')
    const data=new Uint8Array(offset+chunk.length)
    if(offset)data.set(fs.get(dest).data)
    data.set(chunk,offset);put(dest,data)
    return meta(dest)
  }
  if(!f)throw Error('文件不存在')
  if(op==='deleteOpen')return {available:false}
  if(op==='remove'||op==='removeChecked'){
    if(op==='removeChecked'){
      const entry=meta(path),before=b.expected
      if(!before||path==='/'||s.root===path||s.root.startsWith(path+'/')||
        entry.dir!==before.dir||entry.link!==before.link||!entry.dir&&(entry.mtime!==before.mtime||entry.size!==before.size))throw Error('内容已变化，请重新确认')
    }
    if([...fs.keys()].some(k=>k.startsWith(path+'/')))throw Error('目录仍有内容，请刷新后核对')
    fs.delete(path);return {ok:true}
  }
  if(op==='copyCheck'&&!b.commit)return meta(path)
  if(op==='copyCheck'||op==='move'){
    if(fs.has(to)&&!b.replace)throw Error('已有同名文件')
    for(const [p,node] of [...fs])if(p===path||p.startsWith(path+'/')){fs.set(to+p.slice(path.length),node);fs.delete(p)}
    return {ok:true}
  }
  throw Error('本地演示不连接服务器')
}
window.fetch=async(url,o)=>{
  let result,error
  const {op,body}=JSON.parse(o.body)
  await new Promise(resolve=>setTimeout(resolve,op==='write'||op==='copyBlock'?200:22))
  try{result=rpc(op,body)}catch(e){error=e.message}
  return {ok:true,json:async()=>({result,error})}
}
Object.assign(s,{page:'files',session:'preview',online:true,sftp:true,root,cwd:root,p:{name:'离线演示'}})
const demoMode=()=>{
  const dark=document.documentElement.dataset.theme==='dark'
  $('#bar').innerHTML=`<div class="brand row"><img src="data:image/png;base64,DEMO_LOGO" alt="">${mark}</div><span class="fm-demo-title">文件与代码</span><span class="spacer"></span><span class="fm-demo-note">离线演示 · 刷新后重置</span>${btn('transfers','ArrowDownUp','','sm ghost','传输队列')}${btn('toggle',dark?'Sun':'Moon','','sm ghost','切换外观')}`
}
actions.toggle=()=>{
 const doc=document.documentElement
 doc.dataset.theme=doc.dataset.theme==='dark'?'light':'dark'
 window.dispatchEvent(new Event('vela-theme'));demoMode()
}
actions.nav=()=>renderFiles()
actions.run=()=>toast('离线演示不执行命令')
actions.setRoot=(_,path)=>{if(dirty())return toast('请先保存文件');s.root=path;s.cwd=path;renderFiles()}
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('.dialog .dhead [data-act=dismiss]')?.click()})
document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'
demoMode();renderFiles().then(()=>actions.vfDisplay(null,'grid'))
