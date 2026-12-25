// Only metadata is retained. Never keep a File, archive payload or writer in
// the queue. Counters refer to acknowledged bytes, not buffered requests.
let sequence=0
export const active=item=>item.status==='running'||item.status==='queued'
export function record(kind,name,path,total=null,files=1){
  return {id:String(++sequence),kind,name,path,total,files,status:'queued',done:0,completed:0,
    resumed:0,verified:0,points:[]}
}
export function begin(item,now=Date.now()){
  item.status='running'
  item.started=now
  item.phase='prepare'
  item.controller=new AbortController()
  item.pausedMs=0
  item.controller.signal.addEventListener('abort',()=>item.resume?.(),{once:true})
}
export function togglePause(item,now=Date.now()){
  if(item.status!=='running'||item.background||item.controller.signal.aborted||['submitting','finalize','cleanup'].includes(item.phase))return
  if(item.resume){
    if(item.phase==='transfer')item.pausedMs+=now-item.pausedAt
    item.points=[[now,item.phase==='compare'?item.verified:item.done]]
    item.resume()
    item.resume=item.gate=null
  }else{
    item.pausedAt=now
    item.gate=new Promise(resolve=>{item.resume=resolve})
  }
}
export async function checkpoint(item){
  const signal=item.controller.signal
  while(item.gate&&!signal.aborted)await item.gate
  signal.throwIfAborted()
}
export function phase(item,next,info={},now=Date.now()){
  if(item.resume&&next==='finalize')togglePause(item,now)
  // Measuring the copy stops before the optional readback. Pauses during
  // comparisons must not inflate either the copy rate or the active ETA.
  if(item.phase==='transfer'&&next!=='transfer')item.sentEnd=item.resume?item.pausedAt:now
  item.phase=next
  if(['verify','compare','cleanup'].includes(next)){
    item.verifyTotal=info.verifyTotal??item.total
    item.verified=0
    item.points=[[now,0]]
    if(next!=='verify')item.current=''
  }
  if(next==='transfer'){
    if(item.resume)item.pausedAt=now
    item.pausedMs=0
    item.sentEnd=null
    item.sentAt=now
    item.resumed=info.resumed||0
    item.done=item.resumed
    item.points=[[now,item.done]]
    if(info.target)item.path=info.target
    if(info.localName)item.localName=info.localName
    if(info.browser)item.browser=true
  }
}
export function progress(item,done,total,path,stage,now=Date.now()){
  if(['verify','compare','cleanup'].includes(stage)){
    item.verified=done
    if(stage==='verify')return
    item.current=path
  }else{
    item.total=total
    item.done=done
    if(item.kind==='deploy'||item.files>1)item.current=path
  }
  const pts=item.points
  // Coalesce very rapid acknowledgements (parallel uploads of small files).
  if(pts.length>=2&&now-pts.at(-2)[0]<400)pts[pts.length-1]=[now,done]
  else pts.push([now,done])
  if(pts.length>34)pts.shift()
}
export function finish(item,status,message='',now=Date.now()){
  if(item.resume){
    if(item.phase==='transfer')item.pausedMs+=now-item.pausedAt
    item.resume()
    item.resume=item.gate=null
  }
  item.status=status
  item.ended=now
  item.error=message
  item.controller=null
  item.points=[]
  if(status==='success'){
    item.completed=item.files
    if(item.total!=null)item.done=item.total
  }
}

export function percent(done,total,complete=false){
  if(complete)return '100%'
  if(total==null)return '—'
  if(!total)return '0%'
  if(done>=total)return '100%'
  return Math.min(99.9,Math.round(1000*done/total)/10)+'%'
}
export function duration(ms,estimate=false){
  if(ms==null||!Number.isFinite(ms))return '—'
  if(ms<1000)return '不足 1 秒'
  const seconds=estimate?Math.ceil(ms/1000):Math.floor(ms/1000)
  const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60,tail=seconds%60
  if(hours)return hours+' 小时'+(minutes?' '+minutes+' 分':'')
  if(minutes)return minutes+' 分'+(tail?' '+tail+' 秒':'')
  return seconds+' 秒'
}
// A restored job uses the server's rate, not bytes divided by the time
// since the browser reconnected. Do not mix the two machines' clocks.
function serverSnapshot(item,now){
  const total=item.total,done=item.done
  const running=active(item)
  const sinceSync=Math.max(0,now-item.syncedAt)
  const elapsed=item.started?Math.max(0,(item.ended||item.updated)-item.started)+
    (running&&!item.stale?sinceSync:0):null
  const measuring=item.status==='running'&&!item.bgPaused&&!item.request&&!item.pending&&
    !item.stale&&sinceSync<10000&&['transfer','compare','cleanup'].includes(item.phase)
  const speed=measuring?item.bgSpeed:null
  const eta=speed>0&&total>done?(total-done)*1000/speed:null
  return {elapsed,done,total,pct:percent(done,total,item.status==='success'),speed,eta,average:null}
}
export function snapshot(item,now=Date.now()){
  if(item.background)return serverSnapshot(item,now)
  const elapsed=item.started==null?null:Math.max(0,(item.ended??now)-item.started)
  const checking=['verify','compare','cleanup'].includes(item.phase)&&item.status!=='success'
  const done=checking?item.verified:item.done,total=checking?item.verifyTotal:item.total
  const pct=percent(done,total,item.status==='success')
  const bytes=Math.max(0,item.done-item.resumed)
  const span=(item.sentEnd??item.ended??(item.resume?item.pausedAt:now))-item.sentAt-(item.pausedMs||0)
  const average=span>0&&bytes?bytes*1000/span:null
  let speed=null,eta=null
  if(['transfer','compare','cleanup'].includes(item.phase)&&item.status==='running'&&!item.resume&&
      !item.controller.signal.aborted&&item.points.length>1&&now-item.points[0][0]>=400){
    // Use a recent rolling window, including time spent awaiting the next
    // chunk. After a stall the estimate disappears until bytes flow again.
    let index=item.points.length-1
    while(index>0&&item.points[index][0]>now-5000)index--
    const point=item.points[index]
    speed=now-item.points.at(-1)[0]>=6000?0:1000*Math.max(0,done-point[1])/Math.max(1,now-point[0])
    if(speed>0&&total!=null&&total>done)eta=(total-done)*1000/speed
  }
  return {done,total,pct,speed,eta,average,elapsed}
}
