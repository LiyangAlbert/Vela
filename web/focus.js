import {$,$$,actions,act,ic,btn,esc,time,copy,toast,busy,modal,close,decide,scoped,top,state as s,base} from './ui.js'
import {themeControl} from './appearance.js'
import {envLabel,selectedEnv} from './projects.js'
import {launch,refreshJobs,releasePath} from './runs.js'
import {getLog} from './flow.js'
import {hasFence,cleanCommand} from './command.js'
import {remember} from './restore.js'
import './focus.css'

const modes=[['batch','Terminal','后台命令'],['tty','SquareTerminal','交互终端']]
const states={running:'运行中',success:'已完成',failed:'失败',stopped:'已停止',unknown:'状态未知'}
const active=()=>s.jobs.find(j=>j.id===s.jobId)
const tty=()=>!$('#tty').hidden
const selected=()=>tty()?'tty':'batch'
const styleMode=k=>k===selected()?'on':''
const inFocus=()=>s.page==='focus'&&s.online&&!!$('#focusInput')
const tool=(id,icon,title,value='')=>btn(id,icon,'','ghost sm',title,value)
const label=(id,icon,text,title='',value='')=>btn(id,icon,text,'ghost sm',title,value)
let draft='',dir='',observer,pending=false,stale='',loaded=false
export function resetFocus(){
 draft=dir=stale='';pending=loaded=false
}
export function focusHeader(name){
 return `<div class="row f-head"><button class="f-mark" data-act="nav" data-val="home" title="返回工作台"><img alt="Vela" src="/vela.png" width="32" height="32"></button>
 <button class="f-pick" data-act="servers" title="管理连接"><bdi class="clip">${esc(s.p.name)}</bdi></button><span class="f-slash">/</span>
 <button class="f-pick" data-act="projects" title="${esc(s.root)}"><bdi class="clip">${esc(name)}</bdi>${ic('ChevronsUpDown',14)}</button></div>
 <div class="seg f-seg" role="group" aria-label="命令模式">${modes.map(([k,i,t])=>'<button class="'+styleMode(k)+'" data-act="focusMode" data-val="'+k+'" aria-pressed="'+(selected()===k)+'">'+ic(i,16)+t+'</button>').join('')}</div>
 <div class="row f-end">${tool('search','Search','快速操作 · Ctrl + K')}${themeControl()}${label('nav','PanelLeft','工作台','退出专注模式','home')}</div>`
}
function reflectMode(){
 if(!inFocus())return
 $$('#bar [data-act=focusMode]').forEach(b=>{
  b.className=styleMode(b.dataset.val);b.setAttribute('aria-pressed',String(b.dataset.val===selected()))
 })
 if(!tty()){
  sizeInput()
  if(!top())$('#focusInput').focus()
  if($('#focusLog').dataset.end==='1')tail()
 }
}
actions.focusMode=(_,mode)=>{if(mode!==selected())actions.terminal()}
actions.focusDir=()=>dir||s.root
function write(el,text){if(el&&el.textContent!==text)el.textContent=text}
function updateDir(){
 const cwd=actions.focusDir()
 const el=$('#focusDir')
 if(!el)return
 write($('bdi',el),cwd)
 el.title='选择启动目录 · '+cwd
}
actions.focusChoose=()=>{
 const recent=Array.from(new Set([s.root,dir,releasePath(active()),...s.jobs.map(releasePath)].filter(Boolean))).slice(0,15)
 const d=modal('启动目录',`<div class="picker">${recent.map((p,i)=>'<button class="pick" data-path="'+i+'">'+ic('FolderOpen')+'<div class="grow"><bdi class="clip">'+esc(i?base(p):'项目根目录')+'</bdi><small class="clip">'+esc(p)+'</small></div>'+(p===actions.focusDir()?ic('Check'):'')+'</button>').join('')}</div>`,btn('projects','Folders','项目目录','ghost')+btn('dismiss','','完成'))
 $('[data-act=projects]',d).onclick=()=>close(d)
 $$('[data-path]',d).forEach(b=>b.onclick=()=>{dir=recent[+b.dataset.path];updateDir();close(d)})
}
const pct=n=>Number.isFinite(n)?Math.max(0,Math.min(100,n)):null
const signals=[
 ['CPU',p=>pct(p.cpu)],['内存',p=>p.memTotal?pct(100*p.mem/p.memTotal):null],
 ['GPU',p=>p.gpus?.length?pct(p.gpus.reduce((a,g)=>a+(g.util??NaN),0)/p.gpus.length):null]
]
export function focusStats(){
 const res=$('#focusStats')
 if(!res)return
 const stats=s.stats||{}
 const env=$('#focusEnv')
 write($('bdi',env),envLabel());env.title=selectedEnv()?.path||'运行环境'
 const content=s.readingFailed?'重新检查连接':signals.map(([name,get],i)=>{
  const last=get(stats)
  if(last==null)return ''
  const line=s.sample.slice(-30).map(get).filter(x=>x!=null)
  const dots=line.map((v,k)=>((k+1)*34/line.length).toFixed(1)+','+(13-.12*v).toFixed(1)).join(' ')
  return '<span title="'+(i===2?stats.gpus.length+' 张 GPU 的平均利用率':name+' 占用')+'">'+name+'<svg width="36" height="15" aria-hidden="true"><polyline points="0,'+(13-.12*(line[0]??last)).toFixed(1)+' '+dots+'" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><b>'+Number(last.toFixed(1))+'%</b></span>'
 }).join('')||'资源监控'
 if(res.markup!==content){res.innerHTML=content;res.markup=content}
 res.dataset.act=s.readingFailed?'servers':'nav'
}
function sizeInput(){
 const el=$('#focusInput')
 el.style.height='auto';el.style.height=el.scrollHeight+'px'
 const block=hasFence(el.value)
 $('#focusFence').hidden=!block
 $('[data-act=focusExtract]').hidden=!block||cleanCommand(el.value)===el.value
 $('#focusFence span').textContent=$('[data-act=focusExtract]').hidden?'请只保留要运行的 Bash 命令':'提取代码块后请核对命令'
 $('[data-act=focusSubmit]').disabled=pending||block||!el.value.trim()
 el.readOnly=pending
}
function setDraft(text){
 draft=text
 if(!inFocus())return
 const el=$('#focusInput')
 el.value=text;sizeInput()
 if(!top()&&!tty())el.focus()
}
actions.focusExtract=()=>{if(!pending)setDraft(cleanCommand(draft))}
actions.focusPaste=async b=>busy(b,async()=>{
 const field=$('#focusInput'),prev=draft
 if(pending||!field)return
 try{
  const text=await navigator.clipboard.readText()
  if(!field.isConnected||top()||draft!==prev||pending)return
  if(!text)return toast('剪贴板没有文本')
  field.setRangeText(text,field.selectionStart,field.selectionEnd,'end')
  field.oninput()
 }catch{toast('请在命令框按 Ctrl + V 粘贴')}
 if(!top())field.focus()
})
actions.focusRefill=async()=>{
 const j=active(),epoch=s.epoch
 if(!j||pending)return
 if(draft&&!await decide('替换命令草稿？','会填入历史命令并切换到它的启动目录。请在提交前核对当前环境。','替换'))return
 if(epoch!==s.epoch||!inFocus()||pending)return
 dir=j.outputDir&&releasePath(j)||s.root;updateDir()
 setDraft(j.cmd)
 toast('已填入命令，请核对启动目录与当前环境')
}
actions.focusSubmit=async()=>{
 if(!inFocus()||pending||tty()||top()||!draft.trim()||hasFence(draft))return
 const epoch=s.epoch,cmd=draft,cwd=actions.focusDir()
 pending=true;sizeInput()
 try{
  await launch(cmd,'',{cwd,env:selectedEnv()})
  if(s.epoch===epoch&&draft===cmd)setDraft('')
 }finally{
  if(s.epoch===epoch){pending=false;if(inFocus())sizeInput()}
 }
}
function tail(){
 const sc=$('.f-scroll')
 if(sc)sc.scrollTop=sc.scrollHeight
}
actions.focusTail=tail
const plain=log=>log.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'')
async function fetchTail(j,force=false){
 const pre=$('#focusLog')
 if(!pre||!j||pre.fetching===j.id||(!force&&pre.complete===j.id))return
 const token=Symbol()
 pre.fetching=j.id;pre.token=token
 const fresh=()=>pre.isConnected&&token===pre.token&&s.jobId===j.id
 try{
  const log=await getLog(scoped(),s.root,j.id)
  if(!fresh())return
  if(j.status!=='running')pre.complete=j.id
  const follow=pre.dataset.end==='1'
  const sel=window.getSelection()
  if(!sel.isCollapsed&&sel.containsNode(pre,true)){pre.complete='';return}
  s.log=log
  write(pre,plain(log)||(j.status==='running'?'等待日志输出…':'本次任务没有文本输出'))
  if(follow)tail()
  write($('#focusError'),'')
 }catch(e){if(fresh())write($('#focusError'),'日志未更新 · '+e.message)}
 finally{if(pre.token===token)pre.fetching=''}
}
actions.focusRefresh=b=>busy(b,async()=>{await refreshJobs();if(inFocus())await fetchTail(active(),true)})
actions.focusHistory=()=>{
 const d=modal('运行记录','<input id="focusFilter" placeholder="搜索任务或命令" aria-label="搜索任务或命令" type="search"><div class="picker f-history"></div>',btn('dismiss','','关闭','ghost')+btn('nav','History','查看全部结果','','','jobs'))
 $('[data-act=nav]',d).onclick=()=>close(d)
 const field=$('#focusFilter',d)
 field.oninput=()=>{
  const jobs=s.jobs.filter(j=>(j.label+' '+j.cmd).toLowerCase().includes(field.value.toLowerCase()))
  $('.f-history',d).innerHTML=jobs.map(j=>`<button class="pick" data-act="focusSelect" data-val="${esc(j.id)}">${ic(j.id===s.jobId?'Check':'Terminal')}<div class="grow"><div class="clip">${esc(j.label)}</div><small class="clip">${time(j.started)} · ${esc(j.cmd)}</small></div><span class="status ${esc(j.status)}">${esc(states[j.status]||states.unknown)}</span></button>`).join('')||'<p class="sub">暂无匹配的记录</p>'
 }
 field.oninput()
}
actions.focusSelect=(_,id)=>{
 close()
 if(!s.jobs.some(j=>j.id===id))return
 s.jobId=id;s.log=''
 if(tty())actions.terminal()
 focusJobs()
 return remember('focus',id)
}
actions.listFailed=e=>{stale=e.message;if(inFocus())paintTask()}
function paintTask(){
 const j=active(),pre=$('#focusLog')
 if(!pre)return
 const failed=!!stale
 write($('#focusStale'),failed?'记录未刷新 · '+stale:'')
 $('#focusEmpty').hidden=!!j
 $('.f-scroll').hidden=!j
 $('.f-task').hidden=!j
 if(!j){
  $('[data-act=focusTail]').hidden=true
  write($('#focusEmpty h2'),failed?'暂时无法读取记录':loaded?'在这里启动后台任务':'正在读取项目记录…')
  return
 }
 const stamp=[j.id,j.status,failed,j.code].join('/')
 if($('.f-task').dataset.stamp!==stamp){
  $('.f-task').dataset.stamp=stamp
  $('.f-task').innerHTML=`<div class="row grow"><span class="status ${failed?'unknown':esc(j.status)}">${failed?'待核实':esc(states[j.status]||states.unknown)}</span>
   <bdi class="clip f-jobname" title="${esc(j.label)}">${esc(j.label)}</bdi><span class="tiny f-time">${time(j.started)}${j.code!=null?' · 退出码 '+esc(j.code):''}</span></div>
   <div class="row f-tools">${j.status==='running'&&!failed?label('stopJob','Square','停止'):''}${tool('focusRefill','CornerDownLeft','填入这条命令，供核对后再运行')}${tool('copyLog','Copy','复制最近 64 KB 日志')}${label('feedback','ClipboardCheck','复制反馈','预览与复制运行反馈',j.id)}</div>`
 }
 if(pre.dataset.id!==j.id){
  $('[data-act=focusTail]').hidden=true
  pre.dataset.id=j.id;pre.complete='';pre.dataset.end='1';pre.fetching=''
  s.log='';pre.textContent='正在读取日志…'
  write($('#focusShownCmd'),plain(j.cmd));write($('#focusError'),'')
  const source=releasePath(j)||s.root, exe=j.environment?.executable
  write($('#focusSource'),source+(exe?'   ·   '+exe:''))
 }
}
export function focusJobs(started){
 if(!inFocus())return
 if(started&&(!draft||pending)){
  dir=releasePath(started)||s.root
  updateDir()
 }
 loaded=true;stale=''
 if(!active()){
  s.jobId=s.jobs[0]?.id||'';s.log=''
  if(s.jobId)void remember('focus',s.jobId)
 }
 paintTask()
 void fetchTail(active())
}
export async function renderFocus(){
 $('#view').innerHTML=`<div class="focus-page">
 <section class="f-console">
  <div class="row f-line">${label('focusHistory','History','运行记录','选择历史任务')}${tool('focusRefresh','RefreshCw','刷新记录和日志')}<div class="spacer"></div>
  ${label('context','ClipboardList','复制项目说明')}${label('importZip','PackageOpen','导入 ZIP')}</div>
  <div id="focusStale" role="status"></div>
  <div class="f-task row" hidden></div>
  <div class="f-scroll" tabindex="0" hidden>
   <div class="f-script"><bdi id="focusSource"></bdi><div><span aria-hidden="true">❯</span><pre id="focusShownCmd"></pre></div></div>
   <pre id="focusLog" aria-label="最近 64 KB 日志" data-end="1"></pre>
  </div>
  <div id="focusError" role="status"></div>
  <button class="f-tail btn sm" data-act="focusTail" hidden>${ic('ArrowDown',14)}最新输出</button>
  <div id="focusEmpty"><img src="/vela.png" width="52" height="52" alt=""><h2>正在读取项目记录…</h2><p>粘贴命令或导入 ZIP，确认启动后可以关闭 Vela。<br>重连此项目即可继续查看日志。</p></div>
 </section>
 <section class="f-editor">
  <div class="f-input"><span aria-hidden="true">❯</span><textarea rows="1" id="focusInput" aria-label="后台 Bash 命令" autocapitalize="off" spellcheck="false" autocomplete="off" placeholder="输入或粘贴 Bash 命令…"></textarea></div>
  <div class="row" id="focusFence" hidden><span class="grow"></span>${label('focusExtract','Code2','提取命令')}</div>
  <div class="row f-bottom">${label('focusPaste','Clipboard','粘贴命令')}${tool('focusOptions','SlidersHorizontal','为后台任务命名或查看运行说明')}
   <span class="f-hint" title="每次提交都会新建 Bash 进程，命令与日志保存在服务器上。请勿输入密钥或口令。">独立 Bash · 启动后可断开</span><div class="spacer"></div>
   <span class="f-shortcut">Ctrl ↵</span>${btn('focusSubmit','ArrowUp','后台运行','dark','提交后台命令 · Ctrl + Enter')}</div>
 </section>
 <div class="f-tty-note">${ic('CircleHelp',15)}<span class="grow">交互会话可能随断连结束，长任务请用后台命令</span>${label('context','ClipboardList','复制项目说明')}${label('focusHistory','History','运行记录')}</div>
 <div class="row f-edge"><span id="statusHint"></span>
 <button id="focusDir" data-act="focusChoose">${ic('FolderOpen',15)}<bdi class="clip"></bdi>${ic('ChevronDown',13)}</button>
 <button id="focusEnv" data-act="nav" data-val="env">${ic('Box',15)}<bdi class="clip"></bdi></button>
 <div class="spacer"></div><button id="focusStats" data-act="nav" data-val="monitor"></button></div>
 </div>`
 if(!observer){observer=new MutationObserver(reflectMode);observer.observe($('#tty'),{attributes:true,attributeFilter:['hidden']})}
 const input=$('#focusInput')
 input.value=draft
 input.oninput=()=>{draft=input.value;sizeInput()}
 input.onkeydown=e=>{
  if(e.ctrlKey&&e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.isComposing){
   e.preventDefault();if(!e.repeat)$('[data-act=focusSubmit]').click()
  }
 }
 const sc=$('.f-scroll')
 sc.onscroll=()=>{
  if(!sc.isConnected||tty())return
  const atEnd=sc.scrollHeight-sc.scrollTop-sc.clientHeight<34
  $('#focusLog').dataset.end=atEnd?'1':'0'
  $('[data-act=focusTail]').hidden=atEnd
 }
 updateDir();focusStats();reflectMode();actions.refreshLink()
 if(s.jobs.length)focusJobs()
 try{await refreshJobs()}catch{/* The status line keeps reconnection controls available. */}
}
actions.focusOptions=()=>{
 if(pending)return
 const saved=draft,epoch=s.epoch
 return act('run',{cmd:saved,cwd:actions.focusDir(),onSubmitted:()=>{if(epoch===s.epoch&&saved===draft)setDraft('')}})
}
