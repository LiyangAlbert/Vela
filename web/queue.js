import {fileName} from './file-name.js'
import './queue.css'
import {transfers as pool} from './task-pool.js'
import {$,actions,bytes,close,copy,decide,empty,esc,ic,modal,state as s,up,act} from './ui.js'
import {active,begin,checkpoint,duration,finish,phase,progress,record,snapshot,togglePause} from './transfer-stats.js'
import {backgroundTracker} from './background.js'

const kindName={upload:'上传',download:'下载',deploy:'部署',copy:'复制',move:'移动',mkdir:'创建目录'}
const symbols={upload:'ArrowUpFromLine',download:'ArrowDownToLine',deploy:'Package',copy:'Copy',move:'ArrowRightLeft',mkdir:'FolderPlus'}
const phaseName={prepare:'准备中',submitting:'正在提交后台',picker:'选择保存位置',confirm:'等待确认',verify:'校验续传文件',scan:'正在扫描目录'}
const retries=new WeakMap()
export function enableRetry(t,retry){retries.set(t,retry)}
export function setTarget(t,path,name){t.path=path;t.name=name;changed(true)}
const rate=value=>value==null?'—':bytes(value)+'/s'
const when=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
const find=id=>s.transfers.find(t=>t.id===id)
const locked=item=>['submitting','finalize','cleanup'].includes(item.phase)||!!(item.pending||item.request||item.stale)
const paused=t=>t.background?t.bgPaused:!!t.resume
const dated=t=>new Date(t).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const splitPath=item=>item.kind==='deploy'||item.folder?item.path:up(item.path)
function routeLabel(item){
  if(item.background)return '<span class="tq-route tq-direct" title="重连同一账户可继续查看">服务器后台</span>'
  if(item.route==='server')return '<span class="tq-route tq-direct" title="文件内容在服务器内复制，请保持连接">服务器内复制</span>'
  if(item.route==='relay')return '<span class="tq-route" title="文件经本机读写，速度受网络带宽影响">本机中转 · SFTP</span>'
  return ''
}
function statusText(item){
  if(item.stale)return '等待同步'
  if(item.interrupted)return '已中断'
  const request=item.request||item.pending
  if(request&&active(item))return {pause:'正在暂停',resume:'正在恢复',cancel:'正在取消'}[request]
  if(item.bgPaused)return '已暂停'
  if(item.status==='success'&&item.browser)return '已交给浏览器'
  if(item.status!=='running')return {queued:'等待中',cancelled:'已取消',skipped:'已跳过',success:'已完成',failed:'失败'}[item.status]
  if(item.controller?.signal.aborted)return '正在取消'
  if(item.resume)return item.route==='server'?'已暂停 · 最长 10 分钟':'已暂停'
  if(item.phase==='compare')return '正在校验副本'
  if(item.phase==='cleanup')return '正在复核并移除原件'
  if(item.verifiedMove&&item.phase==='transfer')return '正在复制'
  if(item.phase==='finalize')return {upload:'正在写入目标',download:'正在保存',deploy:'正在发布版本',copy:'正在保存副本',move:'正在移动'}[item.kind]||'正在保存'
  return phaseName[item.phase]||'正在'+kindName[item.kind]
}

let renderOpen,frame,generation=0
const backend=backgroundTracker(changed,()=>!!renderOpen)
export const watchBackground=()=>backend.refresh()
export const stopBackground=()=>backend.stop()
export const trackBackground=(item,job)=>backend.track(item,job)
export function updateBackgroundBadge(){
  if(!s.backgroundCopy)return
  const button=$('#bar [data-act=transfers]')
  if(!button)return
  const count=s.transfers.filter(t=>t.background&&active(t)).length
  let badge=$('.tq-badge',button)
  if(count){
    if(!badge){
      badge=document.createElement('span')
      badge.className='tq-badge'
      badge.setAttribute('aria-hidden','true')
      button.append(badge)
    }
    const label=count>99?'99+':String(count)
    if(badge.textContent!==label)badge.textContent=label
  }else badge?.remove()
  const label=count?'传输队列 · '+count+' 项后台任务':'传输队列'
  if(button.title!==label){button.title=label;button.setAttribute('aria-label',label)}
}
function changed(structure=false){
  if(structure)generation++
  if(frame)return
  frame=requestAnimationFrame(()=>{
    frame=0
    updateBackgroundBadge()
    showProgress()
    renderOpen?.()
  })
}

// Creation and start are distinct: a batch can wait for the previous file,
// or be cancelled without ever making a request to the server.
export function enqueue(...args){
  const item=record(...args)
  s.transfers.push(item)
  changed(true)
  return item
}
export function start(item){
  begin(item)
  changed(true)
  return {
    signal:item.controller.signal,
    checkpoint:()=>checkpoint(item),
    onRoute(route){item.route=route;changed(true)},
    onPlan({files,total}){item.files=files;item.total=total;changed()},
    onCompleted(count){
      if(Number.isSafeInteger(count)&&count>item.completed&&count<=item.files){
        item.completed=count
        changed()
      }
    },
    onPhase(next,info){phase(item,next,info);changed(!!info?.target)},
    onProgress(...args){
      progress(item,...args)
      if(!item.tick||Date.now()-item.tick>250){item.tick=Date.now();changed()}
    },
    onFileDone(){item.completed++}
  }
}
export function end(item,error){
  const status=!error?'success':error.name==='AbortError'?'cancelled':'failed'
  if(!error)retries.delete(item)
  finish(item,status,status==='failed'?String(error.message||error).slice(0,800):'')
  changed(true)
}
export function skip(item){
  finish(item,'skipped')
  changed(true)
}

export function showProgress(){
  const node=$('#vf-progress')
  if(!node)return
  const current=s.transfers.find(t=>t.status==='running')
  $('#vela-files')?.classList.toggle('fm-busy',!!current)
  if(!current){node.replaceChildren();return}
  let button=$('button',node)
  if(!button){
    button=document.createElement('button')
    button.dataset.act='transfers'
    node.append(button)
  }
  const info=snapshot(current)
  button.title=current.name
  button.textContent=[statusText(current),info.pct==='—'?'':info.pct,info.speed==null?'':rate(info.speed)].filter(Boolean).join(' · ')
}

actions.cancelTransfer=(_,id)=>{
  const t=find(id)
  if(t?.background)return active(t)&&!locked(t)&&backend.control(t,'cancel')
  if(t?.status==='queued')finish(t,'cancelled')
  else if(t?.status==='running'&&!locked(t))t.controller?.abort()
  changed(true)
}
actions.tqPause=(_,id)=>{
  const t=find(id)
  if(t?.background)return active(t)&&!locked(t)&&backend.control(t,paused(t)?'resume':'pause')
  if(t){togglePause(t);changed(true)}
}
actions.tqSync=watchBackground
actions.tqForget=(_,id)=>backend.control(find(id),'forget')
actions.tqRetry=(b,id)=>{
  const t=find(id),retry=retries.get(t)
  if(!retry)return
  retries.delete(t)
  changed(true)
  return retry()
}
actions.tqStopAll=async()=>{
  const tasks=s.transfers.filter(t=>active(t)&&!locked(t))
  if(!tasks.length||!await decide('取消队列中的任务？','将取消 '+tasks.length+' 项任务。已完成的文件会保留，正在保存的文件将继续保存。','取消任务',true))return
  for(const t of tasks){
    if(!active(t)||locked(t)||!s.transfers.includes(t))continue
    if(t.background){if(await backend.control(t,'cancel')===false)break}
    else if(t.status==='queued')finish(t,'cancelled')
    else t.controller?.abort()
  }
  changed(true)
}
actions.tqCopy=(_,id)=>{
  const item=find(id)
  if(item)return copy(item.path)
}
actions.tqOpen=(b,id)=>{
  const item=find(id)
  if(!item||!s.online||!s.sftp)return
  close(b.closest('.veil'))
  return act('browse',splitPath(item))
}
actions.tqClear=async()=>{
  const ended=new Set(s.transfers.filter(t=>!active(t)))
  const remote=[...ended].filter(t=>t.background)
  if(remote.length&&!await decide('清除已结束的记录？','将清除 '+ended.size+' 条记录，其中 '+remote.length+' 条保存在服务器上。不会删除文件或停止正在进行的任务。','清除记录'))return
  s.transfers=s.transfers.filter(t=>t.background||!ended.has(t))
  changed(true)
  for(const t of remote)if(await backend.control(t,'forget')===false)break
}

function remote(item){
  const label={upload:'上传至',download:'下载自',deploy:'版本目录',copy:'复制至',move:'移动至',mkdir:'目录'}[item.kind]
  const open=s.sftp&&item.status==='success'
  const folder=open?`<button data-act="tqOpen" data-val="${item.id}" title="打开服务器目录" aria-label="打开服务器目录">${ic('FolderOpen',15)}</button>`:ic('Folder',14)
  return `<div class="tq-remote">${folder}<span>${label}</span>${fileName(item.path)}
    <button data-act="tqCopy" data-val="${item.id}" title="复制远程路径" aria-label="复制远程路径">${ic('Copy',14)}</button></div>`
}
function runningBody(){
  const stat=(title,key)=>`<div><dt class="tq-${key}-label">${title}</dt><dd class="tq-${key}"></dd></div>`
  return `<div class="tq-meter" role="progressbar" aria-label="传输进度" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <dl class="tq-stats">${stat('传输速度','speed')}${stat('预计剩余','eta')}${stat('已用时间','elapsed')}</dl>
    <div class="tq-extra" hidden></div>`
}
function row(t){
  const running=t.status==='running'
  const doneText=t.status==='success'?(t.browser?'已交给浏览器':kindName[t.kind]+'完成'):statusText(t)
  const value=t.total==null?'大小未知':bytes(t.total)
  const detail=[kindName[t.kind]]
  if(t.kind!=='move'||t.total!=null)detail.push(t.status==='success'||!t.done?value:bytes(t.done)+' / '+value)
  if(t.verifiedMove&&t.status==='success')detail.push(t.kept?'已校验 · 保留原件':'副本已校验')
  if(!active(t)&&t.started!=null){
    const {elapsed,average}=snapshot(t)
    detail.push(duration(elapsed))
    if(average&&(t.kind!=='move'||t.route))detail.push((t.route?'平均复制速度 ':'平均 ')+rate(average))
    if(t.ended)detail.push(t.background?dated(t.ended):when(t.ended))
  }
  if(t.kind==='deploy'||t.files>1)detail.push(t.completed+' / '+t.files+' 个文件')
  if(t.resumed>0)detail.push('续传 '+bytes(t.resumed))
  const meta=running?'':detail.join(' · ')
  const cancel=active(t)?`<button class="tq-stop" data-act="cancelTransfer" data-val="${t.id}" title="取消${kindName[t.kind]}" aria-label="取消${kindName[t.kind]} ${esc(t.name)}" ${locked(t)?'disabled':''}>${ic('X',15)}</button>`:''
  const forget=t.background&&!active(t)?`<button class="tq-stop" data-act="tqForget" data-val="${t.id}" title="移除服务器记录，保留文件" aria-label="移除记录 ${esc(t.name)}" ${t.pending?'disabled':''}>${ic('X',15)}</button>`:''
  const pauseText=paused(t)?'继续':'暂停'
  const pause=running&&(t.background||['upload','download','copy'].includes(t.kind)||t.verifiedMove)||t.background&&t.status==='queued'
  const remaining='<span class="tq-left"></span>'
  const state=running?'<strong class="tq-pct"></strong>':
    `<span class="tq-state">${t.status==='success'?ic('CircleCheck',14):t.status==='failed'?ic('CircleAlert',14):''}${doneText}</span>`
  return `<article class="tq-item tq-${t.kind}" data-status="${t.status}" data-id="${t.id}" ${t.background?'data-background="'+esc(t.background)+'" data-paused="'+paused(t)+'"':''}>
   <div class="tq-line">
     <span class="tq-glyph">${ic(symbols[t.kind],running?20:16)}</span>
     <div class="tq-file"><div class="tq-title"><span class="tq-name" title="${esc(t.name)}">${fileName(t.name,{title:false})}</span>${routeLabel(t)}</div>
       <div class="tq-meta" title="${t.started!=null?'开始于 '+dated(t.started):''}">${running?'<span class="tq-size"></span>'+(t.background?'':remaining):meta}</div></div>
     ${state}${pause?`<button class="tq-pause" data-act="tqPause" data-val="${t.id}" title="${pauseText}传输" aria-label="${pauseText}传输" ${locked(t)?'disabled':''}>${ic(paused(t)?'Play':'Pause',15)}</button>`:''}${cancel}${forget}
     ${!active(t)&&retries.has(t)?`<button class="tq-retry" data-act="tqRetry" data-val="${t.id}">${ic('RotateCcw',13)}重试</button>`:''}
   </div>
   ${running?runningBody():''}
   ${t.error?'<div class="tq-error">'+esc(t.error)+'</div>':''}
   ${t.background&&active(t)?'<div class="tq-stamp">'+(t.started?'开始于 '+dated(t.started):'')+(running?remaining:'')+'</div>':''}
   ${t.from&&(t.background||t.status!=='queued')?'<div class="tq-extra tq-from">原位置 · <bdi dir="ltr">'+esc(t.from)+'</bdi></div>':''}
   ${t.status==='queued'&&!t.background?'':remote(t)}
   ${!running&&t.localName&&t.localName!==t.name?'<div class="tq-extra">本地文件名 · '+esc(t.localName)+'</div>':''}
  </article>`
}
function tick(node,t,now){
  const {elapsed,speed,eta,done,total,pct}=snapshot(t,now)
  const meter=$('.tq-meter',node)
  const text=(sel,str)=>{const el=$(sel,node);if(el.textContent!==str)el.textContent=str}
  const count=t.kind==='deploy'||t.files>1?' · '+t.completed+' / '+t.files+' 个文件':''
  const size=total==null?'':' · '+bytes(done)+' / '+bytes(total)
  text('.tq-size',statusText(t)+size+count)
  text('.tq-left',t.phase==='transfer'&&t.kind!=='deploy'&&total>done?' · 剩余 '+bytes(total-done):'')
  text('.tq-pct',pct)
  const step=t.phase==='compare'?'校验':t.phase==='cleanup'?'复核':t.route&&t.phase==='transfer'?'复制':''
  text('.tq-speed-label',step?step+'速度':'传输速度')
  text('.tq-eta-label',step?step+'剩余':'预计剩余')
  text('.tq-speed',rate(speed))
  text('.tq-eta',eta==null?'—':duration(eta,true))
  text('.tq-elapsed',duration(elapsed))
  const extra=t.background&&t.current?'当前文件 · '+t.current:t.phase==='compare'?'逐字节比对 · '+(t.current||t.name):t.phase==='verify'?'正在核对服务器上的临时文件':t.current&&t.phase==='transfer'?(t.route?'正在复制 · ':'正在传输 · ')+t.current:
    t.resumed?'已从 '+bytes(t.resumed)+' 处续传':t.localName&&t.localName!==t.name?'本地文件名 · '+t.localName:''
  text('.tq-extra',extra)
  $('.tq-extra',node).hidden=!extra
  const stop=$('.tq-stop',node)
  stop.disabled=locked(t)||!!t.controller?.signal.aborted
  const pause=$('.tq-pause',node)
  if(pause)pause.disabled=stop.disabled||!['transfer','verify','scan','compare'].includes(t.phase)
  if(total!=null){
    meter.setAttribute('aria-valuenow',String(parseFloat(pct)))
    $('i',meter).style.width=pct
  }else{
    meter.removeAttribute('aria-valuenow')
    $('i',meter).style.width=''
  }
}
function group(title,tasks,limit=Infinity,clear=false){
  if(!tasks.length)return ''
  const heading=title?`<div class="tq-heading"><h3>${title} <span>${tasks.length}</span></h3>
    ${clear?'<button data-act="tqClear" title="只清除本次连接中的已结束记录">清除记录</button>':''}</div>`:''
  const more=tasks.length>limit?`<button class="tq-more" data-act="tqMore" data-val="${clear?'past':'wait'}">查看更多（还有 ${tasks.length-limit} 项）</button>`:''
  return `<section class="tq-group">${heading}${tasks.slice(0,limit).map(row).join('')}${more}</section>`
}

actions.tqMore=(_,key)=>renderOpen?.(key)
actions.tqLimit=(_,n)=>{pool.limit=Number(n);changed(true)}
actions.transfers=()=>{
  if(renderOpen)return
  void watchBackground()
  const host=esc(s.p?.name||s.p?.host||'')
  const title='传输队列'+(host?`<span class="tq-host">${ic('Server',14)}<span>${host}</span></span>`:'')
  const d=modal(title,'<div id="queue"></div>','','tq')
  const box=$('#queue',d)
  let version=-1,timer,run=[]
  const limits={wait:40,past:40}
  function render(more){
    if(more==='past'||more==='wait')limits[more]+=40
    if(version!==generation||more){
      const wait=[],past=[]
      run=[]
      for(const t of s.transfers){
        if(t.status==='running')run.push(t)
        else if(t.status==='queued')wait.push(t)
        else past.push(t)
      }
      const old=document.activeElement,scroll=box.parentNode.scrollTop
      const focus=d.contains(old)&&old.matches(':focus-visible')&&old.dataset.act
      const val=old.dataset.val
      version=generation
      const limitsUI=[1,2,3].map(n=>`<button data-act="tqLimit" data-val="${n}" aria-pressed="${pool.limit===n}" title="同时处理 ${n} 项上传或文件操作">${n}</button>`).join('')
      const background=[...run,...wait].filter(t=>t.background)
      const local=run.length+wait.length-background.length
      const overview=run.length+wait.length>1?`<div class="tq-overview"><span>处理中 ${run.length}　等待 ${wait.length}</span>${local?'<span class="tq-limit">并发 '+limitsUI+'</span>':''}<button data-act="tqStopAll">全部取消</button></div>`:''
      const warning=backend.warning()
      const note=local?'仅标有「服务器后台」的任务可在断开后继续。提交中和前台任务请保持连接。':'后台任务断开后继续，重连同一账户可查看进度。'
      const reminder=warning||background.length||s.backgroundCopy&&local?`<div class="tq-sync${warning?' tq-warning':''}" role="status">${ic(warning?'CircleAlert':'Server',15)}<span>${warning?esc(warning):note}</span><button data-act="tqSync" title="刷新后台进度" aria-label="刷新后台进度">${ic('RefreshCw',14)}</button></div>`:''
      const groups=group('',run)+group('等待中',wait,limits.wait)+group('已结束',past.sort((a,b)=>b.ended-a.ended||+b.id-+a.id),limits.past,true)
      const placeholder=backend.loading()?'<div class="tq-sync" role="status">正在读取服务器传输记录…</div>':empty('ArrowDownUp','暂无传输','上传、下载、复制、移动和部署记录会显示在这里。')
      box.innerHTML=reminder+overview+(groups||(!warning?placeholder:''))
      box.parentNode.scrollTop=scroll
      if(focus&&!old.isConnected){
        const selector='[data-act="'+focus+'"]'+(val?'[data-val="'+val+'"]':'')
        ;($(selector,d)||$('.dhead button',d)).focus({preventScroll:true})
      }
    }
    const now=Date.now()
    for(const t of run)tick($('[data-id="'+t.id+'"]',box),t,now)
    if(run.length&&!timer)timer=setInterval(render,500)
    if(!run.length&&timer){clearInterval(timer);timer=null}
  }
  renderOpen=render
  d.onClose=()=>{clearInterval(timer);renderOpen=null}
  render()
}
