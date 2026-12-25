import './resources.css'
import './gpu-view.css'
import {$,ic,esc,empty,btn,actions,state as s} from './ui.js'
import {withProcesses,processCards,processDetails,processCount} from './gpu-view.js'
import {known,ratio,percent,capacity,freeLabel,gpuRows,gpuTotals,sortedRows} from './metrics.js'
import {clock,history} from './trends.js'

const titles={index:'设备',util:'利用率',peak:'峰值',vram:'显存占用',free:'剩余显存',count:'进程',temp:'温度'}
const limits=[15,30,60]
const expanded=new Set()
let sort='index',asc=true,opened=null,epoch,limit=60,mode='table'

function switcher(){
  const option=(id,label)=>`<button data-act="rmMode" data-val="${id}" data-remember="mode-${id}" aria-pressed="${mode===id}">${label}</button>`
  return `<div class="rm-switch" role="group" aria-label="GPU 视图">${option('table','总览')}${option('process','进程')}</div>`
}
actions.rmMode=(_,value)=>{
  if(!['table','process'].includes(value)||mode===value)return
  mode=value
  renderMonitor()
}
actions.rmMore=(_,id)=>{
  if(expanded.has(+id))expanded.delete(+id)
  else expanded.add(+id)
  renderMonitor()
}

function header(){
  return Object.entries(titles).map(([key,title])=>{
    const active=key===sort
    const label=active?(asc?'ascending':'descending'):'none'
    return `<th scope="col" class="rm-${key}" aria-sort="${label}"><button data-act="rmSort" data-val="${key}" data-remember="sort-${key}" title="按${title}排序">${title}${ic(active?(asc?'ArrowUp':'ArrowDown'):'ChevronsUpDown',13)}</button></th>`
  }).join('')
}

function details(g,charts,count,mixed){
  const slider=count?`role="slider" aria-label="GPU ${g.index} 历史读数，左右键查看" aria-valuemin="1" aria-valuemax="${count}" tabindex="0" data-remember="history-${g.index}"`:''
  return `<tr class="rm-detail" id="rm-detail-${g.index}"><td colspan="7">
    ${processDetails(g,expanded)}
    <div class="rm-detail-meta${charts.gapLabel?' rm-has-gap':''}">
      ${mixed?'<span>'+esc(g.name)+'</span>':''}
      <span class="rm-extra-peak">采样峰值 ${percent(g.peak)}</span>
      <span class="rm-extra-free">剩余显存 ${freeLabel(g.free)}</span>
      ${charts.gapLabel?'<span class="rm-gap-label">'+charts.gapLabel+'，虚线段无读数</span>':''}
    </div>
    <div id="rm-history-${g.index}" class="rm-detail-charts" ${slider}>
      ${charts.detail('GPU 利用率',g.trend,'util')}${charts.detail('显存占用',g.memoryTrend,'memory')}
    </div></td></tr>`
}
function gpuLine(g,charts,count,mixed){
  const id=g.index,active=opened===id,display='GPU '+id
  const name=mixed?'<small title="'+esc(g.name)+'">'+esc(g.name)+'</small>':''
  const ctl=`data-act="rmRow" data-val="${id}"`
  const ram=esc(capacity(g.used,g.total))
  return `<tr class="rm-row${active?' rm-open':''}" ${ctl}>
    <th scope="row" class="rm-index"><button ${ctl} data-remember="gpu-${id}" aria-expanded="${active}" ${active?'aria-controls="rm-detail-'+id+'"':''} aria-label="${display}，${active?'收起':'展开'}进程与趋势" title="${esc(g.name)} · 查看进程与趋势">${ic('ChevronRight',14)}<span>${display}${name}</span></button></th>
    <td class="rm-util"><div class="rm-util-body"><strong>${percent(g.util)}</strong>${charts.plot(g.trend,'rm-u-'+id)}</div></td>
    <td class="rm-peak">${percent(g.peak)}</td>
    <td class="rm-vram" title="${ram}"><div class="rm-vram-body"><strong>${percent(g.vram)}</strong>
      <span class="rm-bar${known(g.vram)?'':' rm-unknown'}" aria-hidden="true"><i style="width:${known(g.vram)?Math.max(0,Math.min(100,g.vram)):0}%"></i></span><span class="rm-units">${ram}</span>
    </div></td>
    <td class="rm-free">${freeLabel(g.free)}</td>
    <td class="rm-count">${processCount(g)}</td>
    <td class="rm-temp">${known(g.temp)?g.temp+' °C':'—'}</td>
   </tr>${active?details(g,charts,count,mixed):''}`
}
actions.rmSort=(_,key)=>{
  if(!Object.hasOwn(titles,key))return
  asc=sort===key?!asc:key==='index';sort=key
  renderMonitor()
}
actions.rmRow=(_,id)=>{
  opened=opened===+id?null:+id
  renderMonitor()
  $('.rm-detail')?.scrollIntoView({block:'nearest',behavior:'auto'})
}

export function renderMonitor(){
  if(s.page!=='monitor')return
  if(epoch!==s.epoch){epoch=s.epoch;sort='index';asc=true;opened=null;limit=60;mode='table';expanded.clear()}
  const view=$('#view'),stats=s.stats
  // Replacing a focused button after a mouse click would draw the keyboard
  // focus ring over the whole row. Restore it only for keyboard navigation.
  const focus=document.activeElement?.matches(':focus-visible')&&document.activeElement.dataset.remember
  const scroll=view.scrollTop
  const samples=s.sample.filter(x=>known(x.ts)).slice(-limit),last=samples.at(-1)?.ts
  const stale=s.readingFailed||known(last)&&Date.now()-last>20000
  const status=s.readingFailed?'更新失败':s.paused?'已暂停':stale?'上次采样':'更新于'
  const host=[stats?.host||s.p?.name,stats?.os].filter(Boolean).join(' · ')
  const refresh=s.online?btn('rmRefresh','RefreshCw','','sm','立即刷新'):''
  const stamp=known(last)?'<span class="rm-stamp'+(stale||s.paused?' rm-stale':'')+'">'+status+' '+clock(last)+'</span>':''
  const range=s.online&&stats?`<label class="rm-range"><select aria-label="趋势采样窗口" data-remember="range">${limits.map(n=>'<option value="'+n+'"'+(n===limit?' selected':'')+'>最近 '+n+' 次</option>').join('')}</select>${ic('ChevronDown',13)}</label>`:''
  const title=`<div class="rm-title"><div><h1>资源监控</h1><span class="rm-host" title="${esc(host)}">${esc(host)}</span></div>
    <div>${stamp}${range}${refresh}</div></div>`
  if(!stats||!s.online){
    view.innerHTML='<div class="pane rm">'+title+(s.online?
      empty('Activity',s.readingFailed?'读取失败':'正在读取服务器状态',s.readingFailed?'请检查 SSH 连接并刷新。':'收到首个样本后将显示资源占用。'):
      empty('Server','尚未连接服务器','连接后可查看资源占用。',btn('connect','Cable','连接服务器','dark')))+'</div>'
    return
  }
  const charts=history(samples)
  function metric(id,icon,name,read,caption){
    return `<div class="rm-stat rm-${id}"><div class="rm-key">${ic(icon,16)}${name}</div>
      <b>${percent(read(stats))}</b><small title="${esc(caption)}">${esc(caption)}</small>
      ${charts.plot(samples.map(read),'rm-'+id,'top')}</div>`
  }
  const overview=[
    metric('cpu','Cpu','CPU 利用率',p=>p.cpu,known(stats.cores)?stats.cores+' 个逻辑核':'逻辑核数未知'),
    metric('ram','MemoryStick','内存占用',p=>ratio(p.mem,p.memTotal),capacity(stats.mem,stats.memTotal)),
    metric('disk','HardDrive','磁盘占用',p=>p.disk,'项目分区 · '+s.root)
  ].join('')
  const rows=withProcesses(gpuRows(stats.gpus||[],samples),s.gpuSnapshot)
  const current=rows.find(g=>g.index===opened)
  if(!current)opened=null
  const inspected=current?Number($('#rm-history-'+current.index,view)?.dataset.inspected):NaN
  const all=gpuTotals(rows)
  const mixed=new Set(rows.map(g=>g.name)).size>1
  const model=rows.length?(mixed?rows.length+' 张 · 混合型号':rows.length+' × '+rows[0].name):''
  const summary=(known(all.average)?'<span>平均利用率 <b>'+percent(all.average)+'</b></span>':'')+
    (known(all.total)?'<span>显存已用 <b>'+esc(capacity(all.used,all.total))+'</b></span>':'')
  const cards=mode==='process'&&rows.length>0
  const body=cards?processCards(rows,expanded):rows.length?`<div class="rm-tablebox"><table class="rm-table${mixed?' rm-mixed':''}" aria-label="GPU 资源监控">
    <thead><tr>${header()}</tr></thead><tbody>${sortedRows(rows,sort,asc).map(g=>gpuLine(g,charts,samples.length,mixed)).join('')}</tbody>
    </table></div>`:'<div class="rm-no-gpu">'+ic('Gauge',19)+'未读取到 NVIDIA GPU 数据，请检查驱动和 nvidia-smi 是否可用。</div>'
  view.innerHTML=`<div class="pane rm">${title}<div class="rm-overview">${overview}</div>
    <div class="rm-heading"><div><h2>GPU</h2><span class="rm-model" title="${esc(model)}">${esc(model)}</span></div>
      <div class="rm-controls"><div class="rm-aggregate">${summary}</div>${rows.length?switcher():''}</div></div>
    ${body}
    <div class="rm-caption"><span>${ic('Clock3',13)}${charts.period} · ${samples.length} 次采样</span><span>${cards?'仅显示当前账号可见的计算进程':charts.note()||(rows.length?'点击设备查看进程与趋势':'')}</span></div>
    </div>`
  if(!cards&&current)charts.bind($('.rm-detail-charts',view),current,inspected)
  $('.rm-range select',view).onchange=e=>{
    limit=Number(e.target.value)
    renderMonitor()
  }
  view.scrollTop=scroll
  if(focus)$('[data-remember="'+CSS.escape(focus)+'"]',view)?.focus({preventScroll:true})
}
