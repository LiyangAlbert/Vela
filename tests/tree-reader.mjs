import test from 'node:test'
import assert from 'node:assert/strict'
import {treeReader} from '../web/tree-reader.js'

const data=(path,name='child')=>({path,entries:[{name}],treeList:true})
const wait=()=>Promise.withResolvers()
const guarded={guarded:true}

test('old bridges use guarded list until support is advertised, then batch only missing paths',async()=>{
  const log=[]
  const r=treeReader(async(op,args)=>{
    log.push([op,args])
    if(op==='treeList')return {results:args.paths.map(path=>data(path))}
    return {...data(args.path),treeList:args.path==='/'}
  })
  await r.batch(['/a'])
  assert.equal(r.fast,false)
  await r.list('/')
  assert.equal(r.fast,true)
  const rows=await r.batch(['/a','/b','/c','/b'])
  assert.deepEqual(rows.map(row=>row.path),['/a','/b','/c','/b'])
  assert.deepEqual(log,[['list',{path:'/a',noFollow:true}],['list',{path:'/'}],['treeList',{paths:['/b','/c']}]])
  await r.list('/c')
  assert.equal(log.length,3)
})

test('cache lifetime is measured from the read, refresh bypasses it and tree never trusts ordinary lists',async()=>{
  let t=0,n=0
  const r=treeReader(async(_,args)=>data(args.path,++n),()=>t)
  await r.list('/a')
  await r.list('/a',guarded)
  assert.equal(n,2)
  t=5999
  await r.list('/a')
  assert.equal(n,2)
  t=6000
  await r.list('/a')
  assert.equal(n,3)
  await r.list('/a',{force:true})
  assert.equal(n,4)
})

test('simultaneous ordinary and guarded lookups both resolve without downgrading the cached result',async()=>{
  const first=wait()
  let calls=0
  const r=treeReader(async(_,args)=>{
    calls++
    return args.noFollow?data('/a','checked'):first.promise
  })
  const plain=r.list('/a')
  const checked=await r.list('/a',guarded)
  first.resolve(data('/a','plain'))
  const original=await plain
  assert.equal(original.entries[0].name,'plain')
  assert.equal(r.displayKey('/a',original),undefined)
  assert.ok(r.displayKey('/a',checked))
  assert.equal(r.displayKey('/a',checked),r.displayKey('/a'))
  assert.equal((await r.list('/a',guarded)).entries[0].name,'checked')
  assert.equal(calls,2)
})

test('visual keys cannot extend the 6s read TTL or survive failures, invalidation or 90s',async()=>{
  let t=0,calls=0,denied=false
  const r=treeReader(async(_,args)=>{
    calls++
    if(denied)throw Error('permission denied')
    return data(args.path)
  },()=>t)
  const first=await r.list('/a',guarded)
  const key=r.displayKey('/a',first)
  assert.ok(key)
  t=6000
  assert.equal(r.displayKey('/a'),key)
  assert.notEqual(await r.list('/a',guarded),first)
  assert.equal(calls,2)
  assert.notEqual(r.displayKey('/a'),key)
  t+=89999
  assert.ok(r.displayKey('/a'))
  t++
  assert.equal(r.displayKey('/a'),undefined)
  await r.list('/a')
  r.forgetOne('/a')
  assert.equal(r.displayKey('/a'),undefined)
  await r.list('/a')
  denied=true
  await assert.rejects(r.list('/a',guarded),/denied/)
  assert.equal(r.displayKey('/a'),undefined)
})

test('navigation shares the batch and retries a partial result once for all readers',async()=>{
  const pending=wait()
  let n=0
  const r=treeReader(async(op,args)=>{
    n++
    return op==='treeList'?pending.promise:data(args.path)
  })
  await r.list('/')
  const batch=r.batch(['/a','/b'])
  const selected=[r.list('/a'),r.list('/b',guarded),r.list('/b')]
  pending.resolve({results:[data('/a'),{...data('/b'),truncated:true}]})
  assert.equal((await batch)[1].truncated,true)
  for(const item of await Promise.all(selected))assert.equal(item.truncated,undefined)
  assert.equal(n,3)
})

test('forgetting a subtree blocks late replies without evicting similar names',async()=>{
  const pending=wait()
  let n=0
  const r=treeReader(async(op,args)=>{
    n++
    return op==='treeList'?pending.promise:data(args.path)
  })
  await r.list('/ab')
  await r.list('/a')
  const batch=r.batch(['/a/dir'])
  r.forget('/a')
  pending.resolve({results:[data('/a/dir','old')]})
  assert.match((await batch)[0].error,/已变更/)
  await r.list('/ab')
  await r.list('/a')
  assert.equal((await r.list('/a/dir')).entries[0].name,'child')
  assert.equal(n,5)
})

test('wrong batch order is rejected, per-folder failures are retried individually',async()=>{
  let calls=0
  const r=treeReader(async(op,args)=>{
    if(op==='list')return data(args.path)
    calls++
    if(calls===1)return {results:[data('/b'),data('/a')]}
    if(calls===2)return {results:[data('/a'),{path:'/b',error:'denied'}]}
    assert.deepEqual(args.paths,['/b'])
    return {results:[data('/b')]}
  })
  await r.list('/')
  const query=()=>r.batch(['/a','/b'])
  assert.ok((await query()).every(row=>row.error))
  assert.equal((await query())[1].error,'denied')
  assert.ok((await query()).every(row=>!row.error))
  assert.equal(calls,3)
})

test('LRU bounds retain recently accessed folders and skip oversized listings',async()=>{
  let n=0
  const r=treeReader(async(_,args)=>{
    n++
    const count=args.path==='/big'?3001:args.path.startsWith('/m')?3000:1
    return {path:args.path,entries:Array(count).fill({name:'f'})}
  },()=>0)
  for(let i=0;i<40;i++)await r.list('/'+i)
  for(const p of ['/0','/40','/0','/1'])await r.list(p)
  assert.equal(n,42)
  for(const p of ['/big','/big','/m1','/m2','/0','/m1'])await r.list(p)
  assert.equal(n,48)
})
