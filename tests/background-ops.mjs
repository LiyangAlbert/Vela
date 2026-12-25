import test from 'node:test'
import assert from 'node:assert/strict'
import {copyRemote,moveRemote} from '../web/remote-ops.js'

for(const scenario of ['copy','rename','cross-device','keep','cancel','recover','lost','wrong-id','unsupported']){
  test('background transfer · '+scenario, async()=>{
    const from='/root/project', to='/data/project'
    const calls=[],accepted=[],choices=[]
    const cut=['rename','cross-device','keep','cancel'].includes(scenario)
    let saved
    const api=async(op,b)=>{
      calls.push(op)
      if(op==='copyCheck'){
        assert.equal(b.path,from)
        assert.equal(b.to,to)
        if(b.commit)throw Object.assign(Error('different disks'),{kind:'cross-device'})
        return {dir:false,size:19,mtime:120,mode:'-rw-------',fastCopy:true,backgroundCopy:true}
      }
      if(op==='bgStart'){
        assert.match(b.id,/^[0-9a-f]{32}$/)
        assert.equal(b.limit,2)
        assert.deepEqual(b.expected,{size:19,dir:false,mtime:120})
        if(b.renameOnly&&scenario!=='rename'||scenario==='unsupported')return {available:false}
        saved={...b,status:'queued',phase:'scan'}
        if(scenario==='recover'||scenario==='lost')throw Error('no acknowledgement')
        if(scenario==='wrong-id')return {job:{...saved,id:'0'.repeat(32)}}
        return {job:saved}
      }
      if(op==='bgList')return {jobs:scenario==='recover'?[saved]:[]}
      if(op==='fastOpen'&&scenario==='unsupported')return {available:false}
      if(op==='copyBlock'&&scenario==='unsupported')throw Error('relay selected')
      throw Error('unexpected '+op)
    }
    const task=(cut?moveRemote:copyRemote)(api,from,to,{
      limit:2,onBackground:j=>accepted.push(j),
      onBlocked:async({kind})=>{
        choices.push(kind)
        return scenario==='cancel'?'cancel':scenario==='keep'?'copy':'move'
      }
    })
    if(scenario==='cancel')await assert.rejects(task,{name:'AbortError'})
    else if(['wrong-id','lost'].includes(scenario))await assert.rejects(task,e=>e.noRetry&&e.checkBackground)
    else if(scenario==='unsupported')await assert.rejects(task,/relay selected/)
    else{
      assert.equal(await task,to)
      assert.equal(accepted.length,1)
      const [job]=accepted
      assert.equal(job.status,'queued')
      assert.equal(job.move,scenario==='cross-device'||scenario==='rename')
      assert.equal(job.kept,scenario==='keep')
      assert.equal(job.renameOnly,scenario==='rename')
    }
    assert.equal(calls.filter(x=>x==='bgStart').length,['cross-device','keep'].includes(scenario)?2:1)
    assert.equal(calls.includes('fastOpen'),scenario==='unsupported')
    assert.equal(calls.includes('copyBlock'),scenario==='unsupported')
    assert.equal(choices.length,cut&&scenario!=='rename'?1:0)
    assert.ok(!calls.includes('removeVerified'))
  })
}
