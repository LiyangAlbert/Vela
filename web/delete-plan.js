// The regular 'remove' RPC is deliberately not recursive: upload rollback
// must never acquire the ability to remove the contents of an existing folder.
import {descendant} from './task-pool.js'
const enc=new TextEncoder()
const child=(dir,name)=>dir==='/'?'/'+name:dir+'/'+name
const leaf=s=>typeof s==='string'&&s.length>0&&s!=='.'&&s!=='..'&&!/[\/\p{Cc}\p{Cs}\uFFFD]/u.test(s)
const absolute=p=>typeof p==='string'&&p[0]==='/'&&(p==='/'||p.slice(1).split('/').every(leaf))
const count=n=>Number.isSafeInteger(n)&&n>=0
const key=f=>f.link?'links':f.dir?'dirs':'files'
const max=100000
const changed=path=>Error('内容或类型已变化，请重新选择后再删除。'+path)
function snapshot(f){
  if(typeof f?.dir!=='boolean'||typeof f.link!=='boolean'||f.dir&&f.link||
    !count(f.size)||!Number.isSafeInteger(f.mtime))throw Error('项目属性不完整，请刷新目录后重试')
  if(!f.dir&&!f.link&&f.mode&&!f.mode.startsWith('-'))throw Error('目录包含特殊文件，已停止。'+f.name)
  return {dir:f.dir,link:f.link,size:f.size,mtime:f.mtime}
}
function same(a,b){
  return a.dir===b.dir&&a.link===b.link&&a.size===b.size&&a.mtime===b.mtime
}
function safeSummary(info,roots){
  const {files,dirs,links,hidden,bytes}=info
  const total=files+dirs+links
  if(![files,dirs,links,hidden,bytes].every(count)||total>max||total<roots.length||hidden>total)throw Error('清点结果不完整，请重新选择')
  const minimum={files:0,dirs:0,links:0}
  for(const f of roots)minimum[key(f)]++
  if(files<minimum.files||links<minimum.links||dirs<minimum.dirs)throw Error('清点结果与选择不一致')
  return {files,dirs,links,hidden,bytes,total}
}

// Restricted SSH accounts use SFTP only. Never descend into a link. Plan each
// root in postorder and compare a second complete inventory before any writes.
async function inventory({api,dir,project,roots,guard,notify},before){
  const items=new Map(),order=[]
  const summary={files:0,dirs:0,links:0,hidden:0,bytes:0}
  let memory=0
  async function visit(f,parent,depth){
    if(!leaf(f.name))throw Error('遇到无效文件名，无法完整清点')
    const path=child(parent,f.name),expected=snapshot(f)
    memory+=enc.encode(path).length
    if(items.size>=max||memory>16*1024*1024||depth>128)throw Error('文件数量或层级过多，请分批删除')
    if(items.has(path)||before&&(!before.has(path)||!same(before.get(path),expected)))throw changed(path)
    items.set(path,expected)
    summary[key(f)]++
    if(f.name.startsWith('.'))summary.hidden++
    if(!f.dir&&!f.link)summary.bytes+=f.size
    if(f.dir){
      guard()
      notify({phase:before?'checking':'scan',current:path,scanned:items.size})
      const data=await api('list',{path,noFollow:true,project})
      guard()
      if(!Array.isArray(data?.entries)||data.truncated)throw Error('目录清单不完整，无法安全删除。'+path)
      for(const item of data.entries)await visit(item,path,depth+1)
    }
    order.push(path)
  }
  for(const root of roots){
    guard()
    const path=child(dir,root.name),meta=await api('stat',{path})
    if(!meta?.exists||!same(snapshot(meta),root))throw changed(path)
    await visit(root,dir,1)
  }
  guard()
  if(before&&before.size!==items.size)throw changed(dir)
  return {items,order,summary:safeSummary(summary,roots)}
}

export async function planDelete({api,dir,project,files,guard=()=>{},notify=()=>{}}){
  if(!absolute(dir)||!absolute(project)||!files.length)throw Error('请在真实目录中选择删除项')
  const names=new Set()
  const roots=files.map(f=>{
    if(!leaf(f.name)||names.has(f.name))throw Error('选中的文件名无效或重复')
    names.add(f.name)
    if(descendant(project,child(dir,f.name)))throw Error('不能删除当前项目或其上级目录')
    return {name:f.name,...snapshot(f)}
  })
  const request={api,dir,project,roots,guard,notify}
  let id,used=false,stopped=false
  const cancel=async()=>{
    stopped=true
    if(!id)return
    const old=id
    id=null
    try{await api('deleteStep',{id:old,action:'cancel'})}catch{}
  }
  const live=()=>{guard();if(stopped)throw Error('操作已停止')}
  const once=()=>{if(used)throw Error('删除确认已使用，请重新选择');used=true;live()}
  live()
  if(roots.some(f=>f.dir)){
    const info=await api('deleteOpen',{path:dir,project,entries:roots})
    if(info?.available!==false){
      if(typeof info?.id!=='string'||!info.id||!info.available||info.phase!=='ready')
        throw Error(info?.message||'未收到完整的目录清单，请重新选择')
      id=info.id
      let summary
      try{live();summary=safeSummary(info,roots)}
      catch(e){await cancel();throw e}
      const execute=async()=>{
        once()
        let action='commit',done=0
        try{
          for(;;){
            live()
            const result=await api('deleteStep',{id,action})
            if(!result||!count(result.done)||result.done<done||result.done>summary.total)
              throw Error('服务器未能确认删除进度，请核对目录')
            done=result.done
            notify(result)
            if(result.phase==='error')throw Error((result.message||'无法继续删除')+(result.current?' · '+result.current:''))
            if(result.phase==='done'){
              id=null
              if(done!==summary.total)throw Error('服务器返回的数量不符，请核对目录')
              return done
            }
            if(!['checking','progress'].includes(result.phase))throw Error('未确认删除结果，请检查服务器上的文件')
            action='next'
          }
        }finally{await cancel()}
      }
      return {summary,mode:'server',execute,cancel}
    }
  }
  const plan=await inventory(request)
  const execute=async()=>{
    once()
    // An addition, omission or type change invalidates the entire approval.
    await inventory(request,plan.items)
    let done=0
    for(const path of plan.order){
      live()
      const expected=plan.items.get(path)
      const r=await api('removeChecked',{path,project,expected,link:expected.link,noFollow:true})
      if(r?.ok!==true)throw Error('未确认删除结果，请核对目录。'+path)
      notify({phase:'progress',done:++done,current:path})
    }
    return done
  }
  return {summary:plan.summary,mode:'sftp',execute,cancel}
}
