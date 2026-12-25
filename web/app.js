import wordmark from '../assets/wordmark.svg'
import './base.css'
import './surfaces.css'
import {linkLabel} from './linkstate.js'
import {lastSession,remember,resume} from './restore.js'
import {focusHeader,focusJobs,focusStats,renderFocus,resetFocus} from './focus.js'
import {absoluteDirectory,activateDirectory,projectList,envLabel} from './projects.js'
import {themeControl,themePicker,loadAppearance} from './appearance.js'
import {connectionSheet} from './login.js'
import {$,$$,ic,btn,act,actions,copy,esc,toast,fail,busy,top,close,modal,decide,input,area,empty,pageTitle,api,save,store,up,scoped,need,state as s,join,base} from './ui.js'
import {probe,gpuProcesses} from './flow.js'
import {active} from './transfer-stats.js'
import {watchBackground,stopBackground,updateBackgroundBadge} from './queue.js'
import {pollMs} from './metrics.js'
import {paintSail} from './sail.js'
import {renderFiles,dirty,resetEditor} from './files.js'
import {shutdownTerm,hasTerminal} from './term.js'
import {renderMonitor,renderEnv} from './monitor.js'
import {renderGit} from './git.js'
import {renderJobs,jobRows,refreshJobs} from './runs.js'
import {renderKit,lanes} from './kit.js'

const pages={home:['House','工作台'],focus:['Terminal','专注模式'],files:['FolderOpen','文件与代码'],jobs:['History','运行记录'],kit:['Layers','模型协作'],monitor:['Activity','资源监控'],env:['Box','运行环境'],git:['GitBranch','版本管理']}
const names=Object.keys(pages)
const on=()=>s.online
const nav=(key,icon,title,value='',suffix='')=>`<button class="nav ${key==='nav'&&s.page===value?'active':''}" data-act="${key}" data-val="${esc(value)}">${ic(icon,18)}<span class="clip">${esc(title)}</span>${suffix}</button>`
const link=k=>nav('nav',...pages[k],k,k==='jobs'?'<span id="runsBadge" hidden class="count"></span>':'')
const linkState=()=>!on()?'offline':s.readingFailed?'error':'online'
function setLink(){
 const status=linkState(),h=$('#statusHint'),m=$('.servermark')
 if(h){
  if(h.dataset.state!==status){h.innerHTML=linkLabel(status);h.dataset.state=status}
  h.classList.toggle('green',status==='online')
  h.title=status==='error'?s.lastError||'检查连接':''
  if(status==='error'){h.dataset.act='servers';h.style.cursor='pointer'}else{delete h.dataset.act;h.style.cursor=''}
 }
 if(m&&m.dataset.state!==status){m.dataset.state=status;m.innerHTML=ic('Server',23);m.title=status==='online'?'已连接':status==='error'?'检查连接':'选择服务器'}
 if(s.page==='focus')focusStats()
}
actions.refreshLink=setLink
function frame(){
 const p=s.p,active=on(),projects=projectList(),label=projects[0]?.name||s.project||'项目目录'
 $('#rail').innerHTML=`<div class="brand row"><img alt="" src="/vela.png">${wordmark}<button data-act="search" class="key-search" title="命令菜单 · Ctrl + K">${ic('Search',13)} Ctrl K</button></div>
 <button class="switch" data-act="servers"><span class="servermark ${active?'live':''}"></span><div class="grow"><b>${esc(active?p.name:'选择服务器')}</b><small>${active?esc(p.user+'@'+p.host):s.profiles.length?'已保存 '+s.profiles.length+' 台':'尚未连接'}</small></div>${ic('ChevronsUpDown',15)}</button>
 <div class="railgroup"><div class="rail-title">工作空间</div>${['home','focus','files','jobs','kit'].map(link).join('')}</div>
 <div class="railgroup"><div class="rail-title">开发工具</div>${['monitor','env','git'].map(link).join('')}${nav('terminal','SquareTerminal','终端')}</div>
 ${active?'<div class="railgroup project-group"><div class="rail-title">项目</div>'+nav('projects','Folders','项目目录','','<span class="prj-count">'+projects.length+'</span>')+nav('releases','Layers3','部署版本')+projects.slice(1).filter(x=>x.pinned).slice(0,3).map(x=>nav('prjSwitch','Pin',x.name||base(x.path),x.path)).join('')+'</div>':''}
 <div class="railfoot">${nav('help','CircleHelp','使用指南')}${nav('options','Settings2','工作台设置')}</div>`
 document.body.classList.toggle('in-focus',s.page==='focus')
 $('#bar').innerHTML=s.page==='focus'?focusHeader(label):btn('fold','PanelLeft','','ghost sm','切换侧栏  Ctrl + B')+`<div class="row trail">${active?'<button class="prj-switch" data-act="projects" title="'+esc(s.root)+'">'+ic('FolderOpen',16)+'<span class="clip">'+esc(label)+'</span>'+ic('ChevronsUpDown',13)+'</button>':btn('nav','','个人空间','ghost sm','工作台','home')}${ic('ChevronRight',13)}</div><span class="clip">${pages[s.page][1]}</span><div class="spacer"></div><span id="statusHint" class="dot ${active?'green':''}"></span><div class="row bar-actions">${btn('transfers','ArrowDownUp','','ghost sm','传输队列')}${btn('terminal','SquareTerminal','','ghost sm','终端  Ctrl + \x60')}${themeControl()}${btn('search','Search','','ghost sm','命令菜单  Ctrl + K')}</div>`
 setLink();renderBadge();updateBackgroundBadge()
}
actions.projectChange=()=>{frame();if(s.page==='home')home()}
function renderBadge(){
 const n=s.jobs.filter(j=>j.status==='running').length,b=$('#runsBadge')
 if(b){b.hidden=!n;b.textContent=n}
}
function kpis(){
 const p=s.stats||{},val=n=>Number.isFinite(n)?Number(n.toFixed(1))+'%':'—'
 const gpus=p.gpus||[],avg=gpus.length&&gpus.every(g=>Number.isFinite(g.util))?val(gpus.reduce((sum,g)=>sum+g.util,0)/gpus.length):'—'
 return [['CPU',val(p.cpu)],['内存',p.memTotal&&Number.isFinite(p.mem)?val(p.mem*100/p.memTotal):'—'],['磁盘',val(p.disk)],[gpus.length?'GPU 平均 · '+gpus.length+' 张':'GPU',avg],['运行中',s.jobs.filter(j=>j.status==='running').length+' 项']].map(([k,v],i)=>'<button data-act="nav" data-val="'+(i===4?'jobs':'monitor')+'"><small>'+k+'</small><b class="clip">'+v+'</b></button>').join('')
}
window.addEventListener('vela-theme',()=>{if(s.page==='home')paintSail($('.hero canvas'))})
actions.redrawHome=()=>{if(s.page==='home')home()}
actions.pathCopy=()=>copy(s.root)
function home(){
 const p=s.p,active=on(),resume=!active&&s.profiles[0],project=projectList()[0]
 $('#view').innerHTML=`<div class="pane dash">${pageTitle('工作台','',active?btn('run','Play','运行命令','dark'):btn('servers','Server','管理服务器','ghost manage-hosts'))}
 <div class="hero"><canvas aria-hidden="true"></canvas><div>
 <div class="eyebrow row">${active?ic('Server',16)+'<span class="clip">'+esc(p.name)+'</span><span>·</span>'+(s.sftp?'SSH + SFTP':'SSH'):ic('Orbit',16)+' VELA　/　WORKSPACE'}</div>
 <h2 class="clip">${esc(active?project?.name||s.project:resume?'重新连接 '+resume.name:'连接第一台服务器')}</h2>
 ${active?'<button class="hero-path" data-act="pathCopy" title="复制项目路径"><span class="clip">'+esc(s.root)+'</span>'+ic('Copy',14)+'</button>':'<p class="clip">'+esc(resume?resume.user+'@'+resume.host+lastSession(resume):'连接 Linux 服务器，管理代码和实验。')+'</p>'}
 <div class="row hero-tools">${active?btn('browse','FolderOpen','打开项目','dark','',s.root)+'<button class="btn env-link" title="管理 Python 环境" data-act="nav" data-val="env">'+ic('Box',16)+'<span class="clip" id="homeEnv">'+esc(envLabel())+'</span>'+ic('ChevronDown',13)+'</button>'+btn('projectTerminal','SquareTerminal','项目终端','ghost'):btn('connect',resume?'Cable':'Plus',resume?'重新连接':'添加服务器','dark lg','',resume?.id||'')+btn(resume?'connect':'help',resume?'Plus':'BookOpen',resume?'添加服务器':'快速上手','ghost lg')}</div></div></div>
 ${active?'<div id="kpis" class="kvstrip">'+kpis()+'</div>':''}
 <div class="home-block"><div class="block-head"><h2>与模型协作</h2>${btn('nav','SlidersHorizontal','协作空间','ghost sm','','kit')}</div>${lanes()}</div>
 <div class="home-block"><div class="block-head"><h2>${active?'最近运行':'快速体验'}</h2>${active?btn('nav','History','运行记录','ghost sm','','jobs'):''}</div>
 <div class="card" id="homeJobs">${active?jobRows(s.jobs.slice(0,4)):`<div class="startitem"><span class="tint">${ic('FileArchive',24)}</span><div class="grow"><h3>示例训练包</h3><p>用模拟数据体验从上传代码到反馈指标的全过程。</p></div><div class="row"><a class="btn ghost sm" href="/Vela-Quickstart.zip" download>${ic('Download',15)} 下载示例</a>${btn('quick','Play','预览代码包','sm')}</div></div>`}</div></div>
 </div>`
 paintSail($('.hero canvas'))
}
actions.rmRefresh=b=>busy(b,()=>readStats(true))
// Process paths live only while the monitor is open. Keep them out of the
// 60-sample history, model handoff, persisted profiles and other workspaces.
function readGpuSnapshot(manual=false){
 if(!on()||s.page!=='monitor'||!s.stats?.gpus?.length||s.readingFailed){
  s.gpuSnapshot=null
  return
 }
 if(s.gpuSnapshot?.loading||(!manual&&(s.paused||document.hidden)))return
 const request=s.gpuSnapshot={loading:true,cards:s.gpuSnapshot?.cards}
 const epoch=s.epoch
 gpuProcesses(scoped(),s.root).catch(()=>[]).then(cards=>{
  if(s.gpuSnapshot!==request||epoch!==s.epoch||!on()||s.page!=='monitor')return
  s.gpuSnapshot={cards}
  renderMonitor()
 })
}
let syncing=0
async function readStats(manual=false){
 const n=s.epoch
 if(!on()||syncing===n)return
 syncing=n
 try{
  const st=await probe(scoped(),s.root)
  if(n!==s.epoch)return
  s.readingFailed=false;s.stats=st;s.sample.push({...st,ts:Date.now()});if(s.sample.length>60)s.sample.shift()
  if(s.page==='monitor'){readGpuSnapshot(manual);renderMonitor()}
  if($('#kpis'))$('#kpis').innerHTML=kpis()
  if($('#homeEnv'))$('#homeEnv').textContent=envLabel()
  s.lastError='';setLink()
 }catch(e){
  if(n===s.epoch){
   if(!s.stats&&!s.lastError)fail(e)
   s.readingFailed=true;s.lastError=e.message;setLink()
   if(s.page==='monitor'){s.gpuSnapshot=null;renderMonitor()}
  }
 }finally{if(n===syncing)syncing=0}
}
actions.jobStarted=async job=>{
 if(s.page==='focus'){if(!$('#tty').hidden)actions.terminal();focusJobs(job)}
 renderBadge()
 await remember(s.page==='focus'?'focus':'jobs',job.id)
}
actions.updateJobs=()=>{renderBadge();if(s.page==='focus')focusJobs();if($('#kpis'))$('#kpis').innerHTML=kpis();if(on()&&s.page==='home'&&$('#homeJobs'))$('#homeJobs').innerHTML=jobRows(s.jobs.slice(0,4))}
// Collapse an open sidebar when resizing a monitor down to the overlay layout.
// Restore the wide layout only if the user has not toggled it in the meantime.
let monitorFold=false
matchMedia('(max-width:830px)').addEventListener('change',e=>{
 if(e.matches&&['monitor','files'].includes(s.page)&&!document.body.classList.contains('fold')){
  monitorFold=true
  document.body.classList.add('fold')
 }else if(!e.matches&&monitorFold){
  monitorFold=false
  document.body.classList.remove('fold')
 }
})
actions.fold=()=>{
 monitorFold=false
 return s.page==='focus'?act('nav','home'):document.body.classList.toggle('fold')
}
const unsaved=async()=>!dirty()||await decide('放弃未保存的更改？','文件中还有未保存的改动。','放弃更改',true)
async function go(_,page='home'){
 if(!names.includes(page))return
 if(!['home','kit'].includes(page)&&!on()){s.nextPage=page;await act('connect',s.profiles[0]?.id||'');return}
 if(s.page==='files'&&page!=='files'){if(!(await unsaved()))return;resetEditor()}
 if(innerWidth<=830)document.body.classList.add('fold')
 const switching=(s.page==='focus')!==(page==='focus')
 if(switching&&!$('#tty').hidden)actions.terminal()
 if(on())void remember(page==='focus'||page==='jobs'?page:'home')
 if(page!=='monitor')s.gpuSnapshot=null
 s.page=page;frame()
 if(page==='monitor')readGpuSnapshot()
 const v=$('#view');v.scrollTop=0;v.classList.remove('animate');void v.offsetWidth;v.classList.add('animate')
 await ({home,focus:renderFocus,files:renderFiles,jobs:renderJobs,kit:renderKit,monitor:renderMonitor,git:renderGit,env:renderEnv}[page])()
}
actions.nav=go
function reset(){
 stopBackground()
 s.backgroundCopy=false
 resetFocus();shutdownTerm();resetEditor();s.epoch++;s.ask='';s.localRules='';s.gpuSnapshot=null
 Object.assign(s,{jobs:[],contexts:[],jobId:'',sample:[],stats:null,readingFailed:false,lastError:'',online:false,log:'',p:null,cwd:'',root:'',project:'',transfers:[]})
}
function inFlight(){return s.transfers.some(t=>active(t)&&!t.background)}
function restoreTransfers(enabled){
 s.backgroundCopy=enabled===true
 if(s.backgroundCopy)void watchBackground()
}
async function disconnect(){
 if(inFlight())throw Error('请先等待或取消传输')
 if(!await unsaved())return
 if(!await decide('断开当前连接？','交互终端会关闭。已确认的服务器后台传输与运行任务将继续，重连同一账号可查看进度。','断开连接'))return
 reset();await api('disconnect').catch(fail);s.session='';store('connection',null);s.pkg=null;await go(null,'home')
}
actions.disconnect=disconnect
actions.servers=()=>{
 const search=s.profiles.length>=5?`<label class="host-search">${ic('Search',16)}<input type="search" id="filterHosts" aria-label="搜索服务器" placeholder="搜索名称、地址或用户名" autocomplete="off" spellcheck="false"></label>`:''
 const rows=s.profiles.map(p=>{
  const current=p.id===s.p?.id&&on()
  const endpoint=p.user+'@'+(p.host.includes(':')&&!p.host.startsWith('[')?'['+p.host+']':p.host)+':'+p.port
  const name=p.name||p.host
  const label=esc(name+' · '+endpoint)
  return `<div class="host-row${current?' current':''}">
   <button class="pick grow" data-id="${esc(p.id)}" title="${label}">
    <span class="host-symbol">${ic('Server',20)}</span>
    <span class="grow host-text"><strong class="clip">${esc(name)}</strong><small class="clip">${esc(endpoint)}</small></span>
    ${current?'<span class="here">'+linkLabel(linkState())+'</span>':''}
   </button>
   ${btn('editConn','Pencil','','sm ghost','编辑连接',p.id)}
   ${current?'':btn('forget','Trash2','','sm ghost','移除记录',p.id)}
  </div>`
 }).join('')
 const d=modal('服务器',rows?
  `${search}<div class="picker">${rows}</div><p class="no-host hint" role="status" hidden>没有匹配的服务器</p>`:
  empty('Server','还没有服务器','支持 SSH 密码及 OpenSSH / PEM 私钥登录。'),
  (on()?btn('leave','Power','断开当前连接','ghost'):'')+'<div class="spacer"></div>'+btn('newConn','Plus','添加服务器','dark'),'host-list')
 $$('[data-id]',d).forEach(b=>b.onclick=()=>{close(d);act('connect',b.dataset.id)})
 const filter=$('#filterHosts',d)
 if(filter){
  const entries=$$('.host-row',d)
  filter.oninput=()=>{
   const value=filter.value.trim().toLowerCase()
   entries.forEach(r=>r.hidden=!$('.pick',r).title.toLowerCase().includes(value))
   $('.no-host',d).hidden=entries.some(r=>!r.hidden)
  }
 }
}
actions.leave=()=>{close();return disconnect()}
actions.newConn=()=>{close();act('connect')}
actions.editConn=(_,id)=>{close();return act('connect',id)}
actions.forget=async(_,id)=>{
 if(s.p?.id===id)throw Error('请先断开这台服务器')
 if(await decide('移除服务器记录？','会同时清除本机保存的密码、主机指纹和项目设置。远程文件保持不变。','移除',true)){
  const remaining=s.profiles.filter(p=>p.id!==id);await save(remaining);s.profiles=remaining;close();frame();if(s.page==='home')home();actions.servers()
 }
}
function normalize(path){
 path=path.trim().replace(/\/+/g,'/').replace(/\/$/,'')||'/'
 if(!path.startsWith('/')||path.split('/').some(n=>n==='..'||n==='.')||/[\x00-\x1f]/.test(path))throw Error('请输入服务器绝对路径，例如 /home/me/project')
 return path
}
actions.connect=async(_,id)=>{
 if(inFlight())throw Error('请先等待或取消传输')
 if(!await unsaved())return
 const p=s.profiles.find(p=>p.id===id)||{}
 const d=connectionSheet(p)
 const destination=s.nextPage;s.nextPage=null
 const clear=d.onClose
 d.onClose=()=>{clear();s.continueDeploy=false}
 d.signin=async({name,host,user,port,credentials,auth,root})=>{
  root=root?normalize(root):''
  const profileId=p.id||crypto.randomUUID()
  const same=p.host===host&&p.port===port&&p.pin?p:s.profiles.find(x=>x.host===host&&x.port===port&&x.pin)
  let pin=same?.pin||''
  if(!pin){
   d.setProgress('核验中')
   const check=await api('connect',{host,port,user})
   if(!check.verify||!check.pin)throw Error('无法验证主机指纹')
   const ok=await new Promise(resolve=>{
    const m=modal('核验服务器身份',`<div class="stack">
     <div class="trust-host">${ic('Server',18)}<strong>${esc(host)}</strong><span>端口 ${port}</span></div>
     <div class="key-print">
      <div class="spread"><span>主机指纹 · ${esc(check.algo)}</span><button type="button" class="btn ghost sm copy-pin">${ic('Copy',14)}复制指纹</button></div>
      <div class="finger">${esc(check.pin)}</div>
     </div>
     <div class="trust-note">${ic('ShieldCheck',17)}<span>请与服务商控制台或管理员提供的 SHA-256 指纹核对。只有完全一致时才能继续登录。</span></div>
    </div>`,btn('dismiss','','取消')+btn('trust','ShieldCheck','指纹一致，继续','dark'),'trust-host-dialog')
    m.initialFocus=()=>$('footer [data-act=dismiss]',m)
    $('.copy-pin',m).onclick=()=>copy(check.pin).catch(fail)
    m.onClose=()=>resolve(false);$('[data-act=trust]',m).onclick=()=>{resolve(true);close(m)}
   })
   if(!ok)return;pin=check.pin
  }
  d.setProgress('连接中')
  const details=await api('connect',{host,port,user,pin,profileId,...credentials})
  if(!details.home)throw Error('未能打开远程目录')
  reset();s.session=details.session
  let rootPath=root||details.home
  if(root&&details.sftp){const st=await api('stat',{path:root}).catch(()=>null);if(!st?.dir){rootPath=details.home;toast('找不到目标目录，已打开账户主目录。','error')}}
  const profile=activateDirectory({id:profileId,name,user,host,port,pin,auth,cmd:''},rootPath,p)
  s.profiles=[profile,...s.profiles.filter(x=>x.id!==profile.id)]
  Object.assign(s,{online:true,p:profile,root:rootPath,cwd:rootPath,project:base(rootPath),sftp:details.sftp})
  restoreTransfers(details.backgroundCopy)
  store('connection',JSON.stringify({id:profile.id,session:s.session,host,user,port,pin}))
  const landing=resume(),resumeDeploy=s.continueDeploy,remember=credentials.rememberPassword===true
  let message=details.sftp?'已连接 '+name:'仅 SSH 可用，服务器未启用 SFTP'
  let warning=''
  try{
   await save()
   if(remember){
    await api('commitPassword',{profileId})
    message+=' · 密码已保存'
   }
  }catch(e){
   warning='已连接，'+(remember?'未能保存新密码。':'未能更新本机配置。')+e.message
  }
  close(d)
  await go(null,resumeDeploy?'home':destination||landing)
  toast(warning||message,warning?'error':'')
  readStats();if(!['focus','jobs'].includes(s.page))refreshJobs().catch(fail)
  if(s.pkg&&resumeDeploy){s.continueDeploy=false;await act('preview')}
 }
}
actions.setRoot=async(_,path,{create=false,from=null,form=null}={})=>{
 if(!need()||!await unsaved())return
 if(inFlight())throw Error('请等待传输完成')
 const epoch=s.epoch,rpc=scoped()
 path=absoluteDirectory(path)
 if(path===s.root&&!create){
  if(form)close(form)
  if(from)close(from)
  return act('browse',path)
 }
 if(!s.sftp)throw Error('切换目录需要服务器开启 SFTP')
 const st=await rpc('stat',{path})
 if(create){
  if(st.exists)throw Error('该目录已经存在，请选择打开目录')
  const parent=await rpc('stat',{path:up(path)})
  if(!parent.dir||parent.link)throw Error('父目录不存在或为链接')
 }else if(!st.dir||st.link)throw Error('请选择现有的真实目录')
 const warn=hasTerminal()||s.contexts.length||s.pkg||s.ask
 const confirmed=!!from||s.p.projects?.some(x=>x.path===path)
 if((!confirmed||warn)&&!await decide(create?'新建并切换项目？':'切换项目目录？',path+'\n原项目环境与规范会保留。当前终端、待部署代码包和已选上下文将关闭，后台任务继续运行。','继续'))return
 if(epoch!==s.epoch||inFlight())throw Error('工作区状态已变化，请重试')
 if(create)await rpc('mkdir',{path})
 const profile=activateDirectory(s.p,path,s.p),sftp=s.sftp,backgroundCopy=s.backgroundCopy
 const profiles=s.profiles.map(x=>x.id===profile.id?profile:x)
 await save(profiles)
 if(epoch!==s.epoch)return
 if(form)close(form)
 if(from)close(from)
 reset()
 Object.assign(s,{online:true,p:profile,profiles,root:path,cwd:path,project:base(path),sftp,pkg:null})
 restoreTransfers(backgroundCopy)
 resume();await go(null,s.page==='focus'?'focus':'files');readStats();if(s.page!=='focus')refreshJobs().catch(fail)
 toast(create?'已创建并打开项目':'已切换到 '+base(path))
}
actions.releases=async()=>{if(!need())return;const path=join(s.root,'.vela/releases'),st=await api('stat',{path});if(!st?.dir){toast('此项目还没有部署版本');return}await act('browse',path)}
actions.options=()=>{
 const d=modal('工作台设置',`<div class="stack"><div class="spread"><div class="row"><img width="38" src="/vela.png" alt=""><div><h3>Vela</h3><div class="hint">Windows x64 · 0.5.10</div></div></div>${btn('help','CircleHelp','使用指南','sm')}</div><label>外观${themePicker()}</label>${on()?area('projectRules','给模型的项目规范',s.p.rules,4,'例如：保留既有划分，代码支持 CPU 与 CUDA。')+'<div class="hint">仅保存在此设备，请勿写入密钥。</div>':''}
 <label class="toggle-row"><span>自动刷新资源与运行日志</span><input id="poll" type="checkbox" role="switch" ${s.paused?'':'checked'}></label>
 <div class="note">本机服务仅监听 127.0.0.1。服务器资料与项目规范存放在当前用户的 %APPDATA%\\Vela 目录。可在连接窗口记住或清除本机密码。退出后连接关闭。</div></div>`,btn('quit','Power','退出 Vela','ghost')+'<div class="spacer"></div>'+btn('saveOpts','Check','完成','dark'))
 $('[data-act=saveOpts]',d).onclick=async()=>{s.paused=!$('#poll',d).checked;if(on()){s.p.rules=$('#projectRules',d).value.slice(0,6000);await save().catch(fail)}close(d);if(s.page==='monitor')renderMonitor();toast('设置已应用')}
}
actions.quit=async()=>{if(!await unsaved()||!await decide('退出 Vela？','本机连接及传输将结束，已启动的后台任务不受影响。','退出'))return;shutdownTerm();await api('quit');store('session',null);store('connection',null);document.body.innerHTML='<main style="margin:auto">'+empty('Power','Vela 已退出','可以安全地关闭此窗口。')+'</main>'}
actions.help=()=>modal('快速上手',`<div class="stack"><div class="note">Vela 通过你已有的 SSH 账号连接 Linux。文件操作需要启用 SFTP，后台任务使用 Bash、setsid、nohup 和常用 GNU 工具。</div>${[
 ['01','连接与选定目录','首次登录请核对服务器指纹。可选择「记住密码」，之后在连接窗口更换或清除。从「项目目录」新建或切换工作区，也可在文件页点击「设为项目」。请使用可信项目和低权限账号。'],
 ['02','初始化项目环境','在「运行环境」选用已有 Conda、venv，或按需为当前项目安装 PyTorch 和科学计算包。创建项目专用环境和结果接口后，可以复用环境运行不同版本。'],
 ['03','一键交给大模型','点击「复制项目说明」，自动带上当前绝对路径、环境、接口和 ZIP 规范。分享前可在自定义中隐藏路径。源码仅附上主动加入上下文的文件，分享前请复核隐私。'],
 ['04','导入与运行','拖入完整 ZIP，查看变更和入口命令。部署会创建 .vela/releases 下的新版本，不覆盖原目录。代码以当前用户权限执行，不具备沙箱隔离。'],
 ['05','专注模式','在侧栏进入专注模式。粘贴 Bash 命令并检查，按 Ctrl + Enter 提交后台任务。重新连接同一项目时恢复上次选中的记录，命令不会自动重放。'],
 ['06','调试与反馈','按 Ctrl + ` 打开终端。长任务请用后台命令，交互会话可能随断连结束。重新连接同一目录可查看记录、日志和退出码，复制反馈后交给模型。'],
 ['07','查看 GPU 进程','在「资源监控」展开设备或切到「进程」，查看 NVIDIA 计算进程。点击 PID 复制编号，点击可访问的目录打开文件。驱动、账号权限和容器隔离会影响可见范围。'],
 ['08','后台复制与移动','复制或剪切后照常粘贴。打开右上角的传输队列，等任务标为「服务器后台」即可断开连接。重连同一账号可查看进度、暂停或取消。选择「校验后移动」会在断开后继续移除已复核的原件。上传、下载和前台中转需要保持连接。']
 ].map(([n,t,x])=>'<div class="row" style="align-items:flex-start"><span class="tint">'+n+'</span><div><h3>'+t+'</h3><p class="sub">'+x+'</p></div></div>').join('')}<div class="hint">Ctrl + K 命令菜单（输入 > 检查命令，/ 打开目录）　 Ctrl + B 侧栏　 Ctrl + S 保存代码</div></div>`,'<a class="btn" href="/Vela-Quickstart.zip" download>下载示例包</a>'+btn('dismiss','','知道了','dark'))
actions.search=()=>{
 const menu=[['appearance','Moon','切换浅色与深色'],['projects','Folders','项目目录'],['projectTerminal','SquareTerminal','项目终端'],...projectList().map(p=>['prjSwitch','FolderOpen',p.name?p.name+' · '+p.path:p.path,p.path]),['connect','Plus','连接服务器'],['run','Play','运行命令'],['importZip','PackageOpen','导入 ZIP 代码包'],['context','ClipboardList','复制项目说明'],['terminal','Terminal','切换终端'],...names.map(k=>['nav',...pages[k],k]),['transfers','ArrowDownUp','传输队列'],['options','Settings','工作台设置'],['help','BookOpen','快速上手'],...s.profiles.map(p=>['connect','Server',p.name,p.id]),...s.jobs.slice(0,25).map(j=>['viewJob','Play',j.label,j.id])]
 const d=modal('快速操作','<input type="search" id="cmdq" placeholder="搜索操作、服务器、任务，或输入 > 命令" autocomplete="off"><div class="picker cmd-list"></div>')
 const list=$('.cmd-list',d),q=$('#cmdq',d);let ix=0,items=[]
 const show=()=>{list.innerHTML=items.map(([a,icon,title],i)=>'<button class="pick '+(i===ix?'sel':'')+'" data-no="'+i+'">'+ic(icon)+esc(title)+(i===ix?'<kbd>Enter</kbd>':'')+'</button>').join('')||'<p class="sub">没有匹配的操作</p>';$('.sel',list)?.scrollIntoView({block:'nearest'})}
 function select(i){if(items[i]){const [a,,,v]=items[i];close(d);act(a,v)}}
 q.oninput=()=>{ix=0;const v=q.value.trim();items=v.startsWith('>')?[['run','Terminal','检查命令　'+v.slice(1).trim(),v.slice(1).trim()]]:v.startsWith('/')?[['browse','FolderOpen','打开目录　'+v,v]]:menu.filter(m=>m.join(' ').toLowerCase().includes(v.toLowerCase()));show()};q.oninput()
 list.onclick=e=>{const b=e.target.closest('[data-no]');if(b)select(+b.dataset.no)}
 q.onkeydown=e=>{if(['ArrowDown','ArrowUp','Enter'].includes(e.key)){e.preventDefault();if(e.key==='Enter')return select(ix);ix=(ix+(e.key==='ArrowUp'?-1:1)+items.length)%(items.length||1);show()}}
}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&top()){if(!top().busy)close();return}
 if(!e.ctrlKey||top()||e.target.closest('#tty'))return
 const a=({k:'search',b:'fold','`':'terminal'})[e.key.toLowerCase()]
 if(a){e.preventDefault();act(a)}
})
window.addEventListener('pagehide',()=>{shutdownTerm();api('pagehide').catch(()=>{})})
window.addEventListener('pageshow',e=>{if(e.persisted)api('health').catch(fail)})
window.addEventListener('beforeunload',e=>{if(dirty()||inFlight()){e.preventDefault();e.returnValue=true}})
async function boot(){
 await loadAppearance()
 if(innerWidth<=830)document.body.classList.add('fold')
 try{s.profiles=await api('load')||[]}catch(e){$('#view').innerHTML=empty('WifiOff','无法打开工作台',e.message);return}
 let last
 try{last=JSON.parse(store('connection'))}catch{}
 if(last?.session){
  const p=s.profiles.find(x=>['id','host','port','pin','user'].every(k=>x[k]===last[k]))
  if(p){
   s.session=last.session
   try{
    const details=await api('session')
    Object.assign(s,{online:true,p,root:p.root,cwd:p.root,project:base(p.root),sftp:details.sftp,epoch:1})
    restoreTransfers(details.backgroundCopy)
   }catch{s.session='';store('connection',null)}
  }
 }
 await go(null,on()?resume():'home')
 if(on()){readStats();if(!['focus','jobs'].includes(s.page))refreshJobs().catch(fail)}
 let warned=false
 setInterval(()=>api('health').then(()=>warned=false).catch(e=>{if(!warned){warned=true;fail(e)}}),15000)
 const pollStats=()=>{if(on()&&!s.paused&&!document.hidden)readStats()}
 let statsTimer=setInterval(pollStats,pollMs)
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden||!on()||s.paused)return
   if(Date.now()-(s.sample.at(-1)?.ts||0)<pollMs){
     if(s.page==='monitor'&&!s.gpuSnapshot)readGpuSnapshot()
     return
   }
   clearInterval(statsTimer)
   pollStats()
   statsTimer=setInterval(pollStats,pollMs)
 })
 let lastList=Date.now()
 setInterval(()=>{if(on()&&!s.paused&&!document.hidden&&(s.jobs.some(j=>j.status==='running')||s.page==='jobs'||(['home','focus'].includes(s.page)&&Date.now()-lastList>24000))){lastList=Date.now();refreshJobs().catch(()=>{})}},3300)
}
boot().catch(fail)
