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
export function segments(samples,values,width,height){
  const start=samples[0]?.ts,end=samples.at(-1)?.ts,groups=[]
  let prev
  for(let i=0;i<samples.length;i++){
    const t=samples[i].ts,v=values[i]
    if(!known(v)){prev=undefined;continue}
    if(prev===undefined||t-prev>16000)groups.push([])
    const x=end>start?2+(width-4)*(t-start)/(end-start):width-2
    const y=height-3-Math.max(0,Math.min(v,100))*(height-6)/100
    groups.at(-1).push([+x.toFixed(2),+y.toFixed(2),i])
    prev=t
  }
  return groups
}
