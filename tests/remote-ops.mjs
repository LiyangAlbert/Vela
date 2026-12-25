import test from 'node:test'
import assert from 'node:assert/strict'
import {copyRemote, moveRemote} from '../web/remote-ops.js'

const chunk = 4 * 1024 * 1024
const file = size => ({size, mtime:34, dir:false, mode:'-rw-------'})
const dir = () => ({size:4096, mtime:17, dir:true, mode:'drwx------'})
function fixture() {
  const disk = new Map([
    ['/source',dir()], ['/source/a',dir()], ['/source/b',dir()],
    ['/source/a/data.mat',file(chunk + 1)], ['/source/.hidden',file(0)],
    ['/file',file(3)], ['/dest',dir()]
  ])
  const events = []
  const api = async (op, args) => {
    const {path,to,offset,length,expected} = args
    events.push([op,args])
    const current = disk.get(path)
    if (op === 'copyCheck') {
      if (!current) throw Error('source missing')
      if (current.link || !['d','-'].includes(current.mode.charAt(0))) throw Error('unsafe source')
      if (disk.has(to)) throw Error('conflict')
      if (expected) for (const [key,value] of Object.entries(expected))
        if (current[key] !== value) throw Error('changed')
      if (!args.commit) return {...current}
      for (const [name,entry] of [...disk])
        if (name===path || name.startsWith(path+'/')) {
          disk.delete(name)
          disk.set(to+name.slice(path.length), entry)
        }
      return {ok:true}
    }
    if (op === 'list') {
      assert.ok(args.noFollow && current.dir)
      const entries = []
      for (const [p,entry] of disk) if (p.slice(0,p.lastIndexOf('/'))===path)
        entries.push({...entry, name:p.slice(path.length+1)})
      return {entries}
    }
    if (op === 'mkdir') {
      assert.ok(args.noFollow && !disk.has(path))
      disk.set(path,dir())
      return {}
    }
    if (op === 'remove') {
      assert.ok(args.noFollow && current)
      assert.ok(![...disk.keys()].some(p=>p.startsWith(path+'/')))
      disk.delete(path)
      return {}
    }
    if (op === 'copyBlock') {
      assert.equal(expected.size, current.size)
      assert.ok(!current.dir && length<=chunk && length+offset<=current.size)
      assert.match(to,/^\/dest\/\.vela-copy-/)
      if (!offset) assert.ok(!disk.has(to))
      else assert.equal(offset,disk.get(to).size)
      disk.set(to,file(offset+length))
      return {size:offset+length}
    }
    assert.fail(op)
  }
  return {disk,events,api}
}

test('single-file copy stays private through all blocks and publishes once', async () => {
  const {disk,events,api}=fixture()
  const phases=[], progress=[], files=[]
  const target='/dest/学校 data.mat'
  const out=await copyRemote(api,'/source/a/data.mat',target,{
    onPlan:plan=>assert.deepEqual(plan,{files:1,total:chunk+1}),
    onPhase:p=>{phases.push(p);assert.ok(!disk.has(target))},
    onProgress:(done,total,name)=>progress.push([done,total,name]),
    onFileDone:name=>files.push(name)
  })
  assert.equal(target,out)
  assert.deepEqual(phases,['scan','transfer','finalize'])
  assert.deepEqual(progress,[[chunk,chunk+1,'data.mat'],[chunk+1,chunk+1,'data.mat']])
  assert.deepEqual(files,['data.mat'])
  assert.deepEqual(disk.get(target),disk.get('/source/a/data.mat'))
  assert.equal(events.filter(([,a])=>a.commit).length,1)
})

test('deep folder, empty files and directories, dot entries and pause checkpoints', async () => {
  const {disk,api}=fixture()
  let count=0
  const completed=[]
  await copyRemote(api,'/source','/dest/copy',{
    checkpoint:async()=>{count++}, onPlan:p=>assert.deepEqual(p,{files:2,total:chunk+1}),
    onFileDone:n=>completed.push(n)
  })
  assert.ok(count>6)
  assert.deepEqual(completed,['.hidden','a/data.mat'])
  for (const suffix of ['', '/a', '/b', '/a/data.mat', '/.hidden'])
    assert.deepEqual(disk.get('/dest/copy'+suffix),disk.get('/source'+suffix))
  assert.ok(![...disk.keys()].some(k=>k.includes('.vela-copy-')))
})

test('moves never silently fall back, and a rename does not traverse descendants', async () => {
  const {events,api,disk}=fixture()
  await assert.rejects(moveRemote(async(op,args)=>{
    if (args.commit) throw Error('cross device')
    return api(op,args)
  },'/source','/dest/copy'),/cross device/)
  assert.ok(disk.has('/source/a/data.mat'))
  disk.set('/source/a/shortcut',{...file(1),link:true})
  await moveRemote(api,'/source','/dest/copy',{expected:dir()})
  assert.ok(!disk.has('/source') && disk.has('/dest/copy/a/data.mat'))
  assert.ok(disk.get('/dest/copy/a/shortcut').link)
  assert.ok(events.every(([op])=>op==='copyCheck'))
})

test('unsafe paths, same target, stale metadata and linked descendants fail before writes', async () => {
  for (const transfer of [copyRemote,moveRemote]) {
    const {events,api,disk}=fixture()
    for (const to of ['/source','/source/inner','/','relative','/dest//name','/dest/../x','/dest/\0','/dest/\n'])
      await assert.rejects(transfer(api,'/source',to))
    assert.equal(events.length,0)
    await assert.rejects(transfer(api,'/source','/dest/copy',{expected:{mtime:99}}),/已改变/)
    await assert.rejects(transfer(api,'/file','/source'),/conflict/)
    if(transfer===moveRemote)continue
    disk.set('/source/a/shortcut',{...file(1),link:true})
    await assert.rejects(transfer(api,'/source','/dest/copy'),/符号链接/)
    disk.set('/source/a/shortcut',{...file(1),mode:'prw-------'})
    await assert.rejects(transfer(api,'/source','/dest/copy'),/特殊文件/)
    assert.ok(events.every(([op,a])=>!a.commit && ['list','copyCheck'].includes(op)))
  }
})

test('cancel, write failure, source changes and conflict at commit clean only staged entries',async()=>{
  for (const failure of ['cancel','write','change','collision','short']) {
    const {disk,api,events}=fixture()
    const before=[...disk.keys()]
    const ctrl=new AbortController()
    const wrapped=async(op,args)=>{
      if (op==='copyBlock'&&args.offset&&failure==='write') throw Error('I/O')
      if (args.commit&&failure==='collision') disk.set('/dest/copy',file(72))
      const result=await api(op,args)
      if (op==='copyBlock'&&failure==='short') return {size:-1}
      return result
    }
    await assert.rejects(copyRemote(wrapped,'/source','/dest/copy',{
      signal:ctrl.signal,
      onProgress(done){
        if(done && failure==='cancel') ctrl.abort()
        if(done && failure==='change') disk.get('/source/a').mtime++
      }
    }))
    if (failure==='collision') {
      assert.equal(disk.get('/dest/copy').size,72)
      disk.delete('/dest/copy')
    }
    assert.deepEqual([...disk.keys()],before)
    assert.ok(events.some(([op])=>op==='remove'))
    for (const [op,a] of events) if (op==='remove') assert.match(a.path,/^\/dest\/\.vela-copy-/)
  }
})

test('never stage a partial or malformed SFTP directory listing',async()=>{
  for (const listing of [{truncated:true,entries:[]},{entries:[{...file(1),name:'../x'}]},
      {entries:[{...file(1),name:'x'},{...dir(),name:'x'}]}]) {
    const {api,events}=fixture()
    await assert.rejects(copyRemote((op,a)=>op==='list'?listing:api(op,a),'/source','/dest/copy'))
    assert.equal(events.length,1)
  }
})

for(const scenario of ['move','copy','cancel','corrupt','lost','permission','cleanup','edited','mount']){
  test('cross-volume fallback · '+scenario,async()=>{
    const {disk,api}=fixture()
    const log=[]
    let prompts=0
    const kind=({lost:'uncertain',permission:'permission',copy:'rejected',mount:'mount'})[scenario]||'cross-device'
    const io=async(op,args)=>{
      const {path,to,offset,length}=args
      log.push([op,args])
      if(op==='copyCheck'&&args.commit&&path==='/source')throw Object.assign(Error('failure'),{kind})
      if(op==='compareBlock'){
        assert.equal(disk.get(path).size,disk.get(to).size)
        if(scenario==='corrupt'&&offset)throw Error('verification failed')
        if(scenario==='edited'&&to.startsWith('/dest/copy/'))throw Error('changed after publish')
        return {size:offset+length,destination:disk.get(to)}
      }
      if(op==='removeVerified'){
        assert.ok(disk.has(to))
        if(scenario==='cleanup')throw Error('busy')
        assert.ok(![...disk.keys()].some(k=>k.startsWith(path+'/')))
        disk.delete(path)
        return {ok:true}
      }
      return api(op,args)
    }
    const task=moveRemote(io,'/source','/dest/copy',{onBlocked:async details=>{
      assert.equal(details.kind,kind)
      assert.equal(details.to,'/dest/copy')
      assert.equal(details.path,'/source')
      prompts++
      return ['copy','cancel'].includes(scenario)?scenario:'move'
    }})
    if(['move','copy'].includes(scenario))await task
    else if(['cleanup','edited'].includes(scenario))await assert.rejects(task,/核对两处路径/)
    else await assert.rejects(task)
    assert.equal(prompts,['permission','lost','mount'].includes(scenario)?0:1)
    assert.equal(disk.has('/source/a/data.mat'),scenario!=='move')
    const published=['copy','move','cleanup','edited'].includes(scenario)
    assert.equal(disk.has('/dest/copy/a/data.mat'),published)
    assert.ok(![...disk.keys()].some(k=>k.includes('.vela-copy-')))
    if(published){
      const idx=log.findIndex(([,a])=>a.commit && a.path.includes('.vela-copy-'))
      assert.ok(idx>0)
      assert.equal(log.slice(0,idx).filter(([op])=>op==='compareBlock').length,3)
      assert.ok(log.slice(0,idx).every(([op])=>op!=='removeVerified'))
    }
    const removals=log.filter(([op])=>op==='removeVerified')
    assert.equal(removals.length,scenario==='move'?5:scenario==='cleanup'?1:0)
    if(scenario==='move'){
      assert.ok(!disk.has('/source'))
      assert.ok(disk.has('/dest/copy/.hidden')&&disk.has('/dest/copy/b'))
      assert.ok(log.some(([op,a])=>op==='compareBlock'&&a.to==='/dest/copy/a/data.mat'&&a.offset===0&&a.length===chunk))
    }
  })
}
test('same-folder rename rejection does not trigger a cross-volume prompt',async()=>{
  const {api}=fixture()
  const op=async (name,args)=>{
    if(args.commit)throw Object.assign(Error('refused'),{kind:'rejected'})
    return api(name,args)
  }
  await assert.rejects(moveRemote(op,'/file','/other',{onBlocked:()=>assert.fail()}),/refused/)
})

test('restricted account switches to SFTP only before the first server copy step',async()=>{
  const {api,disk}=fixture()
  const routes=[]
  let opened=0
  const rpc=async(op,args)=>{
    if(op==='fastOpen'){
      assert.equal(args.move,false)
      opened++
      return {available:false}
    }
    const result=await api(op,args)
    if(op==='copyCheck'&&!args.commit)result.fastCopy=true
    return result
  }
  await copyRemote(rpc,'/source','/dest/data',{onRoute:r=>routes.push(r)})
  assert.deepEqual(routes,['relay'])
  assert.equal(opened,1)
  assert.ok(disk.has('/source/a/data.mat')&&disk.has('/dest/data/a/data.mat'))
})

for(const fail of ['abort','compare','publish','cleanup']){
  test('no replay or relay after starting a server copy · '+fail,async()=>{
    const {api}=fixture()
    const actions=[],ctrl=new AbortController(),routes=[]
    let n=0
    const rpc=async(op,args)=>{
      if(op==='copyCheck'){
        if(args.commit)throw Object.assign(Error('failure'),{kind:'cross-device'})
        return {...await api(op,args),fastCopy:true}
      }
      if(op==='fastOpen'){
        assert.ok(args.move)
        return {available:true,id:'move-id'}
      }
      assert.equal(op,'fastStep')
      assert.equal(args.id,'move-id')
      actions.push(args.action)
      if(args.action==='cancel')return {phase:'cancelled'}
      if(args.action==='publish'){
        if(fail==='publish')throw Error('lost acknowledgement')
        return {phase:'saved'}
      }
      if(args.action==='clean')return {phase:'error',message:'changed'}
      const phase=['transfer','compare','ready'][n++]
      if(fail==='abort')ctrl.abort()
      if(fail==='compare'&&phase==='compare')return {phase:'error',message:'mismatch'}
      return {phase,done:0,total:3,files:1,completed:phase==='transfer'?0:1}
    }
    const task=moveRemote(rpc,'/file','/dest/data',{
      signal:ctrl.signal,onBlocked:async()=>'move',onRoute:r=>routes.push(r)
    })
    await assert.rejects(task,e=>{
      if(fail==='abort')return e.name==='AbortError'
      if(fail==='compare')return e.message==='mismatch'
      return e.noRetry===true
    })
    assert.deepEqual(routes,['server'])
    assert.equal(actions.filter(a=>a==='publish').length,['cleanup','publish'].includes(fail)?1:0)
    assert.equal(actions.includes('clean'),fail==='cleanup')
    if(fail==='abort')assert.deepEqual(actions,['next','cancel'])
  })
}
