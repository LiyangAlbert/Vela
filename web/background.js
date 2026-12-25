import {actions,base,scoped,state as s,toast} from './ui.js'
import {active,record} from './transfer-stats.js'

const valid=job=>job&&typeof job.id==='string'&&/^[a-f0-9]{32}$/.test(job.id)&&
  typeof job.path==='string'&&job.path.startsWith('/')&&typeof job.to==='string'&&job.to.startsWith('/')&&
  ['queued','running','paused','success','failed','cancelled','interrupted'].includes(job.status)
const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
const timestamp=n=>count(n)<=8640000000000000?count(n):0
const isActive=t=>t.background&&active(t)
const canPoll=()=>s.online&&s.backgroundCopy

// Remote jobs live on the SSH account, not in the local worker pool. Only
// acknowledged states change the queue, including after pause and cancel.
export function backgroundTracker(changed,open){
  let session
  const live=ctx=>ctx&&session===ctx&&ctx.epoch===s.epoch&&canPoll()
  function context(){
    if(!canPoll())return
    if(!live(session)){
      stop()
      session={epoch:s.epoch,rpc:scoped(),revision:0,warning:'',errors:0}
    }
    return session
  }
  function stop(){
    if(session)clearTimeout(session.timer)
    session=null
  }
  function schedule(ctx,delay){
    if(!live(ctx))return
    clearTimeout(ctx.timer)
    const running=s.transfers.some(isActive)
    if(delay==null){
      if(ctx.unavailable&&!running)return
      if(!running&&!open()&&(!ctx.errors||ctx.errors>=3))return
      delay=ctx.errors?Math.min(15000,1500*2**Math.min(ctx.errors-1,4)):running?1500:8000
    }
    ctx.timer=setTimeout(()=>refresh(ctx),delay)
  }
  function finished(t){
    if(t.bgNotified)return
    t.bgNotified=true
    const ctx=session
    void Promise.resolve().then(()=>live(ctx)&&actions.bgFinished?.(null,t)).catch(()=>{})
  }
  function apply(t,job,notify){
    if(t.background&&(!active(t)||t.updated>job.updated))return
    const wasActive=active(t)
    const interrupted=job.status==='interrupted'
    const status=interrupted?'failed':job.status==='paused'?'running':job.status
    const next={
      background:job.id,route:'background',status,interrupted,bgPaused:job.status==='paused',
      kind:job.move&&!job.kept?'move':'copy',kept:!!job.kept,verifiedMove:!!(job.kept||job.move&&!job.renameOnly),
      from:job.path,path:job.to,name:base(job.to),folder:!!job.dir,
      phase:job.phase,request:['pause','resume','cancel'].includes(job.request)?job.request:'',
      started:timestamp(job.started)||null,updated:timestamp(job.updated)||timestamp(job.started),
      ended:timestamp(job.ended)||null,syncedAt:Date.now(),stale:false,
      total:['scan','finalize'].includes(job.phase)||job.total==null?null:count(job.total),
      done:count(job.done),files:count(job.files),completed:count(job.completed),
      bgSpeed:Number.isFinite(job.speed)&&job.speed>=0?job.speed:null,
      current:typeof job.current==='string'?job.current:'',
      error:typeof job.error==='string'?job.error.slice(0,800):''
    }
    if(status==='success'&&next.total!=null)next.done=next.total
    const redraw=['background','status','request','bgPaused','stale','kind','verifiedMove','name'].some(k=>next[k]!==t[k])
    Object.assign(t,next)
    if(notify&&wasActive&&!active(t))finished(t)
    return redraw
  }
  function warn(ctx,message){
    ctx.warning=message
    ctx.errors++
    for(const t of s.transfers)if(isActive(t))t.stale=true
    changed(true)
  }
  async function refresh(ctx=context()){
    if(!live(ctx))return
    if(ctx.polling){ctx.repeat=true;return}
    clearTimeout(ctx.timer)
    const revision=ctx.revision
    ctx.polling=true
    try{
      const result=await ctx.rpc('bgList',{})
      if(!live(ctx)||revision!==ctx.revision)return
      ctx.unavailable=result?.available===false
      const jobs=ctx.unavailable?[]:result?.jobs
      if(!Array.isArray(jobs))throw Error()
      const known=new Map(s.transfers.filter(t=>t.background).map(t=>[t.background,t]))
      const seen=new Set()
      let redraw=!!ctx.warning||!ctx.listed,invalid=false
      ctx.listed=true
      for(const job of jobs){
        if(!valid(job)||seen.has(job.id)){invalid=true;continue}
        seen.add(job.id)
        let t=known.get(job.id)
        if(!t){
          t=record('copy',base(job.to),job.to)
          s.transfers.push(t)
        }
        if(!t.pending)redraw=apply(t,job,known.has(job.id))||redraw
      }
      // Missing data is not a completion acknowledgement. Keep the path
      // reserved until a subsequent snapshot confirms a terminal status.
      for(const t of known.values())if(active(t)&&!seen.has(t.background)){
        t.stale=true
        invalid=true
      }
      ctx.warning=invalid?'部分后台记录尚未同步，请刷新后确认进度。':''
      ctx.errors=0
      changed(redraw||invalid)
    }catch{
      if(live(ctx)&&revision===ctx.revision)warn(ctx,'暂时无法同步后台传输，显示上次确认的进度。')
    }finally{
      ctx.polling=false
      schedule(ctx,ctx.repeat||ctx.revision!==revision?100:undefined)
      ctx.repeat=false
    }
  }
  function track(t,job){
    const ctx=context()
    if(!ctx||!s.transfers.includes(t))return
    if(!valid(job))throw Object.assign(Error('服务器返回了不完整的任务信息，请刷新传输队列。'),{noRetry:true})
    ctx.revision++
    ctx.unavailable=false
    // A concurrent list can discover this ID before submit returns.
    const other=s.transfers.find(x=>x!==t&&x.background===job.id)
    if(other){
      s.transfers.splice(s.transfers.indexOf(other),1)
      if(!active(other)||other.updated>job.updated){
        const id=t.id
        Object.assign(t,other,{id,pending:''})
        if(!active(other))finished(t)
      }
    }
    apply(t,job,true)
    changed(true)
    schedule(ctx,750)
  }
  async function control(t,action){
    const ctx=context()
    if(!ctx||!t?.background||!s.transfers.includes(t)||t.pending||t.request||t.stale)return
    if(action==='forget'?active(t):!active(t))return
    ctx.revision++
    t.pending=action
    changed(true)
    try{
      const result=await ctx.rpc('bgControl',{id:t.background,action})
      if(!live(ctx)||!s.transfers.includes(t))return
      if(action==='forget'&&result?.ok===true){
        s.transfers.splice(s.transfers.indexOf(t),1)
      }else if(action!=='forget'&&valid(result?.job)&&result.job.id===t.background){
        apply(t,result.job,true)
      }else throw Error()
    }catch{
      if(live(ctx)){
        t.stale=active(t)
        toast('未收到服务器确认，正在重新同步传输队列。','error')
        return false
      }
    }finally{
      if(live(ctx)){
        ctx.revision++
        t.pending=''
        changed(true)
        schedule(ctx,250)
      }
    }
  }
  return {refresh,stop,track,control,warning:()=>live(session)?session.warning:'',
    loading:()=>live(session)&&session.polling&&!session.listed}
}
