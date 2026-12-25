// One cache per connected project. Only complete results from guarded tree
// reads can serve a later guarded request. Navigation never uses a partial list.
export function treeReader(api,now=()=>performance.now()){
  const saved=new Map(),pending=new Map(),ordinary=new Map()
  let entries=0,fast=false
  const ttl=6000,previewTTL=90000
  function drop(path){
    const old=saved.get(path)
    if(old)entries-=old.data.entries.length
    saved.delete(path)
  }
  function forget(path){
    const match=k=>!path||k===path||k.startsWith(path==='/'?'/':path+'/')
    for(const k of saved.keys())if(match(k))drop(k)
    for(const pool of [pending,ordinary])for(const k of pool.keys())if(match(k))pool.delete(k)
  }
  function forgetOne(path){
    drop(path);pending.delete(path);ordinary.delete(path)
  }
  function recent(path){
    const cached=saved.get(path)
    if(!cached)return
    if(now()-cached.when>=previewTTL){drop(path);return}
    return cached
  }
  function get(path,guarded){
    const cached=recent(path)
    if(!cached||now()-cached.when>=ttl)return
    if(!guarded||cached.guarded){
      saved.delete(path)
      saved.set(path,cached)
      return cached.data
    }
  }
  function remember(path,data,guarded){
    if(data.treeList===true)fast=true
    drop(path)
    if(data.truncated||data.entries.length>3000)return
    saved.set(path,{data,guarded,when:now(),key:Symbol()})
    entries+=data.entries.length
    while(saved.size>40||entries>6000)drop(saved.keys().next().value)
  }
  async function fetchRows(paths,guarded,group){
    if(group&&fast){
      const result=await api('treeList',{paths})
      if(!Array.isArray(result?.results)||result.results.length!==paths.length||
        result.results.some((r,i)=>r?.path!==paths[i]))throw Error('目录批次未能核对，请刷新文件树')
      return result.results
    }
    return Promise.all(paths.map(async path=>{
      try{return {path,...await api('list',guarded?{path,noFollow:true}:{path})}}
      catch(e){return {path,error:e.message||'无法读取目录'}}
    }))
  }
  function request(paths,guarded,group,force=false){
    // A guarded read can also satisfy regular navigation. The reverse is
    // unsafe, but starting a guarded read must not cancel ordinary navigation.
    const missing=[],tickets=new Map(),pool=guarded?pending:ordinary
    for(const path of new Set(paths)){
      if(force)forgetOne(path)
      const cached=get(path,guarded)
      const other=pending.get(path)||pool.get(path)
      if(cached)tickets.set(path,Promise.resolve(cached))
      else if(other)tickets.set(path,other.promise)
      else missing.push(path)
    }
    if(missing.length){
      const result=fetchRows(missing,guarded,group)
      missing.forEach((path,i)=>{
        const ticket={group},prior=saved.get(path)
        function failed(reason){
          // Never keep displaying a revoked directory, or evict a newer read.
          if(prior&&pool.get(path)===ticket&&saved.get(path)===prior)drop(path)
          return {path,error:reason||'无法读取目录'}
        }
        pool.set(path,ticket)
        ticket.promise=result.then(rows=>{
          const data=rows[i]
          if(pool.get(path)!==ticket)return {path,error:'目录已变更，请重新展开'}
          if(data.error)return failed(data.error)
          if(data.path!==path||!Array.isArray(data.entries))return failed('未收到完整目录清单')
          if(guarded||!get(path,true))remember(path,data,guarded)
          return data
        },e=>failed(e.message)).finally(()=>{
          if(pool.get(path)===ticket)pool.delete(path)
        })
        tickets.set(path,ticket.promise)
      })
    }
    return Promise.all(paths.map(path=>tickets.get(path)))
  }
  async function list(path,{force=false,guarded=false}={}){
    const joiningBatch=!force&&pending.get(path)?.group
    const [data]=await request([path],guarded,false,force)
    if(data.error)throw Error(data.error)
    if(joiningBatch&&data.truncated)return list(path,{guarded:true})
    return data
  }
  return {
    list,forget,
    // Only for recognising previously displayed, inert DOM. Never use this
    // key to fulfil a read, execute actions or skip validation.
    displayKey(path,data){
      const record=recent(path)
      if(record&&(!data||record.data===data))return record.key
    },
    // Multiple subfolders are fetched under a shared, bounded read on the bridge.
    batch:paths=>request(paths,true,true),
    get fast(){return fast},
    forgetOne
  }
}
