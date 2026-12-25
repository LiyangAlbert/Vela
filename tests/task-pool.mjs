import test from 'node:test'
import assert from 'node:assert/strict'
import {pool,copyName,descendant} from '../web/task-pool.js'
import {begin,checkpoint,finish,phase,progress,record,snapshot,togglePause} from '../web/transfer-stats.js'
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('pool respects live concurrency changes, FIFO and releases slots on failure',async()=>{
 const p=pool(),running=[],releases=[]
 const jobs=Array.from({length:5},(_,n)=>p.run(async()=>{
   running.push(n)
   await new Promise(resolve=>releases[n]=resolve)
   if(n===2)throw Error('disk full')
   return n
 }))
 const result=Promise.allSettled(jobs)
 await tick()
 assert.deepEqual(running,[0])
 p.limit=3
 await tick()
 assert.deepEqual(running,[0,1,2])
 p.limit=1
 releases[0]();releases[1]();await tick()
 assert.equal(running.length,3)
 releases[2]();await tick();releases[3]();await tick();releases[4]()
 assert.equal((await result)[2].status,'rejected')
 assert.deepEqual(running,[0,1,2,3,4])
})

test('copy suffix handles dot files, nested paths, UTF-8 names and extension preservation',()=>{
 assert.equal(copyName('train.py',false,2),'train - 副本 2.py')
 assert.equal(copyName('.env',false,1),'.env - 副本')
 assert.equal(copyName('v1.0',true,1),'v1.0 - 副本')
 assert.ok(Buffer.byteLength(copyName('测试'.repeat(42)+'.py',false,12))<=255)
 assert.ok(descendant('/a/b','/a'))
 assert.ok(!descendant('/abc','/a'))
})

test('pause freezes the next block and omits suspended time from average speed',async()=>{
 const item=record('upload','train','/train',40)
 begin(item,0);phase(item,'transfer',{},0)
 progress(item,20,40,'/train','',1000)
 togglePause(item,1000)
 let fulfilled=false
 const job=checkpoint(item).then(()=>{fulfilled=true})
 await tick()
 assert.equal(fulfilled,false)
 assert.equal(snapshot(item,8000).eta,null)
 togglePause(item,9000)
 await job
 assert.equal(snapshot(item,9000).speed,null)
 progress(item,40,40,'/train','',10000)
 phase(item,'finalize',{},10000)
 finish(item,'success','',11000)
 assert.equal(snapshot(item).average,20)
 assert.equal(snapshot(item).elapsed,11000)
})

test('aborting a paused item releases every waiting checkpoint',async()=>{
 const item=record('copy','train','/train',40)
 begin(item,0);phase(item,'transfer',{},0)
 togglePause(item,1000)
 const job=checkpoint(item)
 item.controller.abort()
 await assert.rejects(job,{name:'AbortError'})
 finish(item,'cancelled')
 assert.ok(!item.resume&&!item.gate)
})
