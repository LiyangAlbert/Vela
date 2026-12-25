import {fileName} from './file-name.js'
import {fileTreePanel} from './file-tree.js'
import {fileTree} from './file-tree-model.js'
import {composition} from './file-composition.js'
import {fileGroups as groups} from './file-types.js'
import {deleteSelection} from './file-delete.js'
import {fileTasks,conflicting} from './file-tasks.js'
import {fromInput,fromDrop} from './upload-tree.js'
import {descendant} from './task-pool.js'
import './files.css'
import {fileArt,fileFamily,fileKind} from './file-art.js'
import {peekFiles} from './file-peek.js'
import {renameMany} from './file-rename.js'
import {filePair} from './file-pair.js'
import {matchName} from './file-match.js'
import {$,$$,act,actions,base,btn,busy,bytes,close,copy,decide,esc,fail,ic,join,modal,need,promptVal,quote,scoped,state,time,toast,up,validName} from './ui.js'
import {showProgress} from './queue.js'
import {readText,writeText,readImage,imageName} from './transfer.js'
import {Compartment,EditorState} from '@codemirror/state'
import {EditorView,keymap,lineNumbers,highlightActiveLineGutter,highlightActiveLine,drawSelection,highlightSpecialChars} from '@codemirror/view'
import {python} from '@codemirror/lang-python'
import {json} from '@codemirror/lang-json'
import {bracketMatching,foldGutter,indentOnInput,syntaxHighlighting,HighlightStyle} from '@codemirror/language'
import {tags} from '@lezer/highlight'
import {history,defaultKeymap,historyKeymap,indentWithTab} from '@codemirror/commands'
import {search,searchKeymap,openSearchPanel,highlightSelectionMatches} from '@codemirror/search'
import {safe} from './capsule.js'

let editor, preview, treePane, seq = 0, ticket = 0, listing, filter='', sort='name', pageNo=0
const hasView = () => state.page==='files' && state.online && $('#vela-files')
const localAction = (k,fn) => {actions['vf'+k] = fn}
const pathButton = (path,name) => '<button title="'+esc(path)+'" data-act="vfDir" data-val="'+esc(path)+'">'+fileName(name,{title:false})+'</button>'
const line = f => f.link?'链接':f.dir?'目录':bytes(f.size)
const t = (id,icon,title,value='') => btn('vf'+id,icon,'','ghost sm',title,value)
const ext = p => base(p).split('.').pop().toLowerCase()
function statusInfo(f) {
  return [line(f),f.mode,f.mtime?time(f.mtime*1000):''].filter(Boolean).join('   ·   ')
}

export function dirty(){return !!editor?.dirty}
export function resetEditor(){
  stopScan()
  pages.length=0
  paneObserver.disconnect()
  treePane?.destroy();treePane=null
  ticket++;seq++;dismissMenu();chosen.clear()
  lens='all';pair.reset();drag=null
  editor?.view?.destroy()
  editor=preview=listing=null
  filter='';pageNo=0
}
function closeCurrent() {
  editor?.view?.destroy()
  editor=preview=null
}
async function discard() {
  const old=editor, epoch=state.epoch
  if (old?.saving) {toast('正在保存，请稍候');return false}
  if (dirty() && !await decide('放弃未保存的更改？',base(old.path)+' 有尚未保存的修改。','放弃修改',true)) return false
  return old===editor && state.epoch===epoch && hasView()
}

function pathBar(path) {
  let p=''
  const parts=path.split('/').filter(Boolean).map((s,i,a)=>{
    p+='/'+s
    if(a.length>5 && i===1)return pathButton(up(up(up(path))),'…')
    if(a.length>5 && i>1 && i<a.length-3)return ''
    return pathButton(p,s)
  }).filter(Boolean)
  return [pathButton('/','/'),...parts].join(ic('ChevronRight',12))
}
const chosen=new Set()
const compare=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const perPage=140
let layout='list',direction=1,anchor='',visible=[],back=[],forward=[],pins=[],recent=[],clipboard,epoch=-1
let lens='all',pasting=false,context,focusName=''
const entries=()=>listing&&listing.path===state.cwd?listing.entries:[]
const selected=()=>entries().filter(f=>chosen.has(f.name))
const absolute=f=>join(state.cwd,f.name)
const isDoc=f=>!f.dir&&!f.link
const clipped=()=>clipboard?.epoch===state.epoch&&clipboard.entries.length>0
const activePath=()=>editor?.path||preview?.path
function protect(path){
  const p=activePath()
  if(p&&descendant(p,path)&&(dirty()||editor?.saving))throw Error('请先保存或关闭正在编辑的文件')
}
function mutated(path,to){
  stopScan()
  treePane?.changed(path)
  if(to)treePane?.changed(to)
  ticket++
  const active=activePath()
  if(active&&descendant(active,path)){
    if(to){
      const record=editor||preview
      record.path=to+active.slice(path.length)
    }else if(!dirty()&&!editor?.saving)closeCurrent()
    showEditor()
  }
  const rel=relative(path)
  if(rel)state.contexts=state.contexts.filter(item=>!descendant(item.path,rel))
  const change=paths=>paths.flatMap(p=>!descendant(p,path)?[p]:to?[to+p.slice(path.length)]:[])
  pins=change(pins);recent=change(recent)
  pair.moved(path,to)
  if(up(path)===state.cwd)chosen.delete(base(path))
}
const treeChanged=path=>{stopScan();treePane?.changed(path)}
const tasks=fileTasks({protect,mutated,refresh,treeChanged})
actions.bgFinished=async(_,item)=>{
  if(!state.online||!state.transfers.includes(item))return
  const moved=item.status==='success'&&item.kind==='move'
  if(moved)mutated(item.from,item.path)
  else if(item.status==='success')treeChanged(item.path)
  if(item.status==='failed')toast(item.name+' · 后台传输未完成，请查看传输队列','error')
  if(!hasView())return
  if(pair.target===up(item.path)||pair.target===up(item.from))void pair.refresh()
  if(moved&&descendant(state.cwd,item.from)){
    return goPath(item.path+state.cwd.slice(item.from.length),false)
  }
  if(state.cwd===up(item.path)||state.cwd===up(item.from)||descendant(state.cwd,item.from))await refresh()
}
const pair=filePair({
  source:()=>listing,selection:selected,locations:()=>[...pins,...recent,state.root],
  redraw:()=>fileRows(),swap:path=>goPath(path),send:sendFiles,peek:look,treeChanged
})
function visual(f){
  return fileArt(f,!editor&&!preview&&layout==='grid'&&!pair.enabled?54:22)
}
let summary,detailsMode='auto',scan,measure='count'
try{detailsMode=localStorage.getItem('vela.files.details')||'auto'}catch{}
function applyLens(candidates){
  const holder=$('#fm-filters')
  const buckets=new Map([['all',candidates]])
  function add(k,f){
    if(!buckets.has(k))buckets.set(k,[])
    buckets.get(k).push(f)
  }
  const cmp=pair.enabled?pair.comparison:null
  const target=cmp&&pair.target
  for(const f of candidates){
    add(fileFamily(f),f)
    if(cmp){
      const rel=cmp.left(f)
      if(rel==='only'&&!f.link&&!(f.dir&&descendant(target,absolute(f))))add('only',f)
      if(rel==='size'||rel==='type')add('changed',f)
    }
  }
  summary=composition(candidates)
  const chip=(key,label,hint='')=>`<button data-act="vfFilter" ${hint?'title="'+esc(hint)+'"':''} data-val="${key}" aria-pressed="${key===lens}">${label}<span>${buckets.get(key)?.length||0}</span></button>`
  holder.innerHTML=chip('all','全部')+
    (cmp||['only','changed'].includes(lens)?
      chip('only','源独有','目标中没有同名项，跳过链接与目标所在文件夹')+chip('changed','有差异','同名但类型或文件大小不同。未比较内容和子目录'):'')+
    Object.entries(groups).filter(([key])=>key===lens||buckets.has(key)).map(([key,label])=>chip(key,label)).join('')
  holder.hidden=!!(editor||preview)&&lens==='all'||holder.children.length<2
  holder.insertAdjacentHTML('beforeend',t('Filters','ListFilter','全部筛选条件'))
  const current=$('[aria-pressed=true]',holder)
  if(current&&current.offsetLeft<holder.scrollLeft)holder.scrollLeft=current.offsetLeft
  else if(current&&current.offsetLeft+current.offsetWidth>holder.scrollLeft+holder.clientWidth)holder.scrollLeft=current.offsetLeft+current.offsetWidth-holder.clientWidth
  return buckets.get(lens)||[]
}
function compareMark(f){
  if(!pair.comparison||editor||preview)return ''
  const r=pair.comparison.left(f)
  if(r==='both'||r==='only')return ''
  const label=r==='size'?'大小不同':'类型不同'
  return `<span class="pair-rel ${r}" title="${label}">${label}</span>`
}
localAction('Filter',(_,id)=>{
  stopScan()
  lens=id;pageNo=0;anchor=focusName=''
  fileRows();$('#vf-list').scrollTop=0
})
localAction('Category',(_,id)=>act('vfFilter',id===lens?'all':id))
localAction('Filters',b=>{
  const labels={all:'全部',only:'源独有',changed:'有差异',...groups}
  menu(b,$$('#fm-filters [data-act=vfFilter]').map(chip=>{
    const k=chip.dataset.val
    return ['vfFilter',k===lens?'Check':'ListFilter',labels[k],$('span',chip).textContent,k]
  }))
})
localAction('Pair',async(_,to)=>{
  const on=!!to||!pair.enabled
  if(editor||preview){
    if(!await discard())return
    ticket++;closeCurrent()
  }
  pair.toggle(on,to)
  if(on&&to&&up(to)===state.cwd)chosen.delete(base(to))
  if(!on)$('#vf-list').scrollTop=0
  if(lens==='only'||lens==='changed')lens='all'
  setLayout()
  if(on)pair.mount()
  else $('#fm-pair').replaceChildren()
  showEditor();fileRows()
})
function look(files,index,dir){
  const primary=files===visible
  return peekFiles({files,index,dir,
    isCurrent:()=>hasView()&&(primary?state.cwd:pair.target)===dir,
    open:primary?f=>openFile(join(dir,f.name)):null,
    download:f=>tasks.download([join(dir,f.name)],f.dir)})
}
localAction('Peek',()=>{
  const index=visible.findIndex(f=>chosen.has(f.name)&&f.name===focusName)
  return look(visible,index<0?visible.findIndex(f=>chosen.has(f.name)):index,state.cwd)
})
async function sendFiles(files,path,op){
  if(!hasView()||pasting||!files.length||!path||path===state.cwd)return
  const dir=state.cwd,stamp=state.epoch
  const entries=files.map(f=>({...f,path:absolute(f)}))
  if(files.some(f=>f.link))throw Error('请取消选择符号链接')
  if(entries.some(f=>f.dir&&descendant(path,f.path)))throw Error('无法传到文件夹自身或其子目录')
  // Only selections made inside this view are used. Never trust dropped paths.
  if(op!=='copy'){
    const moving=op==='move'
    const choice=await new Promise(resolve=>{
      const d=modal((moving?'移动':'整理')+' '+files.length+' 项',
        `<div class="fm-relocate"><dl><div><dt>源目录</dt><dd>${esc(dir)}</dd></div><div><dt>目标目录</dt><dd>${esc(path)}</dd></div></dl>
        <p>${files.slice(0,3).map(f=>esc(f.name)).join('、')}${files.length>3?' 等 '+files.length+' 项':''}</p>
        <p class="fm-note">移动会改变原位置。同名文件不会自动覆盖。</p></div>`,
        btn('dismiss','','取消','ghost')+'<button class="btn fm-do-move">移动到此</button>'+(moving?'':'<button class="btn dark fm-do-copy">复制到此</button>'),'small')
      d.onClose=()=>resolve(null)
      for(const el of $$('.fm-do-copy,.fm-do-move',d))el.onclick=()=>{resolve(el.classList.contains('fm-do-copy')?'copy':'move');close(d)}
    })
    if(!choice||stamp!==state.epoch||!hasView()||dir!==state.cwd)return
    op=choice
  }
  if(op==='move')for(const f of entries)canChange(f.path)
  pasting=true
  try{
    await tasks.paste({entries,cut:op==='move',epoch:stamp},path)
  }finally{
    pasting=false
    if(hasView()&&stamp===state.epoch)void pair.refresh()
  }
}
let drag
function attachInternalDrag(area,list){
  const clear=()=>{drag=null;$('.fm-over',area)?.classList.remove('fm-over')}
  list.ondragstart=e=>{
    const row=e.target.closest('.vf-row')
    if(!row||!e.dataTransfer||row.draggable===false){e.preventDefault();return}
    if(!chosen.has(row.dataset.name))selectName(row.dataset.name)
    const files=selected()
    if(!files.length||files.some(f=>f.link)){e.preventDefault();return}
    drag={area,files,path:state.cwd,epoch:state.epoch}
    e.dataTransfer.effectAllowed='copyMove'
    e.dataTransfer.setData('application/x-vela-files','selection')
  }
  list.ondragend=clear
  function destination(e){
    if(drag?.area!==area||drag.epoch!==state.epoch||drag.path!==state.cwd||!e.dataTransfer?.types.includes('application/x-vela-files'))return
    const row=e.target.closest('.vf-row')
    if(row){
      const f=entries().find(f=>f.name===row.dataset.name)
      if(f?.dir&&!f.link&&!chosen.has(f.name))return [row,absolute(f)]
    }
    if(pair.target&&e.target.closest('#fm-pair')){
      const item=e.target.closest('.pair-row')
      if(item?.dataset.folder==='true')return [item,join(pair.target,item.dataset.val)]
      if(pair.target!==state.cwd)return [$('#fm-pair'),pair.target]
    }
  }
  area.addEventListener('dragover',e=>{
    if(!drag)return
    const match=destination(e)
    const previous=$('.fm-over',area)
    if(previous!==match?.[0])previous?.classList.remove('fm-over')
    if(!match)return
    e.preventDefault();e.stopPropagation()
    e.dataTransfer.dropEffect='copy'
    match[0].classList.add('fm-over')
  })
  area.addEventListener('dragleave',e=>{if(!area.contains(e.relatedTarget))$('.fm-over',area)?.classList.remove('fm-over')})
  area.addEventListener('drop',e=>{
    const match=destination(e)
    if(!match)return
    e.preventDefault();e.stopPropagation()
    const files=drag.files
    clear()
    sendFiles(files,match[1],'ask').catch(fail)
  })
}
function navButton(id,symbol,title,disabled=false){
  return t(id,symbol,title).replace('<button',disabled?'<button disabled':'<button')
}
function toolsHTML(path){
  const pinned=pins.includes(path)
  return `<div class="vf-path row">
    <div class="fm-nav">${navButton('Back','ChevronLeft','后退 · Alt + ←',!back.length)}${navButton('Forward','ChevronRight','前进 · Alt + →',!forward.length)}${navButton('Dir','ArrowUp','上一级 · Backspace',path==='/').replace('data-val=""','data-val="'+esc(up(path))+'"')}</div>
    <nav aria-label="当前目录">${pathBar(path)}</nav>
    <span class="vf-space"></span>
    ${t('Jump','FolderOpen','打开路径 · Ctrl + L')}${t('Copy','Copy','复制绝对路径',path)}
    ${pinButton(pinned)}
    ${t('Refresh','RefreshCw','刷新目录 · Ctrl + R')}
    <span class="fm-divider"></span>
    ${btn('vfPair','Columns2','双栏整理','sm ghost','双栏整理 · F6')}
    ${btn('vfCreate','Plus','新建','sm')}
    <div class="fm-upload">${btn('upload','Upload','上传','sm dark','上传文件')}${btn('vfUploadMenu','ChevronDown','','sm dark','更多上传方式')}</div>
    </div>`
}
function sortHead(id,label,cls){
  return `<button class="${cls}" data-act="vfSort" data-val="${id}" aria-pressed="${sort===id}" aria-label="${label}${sort===id?(direction===1?'，升序':'，降序'):''}">${label}${sort===id?ic(direction===1?'ArrowUp':'ArrowDown',13):''}</button>`
}
function pinButton(on){
  return t('Pin','Star',on?'取消收藏':'收藏当前目录').replace('<button','<button aria-pressed="'+on+'"')
}
function selectedBar(){
  const el=$('#fm-actions')
  const n=chosen.size
  const group=selected()
  const zip=group.length>1||group[0]?.dir
  const tool=(action,key,label,shortcut)=>btn(action,key,label,'sm ghost',label+(shortcut?' · '+shortcut:''))
  el.hidden=!(n||clipped())
  el.innerHTML=(n?`<span class="fm-n">已选 ${n} 项</span>${tool('vfClip','Copy','复制','Ctrl + C')}${tool('vfCut','Scissors','剪切','Ctrl + X')}${tool('vfGet','Download',zip?'下载 ZIP':'下载','')}${t('Rename','Pencil',n===1?'重命名 · F2':'批量重命名 · F2')}${t('Delete','Trash2','删除 · Delete')}${t('Deselect','X','取消选择 · Esc')}`:'')+
    (clipped()?`<span class="vf-space"></span><div class="fm-clip" title="${esc(clipboard.entries.slice(0,5).map(x=>x.path).join('\n'))}">${ic(clipboard.cut?'Scissors':'Copy',14)}${clipboard.cut?'待移动':'已复制'} ${clipboard.entries.length} 项</div>${btn('vfPaste','ClipboardPaste','粘贴','sm','粘贴到当前目录 · Ctrl + V')}${t('Unclip','X','清空文件剪贴板')}`:'')
}
// An explicit scan uses a separate view of the tree. It never expands the
// sidebar, reads file contents or follows symbolic links.
function stopScan(){
  const previous=scan
  scan=null
  previous?.model?.cancel()
}
localAction('Scan',async()=>{
  if(scan){stopScan();infoPane();return}
  if(!hasView()||chosen.size||!listing||filter.trim()||lens!=='all')return
  const path=state.cwd,source=listing,reader=treePane
  const current=()=>scan===item&&hasView()&&source===listing&&path===state.cwd&&reader===treePane
  const item=scan={source}
  try{
    const model=item.model=fileTree({path,listing:source,hidden:state.visHidden,
      api:(_,body)=>reader.read(body.path,{guarded:true}),batch:reader.batch,guard:current})
    infoPane()
    await model.expand(Infinity)
    if(!current())return
    const s=model.stats()
    item.partial=s.errors+s.truncated+s.collapsed>0
    item.data=composition(model.rows().slice(1).map(r=>r.f))
    item.model=null
  }catch(e){if(current()){stopScan();throw e}}
  finally{
    if(scan===item&&!current())stopScan()
    if(hasView()&&source===listing)infoPane()
  }
})
const pct=(value,total)=>{
  const n=value/total*100
  return n===100?'100%':n<.1?'<0.1%':n>99.9?'>99.9%':Number(n.toFixed(1))+'%'
}
localAction('Measure',(_,mode)=>{
  measure=mode
  const pos=$('.fm-detail-scroll')?.scrollTop||0
  infoPane()
  const box=$('.fm-detail-scroll')
  if(box)box.scrollTop=pos
})
localAction('CopySummary',()=>{
  const files=selected()
  const data=files.length?composition(files):scan?.data||summary
  if(!data||scan?.model||!listing)return
  const area=files.length?'已选项目':scan?.data?'含子目录':filter.trim()?'搜索结果':'当前层级'
  const parts=[state.cwd+' · '+area+(state.visHidden?'':' · 不含隐藏项')]
  if(!files.length&&(scan?.partial||listing.truncated))parts.push('统计不完整，仅包含已读取的项目')
  if(data.types.length)parts.push('文件类型（按数量） '+data.types.map(r=>r.label+' '+r.value).join('，'))
  if(data.sizes.length)parts.push('文件大小（'+bytes(data.bytes)+'） '+data.sizes.map(r=>r.label+' '+bytes(r.value)).join('，'))
  if(data.languages.length){
    const n=data.languages.reduce((sum,r)=>sum+r.value,0)
    parts.push('代码语言（按识别到的源码文件大小估算） '+data.languages.map(r=>r.label+' '+pct(r.value,n)).join('，'))
  }
  return copy(parts.join('\n'))
})
function distribution(rows,lang,interactive,allowSize=false){
  if(!rows.length)return ''
  const total=rows.reduce((a,b)=>a+b.value,0)
  if(!total)return ''
  const sized=lang||allowSize&&measure==='bytes'
  const controls=allowSize?`<div class="fm-measure" role="group" aria-label="文件类型统计方式">
    <button data-act="vfMeasure" data-val="count" aria-pressed="${!sized}">数量</button>
    <button data-act="vfMeasure" data-val="bytes" aria-pressed="${sized}">大小</button></div>`:''
  const bar=rows.map(r=>`<i style="background:${r.color};flex:${r.value}"></i>`).join('')
  const legend=rows.map(r=>{
    const value=esc(pct(r.value,total))
    const tag=interactive?'button':'div'
    const attrs=interactive?`data-act="vfCategory" data-val="${r.key}" aria-pressed="${lens===r.key}"`:''
    return `<${tag} ${attrs} class="fm-stat" title="${esc(r.label)} · ${sized?bytes(r.value)+' · '+r.count+' 个文件':r.value+' 项'} · ${value}"><i style="background:${r.color}"></i><span>${esc(r.label)}</span>${lang?'':'<b>'+(sized?bytes(r.value):r.value)+'</b>'}<small>${value}</small></${tag}>`
  })
  const extra=rows.length>5?`<details><summary>另有 ${rows.length-4} 类 ${ic('ChevronDown',12)}</summary>${legend.slice(4).join('')}</details>`:''
  return `<section class="fm-composition"><header><strong ${lang?'title="按文件名识别语言，按源码文件字节统计，笔记本含输出"':''}>${lang?'代码语言':'文件类型'}</strong><span>${sized?bytes(total):total+' 项'}</span>${controls}</header>
    <div class="fm-bar" aria-hidden="true">${bar}</div><div class="fm-legend">${legend.slice(0,extra?4:rows.length).join('')}${extra}</div></section>`
}
function overview(data,multi){
  if(!data)return ''
  const deep=!multi&&scan?.source===listing&&scan
  const clipped=deep?.partial||(!multi&&listing?.truncated)
  const scope=multi?'已选项目':deep?.data?'含子目录':filter.trim()?'搜索结果':'当前层级'
  const toggle=!multi&&data.dirs&&lens==='all'&&!filter.trim()
    ?`<button data-act="vfScan" title="${deep?'返回当前目录统计':'只读取目录清单，遵循隐藏文件设置，跳过链接目标'}">${deep&&!deep.data?'<span class="spinner"></span>':ic(deep?'RotateCcw':'Layers',14)}${deep?deep.data?'仅当前层':'停止统计':'统计子目录'}</button>`:''
  return `<div class="fm-overview">
    <div class="fm-scope"><span>${scope}</span>${toggle}</div>
    ${clipped?'<p class="fm-partial">统计不完整，仅包含已读取的项目</p>':''}
    ${distribution(measure==='bytes'&&data.bytes?data.sizes:data.types,false,!multi&&!deep,!!data.bytes)}
    ${data.files?`<div class="fm-size-sum"><span>${data.files} 个文件</span><b>${measure==='bytes'&&data.bytes?data.total+' 项':bytes(data.bytes)}</b></div>`:''}
    ${distribution(data.languages,true,false)}
    ${!data.total?'<div class="fm-size-sum">暂无可统计的项目</div>':''}
  </div>`
}
function infoPane(){
  const el=$('#fm-info')
  if(!el||editor||preview||pair.enabled)return
  const files=selected(),single=files.length===1?files[0]:null
  const dir=files.length===0,multi=files.length>1
  const path=single?absolute(single):state.cwd
  const name=dir?base(path):single?single.name:'已选 '+files.length+' 项'
  const location=(p,symbol,label)=>`<button data-act="vfDir" data-val="${esc(p)}" title="${esc(p)}" ${state.cwd===p?'aria-current="location"':''}>${ic(symbol,16)}${fileName(label||base(p),{title:false})}${state.cwd===p?ic('Check',13):''}</button>`
  const shortcuts=[...new Set([...pins,...recent])].filter(p=>p!==state.root&&p!==state.cwd&&p!=='/').slice(0,6)
  const art=dir||single?fileArt(single||{dir:true},80):'<div class="fm-stack">'+files.slice(0,3).map(f=>fileArt(f,61)).join('')+'</div>'
  const action=single?(single.link?'':btn('vfEnter',single.dir?'FolderOpen':'File','打开','sm')+btn('vfGet','Download',single.dir?'下载 ZIP':'下载','sm'))
    :dir?(state.cwd===state.root?'<span class="fm-root">'+ic('FolderCode',14)+'项目目录</span>':btn('setRoot','FolderCode','设为项目','sm ghost','将当前位置设为项目目录',path)):btn('vfGet','Download','下载 ZIP','sm')
  const quick=single?(single.link?'':single.dir?btn('vfPair','Columns2','在目标栏打开','sm ghost','将此文件夹用作目标目录',path):btn('vfPeek','Eye','快速查看','sm ghost','快速查看 · 空格')):multi?btn('vfRename','Pencil','批量重命名','sm ghost','批量重命名 · F2'):''
  const prop=(key,val)=>`<div><dt>${key}</dt><dd>${esc(val)}</dd></div>`
  const data=multi?composition(files):scan?.data||summary
  const copyStats=!single&&data?.total&&!scan?.model?t('CopySummary','ClipboardList','复制组成统计和目录路径'):''
  el.innerHTML=`<header class="fm-detail-head"><strong>${ic('FileInfo',17)}${dir?'目录信息':multi?'所选项目':single.dir?'文件夹信息':'文件信息'}</strong>${copyStats}</header>
    <div class="fm-detail-scroll">
    <div class="fm-visual">${art}</div><h3 title="${esc(name)}">${fileName(name)}</h3>
    <button class="fm-info-path" title="${esc(path)} · 复制路径" data-act="${multi?'vfPaths':'vfCopy'}" data-val="${esc(path)}">${multi?'复制所选路径':fileName(path,{title:false})}${ic('Copy',13)}</button>
    ${action?'<div class="fm-info-act">'+action+'</div>':''}${quick?'<div class="fm-info-quick">'+quick+'</div>':''}
    ${single?`<dl class="fm-props">${prop('类型',fileKind(single))}${isDoc(single)?prop('大小',bytes(single.size)):''}${single.mtime?prop('修改时间',time(single.mtime*1000)):''}${single.mode?prop('权限',single.mode):''}</dl>`:
    overview(data,multi)}
    <section class="fm-locations"><h4>快速访问</h4>${location(state.root,'FolderCode','项目目录')}${state.root!=='/'?location('/','HardDrive','服务器根目录'):''}
    ${shortcuts.map(p=>location(p,pins.includes(p)?'Star':'History')).join('')}</section></div>`
}
function paintSelection(){
  if(!hasView())return
  treePane?.mark(chosen.size===1?join(state.cwd,chosen.values().next().value):'')
  for(const node of $$('#vf-list .vf-row')){
    const name=node.dataset.name,on=chosen.has(name)
    node.classList.toggle('fm-checked',on)
    node.classList.toggle('fm-cut',!!(clipboard?.cut&&clipboard.paths?.has(join(state.cwd,name))))
    $('.fm-check',node).setAttribute('aria-checked',String(on))
  }
  const head=$('#fm-all')
  const some=chosen.size>0
  if(head)head.setAttribute('aria-checked',some&&chosen.size===visible.length?'true':some?'mixed':'false')
  selectedBar()
  infoPane()
  pair.footer()
}
// Keep at most two previously drawn first pages. Their opaque keys belong
// to this connection's reader. An expired page is only a visual placeholder
// until the server confirms the directory. No actions use its old metadata.
const pages=[]
function pageStyle(){return [layout,state.visHidden,sort,direction].join('/')}
function canReuse(){return !editor&&!preview&&!pair.enabled&&!filter&&!pageNo&&lens==='all'}
function leaveDirectory(){
  const list=$('#vf-list')
  if(!listing?.key||!canReuse()||!visible.length||list.inert)return
  const rows=Array.from(list.children)
  if(!rows.length||!rows[0].matches('.vf-row'))return
  for(const row of rows){
    row.classList.remove('fm-checked','fm-cut','fm-over')
    $('.fm-check',row).setAttribute('aria-checked','false')
  }
  pages.unshift({key:listing.key,style:pageStyle(),rows})
  if(pages.length>2)pages.pop()
}
function showDestination(path){
  const list=$('#vf-list'),key=treePane.displayKey(path)
  const idx=key&&canReuse()?pages.findIndex(p=>p.key===key&&p.style===pageStyle()):-1
  const page=idx>=0?pages.splice(idx,1)[0]:null
  list.inert=true
  list.setAttribute('aria-busy','true')
  list.page=page
  if(page)list.replaceChildren(...page.rows)
  else list.innerHTML='<div class="vf-loading" role="status"><span class="spinner"></span>正在读取目录</div>'
  list.scrollTop=0
  $('#vf-count').textContent=page?'正在更新…':'正在读取…'
  $('#vf-pager').hidden=true
  $('#fm-filters').replaceChildren()
  $('#fm-filters').hidden=!!(editor||preview)
  $('#fm-cols').replaceChildren()
  $('#fm-actions').hidden=true
  $('#fm-info').replaceChildren()
}
function finishDirectory(){
  const list=$('#vf-list')
  list.inert=false
  list.removeAttribute('aria-busy')
  const page=list.page
  list.page=null
  return page
}
const check=(name='',id='')=>`<button class="fm-check" role="checkbox" aria-label="${name?'选择 '+esc(name):'全选当前结果'}" aria-checked="false" ${id?'id="'+id+'"':''}>${ic('Check',12)}</button>`
function fileRows(restored){
  const list=$('#vf-list')
  if(!list||!hasView()||!listing)return
  pair.update()
  const needle=filter.trim(),matches=matchName(needle)
  const candidates=entries().filter(f=>(state.visHidden||!f.name.startsWith('.'))&&matches(f))
  visible=applyLens(candidates)
  const order=(a,b)=>sort==='name'?compare.compare(a.name,b.name):sort==='kind'?compare.compare(fileKind(a),fileKind(b)):a[sort]-b[sort]
  visible.sort((a,b)=>Number(b.dir)-Number(a.dir)||direction*order(a,b)||compare.compare(a.name,b.name))
  if(chosen.size){
    const names=new Set(visible.map(f=>f.name))
    for(const name of chosen)if(!names.has(name))chosen.delete(name)
  }
  const selectedPath=activePath()
  const pages=Math.ceil(visible.length/perPage)
  pageNo=Math.max(0,Math.min(pages-1,pageNo))
  $('#vf-count').textContent=visible.length+' 项'+(listing.truncated?' · 列表已截断':'')
  const pager=$('#vf-pager')
  pager.hidden=pages<2
  pager.innerHTML=pages<2?'':(pageNo?t('Page','ChevronLeft','上一页','-1'):'')+'<span>'+(pageNo+1)+' / '+pages+'</span>'+(pageNo+1<pages?t('Page','ChevronRight','下一页','1'):'')
  $('#fm-cols').innerHTML=check('','fm-all')+sortHead('name','名称','fm-title')+sortHead('size','大小','fm-size')+sortHead('kind','类型','fm-type')+sortHead('mtime','修改时间','fm-time')
  $('#fm-all').onclick=()=>selectAll(chosen.size!==visible.length)
  if(restored&&listing.key===restored.key&&canReuse()&&restored.style===pageStyle()){
    paintSelection()
    return
  }
  list.innerHTML=visible.length?visible.slice(pageNo*perPage,(pageNo+1)*perPage).map(f=>{
    const p=absolute(f)
    return `<div class="vf-row${p===selectedPath?' vf-selected':''}" data-name="${esc(f.name)}" draggable="${!f.link}">${check(f.name)}<button data-act="vfOpen" class="fm-title" data-val="${esc(p)}" title="${esc(f.name+' · '+statusInfo(f))}">${visual(f)}${fileName(f.name)}${compareMark(f)}</button>
      <small class="fm-size">${isDoc(f)?bytes(f.size):'—'}</small><small class="fm-type">${esc(fileKind(f))}</small><small class="fm-time">${f.mtime?esc(time(f.mtime*1000)):'—'}</small>${t('More','MoreHorizontal','更多操作',p)}</div>`
  }).join(''):`<div class="vf-none">${needle||lens!=='all'?ic('Search',30):fileArt({dir:true},54)}<h3>${needle||lens!=='all'?'没有匹配的项目':entries().length?'当前只包含隐藏文件':'目录为空'}</h3>
    ${needle||lens!=='all'?btn('vfResetQuery','','清空筛选','sm'):entries().length?btn('vfHide','Eye','显示隐藏文件','sm'):'拖入文件或文件夹即可上传'}</div>`
  paintSelection()
}
const cleanListings=new WeakMap()
async function refresh({reuse=false,guarded=false,navigating=false,inline=false}={}){
  if(!hasView())return
  stopScan()
  const turn=++seq,epoch=state.epoch,path=state.cwd
  try{
    const read=treePane.read(path,{force:!reuse,guarded})
    if(inline)showDestination(path)
    const data=await read
    if(turn!==seq||epoch!==state.epoch||!hasView()||path!==state.cwd)return
    const restored=finishDirectory()
    const raw=data.entries||[]
    let safe=cleanListings.get(raw)
    if(!safe){
      safe=raw.filter(f=>typeof f.name==='string'&&validName(f.name)&&!/[\x7f\uFFFD]/.test(f.name))
      if(safe.length===raw.length)safe=raw
      cleanListings.set(raw,safe)
    }
    listing={path,entries:safe,truncated:data.truncated||safe.length!==raw.length,key:treePane.displayKey(path,data)}
    if(safe.length<raw.length)toast('已隐藏 '+(raw.length-safe.length)+' 个文件名无效的项目，请通过终端检查','error')
    recent=[path,...recent.filter(x=>x!==path)].slice(0,10)
    fileRows(restored)
    try{treePane.update(listing,navigating)}catch(e){treePane.failed(e.message)}
  }catch(e){
    if(turn!==seq||epoch!==state.epoch||!hasView())return
    finishDirectory()
    listing=null;summary=null;visible=[];chosen.clear();pair.update();paintSelection()
    treePane?.failed(e.message)
    $('#fm-filters').innerHTML='';$('#vf-count').textContent='';$('#vf-pager').hidden=true
    $('#vf-list').innerHTML='<div class="vf-none">'+esc(e.message)+'<br>'+btn('vfRefresh','RefreshCw','重试','sm')+'</div>'
  }
}
function goPath(path,record=true,guarded=false){
  if(!path||state.cwd===path)return
  if(record){
    back=[...back.slice(-49),state.cwd]
    forward=[]
  }
  if(!hasView()||!$('#vf-list')||treePane?.epoch!==state.epoch||treePane.project!==state.root){
    state.cwd=path
    return renderFiles({navigating:true,guarded})
  }
  leaveDirectory()
  state.cwd=path
  ticket++;drag=null;dismissMenu()
  listing=summary=null;filter=anchor=focusName='';pageNo=0;lens='all';chosen.clear();visible=[]
  treePane.navigating(path)
  $('#vf-query').value=''
  $('.vf-path').outerHTML=toolsHTML(path)
  $('.vf-drop span').textContent='上传到 '+base(path)
  const read=refresh({reuse:true,guarded,navigating:true,inline:true})
  if(pair.enabled)pair.mount()
  setLayout()
  return read
}
const paneObserver=new ResizeObserver(()=>{if(hasView())fitDetails()})
function fitDetails(){
  const area=$('#vela-files'),space=$('.fm-content'),button=$('.fm-tools [data-act=vfDetails]')
  if(!space||!button)return
  const width=space.clientWidth
  const available=width>=610&&!area.matches('.fm-paired,.fm-split')
  const on=available&&detailsMode!=='off'&&(width>=796||detailsMode==='on')
  area.classList.toggle('fm-details',on)
  $('#fm-info').hidden=!on
  button.hidden=!available
  button.setAttribute('aria-pressed',String(on))
  button.setAttribute('aria-controls','fm-info')
  button.title=on?'收起信息栏':'显示信息栏'
  button.setAttribute('aria-label',button.title)
}
localAction('Details',()=>{
  detailsMode=$('#fm-info').hidden?'on':'off'
  try{localStorage.setItem('vela.files.details',detailsMode)}catch{}
  fitDetails()
})
function setLayout(){
  const area=$('#vela-files')
  if(!area)return
  const split=!!(editor||preview)
  area.classList.toggle('fm-split',split)
  const paired=pair.enabled&&!split
  area.classList.toggle('fm-grid',!split&&!paired&&layout==='grid')
  area.classList.toggle('fm-paired',paired)
  $('#fm-pair').hidden=!paired
  $('.vf-path [data-act=vfPair]').setAttribute('aria-pressed',String(paired))
  $('#vf-editor').hidden=!split
  fitDetails()
  $('#fm-display').hidden=split||paired
  for(const b of $$('#fm-display button'))b.setAttribute('aria-pressed',String(b.dataset.val===layout))
}
export async function renderFiles({navigating=false,guarded=false}={}){
  if(!need())return
  stopScan();paneObserver.disconnect()
  dismissMenu()
  if(state.sftp===false){
    $('#view').innerHTML='<div class="empty"><h3>服务器未启用 SFTP</h3><p>文件浏览和上传需要 SFTP。你仍然可以使用 SSH 终端。</p>'+btn('terminal','SquareTerminal','打开终端','sm')+'</div>'
    return
  }
  state.cwd=state.cwd||state.root||'/'
  const path=state.cwd
  if(treePane?.epoch!==state.epoch||treePane?.project!==state.root){
    pages.length=0
    treePane?.destroy()
    treePane=fileTreePanel({reveal:revealTreeRow,store:storeTreeRow,refreshList:refresh})
  }
  treePane.beforeRender()
  if(epoch!==state.epoch){
    epoch=state.epoch
    pair.reset();lens='all'
    pins=[];back=[];forward=[];recent=[];clipboard=null;chosen.clear()
  }
  if(listing?.path!==path){summary=null;listing=null;lens='all';filter='';pageNo=0;anchor='';focusName='';chosen.clear();visible=[]}
  $('#view').innerHTML=`<div id="vela-files" data-file-drop="true">${toolsHTML(path)}
    <div class="fm-browser"><div class="fm-content"><div class="vf-work">
    <section class="vf-side"><div class="fm-tools row">
      ${t('Tree','FileSidebar','文件树 · Alt + T')}
      <div class="vf-search row">${ic('FileFind',16)}<input id="vf-query" type="search" aria-label="搜索当前目录" placeholder="搜索当前目录" spellcheck="false" value="${esc(filter)}">
        <kbd aria-hidden="true">Ctrl F</kbd>${t('ClearSearch','X','清空搜索 · Esc')}</div>
      <span class="vf-space"></span>
      ${visibilityButton()}
      ${t('Order','FileOrder','排序方式')}
      <div id="fm-display" role="group" aria-label="文件视图">${t('Display','FileRows','列表视图','list')}${t('Display','FileTiles','网格视图','grid')}</div>
      ${t('Details','FileInspector','信息栏')}
    </div>
    <div id="fm-filters" role="group" aria-label="按类型或目录差异筛选"></div>
    <div id="fm-cols"></div>
    <div id="vf-list" tabindex="0" aria-label="文件列表"><div class="vf-none">读取中…</div></div>
    <footer id="vf-foot"><div id="fm-actions" hidden></div><span id="vf-count"></span><div id="vf-pager" hidden></div><span class="vf-space"></span><span id="vf-progress"></span><span class="fm-help">双击打开 · 空格预览</span>${t('Keys','Keyboard','文件快捷键')}</footer>
    </section>
    <aside id="fm-info" aria-label="文件信息"></aside><aside id="fm-pair" aria-label="目标目录" hidden></aside><section id="vf-editor"></section></div></div></div>
    <div class="vf-drop">${ic('CloudUpload',32)}<span>上传到 ${esc(base(path))}</span></div></div>`
  treePane.mount()
  paneObserver.observe($('.fm-content'))
  const query=$('#vf-query')
  query.oninput=()=>{
    stopScan();filter=query.value;pageNo=0;anchor=focusName=''
    fileRows();$('#vf-list').scrollTop=0
  }
  query.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation()
      if(query.value)act('vfClearSearch')
      else $('#vf-list').focus({preventScroll:true})
    }
    if((e.key==='Enter'||e.key==='ArrowDown')&&visible.length){
      e.preventDefault();e.stopPropagation()
      if(pageNo){pageNo=0;fileRows()}
      selectName(visible[0].name)
      const list=$('#vf-list')
      list.scrollTop=0;list.focus({preventScroll:true})
    }
  }
  const filters=$('#fm-filters')
  filters.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.shiftKey||e.deltaX||filters.scrollWidth<=filters.clientWidth)return
    e.preventDefault();filters.scrollLeft+=e.deltaY
  },{passive:false})
  const area=$('#vela-files'),list=$('#vf-list')
  list.onclick=e=>{
    if(e.target.closest('[data-act=vfMore],.btn'))return
    const row=e.target.closest('.vf-row')
    if(!row){selectAll(false);return}
    e.stopPropagation()
    const name=row.dataset.name
    const multi=e.ctrlKey||e.metaKey||!!e.target.closest('.fm-check')
    if(!multi&&!e.shiftKey&&e.detail>1)return
    if(!multi&&!e.shiftKey&&chosen.size===1&&chosen.has(name)&&matchMedia('(pointer:coarse)').matches){act('vfEnter');return}
    selectName(name,multi,e.shiftKey)
    if(!e.detail&&e.target.closest('[data-act=vfOpen]'))act('vfEnter')
  }
  list.ondblclick=e=>{
    if(e.target.closest('.fm-check,.btn')||e.ctrlKey||e.metaKey||e.shiftKey)return
    const row=e.target.closest('.vf-row')
    if(row&&!matchMedia('(pointer:coarse)').matches)act('vfOpen',join(state.cwd,row.dataset.name))
  }
  list.oncontextmenu=e=>{
    e.preventDefault()
    const row=e.target.closest('.vf-row')
    if(row&&!chosen.has(row.dataset.name))selectName(row.dataset.name)
    if(!row)selectAll(false)
    fileMenu(null,e)
  }
  attachInternalDrag(area,list)
  function uploadRoot(e){
    if(e.target.closest('.fm-tree,.ft-grip'))return null
    if(e.target.closest('#fm-pair'))return pair.target
    return state.cwd
  }
  area.addEventListener('dragover',e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    const dest=uploadRoot(e)
    $('.vf-drop span',area).textContent=dest?'上传到 '+dest:'正在读取目标目录'
    e.preventDefault();e.stopPropagation();area.classList.add('vf-hover')
  },true)
  area.ondragleave=e=>{if(!area.contains(e.relatedTarget))area.classList.remove('vf-hover')}
  area.addEventListener('drop',e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault();e.stopPropagation();area.classList.remove('vf-hover')
    const dest=uploadRoot(e)
    if(dest)ingest(e.dataTransfer,dest)
  },true)
  showEditor();pair.mount();fileRows();showProgress()
  await refresh({reuse:navigating,guarded,navigating})
}
actions.browse=async(_,path)=>{
  if(!need())return
  if(hasView()&&path&&path!==state.cwd)return goPath(path)
  if(path)state.cwd=path
  await act('nav','files')
}
localAction('Back',()=>{if(back.length){forward.push(state.cwd);return goPath(back.pop(),false)}})
localAction('Forward',()=>{if(forward.length){back.push(state.cwd);return goPath(forward.pop(),false)}})
localAction('Pin',()=>{
  const p=state.cwd,remove=pins.includes(p)
  pins=remove?pins.filter(x=>x!==p):[p,...pins]
  toast(remove?'已取消收藏':'已加入本次连接的快速访问')
  $('.vf-path [data-act=vfPin]').outerHTML=pinButton(!remove)
  infoPane()
})
localAction('Jump',async()=>{
  const api=scoped()
  const raw=await promptVal('打开目录','服务器上的绝对路径',state.cwd,'打开')
  if(!raw)return
  const path=raw.replace(/\/+/g,'/').replace(/\/$/,'')||'/'
  if(!path.startsWith('/')||path.split('/').some(s=>s==='.'||s==='..')||/[\x00-\x1f]/.test(path))throw Error('请输入有效的绝对路径')
  const st=await api('stat',{path})
  if(!st.dir||st.link)throw Error('请选择真实目录')
  return goPath(path)
})
localAction('Dir',(_,path)=>goPath(path))
function visibilityButton(){
  return t('Hide',state.visHidden?'Eye':'EyeOff',state.visHidden?'隐藏列表中的点文件':'在列表中显示隐藏项').replace('<button','<button aria-pressed="'+state.visHidden+'"')
}
function setListVisibility(show){
  stopScan();state.visHidden=show
  $('.fm-tools [data-act=vfHide]').outerHTML=visibilityButton()
  pageNo=0;pair.visibilityChanged()
}
localAction('Hide',()=>{
  setListVisibility(!state.visHidden)
  fileRows()
})
localAction('ClearSearch',()=>{
  const q=$('#vf-query')
  q.value='';q.oninput();q.focus()
})
localAction('ResetQuery',()=>{lens='all';const q=$('#vf-query');q.value='';q.oninput()})
localAction('Page',(_,offset)=>{pageNo+=Number(offset);fileRows();$('#vf-list').scrollTop=0})
localAction('Sort',(_,key)=>{pageNo=0;direction=key===sort?-direction:key==='mtime'||key==='size'?-1:1;sort=key;fileRows();$('#vf-list').scrollTop=0})
localAction('Display',(_,v)=>{layout=v;setLayout();fileRows()})
localAction('Copy',(_,path)=>copy(path))
localAction('Tree',(_,path)=>{if(hasView())treePane?.toggle(path)})
async function revealTreeRow(row){
  const location=row.dir?row.path:up(row.path),turn=state.epoch
  if(!state.visHidden&&!row.dir&&row.f.name.startsWith('.'))setListVisibility(true)
  if(location!==state.cwd)await goPath(location,true,true)
  else{
    const reset=!!filter||lens!=='all'||pageNo!==0
    filter='';lens='all';pageNo=0;chosen.clear()
    $('#vf-query').value=''
    if(!listing)await refresh({reuse:true,guarded:true,navigating:true})
    else if(reset||!row.dir&&!visible.some(f=>f.name===row.f.name))fileRows()
    else if(row.dir)paintSelection()
  }
  if(!hasView()||turn!==state.epoch||location!==state.cwd||!listing)return
  if(row.dir){$('#vf-list').scrollTop=0;return}
  const i=visible.findIndex(f=>f.name===row.f.name)
  if(i<0)throw Error('当前目录中找不到该项目，请刷新文件树')
  const page=Math.floor(i/perPage)
  if(page!==pageNo){pageNo=page;fileRows()}
  selectName(row.f.name)
  $$('#vf-list .vf-row').find(el=>el.dataset.name===row.f.name)?.scrollIntoView({block:'nearest'})
  $('#vf-list').focus({preventScroll:true})
}
function storeTreeRow(row){
  if(row.f.link||row.path==='/')throw Error('无法复制符号链接或根目录')
  clip(false,[{...row.f,path:row.path}])
  toast('已复制到 Vela，可在目标目录按 Ctrl + V 粘贴')
}
localAction('Refresh',b=>busy(b,()=>Promise.all([refresh(),pair.refresh()])))
localAction('New',()=>makeEntry(false))
localAction('Mkdir',()=>makeEntry(true))
localAction('Enter',()=>{const f=selected()[0];if(f)return openFile(absolute(f))})
localAction('Deselect',()=>selectAll(false))
localAction('Unclip',()=>{clipboard=null;paintSelection()})
localAction('Clip',()=>clip(false))
localAction('Cut',()=>clip(true))
localAction('Paste',async(_,path)=>{
  if(!clipped()||pasting)return
  const clip=clipboard
  pasting=true
  try{await tasks.paste(clip,path||state.cwd)}
  finally{
    pasting=false
    clip.paths=new Set(clip.entries.map(f=>f.path))
    if(hasView())paintSelection()
  }
})
localAction('Get',()=>{
  const files=selected()
  if(files.some(f=>f.link))throw Error('请先取消选择符号链接')
  return tasks.download(files.map(absolute),files.some(f=>f.dir))
})
function selectName(name,multi=false,range=false){
  if(!multi)chosen.clear()
  const i=visible.findIndex(f=>f.name===anchor),j=visible.findIndex(f=>f.name===name)
  if(range&&i>=0&&j>=0){
    for(const f of visible.slice(Math.min(i,j),Math.max(i,j)+1))chosen.add(f.name)
  }else{
    if(multi&&chosen.has(name))chosen.delete(name)
    else chosen.add(name)
    anchor=name
  }
  focusName=name
  paintSelection()
}
function selectAll(on){
  chosen.clear()
  if(on)for(const f of visible)chosen.add(f.name)
  anchor=''
  paintSelection()
}
function clip(cut,entries=selected().map(f=>({...f,path:absolute(f)}))){
  if(!entries.length)return
  if(entries.some(f=>f.link))throw Error('请先取消选择符号链接')
  if(cut)for(const f of entries)canChange(f.path)
  clipboard={cut,entries,epoch,paths:new Set(entries.map(f=>f.path))}
  chosen.clear();paintSelection()
}
function canChange(p){
  protect(p)
  if(descendant(state.root,p))throw Error('不能移动或删除当前项目目录及其上级目录')
  if(conflicting(p))throw Error('文件正在传输，请稍后再试')
}
function dismissMenu(){
  context?.remove()
  context=null
}
document.addEventListener('pointerdown',e=>{if(!context?.contains(e.target))dismissMenu()},true)
window.addEventListener('resize',dismissMenu)
document.addEventListener('scroll',e=>{
  if(!context||context.contains(e.target))return
  // Selection can queue a scroll event before the context menu opens.
  // It should only dismiss this menu if the list actually moved since then.
  if(e.target.id==='vf-list'&&e.target.scrollTop===context.listTop&&e.target.scrollLeft===context.listLeft)return
  dismissMenu()
},true)
function menu(b,items,e){
  dismissMenu()
  const m=document.createElement('div')
  context=m
  m.className='fm-pop vf-menu';m.setAttribute('role','menu')
  m.innerHTML=items.map(item=>{
    if(!item)return ''
    if(item==='-')return '<hr>'
    const [action,symbol,label,key='',value='']=item
    return `<button class="btn ghost ${action==='vfDelete'?'vf-danger':''}" data-act="${action}" data-val="${esc(value)}" role="menuitem">${ic(symbol,16)}${label}<kbd>${key}</kbd></button>`
  }).join('')
  const rect=b?.getBoundingClientRect(),x=rect?rect.right: e.clientX,y=rect?rect.bottom+4:e.clientY
  document.body.append(m)
  m.style.left=Math.max(7,Math.min(innerWidth-m.offsetWidth-7,rect?x-m.offsetWidth:x))+'px'
  m.style.top=Math.max(7,Math.min(innerHeight-m.offsetHeight-7,y))+'px'
  const list=$('#vf-list')
  m.listTop=list?.scrollTop
  m.listLeft=list?.scrollLeft
  m.onclick=ev=>{
    const button=ev.target.closest('button')
    if(!button)return
    ev.stopPropagation()
    dismissMenu()
    act(button.dataset.act,button.dataset.val,button)
  }
  m.onkeydown=ev=>{
    if(ev.key==='Escape'){
      ev.stopPropagation();ev.preventDefault();dismissMenu()
      if(b?.isConnected)b.focus({preventScroll:true})
      else list?.focus({preventScroll:true})
      return
    }
    if(['ArrowUp','ArrowDown','Home','End'].includes(ev.key)){
      ev.preventDefault();ev.stopPropagation()
      const buttons=$$('button',m),ix=buttons.indexOf(document.activeElement)
      const next=ev.key==='Home'?0:ev.key==='End'?buttons.length-1:(ix+(ev.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length
      buttons[next]?.focus()
    }
    if(ev.key==='Tab')dismissMenu()
  }
  if(!e)$('button',m)?.focus({preventScroll:true})
}
const createItems=[['vfNew','FilePlus2','新建文件'],['vfMkdir','FolderPlus','新建文件夹','Ctrl ⇧ N']]
const uploadItems=[['upload','Upload','上传文件'],['vfUploadDir','FolderUp','上传文件夹']]
localAction('Create',b=>menu(b,createItems))
localAction('UploadMenu',b=>menu(b,uploadItems))
localAction('Order',b=>{
  const fields=[['name','名称','Text'],['size','大小','HardDrive'],['kind','类型','Files'],['mtime','修改时间','Clock3']]
  menu(b,[...fields.map(([k,v,icon])=>['vfOrderBy',icon,v,'',k]),'-',
    ['vfDirection','ArrowUp','升序','','asc'],['vfDirection','ArrowDown','降序','','desc']])
  for(const item of $$('button',context)){
    const on=item.dataset.val===(item.dataset.act==='vfOrderBy'?sort:direction===1?'asc':'desc')
    item.setAttribute('role','menuitemradio')
    item.setAttribute('aria-checked',String(on))
    if(on)item.insertAdjacentHTML('beforeend',ic('Check',15))
  }
})
localAction('OrderBy',(_,key)=>{
  if(key!==sort)act('vfSort',key)
})
localAction('Direction',(_,key)=>{
  direction=key==='asc'?1:-1;pageNo=0
  fileRows();$('#vf-list').scrollTop=0
})
function fileMenu(button,event){
  const files=selected(),f=files[0],one=files.length===1
  const paste=clipped()&&['vfPaste','ClipboardPaste','粘贴到当前目录','Ctrl V']
  if(!f)return menu(button,[...createItems,'-',...uploadItems,paste,'-',['vfTree','FolderTree','查看文件树','Alt T'],['vfRefresh','RefreshCw','刷新目录']],event)
  const path=absolute(f)
  menu(button,[
    one&&['vfEnter',f.dir?'FolderOpen':'File','打开','Enter'],
    one&&['vfPeek','Eye','快速查看','空格'],
    one&&f.dir&&!f.link&&['vfTree','FolderTree','查看文件树','',path],
    one&&f.dir&&!f.link&&['vfPair','Columns2','在目标栏打开','',path],
    one&&f.dir&&['setRoot','FolderCode','设为项目','',path],
    !files.some(x=>x.link)&&[one&&!f.dir?'download':'vfGet','Download',one&&!f.dir?'下载文件':'下载 ZIP','',path],'-',
    ['vfClip','Copy','复制','Ctrl C'],['vfCut','Scissors','剪切','Ctrl X'],
    one&&f.dir&&!f.link&&clipped()?['vfPaste','ClipboardPaste','粘贴到此文件夹','',path]:paste,
    ['vfPaths','Clipboard','复制绝对路径','Ctrl ⇧ C'],'-',
    ['vfRename','Pencil',one?'重命名':'批量重命名','F2'],['vfDelete','Trash2',one&&f.dir?'删除文件夹':'删除','Del']
  ],event)
}
localAction('Paths',()=>copy(selected().map(absolute).join('\n')))
localAction('More',(b,path)=>{
  if(!chosen.has(base(path)))selectName(base(path))
  fileMenu(b)
})
localAction('Rename',()=>{
  const files=selected()
  if(files.length===1)return renameOne(scoped(),files[0],absolute(files[0]))
  if(files.length>1)return renameMany({files:visible.filter(f=>chosen.has(f.name)),dir:state.cwd,canChange,mutated,refresh})
})
localAction('Delete',()=>{
  const files=selected(),dir=state.cwd
  function removed(paths){
    const gone=new Set(paths),prefix=dir==='/'?'/':dir+'/'
    const keep=p=>!p.startsWith(prefix)||!gone.has(prefix+p.slice(prefix.length).split('/')[0])
    if(clipboard){
      clipboard.entries=clipboard.entries.filter(f=>keep(f.path))
      clipboard.paths=new Set(clipboard.entries.map(f=>f.path))
    }
    back=back.filter(keep);forward=forward.filter(keep)
    for(const path of paths)mutated(path)
  }
  return deleteSelection({files,dir,canChange,removed,refresh:async partial=>{
    await refresh()
    if(partial&&listing?.path===dir&&!listing.truncated){
      const kept=new Set(listing.entries.map(f=>f.name))
      removed(files.filter(f=>!kept.has(f.name)).map(f=>join(dir,f.name)))
    }
    if(pair.enabled)await pair.refresh()
  }})
})

async function makeEntry(dir) {
  const pwd=state.cwd,api=scoped()
  const name=await promptVal(dir?'新建目录':'新建文件',pwd,'','创建')
  if(!name)return
  if(!validName(name))throw Error('请输入单个文件或目录名称')
  const path=join(pwd,name)
  if(dir)await api('mkdir',{path})
  else await writeText(api,path,'',{replace:false})
  await refresh()
  if(!dir && !dirty())await openFile(path)
}

async function renameOne(api,f,path){
  canChange(path)
  const name=await promptVal('重命名','新名称',f.name,'重命名')
  if(!name||name===f.name)return
  if(!validName(name))throw Error('文件名不合法')
  const to=join(up(path),name)
  canChange(path)
  await api('move',{path,to,replace:false})
  mutated(path,to)
  await refresh()
  toast('已重命名')
}
localAction('Open',(_,path)=>openFile(path))
async function openFile(path) {
  const entry=listing?.entries.find(f=>f.name===base(path))
  if(entry?.dir&&!entry.link)return goPath(path)
  if(editor?.path===path)return editor.view.focus()
  if(!await discard())return
  const before=editor?.view.state.doc,stamp=++ticket,epoch=state.epoch,api=scoped()
  const image=imageName(path)
  // The inline block belongs to this open only, never the editor's save metadata.
  const {previewBlock:block,previewError,...meta}=await api('stat',{path,preview:image?'image':'text'})
  if(stamp!==ticket||state.epoch!==epoch||!hasView()||path!==join(state.cwd,base(path)))return
  if(!meta.exists)throw Error('文件已移走，请刷新目录')
  if(meta.dir&&!meta.link)return goPath(path)
  const record={path,meta}
  if(meta.link)record.reason='符号链接仅显示信息'
  else if(meta.mode && !meta.mode.startsWith('-'))record.reason='特殊文件不支持在线预览'
  else if(previewError)record.reason=previewError
  else if(image){
    try{record.photo=await readImage(api,path,null,{meta,block})}catch(err){record.reason=err.message}
  }
  else if(meta.size>2097152)record.reason='大于 2 MiB，请下载查看'
  else {
    try{record.text=await readText(api,path,2097152,{meta,block})}catch(err){record.reason=err.message}
  }
  if(stamp!==ticket||state.epoch!==epoch||!hasView()||path!==join(state.cwd,base(path)))return
  if(dirty()&&before!==editor.view.state.doc&&!await discard())return
  closeCurrent()
  if(record.reason||record.photo)preview=record
  else editor=record
  chosen.clear()
  showEditor()
  fileRows()
  $('.vf-row.vf-selected')?.scrollIntoView({block:'nearest'})
}

function relative(path) {
  const root=state.root==='/'?'/':state.root.replace(/\/$/,'')+'/'
  if(!path.startsWith(root))return ''
  return path.slice(root.length).replace(/^\.vela\/releases\/\d{8}-\d{6}-[a-f0-9]{10}\//,'')
}
// Keep the view, history and selection alive while the page palette changes.
const editorAppearance = new Compartment()
const appearance = () => EditorView.darkTheme.of(document.documentElement.dataset.theme==='dark')
window.addEventListener('vela-theme',()=>{
  const view=editor?.view
  if(view) view.dispatch({effects:editorAppearance.reconfigure(appearance())})
})
const highlighting=HighlightStyle.define([
  {tag:[tags.keyword,tags.modifier,tags.controlKeyword],color:'var(--syntax-keyword)'},
  {tag:[tags.variableName,tags.name],color:'var(--syntax-name)'},
  {tag:tags.function(tags.variableName),color:'var(--syntax-function)'},
  {tag:[tags.string,tags.regexp],color:'var(--syntax-string)'},
  {tag:[tags.number,tags.bool,tags.null],color:'var(--syntax-number)'},
  {tag:[tags.comment,tags.meta],color:'var(--syntax-comment)',fontStyle:'italic'},
  {tag:[tags.typeName,tags.className],color:'var(--syntax-type)'},
  {tag:[tags.propertyName,tags.attributeName],color:'var(--syntax-prop)'}
])
const lang=path=>({py:'Python',sh:'Shell',js:'JavaScript',json:'JSON',md:'Markdown',txt:'纯文本',yaml:'YAML',yml:'YAML',ts:'TypeScript',toml:'TOML',csv:'CSV'})[ext(path)]||'纯文本'
function updateIndicators() {
  if(!editor?.view||!$('#vf-code'))return
  const pos=editor.view.state.selection.main.head, ln=editor.view.state.doc.lineAt(pos)
  $('#vf-pos').textContent='行 '+ln.number+'   列 '+(pos-ln.from+1)
  $('#vf-save-state').textContent=editor.saving?'正在保存':editor.dirty?'未保存':'已同步'
  $('#vf-save-state').classList.toggle('vf-dirty',!!editor.dirty)
  const save=$('#vf-editor [data-act=vfSave]')
  save.disabled=!editor.dirty||editor.saving
}
function createEditor(parent,record) {
  const ending=record.text.includes('\r\n')&&!/(^|[^\r])\n/.test(record.text)?'\r\n':'\n'
  const kind=lang(record.path)
  const view=new EditorView({
    parent,
    state:EditorState.create({doc:record.text,extensions:[
      EditorState.lineSeparator.of(ending),EditorState.tabSize.of(4),editorAppearance.of(appearance()),
      EditorState.phrases.of({Find:'查找',Replace:'替换',next:'下一个',previous:'上一个',all:'全部',replace:'替换','replace all':'全部替换','match case':'区分大小写',regexp:'正则表达式','by word':'全词匹配','Go to line':'定位到行'}),
      lineNumbers(),foldGutter(),drawSelection(),highlightActiveLine(),highlightActiveLineGutter(),highlightSpecialChars(),history(),
      bracketMatching(),indentOnInput(),search({top:true}),highlightSelectionMatches(),syntaxHighlighting(highlighting),
      kind==='Python'?python():kind==='JSON'?json():[],
      EditorView.contentAttributes.of({'aria-label':'编辑 '+base(record.path),spellcheck:'false'}),
      keymap.of([{key:'Mod-s',run:()=>{saveEditor().catch(fail);return true}},...defaultKeymap,...historyKeymap,...searchKeymap,indentWithTab]),
      EditorView.updateListener.of(update=>{
        if(editor!==record)return
        if(update.docChanged)record.dirty=!update.state.doc.eq(record.saved)
        if(update.docChanged||update.selectionSet)updateIndicators()
      })
    ]})
  })
  record.view=view;record.saved=view.state.doc;record.dirty=false
}
function showEditor() {
  const panel=$('#vf-editor')
  if(!panel)return
  setLayout()
  if(!editor&&!preview){panel.replaceChildren();infoPane();return}
  const {path,meta}=editor||preview
  const name=base(path),run=editor&&['py','sh','js'].includes(ext(path))
  panel.innerHTML='<div class="vf-edhead row">'+fileArt({name},19)+'<strong title="'+esc(path)+'">'+fileName(name,{title:false})+'</strong><span class="vf-space"></span>'+
    (editor?t('Find','Search','查找和替换 · Ctrl+F')+'<button type="button" data-act="vfContext" title="加入模型上下文" aria-label="加入模型上下文" class="btn ghost sm">'+ic('Sparkles',15)+'<span>加入上下文</span></button>':'')+
    (preview?.photo?t('Zoom','Maximize2','放大预览'):'')+(!meta.link?t('Download','Download','下载服务器原件',path):'')+(run?t('Run','Play','配置并运行此文件'):'')+
    (editor?btn('vfSave','Save','保存','sm dark','保存 · Ctrl+S'):'')+t('Close','X','关闭文件')+'</div>'+
    (editor?'<div id="vf-code"></div><footer class="vf-edfoot"><span id="vf-save-state"></span><span class="vf-space"></span><span id="vf-pos"></span><span>UTF-8</span><span>'+lang(path)+'</span></footer>':
      preview.photo?'<button id="vf-photo" title="放大查看"></button><footer class="vf-edfoot"><span>'+preview.photo.width+' × '+preview.photo.height+'</span><span class="vf-space"></span><span>'+bytes(meta.size)+'</span><span>'+esc(ext(path).toUpperCase())+'</span></footer>':
      '<div class="vf-welcome">'+fileArt({...meta,name},72)+'<h3>'+esc(name)+'</h3><p>'+esc(preview.reason)+'</p><p>'+esc(statusInfo(meta))+'</p>'+(!meta.link?btn('download','Download','下载','sm','',path):'')+'</div>')
  if(preview?.photo)mountPhoto($('#vf-photo'),preview.photo,path)
  if(editor){
    if(editor.view){$('#vf-code').append(editor.view.dom);editor.view.requestMeasure()}
    else createEditor($('#vf-code'),editor)
    updateIndicators()
  }
}
async function saveEditor() {
  const record=editor
  if(!record?.dirty||record.saving)return
  if(conflicting(record.path))throw Error('此文件正在传输，请稍后再保存')
  const {view,path,meta}=record,api=scoped(), saved=view.state.doc,text=view.state.sliceDoc()
  record.saving=true;updateIndicators()
  try {
    const check=await api('stat',{path})
    if(!check.exists||check.link||check.dir||check.mtime!==meta.mtime||check.size!==meta.size||await readText(api,path)!==record.text)
      throw Error('服务器上的文件已更改。请先复制本地修改，再重新打开文件。')
    await writeText(api,path,text,{expectedMtime:meta.mtime})
    record.text=text;record.saved=saved;record.dirty=!saved.eq(view.state.doc)
    record.meta=await api('stat',{path})
    const idx=state.contexts.findIndex(f=>f.path===relative(path))
    if(idx!==-1)state.contexts.splice(idx,1)
    toast(idx!==-1?'已保存。请将新版本重新加入上下文。':'已保存到服务器')
    await refresh()
  } finally {record.saving=false;updateIndicators()}
}
localAction('Close',async()=>{if(await discard()){ticket++;closeCurrent();showEditor();fileRows()}})
localAction('Save',saveEditor)
document.addEventListener('keydown',event=>{
  if(event.ctrlKey&&event.key.toLowerCase()==='s'&&!event.defaultPrevented&&hasView()&&editor&&!$('.veil')&&!event.target.closest('#tty')){
    event.preventDefault()
    saveEditor().catch(fail)
  }
})
localAction('Find',()=>{if(editor)openSearchPanel(editor.view)})
localAction('Run',async()=>{
  if(!editor)return
  if(dirty()){
    if(!await decide('保存后运行？','将当前修改保存到服务器，再检查启动命令。','保存并继续'))return
    await saveEditor()
  }
  if(!editor||dirty()||editor.saving)return
  const path=editor.path, tool={py:'python3 -u',sh:'bash',js:'node'}[ext(path)]
  const releases=join(state.root,'.vela/releases/')
  const release=path.startsWith(releases)?path.slice(releases.length).split('/')[0]:''
  const cwd=/^\d{8}-\d{6}-[a-f0-9]{10}$/.test(release)?releases+release:state.root
  const command=(up(path)===cwd?'':'cd -- '+quote(up(path))+' && ')+tool+' '+quote('./'+base(path))
  if(tool)await act('run',{cmd:command,label:base(path),cwd})
})
localAction('Context',()=>{
  if(!editor)return
  const path=relative(editor.path)
  if(!path)throw Error('只可添加当前项目内的代码')
  const text=editor.view.state.sliceDoc()
  if(!safe(path)||/(^|\/)(?:private|secrets?|credentials?|\.env|\.ssh|tokens?|passwd|password|auth)(?:[.\/]|$)/i.test(path)||/-----BEGIN [A-Z0-9 -]*PRIVATE KEY-----/i.test(text))
    return toast('已跳过敏感文件或内部目录','error')
  const others=state.contexts.filter(x=>x.path!==path)
  if(text.length>40000 || others.reduce((n,f)=>n+f.text.length,0)+text.length>80000)throw Error('单文件最多 4 万字符，全部上下文最多 8 万字符')
  state.contexts=[...others,{path,text}]
  toast('已加入模型上下文 · '+base(path)+(dirty()?'（含未保存的更改）':''))
})

function chooseUpload(folder){
  if(!need())return
  const pwd=state.cwd||state.root,n=state.epoch,chooser=document.createElement('input')
  chooser.type='file';chooser.multiple=true
  if(folder){
    if(!('webkitdirectory' in chooser))throw Error('当前浏览器不支持选择目录，请拖入文件夹。')
    chooser.webkitdirectory=true
  }
  chooser.onchange=async()=>{
    try{await tasks.uploads(fromInput(chooser.files),pwd,n)}
    catch(e){fail(e)}
  }
  chooser.click()
}
actions.upload=()=>chooseUpload(false)
localAction('UploadDir',()=>chooseUpload(true))
actions.download=(_,path)=>tasks.download([path])
localAction('Download',actions.download)
function ingest(data,path){
  const n=state.epoch
  fromDrop(data).then(entries=>tasks.uploads(entries,path,n)).then(()=>{
    if(n===state.epoch&&pair.target===path)void pair.refresh()
  }).catch(fail)
}
const shortcuts=[['显示或收起文件树','Alt + T'],['快速查看 / 切换文件','空格 / ← →'],['双栏整理','F6'],['多选后批量重命名','F2'],['筛选多种扩展名','*.mat *.csv'],['复制 / 剪切 / 粘贴','Ctrl + C / X / V'],['复制绝对路径','Ctrl + Shift + C'],['连续选择 / 逐项选择','Shift / Ctrl + 单击'],['全选筛选结果','Ctrl + A'],['打开选中项','Enter / 双击'],['重命名 / 删除','F2 / Delete'],['上一级 / 前进 / 后退','Backspace / Alt + → / ←'],['新建文件夹','Ctrl + Shift + N'],['搜索当前目录','Ctrl + F'],['清空选择或文件剪贴板','Esc']]
localAction('Keys',()=>modal('文件快捷键','<div class="fm-keys">'+shortcuts.map(([key,val])=>'<div><span>'+key+'</span><kbd>'+val+'</kbd></div>').join('')+'</div>','','small'))
function localKeys(e){
  return hasView()&&!e.defaultPrevented&&!e.isComposing&&!$('.veil')&&!e.target.closest('input,textarea,select,#tty,[contenteditable],.cm-editor,.fm-tree,.ft-grip')
}
document.addEventListener('paste',e=>{
  if(!localKeys(e)||!e.clipboardData?.files.length)return
  e.preventDefault()
  ingest(e.clipboardData,state.cwd)
})
document.addEventListener('keydown',e=>{
  if(!localKeys(e))return
  const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey
  if(context){if(key==='escape'){e.preventDefault();dismissMenu()}return}
  if(!mod&&key==='enter'&&e.target.closest('button,[role=menu]'))return
  if(!mod&&key==='f6'){e.preventDefault();if(!e.repeat)act('vfPair');return}
  if(e.target.closest('#fm-pair'))return
  if(!mod&&key===' '&&chosen.size&&(!e.target.closest('button')||e.target.closest('[data-act=vfOpen]'))){
    e.preventDefault();if(!e.repeat)act('vfPeek');return
  }
  const grid=$('#vela-files').classList.contains('fm-grid')
  if(!mod&&!e.altKey&&(['arrowup','arrowdown'].includes(key)||grid&&['arrowleft','arrowright'].includes(key))&&visible.length){
    e.preventDefault()
    const ix=visible.findIndex(f=>f.name===focusName)
    const columns=grid?getComputedStyle($('#vf-list')).gridTemplateColumns.split(' ').length:1
    const delta=({arrowup:-columns,arrowdown:columns,arrowright:1,arrowleft:-1})[key]
    const next=visible[Math.max(0,Math.min(visible.length-1,ix<0?0:ix+delta))]
    const nextPage=Math.floor(visible.indexOf(next)/perPage)
    if(nextPage!==pageNo){pageNo=nextPage;fileRows()}
    selectName(next.name,false,e.shiftKey)
    const row=$$('.vf-row').find(el=>el.dataset.name===next.name)
    row?.scrollIntoView({block:'nearest'});$('#vf-list').focus({preventScroll:true})
    return
  }
  let action
  if(mod){
    if(key==='a'){e.preventDefault();selectAll(true);return}
    if(key==='f'){e.preventDefault();$('#vf-query').focus();$('#vf-query').select();return}
    if(key==='v'&&clipped())action='Paste'
    if(key==='c'&&chosen.size&&!String(window.getSelection()))action=e.shiftKey?'Paths':'Clip'
    if(key==='x'&&chosen.size)action='Cut'
    if(key==='l')action='Jump'
    if(key==='r')action='Refresh'
    if(key==='n'&&e.shiftKey)action='Mkdir'
  }else if(e.altKey){
    action=({arrowleft:'Back',arrowright:'Forward',t:'Tree'})[key]
  }else{
    if(key==='backspace'){e.preventDefault();act('vfDir',up(state.cwd));return}
    if(key==='escape')action=chosen.size?'Deselect':'Unclip'
    if(chosen.size)action=({enter:'Enter',f2:'Rename',delete:'Delete'})[key]||action
  }
  if(action){e.preventDefault();if(!e.repeat)act('vf'+action)}
})

// URLs only reference raster bytes validated by readImage(). No iframe or external URL is used.
function raster(container,photo,path){
  const img=document.createElement('img'),url=URL.createObjectURL(photo.blob)
  img.alt=base(path);img.decoding='async';img.draggable=false
  img.onload=()=>URL.revokeObjectURL(url)
  img.onerror=()=>{
    URL.revokeObjectURL(url)
    if(img.parentNode===container)container.textContent='图片解码失败，可下载原件后检查。'
  }
  container.replaceChildren(img)
  img.src=url
  return img
}
export function mountPhoto(container,photo,path){
  raster(container,photo,path)
  container.onclick=()=>zoomPhoto(photo,path)
}
function zoomPhoto(photo,path){
  const d=modal('<span class="clip">'+esc(base(path))+'</span>',
    '<div class="vf-stage"></div>',
    '<span class="tiny muted grow">'+photo.width+' × '+photo.height+'　'+bytes(photo.blob.size)+'</span>'+
    t('ZoomOut','ZoomOut','缩小')+'<button class="btn ghost sm vf-scale" title="在原始尺寸与适应窗口之间切换"></button>'+t('ZoomIn','ZoomIn','放大')+
    btn('download','Download','下载原图','sm','',path),'xwide vf-light')
  const holder=$('.vf-stage',d),img=raster(holder,photo,path),out=$('[data-act=vfZoomOut]',d),inside=$('[data-act=vfZoomIn]',d)
  const size=$('.vf-scale',d)
  let zoom=0
  const fit=()=>Math.min(1,holder.clientWidth/photo.width,holder.clientHeight/photo.height)
  function set(next) {
    zoom=next>0?Math.min(4,Math.max(fit(),next)):0
    const ratio=zoom||fit()
    img.style.width=zoom?Math.round(photo.width*ratio)+'px':'auto'
    img.style.maxWidth=img.style.maxHeight=zoom?'none':'100%'
    size.textContent=Math.round(ratio*100)+'%'
    inside.disabled=ratio>=4
    out.disabled=ratio<=fit()
  }
  out.onclick=()=>set((zoom||fit())/1.4)
  inside.onclick=()=>set((zoom||fit())*1.4)
  size.onclick=img.onclick=()=>set(zoom?0:1)
  set(0)
  const watch=new ResizeObserver(()=>set(zoom))
  watch.observe(holder);d.onClose=()=>watch.disconnect()
}
localAction('Zoom',()=>{if(preview?.photo)zoomPhoto(preview.photo,preview.path)})
