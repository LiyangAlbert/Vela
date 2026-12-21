// All occupancy percentages use the hardware total. Missing readings stay unknown.
export const known=Number.isFinite
export const ratio=(n,d)=>known(n)&&known(d)&&d>0?100*n/d:null
export const percent=n=>known(n)?Number(n.toFixed(1))+'%':'—'
export function capacity(used,total){
  if(!known(total)||total<=0)return known(used)?used+' MiB 已用':'—'
  const unit=total>=1024?1024:1
  const fmt=n=>known(n)?n>0&&n/unit<.05?'<0.1':Number((n/unit).toFixed(1)):'—'
  return fmt(used)+' / '+fmt(total)+(unit===1024?' GiB':' MiB')
}
export function freeLabel(n){
  if(!known(n))return '—'
  return n>0&&n<1024?Math.round(n)+' MiB':Number((n/1024).toFixed(1))+' GiB'
}
function mapped(gpus=[]){
  return new Map(gpus.map((gpu,i)=>[Number.isSafeInteger(gpu.index)?gpu.index:i,gpu]))
}
export function gpuRows(gpus,samples){
  const history=samples.map(s=>mapped(s.gpus))
  return Array.from(mapped(gpus),([index,gpu])=>{
    const past=history.map(set=>{
      const item=set.get(index)
      return item?.name===gpu.name?item:null
    })
    const trend=past.map(p=>p?.util)
    const numbers=trend.filter(known)
    const free=known(gpu.total)&&gpu.total>0&&known(gpu.used)&&gpu.used<=gpu.total?gpu.total-gpu.used:null
    return {index,name:gpu.name||'NVIDIA',util:gpu.util,temp:gpu.temp,
      used:gpu.used,total:gpu.total,vram:ratio(gpu.used,gpu.total),free,trend,
      memoryTrend:past.map(p=>ratio(p?.used,p?.total)),
      peak:numbers.length?Math.max(...numbers):null}
  })
}
export function gpuTotals(rows){
  const complete=(k)=>rows.length&&rows.every(row=>known(row[k]))?rows.reduce((v,row)=>v+row[k],0):null
  const util=complete('util')
  const all=rows.every(r=>known(r.free))
  return {average:known(util)?util/rows.length:null,used:all?complete('used'):null,total:all?complete('total'):null}
}
export function sortedRows(list,key,ascending){
  return [...list].sort((a,b)=>{
    if(known(a[key])!==known(b[key]))return known(a[key])?-1:1
    return (known(a[key])?(a[key]-b[key])*(ascending?1:-1):0)||a.index-b.index
  })
}
export const pollMs=8500
const gapMs=16000
// Keep real sampling intervals, but break and compress long pauses. The UI
// marks those spans and reports the original timestamps, never invented values.
export function timeline(samples){
  const gaps=[]
  let elapsed=0
  const offsets=samples.map(({ts},i)=>{
    if(i){
      const dt=ts-samples[i-1].ts
      if(dt>gapMs)gaps.push(i)
      elapsed+=dt>gapMs?pollMs*1.5:Math.max(1,dt)
    }
    return elapsed
  })
  return {x:offsets.map(t=>elapsed?100*t/elapsed:100),gaps}
}

export function segments(samples,values,width,height,positions){
  const start=samples[0]?.ts,end=samples.at(-1)?.ts,groups=[]
  let prev
  for(let i=0;i<samples.length;i++){
    const t=samples[i].ts,v=values[i]
    if(!known(v)){prev=undefined;continue}
    if(prev===undefined||t-prev>gapMs)groups.push([])
    const x=positions?positions[i]:end>start?2+(width-4)*(t-start)/(end-start):width-2
    const pct=Math.max(0,Math.min(v,100))
    const y=positions?100-pct:height-3-pct*(height-6)/100
    groups.at(-1).push([positions?x:+x.toFixed(2),+y.toFixed(2),i])
    prev=t
  }
  return groups
}

// Shape-preserving cubic Hermite interpolation. Horizontal tangents at extrema
// and bounded controls keep every span between its two measured values.
export function smoothPath(points){
  if(points.length<2)return ''
  const fmt=n=>+n.toFixed(4)
  const xy=([x,y])=>fmt(x)+','+fmt(y)
  let path='M'+xy(points[0])
  if(points.length===2)return path+' L'+xy(points[1])
  const slopes=points.slice(1).map(([x,y],i)=>{
    const [px,py]=points[i]
    return x>px?(y-py)/(x-px):0
  })
  const tangent=i=>{
    if(!i)return slopes[0]
    if(i===slopes.length)return slopes[i-1]
    const a=slopes[i-1],b=slopes[i]
    return a*b>0?2*a*b/(a+b):0
  }
  for(let i=1;i<points.length;i++){
    const [x0,y0]=points[i-1],[x1,y1]=points[i],dx=(x1-x0)/3
    path+=' C'+xy([x0+dx,y0+dx*tangent(i-1)])+' '+xy([x1-dx,y1-dx*tangent(i)])+' '+xy(points[i])
  }
  return path
}
