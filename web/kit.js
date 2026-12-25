import {$,$$,act,ic,btn,actions,esc,toast,fail,top,busy,close,modal,decide,input,area,pageTitle,scoped,copy,save,join,state as s,bytes} from './ui.js'
import {safe,unpack,diffLines,contextText,feedbackText,projectOutline,sourceAllowed} from './capsule.js'
import {deploy,readText} from './transfer.js'
import {enqueue,start,end} from './queue.js'
import {launch,metricFeedback} from './runs.js'
import {getLog,probe,environments} from './flow.js'
import {probeRuntime,runtimeContract,runtimeSummary} from './runtime.js'
import './kit.css'
import {zipSync,strToU8} from 'fflate'
export function lanes(){
 return '<div class="lanes">'+[
  ['context','CopyBrief','sky','复制项目说明','复制目录、环境与交付规范'],
  [s.pkg?'preview':'importZip','ImportBundle','lav',s.pkg?'查看待部署代码':'导入代码包',s.pkg?s.pkg.label:'拖入 ZIP，检查后部署到服务器'],
  ['feedback','ResultFeedback','sea','反馈运行结果','复制指标、命令与错误日志']
 ].map(([action,icon,color,name,desc])=>`<button class="lane" data-act="${action}"><span class="tint ${color}">${ic(icon,29)}</span><div class="lane-info"><h3>${esc(name)}</h3><p>${esc(desc)}</p></div></button>`).join('')+'</div>'
}
export function renderKit(){
 $('#view').innerHTML=`<div class="pane">${pageTitle('模型协作','用剪贴板和代码包与任意大模型协作。所有内容都由你决定何时分享。',btn('quick','FileArchive','预览示例'))}${lanes()}
 <div class="home-block"><div class="block-head"><h2>当前上下文</h2>${btn('nav','Plus','从文件添加','ghost sm','','files')}</div>
 <div class="card"><div class="startitem"><span class="tint">${ic('FolderCode')}</span><div class="grow"><h3>${esc(s.project||'未连接项目')}</h3><p class="clip">${esc(s.online?[s.root,selectedEnv()?.path||s.stats?.executable||s.stats?.python,s.stats?.branch].filter(Boolean).join(' · '):'连接并选择项目后，将自动补充环境和目录信息。')}</p></div>${'<div class="row kit-actions">'+btn('contextPreview','Eye','预览说明','sm')+btn('contextOptions','SlidersHorizontal','自定义','sm ghost')+'</div>'}</div>
 ${s.contexts.map((f,i)=>'<div class="startitem">'+ic('FileCode2')+'<div class="clip grow">'+esc(f.path)+'</div><small class="muted">'+f.text.length+' 字符</small>'+btn('rmContext','X','','sm ghost','移除',i)+'</div>').join('')}</div></div>
 <p class="kit-privacy">${ic('ShieldCheck',15)}<span>说明包含项目和环境的绝对路径，路径中可能含有用户名。可在「自定义」中隐藏。只附加你选中的源码。</span></p>
 <div class="home-block"><div class="block-head"><h2>部署代码</h2>${s.pkg?btn('clearPack','X','移除代码包','sm ghost'):''}</div>
 <div class="dropkit">${ic('CloudUpload',33)}<h3>${s.pkg?esc(s.pkg.label):'拖放或粘贴模型返回的 ZIP'}</h3><p class="hint">${s.pkg?s.pkg.files.length+' 个文件 · 原项目文件将被保留':'完整可运行项目，支持根目录中的 vela.json。压缩包不超过 64 MB。'}</p><div class="row">${btn('importZip','FolderOpen',s.pkg?'更换代码包':'选择代码包')}${s.pkg?btn('preview','ArrowRight','检查部署','dark'):''}</div></div>
 </div></div>`
}
import {selectedEnv} from './projects.js'
import {envLabel as runtimeLabel,envMatches} from './runs.js'
actions.rmContext=(_,i)=>{s.contexts.splice(+i,1);renderKit()}
function prepareText(title,text,fallback=false){
 const d=modal(title,'<div class="stack"><div class="note">'+(fallback?'未能自动写入剪贴板。文字已选中，请按 Ctrl+C 复制。':'已处理常见凭据。请在分享前核对路径、源码与日志，可直接编辑下方文字。')+'</div>'+area('shareText','',text,17)+'</div>','<span class="hint grow" id="nchars"></span>'+btn('exportPrompt','Download','下载 ZIP','','把编辑后的文字保存为打包的 Markdown')+btn('share','Copy','复制给大模型','dark'),'wide')
 const box=$('#shareText',d)
 box.oninput=()=>$('#nchars',d).textContent=box.value.length.toLocaleString()+' 字符'
 box.oninput()
 if(fallback)setTimeout(()=>{if(d.isConnected){box.focus();box.select()}},80)
 $('[data-act=exportPrompt]',d).onclick=()=>{
  const a=document.createElement('a')
  const data=zipSync({[title+'.md']:strToU8(box.value)},{level:6})
  a.href=URL.createObjectURL(new Blob([data],{type:'application/zip'}))
  a.download=title==='运行反馈'?'Vela-Feedback.zip':'Vela-Context.zip';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 $('[data-act=share]',d).onclick=()=>copy(box.value).then(()=>close(d)).catch(()=>{box.focus();box.select();toast('文字已选中，请按 Ctrl+C 复制')})
}
const privacy=()=>({user:s.p?.user,host:s.p?.host,knownHost:s.stats?.host,root:s.root})
const within=(promise,ms=6500)=>new Promise(resolve=>{
 const timer=setTimeout(()=>resolve(null),ms)
 Promise.resolve(promise).then(x=>{clearTimeout(timer);resolve(x)},()=>{clearTimeout(timer);resolve(null)})
})
function sourceRoot(){
 if(s.page==='focus'&&actions.focusDir)return actions.focusDir()
 const base=join(s.root,'.vela/releases/')
 if(s.cwd?.startsWith(base)){
  const rel=s.cwd.slice(base.length).split('/')[0]
  if(/^[0-9]{8}-[0-9]{6}-[0-9a-f]{10}$/.test(rel))return base+rel
 }
 return s.root
}
function suggestedCommand(paths){
 const name=['train.py','main.py','run.py','app.py','src/main.py','src/train.py'].find(p=>paths.includes(p))
 return name?'python3 -u '+name:''
}
function chosenEnvironment(choice,tools,info,target){
 if(choice)return {...choice,executable:join(choice.path,'bin/python')}
 if(tools?.project||(!tools?.executable&&info?.project)||(!tools?.executable&&target?.venv)){
  const path=join(s.root,'.venv')
  return {kind:'venv',path,executable:join(path,'bin/python')}
 }
 const executable=tools?.executable||info?.executable||''
 return executable?{kind:'system',executable}:null
}
function selectedPython(choice,tools){
 const version=String(tools?.python||choice.python||'').match(/\d+\.\d+(?:\.\d+)?/)?.[0]
 return 'Python '+(version||'版本待核实')+'（'+(choice.kind==='conda'?'Conda':'venv')+(tools?'':'，按上次选择')+'）'
}
const pathOption='<label class="check"><input type="checkbox" id="withAbsolute" checked>项目和解释器绝对路径（可能包含用户名）</label>'
async function assemble(options={}){
 const {files=s.contexts.slice(),withPaths=true,rules=s.p?.rules||s.localRules||'',notes=s.ask||''}=options
 const id=s.epoch, root=s.root, dir=sourceRoot(), rpc=scoped(), identity=privacy()
 const snapshot=s.stats, connected=s.online, warnings=[],choice=selectedEnv(),browse=s.page==='focus'?dir:s.cwd
 let info={},env={},runtime,paths=[],scope=dir===root?'项目根目录':'当前部署版本'
 if(connected) {
  const [host,target,tools,names]=await Promise.all([
   within(probe(rpc,root)),
   within(probeRuntime(rpc,root)),
   within(environments(rpc,root,choice,{brief:true}),6400),
   withPaths&&s.sftp ? within(projectOutline(rpc,dir)) : null
  ])
  if (id!==s.epoch||root!==s.root||!s.online||!envMatches(choice,selectedEnv())||dir!==sourceRoot()||browse!==(s.page==='focus'?dir:s.cwd)) throw Error('项目已切换，请重新复制当前项目说明。')
  info={...(host||snapshot||{})}
  env=tools||{}
  runtime=target
  if(!host) warnings.push(snapshot?'实时主机探测超时，设备信息取自本次连接的最近记录。':'未能确认主机和设备信息。')
  if(!target) warnings.push('本次无法核实项目运行库，请先在运行环境中检查。')
  if(!tools) warnings.push('部分依赖或工具版本未能核实。')
  if(target?.blocked)warnings.push('环境安全检查未通过，需先处理目录或权限问题。')
  if(!choice&&target&&!target.python)warnings.push('未找到可确认的 Python 3.8+，请先核对解释器和系统 venv 支持。')
  else if(!choice&&target?.venv&&!target.pip)warnings.push('当前项目 .venv 未检测到 pip，安装第三方包前需先修复。')
  if(!s.sftp)warnings.push('当前仅 SSH 可用。部署 ZIP 需要 SFTP。')
  else if(withPaths&&!names)warnings.push('未能获取项目目录清单。')
  else if(withPaths&&!names.length)warnings.push('项目中暂未识别到可列出的常见源码或入口。')
  paths=names||[]
  if(choice){
   info.python=selectedPython(choice,tools)
   if(!tools)warnings.push('本次未能核实选定的外部环境，运行前请在「运行环境」中检查。')
  }else if(runtime?.python)info.python='Python '+runtime.python+(runtime.venv?'（项目 .venv）':'（基础解释器）')
  else if(!info.python&&tools?.python)info.python=tools.python
  const cuda=env.cuda?.match(/(?:CUDA Version:\s*|release\s+)(\d+(?:\.\d+)*)/i)
  if(cuda)info.cuda=(/^CUDA Version:/i.test(cuda[0])?'驱动报告 CUDA 上限 ':'CUDA Toolkit ')+cuda[1]
  if(dir!==root){delete info.commit;warnings.push('源码清单来自当前发布目录，项目中的已有数据通过 VELA_PROJECT_ROOT 引用。')}
 }else warnings.push('离线说明。当前没有连接服务器，环境、数据和代码路径均未实测。')
 const text=contextText({
   project:s.project||'新项目',probe:info,files,paths,env,runtime:choice?null:runtime,
   locations:connected?{root,browse,source:dir,environment:chosenEnvironment(choice,env,info,runtime),showAbsolute:options.withAbsolute!==false}:null,
   command:options.command??suggestedCommand(paths),rules,notes,identity,scope,warnings,
   runtimeInfo:runtimeSummary(runtime).split('。')[0],contract:runtimeContract
 })
 if(id!==s.epoch||root!==s.root)throw Error('项目已切换，请重新复制。')
 return text
}
let preparing
// Trigger the clipboard call inside the user's click when the WebView supports a
// deferred ClipboardItem. Slower probes should not cost a second permission click.
async function putBrief(work){
 if(typeof ClipboardItem!=='undefined'&&navigator.clipboard?.write){
  try{
   const data=work.then(text=>new Blob([text],{type:'text/plain'}))
   data.catch(()=>{})
   await navigator.clipboard.write([new ClipboardItem({'text/plain':data})])
   await work
   toast('项目说明已复制，可粘贴给大模型')
   return
  }catch{}
 }
 const text=await work
 try{await copy(text)}catch{prepareText('项目说明',text,true)}
}
async function brief(b,preview){
 if(preparing===s.epoch)return
 const id=s.epoch
 preparing=id
 const desc=b?.querySelector('p'),label=desc?.textContent
 if(desc)desc.textContent=s.online?'正在核对环境、依赖和目录…':'正在准备部署规范…'
 if(b){b.disabled=true;b.classList.add('gathering');b.setAttribute('aria-busy','true')}
 try{
  const work=assemble()
  if(preview)prepareText('项目说明',await work)
  else await putBrief(work)
 }finally{
  if(preparing===id)preparing=undefined
  if(desc)desc.textContent=label
  if(b){b.disabled=false;b.classList.remove('gathering');b.removeAttribute('aria-busy')}
 }
}
actions.context=b=>brief(b,false)
actions.contextPreview=b=>brief(b,true)
async function suggest(d) {
 const target=$('#pickFiles',d)
 if(!target)return
 const rpc=scoped(),here=join(s.root,'.vela/releases/')
 const versions=[s.root]
 if(s.cwd!==s.root && s.cwd.startsWith(here)) versions.unshift(here+s.cwd.slice(here.length).split('/')[0])
 const title=dir=>dir===s.root?'项目根目录':'当前部署版本'
 try{
  const groups=await Promise.all(versions.map(async dir=>{
   const root=(await rpc('list',{path:dir})).entries
   const pick=root.filter(f=>!f.dir&&!f.link&&f.size<=40000&&sourceAllowed(f.name)&&!/[\\/]/.test(f.name)&&!/(auth|password|privat|tokens?|secrets?|config\.local|apikey|passw[d]|creds?)/i.test(f.name)&&/^[^.].*\.(?:py|js|ts|rs|go|sh|toml|md|java|cpp|h|tsx|jsx)$|^(requirements\.txt|Dockerfile|Makefile|vela\.json)$/i.test(f.name)&&!s.contexts.find(a=>a.path===f.name)).slice(0,32)
   return {dir,pick}
  }))
  if(!d.isConnected)return
  const files=groups.flatMap(g=>g.pick.map(f=>({...f,dir:g.dir})))
  if(!files.length){target.remove();return}
  target.innerHTML='<details><summary>'+ic('Plus',14)+' 快速选择源码<span class="muted tiny"> · '+files.length+' 个候选</span></summary><div class="sources">'+groups.map(g=>g.pick.length?'<div class="hint">'+title(g.dir)+'</div>'+files.map((f,i)=>f.dir===g.dir?'<label class="check"><input type="checkbox" data-pick="'+i+'"><span class="clip grow">'+esc(f.name)+'</span><span class="hint">'+bytes(f.size)+'</span></label>':'').join(''):'').join('')+'</div></details>'
  d.extraSources=files
 }catch(e){target.textContent='无法列出源码，可在文件编辑器中添加。'}
}
async function extraSources(d,files){
 const picks=$$('[data-pick]:checked',d).map(c=>d.extraSources[+c.dataset.pick])
 if(picks.length>16)throw Error('单次最多选择 16 项')
 if(new Set(picks.map(f=>f.name)).size!==picks.length)throw Error('请在两个版本之间选择同名文件中的一个')
 const rpc=scoped()
 for(const f of picks){
  const path=join(f.dir,f.name),st=await rpc('stat',{path})
  if(!st.exists||st.link||st.mtime!==f.mtime||st.size!==f.size)throw Error(f.name+' 已更改，请重新选择')
  const text=await readText(rpc,path,40000)
  if(/-----BEGIN [A-Z0-9 -]*PRIVATE KEY-----/i.test(text))throw Error('此文件可能包含私钥，请取消选择 '+f.name)
  files.push({path:f.name,text})
 }
 if(files.reduce((n,f)=>n+f.text.length,0)>80000)throw Error('上下文源码合计超过 8 万字符，请减少附件')
 return files
}
actions.contextOptions=async()=>{
 const epoch=s.epoch
 const d=modal('自定义说明',`<div class="stack">${area('ask','希望模型完成什么？',s.ask||'',3,'例如，检查标签泄漏，保留原始划分，先跑一轮验证。')}
 ${area('rules','项目规范',s.p?.rules||s.localRules||'',3,'例如，支持 --dataset 和 --device，输出 AP、AUC 及每轮损失。')}
 ${input('reference','已有运行命令（可选）','','python3 -u train.py')}
 <div class="line"></div>
 <div class="row"><strong>包含的内容</strong><div class="spacer"></div><span class="hint">${s.online?'自动附上已检测的运行环境':'离线生成交付规范'}</span></div>
 ${s.online?pathOption:''}
 ${s.online&&s.sftp?'<label class="check"><input type="checkbox" id="withPaths" checked>常见代码目录和文件名</label>':''}
 <div class="col">${s.contexts.map((f,i)=>'<label class="check"><input type="checkbox" data-context="'+i+'" checked>'+ic('FileCode2',15)+'<span class="clip">'+esc(f.path)+'</span></label>').join('')||'<div class="hint">尚未附加源码。可在文件编辑器中选取要给模型的文件。</div>'}</div>
 ${s.online&&s.sftp?'<div id="pickFiles" class="hint">正在匹配可选源码…</div>':''}
 <div class="note">目标和规范可留空。目标仅在当前连接有效，规范保存在本机，其他选择仅用于本次预览。</div></div>`,btn('dismiss','','取消')+btn('generate','ArrowRight','预览说明','dark'))
 void suggest(d)
 const submit=$('[data-act=generate]',d)
 submit.onclick=()=>busy(submit,async()=>{
  s.ask=$('#ask',d).value
  const rules=$('#rules',d).value,command=$('#reference',d).value,files=$$('[data-context]:checked',d).map(c=>s.contexts[+c.dataset.context])
  await extraSources(d,files)
  if(epoch!==s.epoch||!d.isConnected)return
  if(s.p){s.p.rules=rules.slice(0,6000);await save()}else s.localRules=rules
  const msg=await assemble({files,withAbsolute:!!$('#withAbsolute',d)?.checked,withPaths:!!$('#withPaths',d)?.checked,rules,command:command||undefined,notes:s.ask})
  if(epoch!==s.epoch||!d.isConnected)return
  close(d);prepareText('项目说明',msg)
 }).catch(fail)
}
async function buildFeedback(j,log,notes,showAbsolute){
 const {root,epoch,cwd}=s
 const choice=selectedEnv()
 const probe={...s.stats}
 let env,locations
 if(s.online){
  // Only probe the currently approved prefix, never a historical job path.
  const tools=(!j||!j.system)&&await within(environments(scoped(),root,choice,{brief:true}),5300)
  if(epoch!==s.epoch||root!==s.root||!envMatches(choice,selectedEnv()))throw Error('项目或环境已切换，请重新准备反馈。')
  const current=chosenEnvironment(choice,tools,probe)
  const environment=j?j.environment:current
  const same=!j||!!(tools&&environment?.executable&&environment.executable===tools.executable)
  if(same&&tools){
   env=tools
   probe.python=choice?selectedPython(choice,tools):tools.python||probe.python
  }else probe.python=''
  locations={root,source:j?j.cwd:sourceRoot(),browse:j?null:cwd,environment,output:j?.outputDir,job:!!j,showAbsolute}
 }
 const job=j?.system&&j.cmd.length>2048?{...j,cmd:'[已略去环境初始化脚本]'}:j
 return feedbackText({project:s.project,probe,env,locations,job,log,identity:privacy(),contract:runtimeContract,notes})
}
actions.feedback=async(_,id)=>{
 const opened=s.epoch
 if(!s.online||!s.jobs.length){
  const d=modal('反馈运行结果','<div class="stack"><p class="hint">当前没有已记录的任务。可以直接粘贴终端输出，整理为下一轮调试说明。</p>'+area('raw','运行日志','',10,'粘贴日志或错误信息…')+(s.online?pathOption:'')+'</div>',btn('dismiss','','取消')+btn('manual','ArrowRight','预览反馈','dark'))
  const next=$('[data-act=manual]',d)
  next.onclick=()=>busy(next,async()=>{
   const text=$('#raw',d).value.trim()
   if(!text){toast('请先粘贴日志');return}
   if(opened!==s.epoch)throw Error('项目已切换，请重新准备反馈。')
   const report=await buildFeedback(null,text,'',!!$('#withAbsolute',d)?.checked)
   if(!d.isConnected)return
   close(d);prepareText('运行反馈',report)
  }).catch(fail)
  return
 }
 const job=s.jobs.find(j=>j.id===id)||s.jobs[0]
 const d=modal('反馈运行结果','<div class="stack"><label>选择运行记录<select id="selectJob">'+s.jobs.map((x,i)=>'<option value="'+i+'" '+(x===job?'selected':'')+'>'+esc(x.label+' · '+new Date(x.started).toLocaleString('zh-CN'))+'</option>').join('')+'</select></label>'+area('feedbackNote','你想进一步解决什么？','',4,'可选。比较验证指标，解释改动或修复错误。')+pathOption+'<div class="hint">提取命令、退出码、环境、可用的数值指标与日志末段。可在下一步编辑。</div></div>',btn('dismiss','','取消')+btn('feedbackNext','ArrowRight','预览反馈','dark'))
 const jobs=s.jobs.slice(),b=$('[data-act=feedbackNext]',d)
 b.onclick=()=>busy(b,async()=>{
  if(opened!==s.epoch)throw Error('项目已切换，请重新选择任务。')
  const j=jobs[+$('#selectJob',d).value],rpc=scoped(),epoch=s.epoch
  const [raw,summary]=await Promise.all([getLog(rpc,s.root,j.id),within(metricFeedback(rpc,j),4000)])
  if(s.epoch!==epoch)throw Error('项目已切换，请重新选择任务。')
  const log=summary?raw+'\n\n'+summary:raw
  const text=await buildFeedback(j,log,[$('#feedbackNote',d).value,s.p?.rules&&'项目约定\n'+s.p.rules].filter(Boolean).join('\n'),$('#withAbsolute',d).checked)
  if(!d.isConnected)return
  close(d);prepareText('运行反馈',text)
 }).catch(fail)
}
async function importFile(file){
 if(!file||!file.name.toLowerCase().endsWith('.zip')||file.size>64*1024*1024)throw Error('请选择不超过 64 MB 的 ZIP 文件')
 const bytes=new Uint8Array(await file.arrayBuffer())
 s.pkg=await unpack(bytes);s.continueDeploy=false;act('redrawHome')
 if(s.page==='kit')renderKit()
 await act('preview')
}
actions.quick=b=>busy(b,async()=>{const r=await fetch('/Vela-Quickstart.zip');if(!r.ok)throw Error('无法载入示例');return importFile(new File([await r.blob()],'Vela-Quickstart.zip'))})
actions.clearPack=()=>{s.pkg=null;renderKit()}
actions.importZip=()=>{
 const picker=document.createElement('input');picker.type='file';picker.accept='.zip'
 picker.onchange=()=>importFile(picker.files[0]).catch(fail);picker.click()
}
let dragTimer
document.addEventListener('dragover',e=>{
 if(!e.dataTransfer.types.includes('Files'))return
 e.preventDefault()
 if(top()||e.target.closest('#vela-files'))return
 document.body.classList.add('dragging');clearTimeout(dragTimer);dragTimer=setTimeout(()=>document.body.classList.remove('dragging'),160)
})
document.addEventListener('paste',e=>{
 if(top()||!['home','kit'].includes(s.page)||e.target.closest('#tty,input,textarea,[contenteditable]'))return
 const files=e.clipboardData?.files
 if(files?.length===1&&/\.zip$/i.test(files[0].name)){
  e.preventDefault();importFile(files[0]).catch(fail)
 }
})
document.addEventListener('drop',e=>{
 e.preventDefault();document.body.classList.remove('dragging')
 if(top()||e.target.closest('#vela-files'))return
 if(e.dataTransfer.files.length!==1){toast('请拖入一个 ZIP 代码包');return}
 importFile(e.dataTransfer.files[0]).catch(fail)
})
async function compare(api,path,text){
 const m=await api('stat',{path})
 if(!m.exists)return '<span class="blue">项目根目录中没有同名文件</span>\n\n'+esc(text)
 if(m.link||m.dir||m.size>98304||text.length>98304)throw Error('对比仅支持 96 KB 以内的普通文本文件')
 const old=await readText(api,path,98304)
 const parts=diffLines(old,text,{timeout:600,maxEditLength:1600})
 if(!parts)throw Error('改动过多，请直接阅读代码')
 return parts.map(p=>'<span class="'+(p.added?'ins':p.removed?'del':'')+'">'+esc(p.value)+'</span>').join('')
}
actions.preview=async()=>{
 const pkg=s.pkg;if(!pkg)return act('importZip')
 const epoch=s.epoch,choice=selectedEnv()
 let current=0
 const files=pkg.files,total=files.reduce((n,f)=>n+f.data.length,0)
 const d=modal('检查代码包',`<div class="stack"><div class="row"><div class="tint lav">${ic('FileArchive')}</div><div class="grow"><h3 class="clip">${esc(pkg.label)}</h3><div class="hint">${files.length} 个文件 · ${bytes(total)} · ${s.online?esc(s.p.name):'离线预览'}</div></div>${s.online?btn('compare','FileDiff','对比原文件','sm'):''}</div>
 <div class="diffgrid"><div class="tree">${files.map((f,i)=>'<button data-item="'+i+'" title="'+esc(f.path)+'">'+ic('FileCode2',15)+'<span>'+esc(f.path)+'</span></button>').join('')}</div><pre id="pkgCode"></pre></div>
 ${pkg.notes?'<div class="hint" style="white-space:pre-wrap;max-height:80px;overflow:auto">'+esc(pkg.notes)+'</div>':''}
 ${input('cmdPkg','启动命令',pkg.cmd,'可留空，仅部署代码') }
 ${s.online?`<div class="note">版本会放入 ${esc(join(s.root,'.vela/releases/'))} 下的新目录。<br>${esc(runtimeLabel(choice))}<br>新目录不限制代码权限，请确认你信任文件和命令，再运行。</div>`:'<div class="note">连接服务器后可以部署。代码包暂存在当前窗口，原始文件保留。</div>'}
 <div id="deployProgress" hidden><div class="hint"></div><progress max="1" value="0" style="width:100%"></progress></div>
 </div>`,btn('dismiss','','关闭')+'<div class="spacer"></div>'+(s.online?btn('stage','CloudUpload','仅部署')+btn('deployRun','Play','部署并运行','dark'):btn('connectPack','Cable','连接并继续','dark')),'wide')
 function preview(i){
  current=i;const file=files[i],pre=$('#pkgCode',d)
  $$('[data-item]',d).forEach(b=>b.classList.toggle('sel',+b.dataset.item===i))
  const bin=file.data.subarray(0,1024).includes(0)
  pre.textContent=bin?'二进制文件 · '+bytes(file.data.length):new TextDecoder().decode(file.data.subarray(0,102400))+(file.data.length>102400?'\n…预览前 100 KB':'')
  pre.scrollTop=pre.scrollLeft=0
 }
 $$('[data-item]',d).forEach(b=>b.onclick=()=>{preview(+b.dataset.item);if(cb){diff=false;cb.innerHTML=ic('FileDiff',15)+'对比原文件'}})
 preview(Math.max(0,files.findIndex(f=>f.path.endsWith('.py'))))
 const val=()=>$('#cmdPkg',d).value.trim()
 const cb=$('[data-act=compare]',d);let diff=false
 const cong=$('[data-act=connectPack]',d)
 if(cong){cong.onclick=()=>{s.continueDeploy=true;pkg.cmd=val();close(d);act('connect',s.profiles[0]?.id||'')};return}
 cb.onclick=()=>busy(cb,async()=>{
  if(diff){diff=false;preview(current);cb.innerHTML=ic('FileDiff',15)+'对比原文件';return}
  const ix=current,f=files[ix]
  if(!safe(f.path)||f.data.includes(0))throw Error('该文件不支持对比')
  const rpc=scoped()
  let parent=s.root
  for(const name of f.path.split('/').slice(0,-1)){
    parent=join(parent,name)
    const st=await rpc('stat',{path:parent})
    if(st.link)throw Error('不会通过链接读取原项目文件')
    if(!st.exists)break
  }
  const html=await compare(rpc,join(s.root,f.path),new TextDecoder().decode(f.data))
  if(current===ix){$('#pkgCode',d).innerHTML=html;cb.innerHTML=ic('File',15)+'查看代码';diff=true}
 }).catch(fail)
 const buttons=$$('footer [data-act=stage],footer [data-act=deployRun]',d)
 for(const button of buttons)button.onclick=()=>busy(button,async()=>{
  const run=button.dataset.act==='deployRun',cmd=val()
  if(epoch!==s.epoch||!envMatches(choice,selectedEnv()))throw Error('项目或环境已变更，请重新核对部署目标')
  if(run&&!cmd)throw Error('请先填写启动命令，或选择仅部署')
  if(!s.sftp)throw Error('服务器需要启用 SFTP 才能部署')
  if(run&&!await decide('确认部署并执行？',s.p.name+' · '+s.root+'\n'+runtimeLabel(choice)+'\n\n'+cmd+'\n\n代码将以 '+s.p.user+' 账号权限运行。请确认已检查压缩包及其来源。','部署并运行'))return
  if(epoch!==s.epoch||!envMatches(choice,selectedEnv()))throw Error('项目或环境已变更，请重新核对部署目标')
  const other=buttons.find(x=>x!==button);other.disabled=true
  const rec=enqueue('deploy',pkg.label,join(s.root,'.vela/releases'),total,files.length)
  const opts=start(rec)
  const progress=$('#deployProgress',d);progress.hidden=false
  progress.innerHTML='<div class="hint">准备版本目录…</div><div class="row"><progress max="1" value="0" style="width:100%"></progress>'+btn('transfers','ArrowDownUp','传输详情','sm ghost')+btn('cancelPackage','','取消部署','sm ghost')+'</div>'
  const stop=$('[data-act=cancelPackage]',progress)
  stop.onclick=()=>act('cancelTransfer',rec.id)
  let target
  try{
   target=await deploy(scoped(),s.root,files,{...opts,onPhase:(phase,info)=>{
    opts.onPhase(phase,info)
    if(phase==='finalize'){stop.disabled=true;$('.hint',progress).textContent='正在发布版本…'}
   },onProgress:(n,m,path)=>{
    opts.onProgress(n,m,path);$('progress',progress).value=n/(m||1);$('.hint',progress).textContent=path+' · '+bytes(n)+' / '+bytes(m)
   }})
   end(rec);pkg.cmd=cmd;s.pkg=null
  }catch(e){end(rec,e);progress.hidden=true;if(e.name==='AbortError'){toast('已取消部署');return}throw e}finally{other.disabled=false}
  close(d);s.cwd=target;act('redrawHome');if(s.page==='kit')renderKit()
  if(run){
   try{await launch(cmd,pkg.label,{cwd:target,env:choice});if(s.page!=='focus')await act('nav','jobs')}catch(e){await act('browse',target);throw Error('已部署，请先检查运行记录，避免重复启动。'+e.message)}
  }else{toast('已部署到新版本目录');await act('browse',target)}
 }).catch(fail)
}
