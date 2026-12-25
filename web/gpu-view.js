import {actions,copy,esc,ic,state as s} from './ui.js'
import {known,freeLabel,percent} from './metrics.js'

// The inventory supplies stable device indices; the driver joins process
// rows by UUID. A failed or incomplete process probe is never a zero count.
export function withProcesses(rows,snapshot){
  const cards=new Map(snapshot?.cards?.map(c=>[c.index,c]))
  return rows.map(g=>{
    const card=cards.get(g.index)
    const processes=card?.processes
    const free=known(card?.free)&&(!known(g.total)||card.free<=g.total)?card.free:g.free
    return {...g,free,power:card?.power,processes,count:processes?.length,
      pending:snapshot?.loading&&!snapshot.cards}
  })
}

const temperature=g=>known(g.temp)?g.temp+' °C':'—'
const watts=g=>known(g.power)?Math.round(g.power)+' W':'—'
const modelName=g=>esc(g.name.replace(/^NVIDIA\s+/i,''))
const countText=g=>known(g.count)?g.count+' 个计算进程':g.pending?'读取中…':'进程未知'
const pathOK=path=>path?.startsWith('/')&&!/[\x00-\x1f\x7f]/.test(path)&&!path.split('/').some(p=>p==='.'||p==='..')
actions.rmCopyPath=(_,path)=>copy(path)
actions.rmCopyPid=(_,pid)=>copy(pid)

function processRow(g,p){
  const id=g.index+'-'+p.pid
  const path=esc(p.cwd),name=esc(p.name||'进程名不可见')
  const folder=ic('Folder',14)+'<span dir="auto">'+path+'</span>'
  const open=s.sftp&&pathOK(p.cwd)&&!p.cwd.endsWith(' (deleted)')
  const location=!path?'<span class="rm-p-missing">'+ic('Lock',12)+'目录不可见</span>':
    (open?`<button class="rm-p-folder" data-act="browse" data-val="${path}" data-remember="dir-${id}" title="在文件与代码中打开工作目录">${folder}</button>`:
      `<span class="rm-p-folder">${folder}</span>`)+
    `<button class="rm-p-copy" data-act="rmCopyPath" data-val="${path}" data-remember="path-${id}" aria-label="复制 PID ${p.pid} 的工作目录" title="复制工作目录">${ic('Copy',13)}</button>`
  return `<li class="rm-process">
    <div class="rm-p-name"><bdi>${name}</bdi><button class="rm-p-pid" data-act="rmCopyPid" data-val="${p.pid}" data-remember="pid-${id}" title="复制 PID">PID ${p.pid}</button></div>
    <strong class="rm-p-vram" title="该进程的显存占用">${freeLabel(p.used)}</strong>
    <div class="rm-p-dir">${location}</div>
  </li>`
}

const firstPage=3
function processList(g,expanded){
  if(!known(g.count)||!g.count){
    const missing=g.pending?'正在读取计算进程…':s.paused&&!s.gpuSnapshot?'已暂停，刷新后查看进程':'无法读取计算进程'
    return `<div class="rm-p-empty">${g.count===0?'暂无可见计算进程':missing}</div>`
  }
  const full=expanded.has(g.index)
  const visible=full?g.processes:g.processes.slice(0,firstPage)
  const more=g.count<=firstPage?'':`<button class="rm-p-more" data-act="rmMore" data-val="${g.index}" data-remember="more-${g.index}" aria-expanded="${full}">${full?'收起进程':'查看其余 '+(g.count-firstPage)+' 个进程'}${ic(full?'ChevronUp':'ChevronDown',13)}</button>`
  return `<ul class="rm-p-list" aria-label="GPU ${g.index} 的计算进程">${visible.map(p=>processRow(g,p)).join('')}</ul>${more}`
}

export function processCount(g){
  return `<span class="rm-p-count${g.count?' rm-p-active':''}" title="${countText(g)}">${g.count??(g.pending?'…':'—')}</span>`
}
function status(g){
  const state=g.count?'busy':g.count===0?'none':'unknown'
  const text=g.count?'占用中':g.count===0?'未见进程':g.pending?'读取中':'未知'
  return `<span class="rm-gpu-state rm-state-${state}">${text}</span>`
}

function gpuCard(g,expanded){
  const name=modelName(g)
  const meter=known(g.vram)?`<i style="width:${Math.max(0,Math.min(100,g.vram))}%"></i>`:''
  return `<article class="rm-gpu-card" data-gpu="${g.index}" aria-label="GPU ${g.index}">
    <header><h3>GPU ${g.index}</h3><span class="rm-p-model" title="${esc(g.name)}">${name}</span>${status(g)}</header>
    <div class="rm-p-metrics">
      <div class="rm-available"><span>剩余显存</span><b>${freeLabel(g.free)}</b></div>
      <div><span>利用率</span><b>${percent(g.util)}</b></div>
      <div><span>温度</span><b>${temperature(g)}</b></div>
      <div><span>功耗</span><b>${watts(g)}</b></div>
    </div>
    <div class="rm-bar${meter?'':' rm-unknown'}" aria-hidden="true">${meter}</div>
    <div class="rm-p-summary"><span>已用 ${freeLabel(g.used)} / ${freeLabel(g.total)}${known(g.vram)?' · '+percent(g.vram):''}</span><span>${known(g.count)?countText(g):''}</span></div>
    ${processList(g,expanded)}
  </article>`
}
export function processCards(rows,expanded){
  return `<div class="rm-gpu-grid">${[...rows].sort((a,b)=>a.index-b.index).map(g=>gpuCard(g,expanded)).join('')}</div>`
}

export function processDetails(g,expanded){
  return `<section class="rm-p-details" aria-label="计算进程">
    <div class="rm-p-detail-title"><b>计算进程${known(g.count)?' · '+g.count:''}</b><span>功耗 ${watts(g)}</span></div>
    ${processList(g,expanded)}
  </section>`
}
