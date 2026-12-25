import test from 'node:test'
import assert from 'node:assert/strict'
import {planDelete} from '../web/delete-plan.js'

const entry=(name,dir=false,link=false)=>({name,dir,link,mtime:7,size:dir?4096:15,mode:dir?'drwx------':link?'Lrwxr-xr-x':'-rw-------'})
const parent='/实验'
const folder=entry('index',true)
const common={dir:parent,project:parent,files:[folder]}
function mock(){
  const child=entry('子目录',true)
  const tree=new Map([[parent,[folder]],[parent+'/index',[entry('a'),child,entry('.env'),entry('外部',false,true)]],[parent+'/index/子目录',[entry('b')]]])
  let truncated=false
  const calls=[],writes=[]
  const api=async(op,{path,expected,noFollow})=>{
    calls.push([op,path])
    if(op==='deleteOpen')return {available:false}
    if(op==='list'){
      assert.equal(noFollow,true)
      return {entries:tree.get(path),truncated}
    }
    const items=tree.get(path.slice(0,path.lastIndexOf('/')))
    const f=items.find(item=>path.endsWith('/'+item.name))
    if(op==='stat')return f?{exists:true,...f}:{exists:false}
    assert.equal(op,'removeChecked')
    assert.equal(noFollow,true)
    assert.equal(expected.link,f.link)
    assert.equal(expected.dir,f.dir)
    if(f.dir)assert.equal(tree.get(path).length,0)
    items.splice(items.indexOf(f),1)
    writes.push(path)
    return {ok:true}
  }
  return {api,tree,calls,writes,truncate(){truncated=true}}
}
test('a directory (including hidden entries and links) only deletes after explicit commit, children first',async()=>{
  const f=mock()
  const plan=await planDelete({...common,api:f.api})
  assert.deepEqual(plan.summary,{files:3,dirs:2,links:1,bytes:45,hidden:1,total:6})
  assert.equal(f.writes.length,0)
  assert.equal(await plan.execute(),6)
  assert.equal(f.writes.at(-1),parent+'/index')
  assert.equal(f.tree.get(parent).length,0)
  assert.ok(!f.calls.some(([op,p])=>op==='list'&&p.endsWith('/外部')))
  await assert.rejects(plan.execute())
})
test('changes in a nested folder invalidate the entire approval before removing any item',async()=>{
  for(const edit of [a=>a.push(entry('new')),a=>a[0].mtime++,a=>a.pop(),a=>a[0].link=true]){
    const f=mock(),plan=await planDelete({...common,api:f.api})
    edit(f.tree.get(parent+'/index/子目录'))
    await assert.rejects(plan.execute(),/变化/)
    assert.equal(f.writes.length,0)
  }
})
test('never traverse ambiguous, incomplete or malicious names',async()=>{
  for(const name of ['.', '..','a/b','bad\u0000','bad\ufffd','a','']){
    const f=mock()
    f.tree.get(parent+'/index').push(entry(name))
    await assert.rejects(planDelete({...common,api:f.api}))
    assert.equal(f.writes.length,0)
  }
  const f=mock()
  f.truncate()
  await assert.rejects(planDelete({...common,api:f.api}),/清单不完整/)
  await assert.rejects(planDelete({...common,api:f.api,project:parent+'/index/folder'}),/项目/)
  await assert.rejects(planDelete({...common,api:f.api,dir:'/../etc'}))
  assert.equal(f.writes.length,0)
})
test('SFTP cancellation never replays, even after a successful child',async()=>{
  const f=mock()
  const plan=await planDelete({...common,api:f.api})
  await plan.cancel()
  await assert.rejects(plan.execute())
  assert.equal(f.writes.length,0)
  const plan2=await planDelete({...common,api:f.api,guard:()=>{if(f.writes.length)throw Error('stop')}})
  await assert.rejects(plan2.execute(),/stop/)
  assert.equal(f.writes.length,1)
  await assert.rejects(plan2.execute())
})
const ready={available:true,phase:'ready',id:'k',files:2,dirs:1,hidden:0,links:0,bytes:30}
test('a live SSH plan is released on cancellation and interrupted preflight',async()=>{
  const actions=[]
  let open=true
  const api=async(op,a)=>{
    actions.push(a.action||op)
    if(op==='deleteOpen')return ready
  }
  const p=await planDelete({...common,api})
  await p.cancel()
  await assert.rejects(p.execute())
  await assert.rejects(planDelete({...common,api:async(op,a)=>{open=false;return api(op,a)},guard:()=>{if(!open)throw Error('disconnected')}}))
  assert.deepEqual(actions,['deleteOpen','cancel','deleteOpen','cancel'])
})
test('receipt loss, invalid progress and refused server operations never trigger SFTP or a second commit',async()=>{
  for(const result of [null, {phase:'progress',done:4}, {phase:'done',done:1}, {phase:'error',message:'拒绝',done:0}]){
    const calls=[]
    const plan=await planDelete({...common,api:async(op,a)=>{
      calls.push(a.action||op)
      if(op==='deleteOpen')return ready
      if(!result)throw Error('断开')
      return result
    }})
    await assert.rejects(plan.execute())
    await assert.rejects(plan.execute())
    assert.deepEqual(calls.filter(a=>a!=='cancel'),['deleteOpen','commit'])
  }
})
test('server measures, checks again and only advances in bounded chunks',async()=>{
  const steps=[],output=[ready,{phase:'checking',done:0},{phase:'progress',done:1},{phase:'done',done:3}]
  const p=await planDelete({...common,api:async(op,a)=>{steps.push(a.action||op);return output.shift()}})
  assert.deepEqual(steps,['deleteOpen'])
  assert.equal(await p.execute(),3)
  assert.deepEqual(steps,['deleteOpen','commit','next','next'])
})
