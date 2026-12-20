import './resources.css'
import {$,ic,esc,empty,btn,actions,state as s} from './ui.js'
import {known,ratio,percent,capacity,freeLabel,segments,gpuRows,gpuTotals,sortedRows} from './metrics.js'

const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format
const windowLabel=samples=>samples.length>1?clock(samples[0].ts)+' – '+clock(samples.at(-1).ts):samples.length?clock(samples[0].ts):'等待采样'
const titles={index:'设备',util:'利用率',peak:'采样峰值',vram:'显存占用',free:'剩余显存',temp:'温度'}
const bound=n=>Math.max(0,Math.min(100,n))
let sort='index',asc=true,opened=null,epoch

// Sparklines need only one path per continuous span. The expanded chart also
// exposes each original timestamp, without duplicating hover targets on every GPU.
function graph(samples,values,id,scale='tiny'){
  const [w,h]=scale==='tiny'?[114,26]:scale==='top'?[130,42]:[360,78]
  const full=scale==='full'
  const groups=segments(samples,values,w,h)
  const fill=groups.map(g=>{
    if(g.length===1)return ''
    const d=g.map(([x,y])=>x+','+y).join(' L')
    return '<path d="M'+d+' V'+(h-2)+' H'+g[0][0]+' Z" fill="url(#'+id+')"/><path d="M'+d+'" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
  }).join('')
  const marks=groups.map(g=>{
    const [x,y]=g.at(-1)
    return '<circle cx="'+x+'" cy="'+y+'" r="'+(full?2.5:1.9)+'" fill="currentColor"/>'
  }).join('')
  const grid=full?'<path d="M2 3H358 M2 39H358 M2 75H358" stroke="#dce3ec" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>':'<path d="M2 '+(h-3)+'H'+(w-2)+'" stroke="#e6eaf0" vector-effect="non-scaling-stroke"/>'
  const tips=full?groups.flat().map(([x,,i])=>{
    const width=w/Math.max(1,samples.length)
    return '<rect x="'+(x-width/2)+'" width="'+width+'" height="'+h+'" fill="transparent"><title>'+clock(samples[i].ts)+' · '+percent(values[i])+'</title></rect>'
  }).join(''):''
  return `<svg class="rm-plot rm-${scale}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" fill="none" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".17"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/></linearGradient></defs>
  ${grid}${fill}${marks}${tips}</svg>`
}
function header(){
  return Object.entries(titles).map(([key,title])=>{
    const active=key===sort
    const label=active?(asc?'ascending':'descending'):'none'
    return `<th scope="col" class="rm-${key}" aria-sort="${label}"><button data-act="rmSort" data-val="${key}" data-remember="sort-${key}" title="按${title}排序">${title}${ic(active?(asc?'ArrowUp':'ArrowDown'):'ChevronsUpDown',13)}</button></th>`
  }).join('')
}
function details(g,samples,mixed){
  const span=windowLabel(samples)
  const plot=(name,value,series,kind)=>`<section class="rm-detail-${kind}"><div><b>${name}　${percent(value)}</b><small>${span}</small></div>
    <div class="rm-detail-body"><div class="rm-axis"><span>100%</span><span>50%</span><span>0%</span></div>${graph(samples,series,'rm-detail-'+kind,'full')}</div></section>`
  return `<tr class="rm-detail"><td colspan="6"><div id="rm-history-${g.index}" class="rm-detail-charts">
  <div class="rm-detail-meta">${mixed?'<span>'+esc(g.name)+'</span>':''}<span class="rm-extra-peak">采样峰值 ${percent(g.peak)}</span><span class="rm-extra-free">剩余显存 ${freeLabel(g.free)}</span></div>
  ${plot('GPU 利用率',g.util,g.trend,'util')}${plot('显存占用',g.vram,g.memoryTrend,'memory')}</div></td></tr>`
}
function gpuLine(g,samples,mixed){
  const id=g.index,active=opened===id,display='GPU '+id
  const name=mixed?'<small title="'+esc(g.name)+'">'+esc(g.name)+'</small>':''
  const icon=ic('ChevronRight',15)
  const ctl=`data-act="rmRow" data-val="${id}"`
  const ram=capacity(g.used,g.total)
  return `<tr class="rm-row${active?' rm-open':''}" ${ctl}>
    <th scope="row" class="rm-index"><button ${ctl} data-remember="gpu-${id}" aria-expanded="${active}" ${active?'aria-controls="rm-history-'+id+'"':''} aria-label="${display}，${active?'收起':'展开'}趋势" title="${esc(g.name)} · 查看趋势">${icon}<span>${display}${name}</span></button></th>
    <td class="rm-util"><div class="rm-util-body"><strong>${percent(g.util)}</strong>${graph(samples,g.trend,'rm-u-'+id)}</div></td>
    <td class="rm-peak">${percent(g.peak)}</td>
    <td class="rm-vram" title="${esc(ram)}"><div class="rm-vram-body"><strong>${percent(g.vram)}</strong>
     <span class="rm-bar${known(g.vram)?'':' rm-unknown'}" aria-hidden="true"><i style="width:${known(g.vram)?bound(g.vram):0}%"></i></span><span class="rm-units">${esc(ram)}</span>
    </div></td>
    <td class="rm-free">${freeLabel(g.free)}</td>
    <td class="rm-temp">${known(g.temp)?g.temp+' °C':'—'}</td>
   </tr>${active?details(g,samples,mixed):''}`
}
actions.rmSort=(_,key)=>{
  if(!Object.prototype.hasOwnProperty.call(titles,key))return
  asc=sort===key?!asc:key==='index';sort=key
  renderMonitor()
}
actions.rmRow=(_,id)=>{
  opened=opened===+id?null:+id
  renderMonitor()
  const detail=$('.rm-detail')
  if(detail)detail.scrollIntoView({block:'nearest',behavior:'auto'})
}
export function renderMonitor(){
  if(s.page!=='monitor')return
  if(epoch!==s.epoch){epoch=s.epoch;sort='index';asc=true;opened=null}
  const view=$('#view'),stats=s.stats
  const focus=document.activeElement?.dataset.remember
  const scroll=view.scrollTop
  const samples=s.sample.filter(x=>known(x.ts)).slice(-60),last=samples.at(-1)?.ts
  const stale=s.readingFailed||last&&Date.now()-last>20000
  const status=s.readingFailed?'更新失败':s.paused?'已暂停':stale?'上次采样':'更新于'
  const host=[stats?.host||s.p?.name,stats?.os].filter(Boolean).join(' · ')
  const refresh=s.online?btn('rmRefresh','RefreshCw','','sm','立即刷新'):''
  const stamp=last?'<span class="rm-stamp'+(stale?' rm-stale':'')+'">'+status+' '+clock(last)+'</span>':''
  const title=`<div class="rm-title"><div><h1>资源监控</h1><span class="rm-host" title="${esc(host)}">${esc(host)}</span></div>
    <div>${stamp}${refresh}</div></div>`
  if(!stats||!s.online){
    view.innerHTML='<div class="pane rm">'+title+(s.online?
      empty('Activity',s.readingFailed?'读取失败':'正在读取服务器状态',s.readingFailed?'请检查 SSH 连接并刷新。':'收到首个样本后将显示资源占用。'):
      empty('Server','尚未连接服务器','连接后可查看资源占用。',btn('connect','Cable','连接服务器','dark')))+'</div>'
    return
  }
  function metric(id,icon,name,read,caption){
    return `<div class="rm-stat rm-${id}"><div class="rm-key">${ic(icon,16)}${name}</div>
    <b>${percent(read(stats))}</b><small title="${esc(caption)}">${esc(caption)}</small>
    ${graph(samples,samples.map(read),'rm-'+id,'top')}</div>`
  }
  const rows=gpuRows(stats.gpus||[],samples)
  const all=gpuTotals(rows)
  const mixed=new Set(rows.map(g=>g.name)).size>1
  const model=rows.length?(mixed?rows.length+' 张':rows.length+' × '+rows[0].name):''
  const summary=(known(all.average)?'<span>平均利用率 <b>'+percent(all.average)+'</b></span>':'')+
    (known(all.total)?'<span>显存已用 <b>'+esc(capacity(all.used,all.total))+'</b></span>':'')
  const table=rows.length?`<div class="rm-tablebox"><table class="rm-table${mixed?' rm-mixed':''}" aria-label="GPU 资源监控">
    <thead><tr>${header()}</tr></thead><tbody>${sortedRows(rows,sort,asc).map(g=>gpuLine(g,samples,mixed)).join('')}</tbody>
    </table></div>`:'<div class="rm-no-gpu">'+ic('Gauge',19)+'未读取到 NVIDIA GPU 数据，请检查驱动和 nvidia-smi 是否可用。</div>'
  const period=windowLabel(samples)
  view.innerHTML=`<div class="pane rm">${title}<div class="rm-overview">
    ${metric('cpu','Cpu','CPU 利用率',p=>p.cpu,known(stats.cores)?stats.cores+' 个逻辑核':'逻辑核数未知')}
    ${metric('ram','MemoryStick','内存占用',p=>ratio(p.mem,p.memTotal),capacity(stats.mem,stats.memTotal))}
    ${metric('disk','HardDrive','磁盘占用',p=>p.disk,'项目分区 · '+s.root)}
    </div>
    <div class="rm-heading"><div><h2>GPU</h2><span class="rm-model" title="${esc(model)}">${esc(model)}</span></div><div class="rm-aggregate">${summary}</div></div>
    ${table}
    ${rows.length?'<div class="rm-caption"><span>'+ic('Clock3',13)+period+' · '+samples.length+' 次采样</span><span>点击表头排序，展开行查看趋势</span></div>':''}
    </div>`
  view.scrollTop=scroll
  if(focus)$('[data-remember="'+CSS.escape(focus)+'"]',view)?.focus({preventScroll:true})
}
