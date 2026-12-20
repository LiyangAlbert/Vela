import {documentArt} from './document-art.js'
import './files.css'
import {$,$$,act,actions,base,btn,busy,bytes,close,copy,decide,esc,fail,ic,join,modal,need,promptVal,quote,scoped,state,time,toast,up,validName} from './ui.js'
import {download,readText,upload,writeText,readImage,imageName} from './transfer.js'
import {Compartment,EditorState} from '@codemirror/state'
import {EditorView,keymap,lineNumbers,highlightActiveLineGutter,highlightActiveLine,drawSelection,highlightSpecialChars} from '@codemirror/view'
import {python} from '@codemirror/lang-python'
import {json} from '@codemirror/lang-json'
import {bracketMatching,foldGutter,indentOnInput,syntaxHighlighting,HighlightStyle} from '@codemirror/language'
import {tags} from '@lezer/highlight'
import {history,defaultKeymap,historyKeymap,indentWithTab} from '@codemirror/commands'
import {search,searchKeymap,openSearchPanel,highlightSelectionMatches} from '@codemirror/search'
import {safe} from './capsule.js'

let editor, preview, seq = 0, ticket = 0, listing, filter='', sort='name', pageNo=0
const hasView = () => state.page==='files' && state.online && $('#vela-files')
const localAction = (k,fn) => {actions['vf'+k] = fn}
const pathButton = (path,name) => '<button title="'+esc(path)+'" data-act="vfDir" data-val="'+esc(path)+'">'+esc(name)+'</button>'
const line = f => f.link?'链接':f.dir?'目录':bytes(f.size)
const t = (id,icon,title,value='') => btn('vf'+id,icon,'','ghost sm',title,value)
const ext = p => base(p).split('.').pop().toLowerCase()
const icons = p => {
  if (p.link) return ['ArrowUpRight','link']
  if (p.dir) return ['Folder','folder']
  if (imageName(p.name)) return ['Image','photo']
  switch(ext(p.name)) {
    case 'py': case 'rs': case 'go': case 'ts': case 'js': case 'cpp': case 'c': case 'sh': return ['FileCode2','code']
    case 'json': case 'toml': case 'yaml': case 'yml': return ['Braces','json']
    case 'zip': case 'tar': case 'gz': case '7z': return ['FileArchive','zip']
    case 'mat': case 'csv': case 'parquet': case 'npy': case 'pt': case 'ckpt': return ['Database','data']
    default:return ['FileText','text']
  }
}
function icon(f,size=16) {
  const [name,kind]=icons(f)
  return '<i class="vf-glyph vf-'+kind+'">'+ic(name,size)+'</i>'
}
function statusInfo(f) {
  return [line(f),f.mode,f.mtime?time(f.mtime*1000):''].filter(Boolean).join('   ·   ')
}

export function dirty(){return !!editor?.dirty}
export function resetEditor(){
  ticket++;seq++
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
function fileRows(){
  const list=$('#vf-list')
  if(!list||!hasView()||!listing)return
  const needle=filter.trim().toLowerCase()
  const shown=listing.entries.filter(f=>(state.visHidden||!f.name.startsWith('.')) && f.name.toLowerCase().includes(needle))
  const compare = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
  shown.sort((a,b)=>Number(b.dir)-Number(a.dir)||(sort==='mtime'? b.mtime-a.mtime : 0)||compare.compare(a.name,b.name))
  $('#vf-count').textContent = shown.length+' 项'+(listing.truncated?' · 列表已截断':'')
  const selected=editor?.path||preview?.path
  const limit=160, pages=Math.ceil(shown.length/limit)
  pageNo=Math.max(0,Math.min(pages-1,pageNo))
  const pager=$('#vf-pager')
  pager.hidden=pages<2
  pager.innerHTML=pages<2?'':(pageNo?t('Page','ChevronLeft','上一页','-1'):'')+'<span>'+(pageNo+1)+' / '+pages+'</span>'+(pageNo+1<pages?t('Page','ChevronRight','下一页','1'):'')
  list.innerHTML=shown.length ? shown.slice(pageNo*limit,(pageNo+1)*limit).map(f=>{
    const p=join(listing.path,f.name)
    return '<div class="vf-row'+(p===selected?' vf-selected':'')+'"><button data-act="vfOpen" data-val="'+esc(p)+'" title="'+esc(f.name+' · '+statusInfo(f))+'">'+icon(f)+'<b dir="auto">'+esc(f.name)+'</b><small>'+esc(sort==='mtime'&&f.mtime?time(f.mtime*1000):f.dir?'':line(f))+'</small></button>'+t('More','MoreHorizontal','更多操作',p)+'</div>'
  }).join('') : '<div class="vf-none">'+esc(needle?'找不到匹配的文件':listing.entries.length?'只有隐藏文件':'目录为空')+'</div>'
}
async function refresh() {
  if (!hasView()) return
  const turn=++seq, epoch=state.epoch, path=state.cwd
  try {
    const data=await scoped()('list',{path})
    if (turn!==seq||epoch!==state.epoch||!hasView()||path!==state.cwd)return
    listing={path,entries:data.entries||[],truncated:data.truncated}
    fileRows()
  } catch (e) {
    if (turn!==seq||epoch!==state.epoch||!hasView())return
    $('#vf-list').innerHTML='<div class="vf-none">'+esc(e.message)+'<br>'+btn('vfRefresh','RefreshCw','重试','sm')+'</div>'
  }
}
export async function renderFiles() {
  if(!need())return
  if(state.sftp===false){
    $('#view').innerHTML='<div class="empty"><h3>服务器未启用 SFTP</h3><p>文件浏览和上传需要 SFTP。你仍然可以使用 SSH 终端。</p>'+btn('terminal','SquareTerminal','打开终端','sm')+'</div>'
    return
  }
  state.cwd=state.cwd||state.root||'/'
  const path=state.cwd
  if(listing?.path!==path){listing=null;filter='';pageNo=0}
  const goingUp=path!=='/'?t('Dir','ArrowUp','上一级',up(path)):''
  const project=path===state.root?'<span class="vf-root">'+ic('Check',14)+' 项目目录</span>':btn('setRoot','FolderCode','设为项目','sm ghost','将当前位置设为项目目录',path)
  $('#view').innerHTML='<div id="vela-files" data-file-drop="true"><div class="vf-path row">'+goingUp+t('Jump','FolderOpen','输入目录路径')+'<nav>'+pathBar(path)+'</nav>'+t('Copy','Copy','复制绝对路径',path)+'<span class="vf-space"></span>'+project+btn('upload','Upload','上传','sm')+'</div>'+
    '<div class="vf-work"><section class="vf-side"><div class="vf-search row">'+ic('Search',15)+'<input id="vf-query" aria-label="筛选当前目录" placeholder="筛选当前目录" spellcheck="false" value="'+esc(filter)+'">'+t('Hide',state.visHidden?'Eye':'EyeOff',state.visHidden?'隐藏点文件':'显示点文件')+'</div>'+
    '<div class="vf-tools row">'+btn('vfSort','ArrowDownUp',sort==='name'?'名称':'修改时间','sm ghost')+'<span class="vf-space"></span>'+t('New','FilePlus2','新建文件')+t('Mkdir','FolderPlus','新建目录')+t('Refresh','RefreshCw','刷新')+'</div>'+
    '<div id="vf-pager" hidden></div><div id="vf-list"><div class="vf-none">读取中…</div></div><footer id="vf-foot"><span id="vf-count"></span><span class="vf-space"></span><span id="vf-progress"></span></footer></section>'+
    '<section id="vf-editor"></section></div><div class="vf-drop">'+ic('CloudUpload',29)+'<span>上传文件到 '+esc(base(path))+'</span></div></div>'
  $('#vf-query').oninput=e=>{filter=e.target.value;pageNo=0;fileRows();$('#vf-list').scrollTop=0}
  const area=$('#vela-files')
  area.addEventListener('dragover',e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault();e.stopPropagation();area.classList.add('vf-hover')
  },true)
  area.ondragleave=e=>{if(!area.contains(e.relatedTarget))area.classList.remove('vf-hover')}
  area.addEventListener('drop',e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault();e.stopPropagation();area.classList.remove('vf-hover')
    if([...e.dataTransfer.items].some(f=>f.webkitGetAsEntry?.()?.isDirectory)) return toast('请选择文件，目录请先打包','error')
    uploadBatch([...e.dataTransfer.files],path,state.epoch).catch(fail)
  },true)
  showEditor();fileRows();showProgress()
  await refresh()
}
actions.browse = async (_,path)=>{
  if(!need())return
  if(path)state.cwd=path
  await act('nav','files')
}
localAction('Jump',async()=>{
  const api=scoped()
  const raw=await promptVal('打开目录','服务器上的绝对路径',state.cwd,'打开')
  if(!raw)return
  const path=raw.replace(/\/+/g,'/').replace(/\/$/,'')||'/'
  if(!path.startsWith('/')||path.split('/').some(s=>s==='.'||s==='..')||/[\x00-\x1f]/.test(path))throw Error('请输入有效的绝对路径')
  const st=await api('stat',{path})
  if(!st.dir||st.link)throw Error('请选择真实目录')
  state.cwd=path
  return renderFiles()
})
localAction('Dir',(_,path)=>{if(path!==state.cwd){state.cwd=path;return renderFiles()}})
localAction('Hide',()=>{state.visHidden=!state.visHidden;return renderFiles()})
localAction('Page',(_,offset)=>{pageNo+=Number(offset);fileRows();$('#vf-list').scrollTop=0})
localAction('Sort',b=>{pageNo=0;sort=sort==='name'?'mtime':'name';b.innerHTML=ic('ArrowDownUp',15)+(sort==='name'?'名称':'修改时间');fileRows()})
localAction('Copy',(_,path)=>copy(path))
localAction('Refresh',b=>busy(b,refresh))
localAction('New',()=>makeEntry(false))
localAction('Mkdir',()=>makeEntry(true))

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

localAction('More',(_,path)=>{
  const f=listing?.entries.find(x=>x.name===base(path))
  if(!f)return
  const api=scoped(),epoch=state.epoch
  const opts=(f.dir?btn('setRoot','FolderCode','设为项目','ghost','',path):!f.link?btn('download','Download','下载文件','ghost','',path):'')+
    btn('vfCopy','Copy','复制路径','ghost','',path)+btn('vfRename','Pencil','重命名','ghost','',path)+btn('vfDelete','Trash2',f.dir?'删除空目录':'删除','ghost vf-danger','',path)
  const d=modal(icon(f,18)+' '+esc(f.name),'<div class="vf-details">'+esc(statusInfo(f))+'</div><div class="vf-menu">'+opts+'</div>','','small')
  for(const b of $$('.vf-menu button',d)) b.onclick=e=>{
    e.stopPropagation();close(d)
    if(epoch!==state.epoch||!hasView())return
    if(b.dataset.act==='vfRename'||b.dataset.act==='vfDelete')mutate(api,f,path,b.dataset.act==='vfDelete').catch(fail)
    else act(b.dataset.act,path)
  }
})
async function mutate(api,f,path,remove) {
  const active = editor?.path||preview?.path
  const affected=active===path||active?.startsWith(path+'/')
  if(affected&&(dirty()||editor?.saving))throw Error('请先保存或关闭当前文件')
  let to
  if(remove){
    if(!await decide('确认删除'+(f.link?'链接':f.dir?'空目录':'文件')+'？',path+'\n删除后无法在 Vela 中恢复。','删除',true))return
    await api('remove',{path})
  } else {
    const name=await promptVal('重命名','新名称',f.name,'重命名')
    if(!name||name===f.name)return
    if(!validName(name))throw Error('文件名不合法')
    to=join(up(path),name)
    await api('move',{path,to,replace:false})
  }
  if(affected){
    if(!remove && editor)editor.path=to+editor.path.slice(path.length)
    else closeCurrent()
    showEditor()
  }
  const rel=relative(path)
  if(rel)state.contexts=state.contexts.filter(item=>item.path!==rel&&!item.path.startsWith(rel+'/'))
  await refresh()
  toast(remove?'已删除':'已重命名')
}
localAction('Open',(_,path)=>openFile(path))
async function openFile(path) {
  const entry=listing?.entries.find(f=>f.name===base(path))
  if(entry?.dir&&!entry.link){state.cwd=path;return renderFiles()}
  if(editor?.path===path)return editor.view.focus()
  if(!await discard())return
  const before=editor?.view.state.doc,stamp=++ticket,epoch=state.epoch,api=scoped()
  const meta=await api('stat',{path})
  if(!meta.exists)throw Error('文件已移走，请刷新目录')
  if(stamp!==ticket||!hasView())return
  if(meta.dir){state.cwd=path;return renderFiles()}
  const record={path,meta}
  if(meta.link)record.reason='符号链接仅显示信息'
  else if(meta.mode && !meta.mode.startsWith('-'))record.reason='特殊文件不支持在线预览'
  else if(imageName(path)){
    try{record.photo=await readImage(api,path)}catch(err){record.reason=err.message}
  }
  else if(meta.size>2097152)record.reason='大于 2 MiB，请下载查看'
  else {
    try{record.text=await readText(api,path)}catch(err){record.reason=err.message}
  }
  if(stamp!==ticket||state.epoch!==epoch||!hasView()||path!==join(state.cwd,base(path)))return
  if(dirty()&&before!==editor.view.state.doc&&!await discard())return
  closeCurrent()
  if(record.reason||record.photo)preview=record
  else editor=record
  showEditor()
  fileRows()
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
  if(!editor&&!preview){
    panel.innerHTML='<div class="vf-welcome">'+documentArt+'<h3>选择文件开始编辑</h3><p>从左侧打开文件，或将本地文件拖到这里。</p><div class="row">'+btn('vfNew','FilePlus2','新建文件','sm')+btn('upload','Upload','上传文件','sm')+'</div></div>'
    return
  }
  const {path,meta}=editor||preview
  const name=base(path),run=editor&&['py','sh','js'].includes(ext(path))
  panel.innerHTML='<div class="vf-edhead row">'+icon({name})+'<strong title="'+esc(path)+'">'+esc(name)+'</strong><span class="vf-space"></span>'+
    (editor?t('Find','Search','查找和替换 · Ctrl+F')+'<button type="button" data-act="vfContext" title="加入模型上下文" aria-label="加入模型上下文" class="btn ghost sm">'+ic('Sparkles',15)+'<span>加入上下文</span></button>':'')+
    (preview?.photo?t('Zoom','Maximize2','放大预览'):'')+(!meta.link?t('Download','Download','下载服务器原件',path):'')+(run?t('Run','Play','配置并运行此文件'):'')+
    (editor?btn('vfSave','Save','保存','sm dark','保存 · Ctrl+S'):'')+t('Close','X','关闭文件')+'</div>'+
    (editor?'<div id="vf-code"></div><footer class="vf-edfoot"><span id="vf-save-state"></span><span class="vf-space"></span><span id="vf-pos"></span><span>UTF-8</span><span>'+lang(path)+'</span></footer>':
      preview.photo?'<button id="vf-photo" title="放大查看"></button><footer class="vf-edfoot"><span>'+preview.photo.width+' × '+preview.photo.height+'</span><span class="vf-space"></span><span>'+bytes(meta.size)+'</span><span>'+esc(ext(path).toUpperCase())+'</span></footer>':
      '<div class="vf-welcome">'+icon(meta,43)+'<h3>'+esc(name)+'</h3><p>'+esc(preview.reason)+'</p><p>'+esc(statusInfo(meta))+'</p>'+(!meta.link?btn('download','Download','下载','sm','',path):'')+'</div>')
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

function showProgress(){
  const node=$('#vf-progress')
  if(!node)return
  const recent=state.transfers.find(t=>t.status==='running')
  node.innerHTML=recent?'<button data-act="transfers" title="'+esc(recent.label)+'">传输中 · '+(recent.total?Math.round(recent.done*100/recent.total)+'%':bytes(recent.done))+'</button>':''
}
async function track(label,total,fn){
  const item={label,total,done:0,status:'running',controller:new AbortController()}
  state.transfers.unshift(item)
  showProgress()
  try {
    await fn({signal:item.controller.signal,onProgress:(done,total)=>{item.done=done;item.total=total;showProgress()}})
    item.status='success'
    return true
  }catch(e){
    const cancelled=e.name==='AbortError'
    item.status='failed';item.error=cancelled?'已取消':e.message
    if(!cancelled)fail(e)
    return false
  }finally{showProgress()}
}
async function saveDownload(_,path){
  if(!need())return
  const api=scoped()
  if(await track('下载 '+base(path),0,opts=>download(api,path,opts)))toast('已完成下载 · '+base(path))
}
actions.download=saveDownload
localAction('Download',saveDownload)
async function uploadBatch(files,pwd,epoch){
  if(epoch!==state.epoch||!state.online||!files.length)return
  const api=scoped()
  let done=0
  for(const file of files){
    if(epoch!==state.epoch)return
    if(!validName(file.name)){toast('文件名不合法','error');continue}
    const path=join(pwd,file.name)
    if(editor?.path===path && (dirty()||editor.saving)){toast('请先保存或关闭 '+file.name,'error');continue}
    const existing=await api('stat',{path})
    if(existing.dir||existing.link){toast('不可覆盖目录或链接 · '+file.name,'error');continue}
    if(existing.exists&&!await decide('替换远端文件？',path+'\n'+bytes(existing.size)+' → '+bytes(file.size),'替换',true)) continue
    const ok=await track('上传 '+file.name,file.size,opts=>upload(api,path,file,{...opts,replace:existing.exists,expectedMtime:existing.mtime}))
    if(ok){
      done++
      if((editor?.path===path||preview?.path===path) && !dirty()){closeCurrent();showEditor()}
      const rel=relative(path)
      if(rel)state.contexts=state.contexts.filter(f=>f.path!==rel)
    }
  }
  if(done&&epoch===state.epoch){toast('已上传 '+done+' 个文件');if(pwd===state.cwd)await refresh()}
}
actions.upload=()=>{
  if(!need())return
  const pwd=state.cwd||state.root,epoch=state.epoch,chooser=document.createElement('input')
  chooser.type='file';chooser.multiple=true
  chooser.onchange=()=>uploadBatch(Array.from(chooser.files||[]),pwd,epoch).catch(fail)
  chooser.click()
}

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
