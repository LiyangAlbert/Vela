import {fileName} from './file-name.js'
import {$,$$,actions,base,btn,bytes,close,esc,ic,input,join,modal,promptVal,scoped,state as s,up,validName} from './ui.js'
import {descendant} from './task-pool.js'
import {fileArt} from './file-art.js'
import {matcher,matchName,pairLabels} from './file-match.js'
import './file-pair.css'

const tool=(id,icon,label,val='')=>btn('vf'+id,icon,'','sm ghost',label,val)
const byName=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const limit=100
export function filePair({source,selection,locations,redraw,swap,send,peek,treeChanged}){
  let path='',enabled=false,rev=0,epoch=-1,right,previous,error='',query='',page=0,comparison,shown=[],sourceData
  const here=()=>enabled&&epoch===s.epoch&&s.online&&s.page==='files'&&$('#fm-pair')
  const ready=()=>here()&&right&&right.path===path
  function reset(){
    rev++;epoch=s.epoch;path='';enabled=false;query='';page=0
    comparison=right=previous=sourceData=null;shown=[]
  }
  function toggle(on,to){
    enabled=on
    if(!on){rev++;comparison=right=sourceData=null;return}
    const next=to||path||locations().find(x=>x!==s.cwd)||s.root
    if(next!==path){path=next;page=0;query=''}
  }
  function mount(){
    const box=here()
    if(!box)return
    box.innerHTML=`<header class="pair-head">
      <div class="pair-title">${ic('FolderOpen',16)}目标目录</div>
      ${tool('PairUp','ArrowUp','目标的上一级目录',up(path))}
      <button class="pair-path" data-act="vfPairJump" title="选择目标目录 · ${esc(path)}">${fileName(path,{title:false})}${ic('ChevronDown',13)}</button>
      <span class="vf-space"></span>${tool('PairSwap','ArrowRightLeft','交换源目录与目标目录')}${tool('PairRefresh','RefreshCw','刷新目标目录')}${tool('Pair','X','关闭双栏整理')}
      </header>
      <div class="pair-filter"><label>${ic('FileFind',16)}<input type="search" id="pair-query" aria-label="搜索目标目录" placeholder="搜索目标目录" value="${esc(query)}" spellcheck="false"></label>${tool('PairNew','FolderPlus','在目标目录新建文件夹')}<span id="pair-total"></span></div>
      <div class="pair-cols"><span>名称 ${ic('ArrowUp',13)}</span><span>大小</span></div>
      <div id="pair-rows" tabindex="0" aria-label="目标目录内容"></div>
      <footer id="pair-action"></footer>`
    $('#pair-query',box).oninput=e=>{query=e.target.value;page=0;paint();$('#pair-rows').scrollTop=0}
    $('[data-act=vfPairUp]',box).disabled=path==='/'
    void refresh()
  }
  function update(){
    const next=source()
    if(!here()||sourceData===next&&previous===right)return
    sourceData=next;previous=right
    comparison=matcher(next,right)
    paint()
  }
  async function refresh(){
    if(!here())return
    const request=++rev,dir=path
    error='';right=previous=comparison=null
    paint()
    redraw()
    try{
      const data=await scoped()('list',{path:dir})
      if(!here()||request!==rev)return
      const raw=data.entries||[]
      const entries=raw.filter(f=>typeof f.name==='string'&&validName(f.name)&&!/[\x7f\uFFFD]/.test(f.name))
      right={path:dir,entries,truncated:data.truncated||entries.length!==raw.length}
    }catch(e){
      if(!here()||request!==rev)return
      error=e.message||'暂时无法读取此目录'
    }
    update();redraw()
  }
  function paint(){
    if(!here())return
    const box=$('#pair-rows')
    if(!box)return
    footer()
    $('[data-act=vfPairSwap]',$('#fm-pair')).disabled=!ready()||s.cwd===path
    $('[data-act=vfPairNew]',$('#fm-pair')).disabled=!ready()
    if(!ready()){
      $('#pair-total').textContent=''
      box.innerHTML='<div class="vf-none">'+(error?esc(error)+'<br>'+btn('vfPairRefresh','RefreshCw','重试','sm'):'正在读取目标目录…')+'</div>'
      return
    }
    const matches=matchName(query)
    shown=right.entries.filter(f=>(s.visHidden||!f.name.startsWith('.'))&&matches(f))
      .sort((a,b)=>Number(b.dir)-Number(a.dir)||byName.compare(a.name,b.name))
    const pages=Math.ceil(shown.length/limit)
    page=Math.max(0,Math.min(pages-1,page))
    $('#pair-total').innerHTML=pages>1?
      (page?tool('PairPage','ChevronLeft','上一页','-1'):'')+String(page+1)+' / '+pages+(page+1<pages?tool('PairPage','ChevronRight','下一页','1'):''):
      esc(shown.length+' 项'+(right.truncated?' · 已截断':''))
    box.innerHTML=shown.slice(limit*page,limit*(page+1)).map(f=>{
      const rel=comparison?.right(f)
      const folder=f.dir&&!f.link
      return `<button class="pair-row" data-folder="${folder}" data-act="vfPairOpen" data-val="${esc(f.name)}" title="${folder?'进入':'快速查看'} · ${esc(f.name)}">
        ${fileArt(f,22)}${fileName(f.name)}${rel&&rel!=='only'?`<span class="pair-rel ${rel}">${pairLabels[rel]}</span>`:''}
        <small>${folder?ic('ChevronRight',14):f.link?'链接':bytes(f.size)}</small></button>`
    }).join('')||`<div class="vf-none">${query?ic('Search',26):fileArt({dir:true},54)}<h3>${query?'没有匹配项':right.entries.length?'仅含隐藏文件':'空文件夹'}</h3>${!query?'可从源目录拖入项目':''}</div>`
  }
  function footer(){
    const el=here()&&$('#pair-action')
    if(!el)return
    const files=selection()
    const parent=files.some(f=>f.dir&&descendant(path,join(s.cwd,f.name)))
    const disabled=!ready()||path===s.cwd||!files.length||files.some(f=>f.link)||parent
    const hint=path===s.cwd?'请选择另一个目标目录':parent?'请取消选择目标的上级目录':files.some(f=>f.link)?'请取消选择符号链接':files.length?'已选 '+files.length+' 项':'在源目录选择或拖入文件'
    el.innerHTML=`<span>${hint}</span>${btn('vfSend','ArrowRight','移动到此','sm','将源目录选中项移动到 '+path,'move')}${btn('vfSend','Copy','复制到此','sm dark','将源目录选中项复制到 '+path,'copy')}`
    for(const b of $$('button',el))b.disabled=!!disabled
  }
  function navigate(dir){
    if(!here()||!dir||path===dir)return
    path=dir;query='';page=0
    mount()
  }
  actions.vfPairRefresh=refresh
  actions.vfPairUp=()=>navigate(up(path))
  actions.vfPairSwap=()=>{if(ready()&&path!==s.cwd){const p=path;path=s.cwd;query='';page=0;return swap(p)}}
  actions.vfPairPage=(_,n)=>{page+=Number(n);paint();$('#pair-rows').scrollTop=0}
  actions.vfPairOpen=(_,name)=>{
    const index=shown.findIndex(f=>f.name===name)
    if(!ready()||index<0)return
    const f=shown[index]
    if(f.dir&&!f.link)return navigate(join(path,f.name))
    return peek(shown,index,path)
  }
  actions.vfPairJump=async()=>{
    const api=scoped()
    const paths=[...new Set([s.root,'/',...locations()])].filter(p=>p!==path).slice(0,8)
    const dir=await new Promise(resolve=>{
      const d=modal('选择目标目录',input('pair-address','绝对路径',path)+
        '<div class="pair-places">'+paths.map((p,i)=>`<button data-index="${i}">${ic(p===s.root?'FolderCode':p==='/'?'HardDrive':'History',16)}<bdi>${esc(p===s.root?'项目目录':p==='/'?'服务器根目录':base(p))}</bdi><small>${esc(p)}</small></button>`).join('')+'</div>',
        btn('dismiss','','取消')+'<button class="btn dark pair-confirm">打开</button>','small')
      const done=value=>{resolve(value);close(d)}
      d.onClose=()=>resolve(null)
      const field=$('#pair-address',d)
      const submit=()=>{if(field.value.trim())done(field.value.trim())}
      field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit()}
      field.onfocus=()=>field.select()
      $('.pair-confirm',d).onclick=submit
      for(const b of $$('.pair-places button',d))b.onclick=()=>done(paths[b.dataset.index])
    })
    if(!dir||!here())return
    const next=dir.replace(/\/+/g,'/').replace(/\/$/,'')||'/'
    if(!next.startsWith('/')||next.split('/').some(n=>n==='..'||n==='.')||/[\x00-\x1f]/.test(next))throw Error('请输入有效的绝对路径')
    const st=await api('stat',{path:next})
    if(!st.dir||st.link)throw Error('请选择真实目录')
    navigate(next)
  }
  actions.vfPairNew=async()=>{
    if(!ready())return
    const api=scoped(),p=path,name=await promptVal('新建目标文件夹',p,'','创建')
    if(!name||!here()||path!==p)return
    if(!validName(name))throw Error('请输入单个文件夹名称')
    await api('mkdir',{path:join(p,name),noFollow:true})
    treeChanged?.(join(p,name))
    if(here()&&path===p)navigate(join(p,name))
  }
  actions.vfSend=(_,op)=>{if(ready()&&s.cwd!==path)return send(selection(),path,op)}
  function moved(from,to){
    if(path!==from&&!path.startsWith(from+'/'))return
    path=to?to+path.slice(from.length):up(from)
    if(here())mount()
  }
  return {reset,toggle,mount,refresh,footer,update,moved,
    visibilityChanged(){if(here()){page=0;paint()}},
    get enabled(){return enabled},get target(){return ready()?path:''},get comparison(){return comparison}}
}
