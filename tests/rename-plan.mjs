import test from 'node:test'
import assert from 'node:assert/strict'
import {renamePlan,runRename} from '../web/rename-plan.js'

const item=(name,dir=false)=>({name,dir,size:100,mtime:20,link:false})
const list=names=>names.map(n=>item(n))
const pair=list(['log.v1.txt','log.2.csv'])
const prefixed=renamePlan(pair,{mode:'affix',prefix:'copy-'})
const names=plan=>plan.rows.map(x=>x.name)

test('affixes keep hidden and multi-dot names and handle folders as a whole',()=>{
  const files=[...list(['.env','.sample.cache','model.v2.PT','data.tar.gz']),item('run.1',true)]
  const plan=renamePlan(files,{mode:'affix',prefix:'new-',suffix:'_1'})
  assert.equal(plan.error,'')
  assert.deepEqual(names(plan),['.new-env_1','.new-sample_1.cache','new-model.v2_1.PT','new-data_1.tar.gz','new-run.1_1'])
})
test('replace uses literal strings, ignores extensions and unchanged rows',()=>{
  const plan=renamePlan(pair,{mode:'replace',find:'.v',replace:'$&'})
  assert.equal(plan.changes.length,1)
  assert.deepEqual(names(plan),['log$&1.txt','log.2.csv'])
  assert.equal(renamePlan(pair,{mode:'replace',find:'csv',replace:'zip'}).changes.length,0)
})
test('numbering follows preview order and preserves extensions',()=>{
  const plan=renamePlan(pair,{mode:'number',label:'样本_',start:'9',width:'3'})
  assert.deepEqual(names(plan),['样本_009.txt','样本_010.csv'])
  for(const start of ['','-1','1.5','1e9'])assert.ok(renamePlan(pair,{mode:'number',start}).error)
  assert.ok(renamePlan(pair,{mode:'number',width:0}).error)
})
test('reject invalid names, links, duplicate outputs and occupied source paths',()=>{
  for(const prefix of ['/','\\','\u0000','\u2066','\u200B','你'.repeat(85)])
    assert.ok(renamePlan(pair,{mode:'affix',prefix}).error)
  assert.ok(renamePlan([item('a.txt')],{mode:'replace',find:'a',replace:''}).error)
  assert.ok(renamePlan([{...pair[0],link:true}],{mode:'number'}).error)
  assert.ok(renamePlan(list(['a.txt','aa.txt']),{mode:'replace',find:'aa',replace:'a'}).error)
  assert.ok(renamePlan(list(['a.txt','aa.txt']),{mode:'affix',prefix:'a'}).error)
  assert.ok(renamePlan(list(['2.txt','1.txt']),{mode:'number',start:1,width:1}).error)
  assert.match(renamePlan(list(['a'.repeat(255)]),{mode:'replace',find:'a',replace:'b'.repeat(255)}).error,/255/)
})

function bridge(){
  const calls=[],writes=[],fs=new Map(pair.map(f=>['/'+f.name,{...f,exists:true}]))
  return {calls,writes,fs,dir:'/',check(){},notify(){},canChange(){},mutated(p,to){writes.push([p,to])},
    async api(op,b){
      calls.push([op,b])
      if(op==='stat')return fs.get(b.path)||{exists:false}
      assert.equal(op,'copyCheck')
      assert.equal(b.commit,true)
      assert.equal(b.replace,false)
      assert.deepEqual(b.expected,{dir:false,mtime:20,size:100})
      if(fs.has(b.to))throw Error('conflict')
      fs.set(b.to,fs.get(b.path))
      fs.delete(b.path)
      return {ok:true}
    }}
}
test('preflight finishes all checks before the first guarded commit',async()=>{
  const mock=bridge()
  assert.equal(await runRename(prefixed,mock),2)
  assert.deepEqual(mock.calls.map(c=>c[0]),['stat','stat','stat','stat','copyCheck','copyCheck'])
  assert.deepEqual(mock.writes,[['/log.v1.txt','/copy-log.v1.txt'],['/log.2.csv','/copy-log.2.csv']])
})
test('target outside truncated listing, changed source or stat error stop the entire batch',async()=>{
  const a=bridge(),b=bridge(),c=bridge(),d=bridge()
  a.fs.set('/copy-log.2.csv',{exists:true})
  b.fs.get('/log.2.csv').size++
  c.api=async()=>{throw Error('no access')}
  d.fs.get('/log.2.csv').link=true
  for(const mock of [a,b,c,d]){
    await assert.rejects(runRename(prefixed,mock))
    assert.equal(mock.writes.length,0)
    assert.ok(mock.calls.every(c=>c[0]==='stat'))
  }
})
test('late conflict, cancellation and ambiguous acknowledgements never replay or roll back',async()=>{
  for(const kind of ['conflict','cancel','lost']){
    const mock=bridge()
    const commit=mock.api
    if(kind==='lost')mock.api=async(op,b)=>{
      const result=await commit(op,b)
      return op==='stat'?result:undefined
    }
    if(kind==='cancel')mock.check=()=>{if(mock.writes.length)throw Error('stop')}
    if(kind==='conflict')mock.notify=stage=>{if(stage==='moving')mock.fs.set('/copy-log.2.csv',{exists:true,size:300})}
    await assert.rejects(runRename(prefixed,mock))
    assert.ok(mock.fs.has('/copy-log.v1.txt')&&mock.fs.has('/log.2.csv'))
    assert.equal(mock.writes.length,kind==='lost'?0:1)
    if(kind==='conflict')assert.equal(mock.fs.get('/copy-log.2.csv').size,300)
  }
})
