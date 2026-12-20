import {$,$$,ic,btn,act,actions,esc,toast,fail,top,busy,close,modal,decide,input,area,empty,pageTitle,scoped,need,copy,state as s,join,time,bytes,validName} from './ui.js'
import {listJobs,runJob,getLog,stopJob} from './flow.js'
import {imageLimit,imageName,readImage,readText} from './transfer.js'
import {mountPhoto} from './files.js'
import './runs.css'
import {cleanCommand,hasFence} from './command.js'
import './command.css'
import {selectedEnv,envLabel as shortEnvLabel} from './projects.js'
export const envLabel=env=>env?(env.kind==='conda'?'Conda':'venv')+' · '+env.path:'自动选择项目 .venv，无可用环境时使用服务器默认 Python'
export function envMatches(a,b){return a?.path===b?.path && a?.kind===b?.kind}

const labels={running:'运行中',success:'已完成',failed:'失败',stopped:'已停止',unknown:'状态未知'}
const status=j=>'<span class="status '+esc(j.status)+'">'+esc(labels[j.status]||labels.unknown)+'</span>'
const active=()=>s.jobs.find(j=>j.id===s.jobId)
export function jobRows(jobs,split=false){
 if(!jobs.length)return s.page==='home'?'<div class="startitem"><div class="tint">'+ic('History')+'</div><div class="grow"><h3>还没有运行记录</h3><p>可以先试跑一个仅需 Python 3 的示例。</p></div>'+btn('quick','Play','预览示例','sm')+'</div>':empty('History','没有运行记录','可提交一条命令，或导入完整的 ZIP 项目。',btn('run','Plus','新建任务','dark'))
 return jobs.map(j=>`<button data-act="viewJob" data-val="${esc(j.id)}" class="jobrow ${split&&j.id===s.jobId?'sel':''}"><div class="grow"><b class="clip">${esc(j.label)}</b><small class="clip">${time(j.started)}${split?'':'　'+esc(j.cmd.split('\n').at(-1).slice(0,95))}</small></div>${status(j)}${split?'':ic('ChevronRight',14)}</button>`).join('')
}
function stats(log){
 const series={}, re=/(?:^|[\s,{"'])([a-zA-Z][a-zA-Z0-9_./-]{0,18})["']?\s*[:=]\s*([-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?)/gi
 for(const m of log.matchAll(re)){
  if(!/^((?:train|test|val|valid)[_.\/-]?)?(?:loss|acc|accuracy|ap|map|auc|auroc|precision|recall|f1|lr|rmse|mae|r2|ece)$/i.test(m[1]))continue
  if(Number.isFinite(+m[2]))(series[m[1]]??=[]).push(+m[2])
 }
 return Object.entries(series).slice(0,6).map(([name,values])=>{
  const arr=values.slice(-100),min=Math.min(...arr),max=Math.max(...arr)
  let line=arr.map((v,i)=>(i*100/Math.max(1,arr.length-1)).toFixed(2)+','+(24-(v-min)*21/(max-min||1)).toFixed(1)).join(' ')
  return `<div><div class="hint">${esc(name)}</div><b>${+arr.at(-1).toPrecision(6)}</b>${arr.length>1?`<svg viewBox="0 0 100 28" preserveAspectRatio="none"><polyline stroke-width="1.7" stroke="currentColor" fill="none" vector-effect="non-scaling-stroke" points="${line}"/></svg>`:''}</div>`
 }).join('')
}
export function releasePath(source) {
 const cmd=typeof source==='string'?source:source?.cmd
 const prefix=join(s.root,'.vela/releases/')
 if(source?.cwd===s.root&&source.outputDir)return ''
 if(typeof source?.cwd==='string' && source.cwd.startsWith(prefix) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(source.cwd.slice(prefix.length)))return source.cwd
 const m=cmd?.match(/^export VELA_PROJECT_ROOT="\$PWD"\ncd -- '(\.vela\/releases\/[\da-z-]+)' \|\| exit 1\n/)
 return m?join(s.root,m[1]):''
}
function workingDir(j){return releasePath(j)||s.root}
function taskOutput(j){
 const dir=join(workingDir(j),'outputs/'+j.id)
 return /^\d{13}-[0-9a-f]{16}$/.test(j.id) && j.outputDir===dir?dir:''
}
async function checkFolder(api,path){
 const root=s.root.replace(/\/$/,'')
 if(!path.startsWith(root+'/'))throw Error('结果目录不在当前项目下')
 let folder=root
 for(const part of path.slice(root.length+1).split('/')){
  if(!validName(part))throw Error('目录无效')
  folder=join(folder,part)
  const meta=await api('stat',{path:folder})
  if(!meta.exists)return false
  if(meta.link||!meta.dir)throw Error('为保护文件安全，不能通过链接或特殊路径读取结果。')
 }
 return true
}

function metricsMarkup(value){
 if(!value||typeof value!=='object')throw Error('metrics.json 需要包含 JSON 对象或数组。')
 const lines=[],series=[],limit=48
 let omitted=false
 function walk(v,key,depth){
  if(lines.length>=limit){omitted=true;return}
  if(v===null||typeof v!=='object'){
   const display=v===null?'—':typeof v==='number'&&!Number.isInteger(v)?String(+v.toPrecision(7)):String(v)
   lines.push('<div><dt title="'+esc(key.slice(0,400))+'">'+esc(key.slice(0,100))+'</dt><dd title="'+esc(String(v).slice(0,240))+'">'+esc(display.slice(0,160))+(display.length>160?'…':'')+'</dd></div>')
  }else if(Array.isArray(v)&&v.length>0&&key){
   if(series.length<8)series.push('<span class="vr-summary-tag">'+esc(key.slice(0,60))+' · '+v.length+' 项</span>')
   else omitted=true
  }else if(depth>=5){omitted=true}
  else{
   for(const [k,w] of Object.entries(v)){
    if(lines.length>=limit){omitted=true;break}
    walk(w,key?key+' · '+k.slice(0,100):k.slice(0,100),depth+1)
   }
  }
 }
 walk(value,'',0)
 return (lines.length?'<dl class="vr-metrics">'+lines.join('')+'</dl>':series.length?'':'<p class="hint">未找到可展示的指标值。</p>')+(series.length?'<div class="vr-tags">'+series.join('')+'</div>':'')+(omitted?'<p class="hint">仅显示部分字段，完整内容可下载查看。</p>':'')
}
function taskTabs(){
 return '<div class="row vr-tabs"><div class="seg"><button type="button" data-act="jobTab" data-val="log" class="on" aria-pressed="true">'+ic('Terminal',15)+'运行日志</button><button type="button" data-act="jobTab" data-val="files" aria-pressed="false">'+ic('ChartNoAxesColumn',15)+'运行结果<span id="vr-num" hidden></span></button></div><span class="spacer"></span><div class="row" id="vr-log-controls"><label class="check"><input id="follow" type="checkbox" checked>跟随</label>'+
 btn('download','Download','','ghost sm','下载完整日志',join(s.root,'.vela/jobs/'+s.jobId+'/log'))+
 btn('copyLog','Copy','','ghost sm','复制最近 64 KB 日志')+'</div><div class="row" id="vr-file-controls" hidden>'+btn('vrRefresh','RefreshCw','','ghost sm','刷新结果')+btn('vrBrowse','FolderOpen','打开目录','sm')+'</div></div>'+
 '<div class="metrics"></div><pre id="log" aria-label="最近 64 KB 日志" tabindex="0"></pre>'+
 '<section id="vr-results" hidden><div id="vr-content"></div><div class="vr-shared"><span>工作目录下的 outputs 可能同时包含其他任务文件。</span>'+btn('vrShared','FolderOpen','共享输出','sm ghost')+'</div></section>'
}
actions.jobTab=async(_,which)=>{
 const outputs=which==='files', panel=$('#vr-results')
 if(!panel)return
 $$('.vr-tabs [data-act=jobTab]').forEach(b=>{b.classList.toggle('on',b.dataset.val===which);b.setAttribute('aria-pressed',String(b.dataset.val===which))})
 $('#log').hidden=outputs;$('#vr-log-controls').hidden=outputs;$('#vr-file-controls').hidden=!outputs
 $('#jobMain .metrics').hidden=outputs;panel.hidden=!outputs
 if(outputs)await loadOutputs()
 else if($('#follow').checked)$('#log').scrollTop=$('#log').scrollHeight
}
async function browseOutput(shared){
 const j=active()
 if(!j||!need())return
 if(s.sftp===false)throw Error('服务器未启用 SFTP')
 const path=shared?join(workingDir(j),'outputs'):taskOutput(j)
 if(!path||!await checkFolder(scoped(),path))throw Error('还没有此输出目录')
 return act('browse',path)
}
actions.vrBrowse=()=>browseOutput(false)
actions.vrShared=()=>browseOutput(true)
actions.vrRefresh=b=>busy(b,()=>loadOutputs(true))
function regular(f){return !f.dir&&!f.link&&(!f.mode||f.mode.startsWith('-'))&&validName(f.name)&&!/[\\\u202A-\u202E\u2066-\u2069]/.test(f.name)}
async function loadOutputs(force=false){
 const panel=$('#vr-results'),j=active(),target=$('#vr-content'),counter=$('#vr-num')
 if(!panel||!j||!target||!counter)return
 const open=$('[data-act=vrBrowse]')
 const api=scoped(),dir=taskOutput(j)
 open.disabled=!dir||s.sftp===false
 if(s.sftp===false||!dir){
  target.innerHTML='<div class="vr-empty">'+(s.sftp===false?'服务器未启用 SFTP，无法预览结果。':'此记录没有独立结果路径。可在共享输出中查找旧版文件。')+'</div>'
  return
 }
 if(!force&&panel.loading)return
 if(!force&&panel.hidden&&panel.checked)return
 if(!force&&!panel.hidden&&panel.rendered&&Date.now()-panel.lastCheck<9000)return
 const tag=Symbol(),epoch=s.epoch
 panel.tag=tag;panel.loading=true
 const fresh=()=>panel.isConnected&&panel.tag===tag&&j.id===s.jobId&&epoch===s.epoch
 if(!panel.rendered&&!panel.hidden)target.innerHTML='<div class="vr-empty">正在读取运行结果…</div>'
 try {
  const exists=await checkFolder(api,dir)
  const res=exists?await api('list',{path:dir}):{entries:[]}
  if(!fresh())return
  const files=(res.entries||[]).filter(regular).filter(f=>!f.name.startsWith('.')).sort((a,b)=>a.name.localeCompare(b.name))
  panel.checked=true;panel.lastCheck=Date.now()
  counter.hidden=!files.length;counter.textContent=files.length
  open.disabled=!exists
  if(panel.hidden){panel.rendered=false;return}
  const stamp=JSON.stringify(files.slice(0,80).map(f=>[f.name,f.size,f.mtime]))
  if(!force&&panel.rendered&&panel.stamp===stamp)return
  panel.stamp=stamp;panel.rendered=true
  if(!files.length){
   const info=j.status==='running'?'等待输出文件':'本次运行没有可预览的文件'
   target.innerHTML='<div class="vr-empty">'+ic('FileBox',23)+'<strong>'+info+'</strong><p>将图片或 metrics.json 写入 <code>$VELA_OUTPUT_DIR</code> 后即可在这里查看。</p></div>'
   return
  }
  const metrics=files.find(f=>f.name==='metrics.json')
  const images=files.filter(f=>imageName(f.name))
  const others=files.filter(f=>f!==metrics&&!imageName(f.name))
  const link=f=>btn('download','Download','','ghost sm','下载 '+f.name,join(dir,f.name))
  const row=f=>'<div class="vr-file">'+ic('File',15)+'<span class="grow clip" title="'+esc(f.name)+'">'+esc(f.name)+'</span><small>'+bytes(f.size)+'</small>'+link(f)+'</div>'
  target.innerHTML=(metrics?'<div class="vr-card"><header>'+ic('Braces',15)+'<strong>metrics.json</strong><span class="spacer"></span><small>'+bytes(metrics.size)+'</small>'+link(metrics)+'</header><div class="vr-summary">读取指标…</div></div>':'')+
   (images.length?'<div class="vr-card vr-gallery"><header></header><div class="vr-figure"></div></div>':'')+
   (others.length?'<div class="vr-card">'+others.slice(0,12).map(row).join('')+'</div>':'')+
   (others.length>12||res.truncated?'<p class="hint">其余结果可在任务目录中查看。</p>':'')
  const same=async f=>{
   const path=join(dir,f.name),st=await api('stat',{path})
   if(!st.exists||st.link||st.dir||st.mtime!==f.mtime||st.size!==f.size||st.mode&&!st.mode.startsWith('-'))throw Error('文件已更新，请刷新。')
   return path
  }
  if(metrics){
   const summary=$('.vr-summary',target)
   try{
    if(metrics.size>256*1024)throw Error('文件超过 256 KiB，请下载完整数据。')
    const raw=await readText(api,await same(metrics),256*1024)
    if(!fresh())return
    summary.innerHTML=metricsMarkup(JSON.parse(raw.replace(/^\uFEFF/,'')))
   }catch(error){
    summary.textContent=error instanceof SyntaxError?'JSON 格式不完整，请在写入结束后刷新。':error.message
   }
  }
  if(images.length&&fresh()){
   const head=$('.vr-gallery header',target),box=$('.vr-figure',target)
   let request=0
   async function show(index){
    const f=images[index],seq=++request
    panel.imageName=f.name
    head.innerHTML=ic('Image',16)+'<strong class="clip grow" title="'+esc(f.name)+'">'+esc(f.name)+'</strong>'+
     (images.length>1?'<button class="btn icon ghost sm" title="上一张">'+ic('ChevronLeft',15)+'</button><small>'+(index+1)+' / '+images.length+'</small><button class="btn icon ghost sm" title="下一张">'+ic('ChevronRight',15)+'</button>':'')+link(f)
    if(images.length>1){
     const steps=$$('button:not([data-act])',head)
     steps[0].onclick=()=>show((index+images.length-1)%images.length)
     steps[1].onclick=()=>show((index+1)%images.length)
    }
    box.textContent='读取图片…'
    try{
     if(f.size>imageLimit)throw Error('图片超过 8 MiB，请下载后查看。')
     const path=await same(f),photo=await readImage(api,path)
     if(seq!==request||!head.isConnected||s.epoch!==epoch)return
     const button=document.createElement('button')
     button.className='vr-chart';button.title='点击放大 · '+photo.width+' × '+photo.height
     box.replaceChildren(button);mountPhoto(button,photo,path)
    }catch(error){if(seq===request&&head.isConnected&&s.epoch===epoch)box.textContent=error.message}
   }
   await show(Math.max(0,images.findIndex(f=>f.name===panel.imageName)))
  }
 }catch(error){
  if(fresh()){target.innerHTML='<div class="vr-empty">'+esc(error.message)+'</div>';panel.rendered=false;panel.checked=false}
 }finally{if(fresh())panel.loading=false}
}
function paintJob(){
 const parent=$('#jobMain'),j=active()
 if(!parent||!j)return
 const newView=parent.dataset.job!==j.id
 if(newView){
  parent.dataset.job=j.id
  const cmd=`<div class="cmdline"><pre>${esc(j.cmd)}</pre>${btn('copyCmd','Copy','','ghost sm','复制命令')}</div>`
  const script=j.system&&(j.cmd.length>220||j.cmd.split('\n',4).length>3)?`<details class="vr-script"><summary>查看初始化脚本</summary>${cmd}</details>`:cmd
  parent.innerHTML=`<div class="stack"><div class="spread"><h2 class="clip">${esc(j.label)}</h2><span id="detailStatus"></span></div>${j.environment?'<div class="hint clip" title="'+esc(j.environment.executable)+'">'+esc(j.environment.kind==='system'?'服务器默认环境 · '+(j.environment.executable||'未检测到 Python'):envLabel(j.environment))+'</div>':''}${script}<div class="row jobbar" id="jobbar"></div>${taskTabs()}</div>`
 }
 const changed=parent.dataset.status!==j.status||newView
 if(changed){
  parent.dataset.status=j.status
  $('#detailStatus').innerHTML=status(j)+(j.code!=null?'<small class="muted">　退出码 '+j.code+'</small>':'')
  const path=releasePath(j)
  $('#jobbar').innerHTML=(j.status==='running'?btn('stopJob','Square','停止','sm'):btn('vrRerun','Play','重新运行','sm'))+(path?btn('browse','FolderOpen','版本目录','sm','',path):'')+btn('feedback','Copy','复制反馈','sm dark','',j.id)
 }
 if(changed)void loadOutputs(true)
 else if(j.status==='running'&&!$('#vr-results').hidden)void loadOutputs()
 if(newView||$('#log').textContent!==(s.log||'等待日志输出…')){
  $('#log').textContent=s.log||'等待日志输出…';$('.metrics',parent).innerHTML=stats(s.log)
  if($('#follow').checked)$('#log').scrollTop=$('#log').scrollHeight
 }
}
let logSeq=0,prevRequest=0
async function updateLog(){
 const j=active();if(!j||s.page!=='jobs')return
 const seq=++logSeq,log=await getLog(scoped(),s.root,j.id)
 if(seq===logSeq&&s.jobId===j.id&&s.page==='jobs'){s.log=log;paintJob()}
}
function display(){
 if(s.page!=='jobs'||!$('#jobList'))return
 const pane=$('#jobList'),query=$('#jobFilter').value.toLowerCase()
 const list=s.jobs.filter(j=>(j.label+' '+j.cmd).toLowerCase().includes(query))
 pane.innerHTML=list.length?jobRows(list,true):'<div class="hint" style="padding:17px">暂无匹配的任务</div>'
 if(!s.jobs.length){$('#jobMain').innerHTML=jobRows([]);$('#jobMain').dataset.job='';return}
 if(!active()){s.jobId=s.jobs[0].id;s.log='';void actions.rememberJob?.();display();return}
 paintJob()
}
export async function refreshJobs(){
 if(!s.online||s.waitingJobs===s.epoch)return
 const n=++prevRequest,epoch=s.epoch;s.waitingJobs=epoch;let rows
 try{rows=await listJobs(scoped(),s.root)}catch(e){if(epoch===s.epoch&&n===prevRequest)actions.listFailed?.(e);throw e}finally{if(s.waitingJobs===epoch)s.waitingJobs=null}
 if(prevRequest!==n)return
 const old=active()
 s.jobs=rows;act('updateJobs')
 if(s.page==='jobs'){display();if(active()?.status==='running'||!old||old?.status!==active()?.status||!s.log)await updateLog()}
}
export async function renderJobs(){
 $('#view').innerHTML=`<div class="pane jobpane">${pageTitle('运行记录',s.root,btn('refreshJobs','RefreshCw','','','刷新')+btn('run','Plus','新建任务','dark'))}<div class="jobgrid"><div class="sidejobs"><input id="jobFilter" type="search" placeholder="搜索任务或命令" autocomplete="off"><div id="jobList"></div></div><div id="jobMain"></div></div></div>`
 $('#jobFilter').oninput=display;display();await refreshJobs();if(active()&&!s.log)await updateLog()
}
actions.refreshJobs=b=>busy(b,async()=>{await refreshJobs();await updateLog();await loadOutputs(true)})
actions.viewJob=async(_,id)=>{s.jobId=id;s.log='';void actions.rememberJob?.();if(s.page!=='jobs')return act('nav','jobs');display();await updateLog()}
actions.copyLog=()=>copy(s.log)
actions.copyCmd=()=>copy(active().cmd)
actions.stopJob=async b=>{
 const j=active()
 if(!j||!await decide('停止这个任务？',j.label+'\n将向本任务对应的远程进程组发送停止信号。','停止',true))return
 return busy(b,async()=>{await stopJob(scoped(),s.root,j.id);toast('已请求停止任务');await refreshJobs()})
}
export async function launch(cmd,label,options={}){
 const env=options.system?null:selectedEnv()
 if('env' in options&&!envMatches(env,options.env))throw Error('运行环境已切换，请重新确认命令')
 const job=await runJob(scoped(),s.root,cmd,label,{...options,env});prevRequest++;job.status='running'
 s.jobs=[job,...s.jobs.filter(j=>j.id!==job.id)];s.jobId=job.id;s.log=''
 toast('已在服务器启动任务')
 try{await actions.jobStarted?.(job)}catch{toast('已启动，界面更新失败。请在运行记录核对任务，避免重复提交。','error')}
 return job
}
actions.vrRerun=()=>{
 const j=active()
 if(!j)return
 const cwd=!j.outputDir&&releasePath(j.cmd)?s.root:workingDir(j)
 return act('run',{cmd:j.cmd,label:j.label,cwd,system:!!j.system})
}
actions.run=async(_,request)=>{
 if(!need())return
 const {cmd='',label='',cwd=(s.page==='focus'&&actions.focusDir?.())||s.root,system=false,onSubmitted}=request&&typeof request==='object'?request:{cmd:request}
 const epoch=s.epoch, env=system?null:selectedEnv()
 const runtime=system?'系统环境':shortEnvLabel()
 const description=system?'使用系统环境，不加载项目 Python':envLabel(env)
 const item=(icon,text,title=text)=>`<span title="${esc(title)}">${ic(icon,15)}<bdi class="clip">${esc(text)}</bdi></span>`
 const d=modal('运行命令',`
  <div class="vc-locations">
   ${item('Server',s.p.name)}${item('FolderOpen',cwd)}${item('Box',runtime,description)}
  </div>
  <div class="vc-editor">
   <div class="vc-tools">
    <label for="jcmd">${ic('Terminal',16)} Bash</label>
    <span class="vc-count"></span><div class="spacer"></div>
    ${btn('vc-paste','Clipboard','粘贴','sm ghost','从剪贴板粘贴命令，仅填入编辑框')}
    ${btn('vc-copy','Copy','','sm ghost','复制命令')}
   </div>
   <textarea id="jcmd" rows="4" autocapitalize="off" spellcheck="false" autocomplete="off" aria-label="Bash 命令" placeholder="python3 -u train.py" aria-describedby="vc-info"></textarea>
  </div>
  <div class="vc-fence" role="status" hidden><span></span>${btn('vc-extract','Code2','提取命令','sm')}</div>
  <div class="vc-options">
   <button type="button" aria-expanded="false" aria-controls="vc-name" class="vc-name-toggle">${ic('Plus',15)}任务名称</button>
   <button type="button" aria-expanded="false" aria-controls="vc-help" class="vc-help-toggle">${ic('CircleHelp',15)}运行说明</button>
  </div>
  <div id="vc-name" hidden><input id="jlabel" type="text" maxlength="120" autocomplete="off" aria-label="任务名称" placeholder="留空时使用命令的第一行" value="${esc(label)}"></div>
  <div id="vc-help" hidden>
    <p>任务在服务器后台运行。重连同一项目后，可在「运行记录」查看日志和结果。需要实时输入的命令请在交互终端中执行。</p>
    <p>工作目录 <code>${esc(cwd)}</code><br>环境 <code>${esc(description)}</code></p>
    <p>用 <code>VELA_PROJECT_ROOT</code> 访问项目数据，用 <code>VELA_OUTPUT_DIR</code> 保存图片和 <code>metrics.json</code>。命令与日志保存在 <code>.vela/jobs</code>，请勿输入密钥或口令。</p>
  </div>`,
  '<span id="vc-info">'+ic('History',15)+'断开连接后继续运行</span>'+
  btn('dismiss','','取消','ghost')+
  '<button class="btn dark" type="button" data-act="confirmJob" title="后台运行 · Ctrl + Enter" aria-keyshortcuts="Control+Enter">'+ic('Play',15)+'后台运行<kbd aria-hidden="true">Ctrl ↵</kbd></button>','vc-command')
 const field=$('#jcmd',d), name=$('#jlabel',d)
 const submit=$('[data-act=confirmJob]',d)
 const paste=$('[data-act=vc-paste]',d), duplicate=$('[data-act=vc-copy]',d)
 const warning=$('.vc-fence',d), extract=$('[data-act=vc-extract]',d)
 function update(){
  const raw=field.value, empty=!raw.trim(), fenced=hasFence(raw)
  const lines=raw.split('\n').length
  $('.vc-count',d).textContent=lines>1?lines+' 行':''
  warning.hidden=!fenced
  if(fenced){
   extract.hidden=cleanCommand(raw)===raw
   $('span',warning).textContent=extract.hidden?'请仅保留要运行的 Bash 命令，去掉说明和代码围栏。':'检测到 Markdown 代码块，提取后请核对命令。'
  }
  duplicate.disabled=empty
  submit.disabled=empty||fenced||d.busy
  field.style.height='auto'
  field.style.height=field.scrollHeight+'px'
 }
 field.value=cmd||''
 field.oninput=update
 update()
 extract.onclick=()=>{
  field.value=cleanCommand(field.value)
  update()
  field.focus()
 }
 duplicate.onclick=()=>copy(field.value).catch(fail)
 paste.onclick=async()=>{
  if(d.busy||paste.disabled)return
  paste.disabled=true
  const before=field.value
  try {
   const text=await navigator.clipboard.readText()
   if(!d.isConnected||top()!==d||d.busy||field.value!==before)return
   if(!text)return toast('剪贴板没有文本')
   field.setRangeText(text,field.selectionStart,field.selectionEnd,'end')
   update()
  }catch{if(d.isConnected)toast('请在命令框中按 Ctrl + V 粘贴')}
  finally{paste.disabled=false;if(top()===d)field.focus()}
 }
 function toggle(key,open){
  const el=$('#vc-'+key,d), b=$('.vc-'+key+'-toggle',d)
  el.hidden=!open
  b.setAttribute('aria-expanded',String(open))
  if(key==='name'){
   b.innerHTML=ic(open?'Minus':name.value?'Pencil':'Plus',15)+'<span class="clip">'+(open||!name.value?'任务名称':esc(name.value))+'</span>'
  }
 }
 for(const key of ['name','help']){
  $('.vc-'+key+'-toggle',d).onclick=()=>{
   const section=$('#vc-'+key,d)
   toggle(key,section.hidden)
   if(!section.hidden){
    if(key==='name')name.focus()
    section.scrollIntoView({block:'nearest'})
   }
  }
 }
 if(label)toggle('name',true)
 d.addEventListener('keydown',e=>{
  if(!e.isComposing&&e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&e.key==='Enter'&&top()===d){
   e.preventDefault()
   if(!e.repeat&&!d.busy)submit.click()
  }
 })
 submit.onclick=()=>busy(submit,async()=>{
  const script=field.value
  if(!script.trim()||hasFence(script))throw Error('请检查 Bash 命令')
  if(epoch!==s.epoch)throw Error('项目已切换，请重新检查命令')
  field.readOnly=name.readOnly=true
  paste.disabled=true
  try{
   const job=await launch(script,name.value.trim(),{cwd,system,env})
   close(d)
   if(s.page!=='focus')await act('nav','jobs')
   await onSubmitted?.(job)
  }finally{
   field.readOnly=name.readOnly=false
   paste.disabled=false
  }
 }).catch(fail)
}
// Read only bounded, numeric result fields when the operator requests feedback.
// Reject non-job paths, symlinks and special files just like the result viewer.
export async function metricFeedback(api,j){
 const dir=taskOutput(j)
 if(!dir||s.sftp===false||!await checkFolder(api,dir))return ''
 const path=join(dir,'metrics.json')
 const st=await api('stat',{path})
 if(!st?.exists||st.link||st.dir||st.size>262144||st.mode&&!st.mode.startsWith('-'))return ''
 const obj=JSON.parse((await readText(api,path,262144)).replace(/^\uFEFF/,''))
 const result=[]
 function walk(o,prefix,depth){
  if(depth>3||!o||typeof o!=='object'||Array.isArray(o))return
  for(const [key,v] of Object.entries(o)){
   if(result.length>=40)return
   if(!/^[A-Za-z][A-Za-z0-9_. -]{0,39}$/.test(key)||/token|id$|patient|credential|phone|password|user|secret|key/i.test(key))continue
   if(typeof v==='number'&&Number.isFinite(v))result.push(prefix+key+'='+v)
   else if(typeof v==='boolean')result.push(prefix+key+'='+v)
   else walk(v,prefix+key+'.',depth+1)
  }
 }
 walk(obj,'',0)
 return result.length?'本次 metrics.json 中的部分指标\n'+result.join('  '):''
}
