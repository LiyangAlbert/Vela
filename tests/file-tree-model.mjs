import test from 'node:test'
import assert from 'node:assert/strict'
import {fileTree} from '../web/file-tree-model.js'

const f=(name,dir=false,link=false)=>({name,dir,link,size:0,mtime:100})
const dir=name=>f(name,true)
const listing=(...entries)=>({entries})
const path='/data/MVML'
function fixture(extra={}){
  const calls=[],data=new Map([
    [path,listing(f('train.py'),dir('src'),dir('data'),dir('.git'),f('alias',true,true),f('.env'))],
    [path+'/src',listing(f('weights_checkpoint_with_a_very_long_name_epoch_0142.pt'),f('网络.py'))],
    [path+'/data',listing(f('10.mat'),f('2.mat'),dir('indexes'))],
    [path+'/data/indexes',listing(f('val.txt'))],
    [path+'/.git',listing(f('HEAD'))]
  ])
  const api=async(op,args)=>{
    assert.equal(op,'list')
    assert.deepEqual(args,{path:args.path,noFollow:true})
    calls.push(args.path)
    return data.get(args.path)
  }
  return {tree:fileTree({api,path,...extra}),calls,data}
}
test('tree reads on demand, copies visible names in natural order, and never opens links',async()=>{
  const {tree,calls}=fixture()
  assert.equal(tree.busy,false)
  assert.equal(calls.length,0)
  await tree.expand(1)
  assert.deepEqual(calls,[path])
  assert.equal(tree.text(),[
    path+'/ [已隐藏 2 项]',
    '├── data/ [已折叠]',
    '├── src/ [已折叠]',
    '├── alias [符号链接]',
    '└── train.py'
  ].join('\n'))
  assert.deepEqual(tree.rows().map(row=>row.depth),[0,1,1,1,1])
  assert.deepEqual(tree.stats(),{total:4,dirs:2,files:1,links:1,hidden:2,collapsed:2,errors:0,truncated:0,readLimit:0,reads:1})
  await tree.toggle(path+'/alias')
  await tree.expand(2)
  assert.deepEqual(calls,[path,path+'/data',path+'/src'])
  assert.equal(tree.text(path+'/data'),[
    path+'/data/',
    '├── indexes/ [已折叠]',
    '├── 2.mat',
    '└── 10.mat'
  ].join('\n'))
  assert.ok(tree.text().includes('weights_checkpoint_with_a_very_long_name_epoch_0142.pt'))
  assert.equal(tree.text(path+'/train.py'),path+'/train.py')
  await tree.expand(Infinity)
  const deep=tree.rows().find(r=>r.f.name==='val.txt')
  assert.deepEqual(deep.guides,[true,true])
  assert.equal(deep.prefix,'│   │   └── ')
  assert.ok(tree.text(path+'/data').includes('│   └── val.txt'))
  assert.deepEqual(calls,[path,path+'/data',path+'/src',path+'/data/indexes'])
  assert.equal(tree.stats().collapsed,0)
})
test('root and branch toggles preserve cached state; collapse to one level, filter and refresh',async()=>{
  const {tree,calls,data}=fixture()
  await tree.expand(3)
  const original=tree.text()
  await tree.toggle(path)
  assert.equal(tree.text(),path+'/ [已折叠]')
  assert.throws(()=>tree.text(path+'/data'),/不在文件树/)
  await tree.toggle(path)
  await tree.toggle(path+'/data')
  assert.ok(!tree.text().includes('val.txt'))
  await tree.toggle(path+'/data')
  assert.equal(tree.text(),original)
  assert.equal(calls.length,4)
  await tree.expand(1)
  assert.equal(tree.stats().collapsed,2)
  await tree.toggle(path+'/data')
  assert.ok(!tree.text().includes('val.txt'))
  tree.setHidden(true)
  assert.equal(tree.stats().hidden,0)
  assert.ok(tree.text().includes('.env'))
  assert.equal(calls.length,4)
  await tree.expand(Infinity)
  assert.equal(calls.at(-1),path+'/.git')
  assert.ok(tree.text().includes('HEAD'))
  tree.setHidden(false)
  assert.equal(tree.text(),original)
  await tree.toggle(path+'/.git')
  assert.throws(()=>tree.text(path+'/.git'),/不在文件树/)
  data.set(path,listing(f('fresh.ipynb')))
  await tree.refresh()
  assert.equal(tree.text(),path+'/\n└── fresh.ipynb')
  assert.equal(tree.stats().total,1)
})
test('supplied root listing, partial reads and unavailable directories are identified; retry remains local',async()=>{
  const {tree,calls,data}=fixture({listing:{path,truncated:true,entries:[dir('private'),dir('src')]}})
  assert.equal(tree.stats().truncated,1)
  assert.ok(tree.text().includes('清单不完整'))
  await tree.expand(2)
  assert.deepEqual(calls,[path+'/private',path+'/src'])
  assert.equal(tree.stats().errors,1)
  assert.ok(tree.text().includes('private/ [读取失败]'))
  assert.ok(tree.text().includes('网络.py'))
  data.set(path+'/private',listing(f('ok')))
  await tree.toggle(path+'/private')
  assert.equal(tree.stats().errors,0)
  assert.equal(calls.length,3)
  assert.equal(tree.text(path+'/private'),path+'/private/\n└── ok')
  const empty=fileTree({path:'/',listing:listing()})
  assert.equal(empty.text(),'/')
  assert.equal(empty.stats().total,0)
})
test('invalid, duplicate and spoofed traversal entries do not trigger a read outside a real directory',async()=>{
  for(const root of ['',undefined,'a','/x/..','//bad','/./a','/tmp/','/a\nb'])assert.throws(()=>fileTree({path:root}))
  const {tree,calls,data}=fixture()
  data.set(path,listing(...['.','..','a/b','\nnew','\ufffd','\u2028','A','A'].map(dir),undefined,{name:'noattrs'}))
  data.set(path+'/A',listing(f('child')))
  await tree.expand(Infinity)
  assert.deepEqual(calls,[path,path+'/A'])
  assert.equal(tree.stats().total,2)
  assert.equal(tree.stats().truncated,1)
  assert.ok(tree.text().includes('清单不完整'))
})
test('cancel discards late replies, refresh scopes pending requests to the original run',async()=>{
  let release,calls=0,notified=0
  const api=async()=>{
    calls++
    if(calls===1)return new Promise(resolve=>release=resolve)
    return listing(f('fresh'))
  }
  const tree=fileTree({path,api,change:()=>notified++})
  const pending=tree.expand(Infinity)
  assert.equal(tree.busy,true)
  assert.equal(tree.rows()[0].status,'loading')
  tree.cancel()
  assert.equal(tree.busy,false)
  assert.equal(tree.rows()[0].status,'idle')
  await tree.refresh()
  const before=notified
  release(listing(dir('stale')))
  await pending
  assert.equal(notified,before)
  assert.equal(tree.text(),path+'/\n└── fresh')
  assert.equal(calls,2)
})
test('live connection guard stops stale reads and errors only expose a generic reason in the copied tree',async()=>{
  let live=true,calls=0
  const tree=fileTree({path,api:async()=>{calls++;live=false;return listing(dir('stale'))},guard:()=>live})
  await tree.expand(Infinity)
  assert.equal(tree.busy,false)
  assert.equal(tree.rows().length,1)
  assert.equal(calls,1)
  const fail=fileTree({path,api:async()=>{throw Error('sftp details')}})
  await fail.expand()
  assert.equal(fail.rows()[0].message,'sftp details')
  assert.equal(fail.text(),path+'/ [读取失败]')
})
test('read ceiling bounds parallel walks, reports omissions and supports continuing the next batch',async()=>{
  let parallel=0,peak=0,reads=0
  const tree=fileTree({path,api:async(_,args)=>{
    reads++
    peak=Math.max(peak,++parallel)
    await Promise.resolve()
    parallel--
    return args.path===path?listing(...Array.from({length:165},(_,i)=>dir(String(i)))):listing()
  }})
  await tree.expand(Infinity)
  assert.equal(peak,4)
  assert.equal(reads,160)
  assert.equal(tree.stats().reads,160)
  assert.equal(tree.stats().readLimit,6)
  assert.equal(tree.stats().truncated,6)
  assert.ok(tree.text().includes('已达上限'))
  await tree.expand(Infinity)
  assert.equal(reads,166)
  assert.equal(tree.stats().truncated,0)
  assert.equal(tree.stats().readLimit,0)
  assert.equal(tree.stats().reads,6)
})
test('large lists prioritize visible entries including later children; hidden truncation is never silent',async()=>{
  const data=listing(...Array.from({length:3200},(_,i)=>f('.dot-'+i)),dir('project'),f('train.py'))
  const tree=fileTree({path,listing:data,api:async()=>listing(f('model.py'))})
  await tree.expand(Infinity)
  assert.equal(tree.stats().total,3)
  assert.equal(tree.stats().hidden,3200)
  assert.ok(tree.text().includes('model.py'))
  assert.ok(!tree.text().includes('.dot-'))
  tree.setHidden(true)
  assert.equal(tree.stats().total,3000)
  assert.equal(tree.stats().truncated,1)
  assert.ok(tree.text().includes('清单不完整'))
  assert.ok(tree.text().includes('model.py'))
  const huge=fileTree({path,listing:listing(...Array.from({length:4100},(_,i)=>f(i+'.csv')))})
  assert.equal(huge.stats().truncated,1)
  assert.equal(huge.stats().total,3000)
  assert.ok(huge.text().endsWith('2999.csv'))
})
test('unbounded recursive input stops at the depth ceiling',async()=>{
  const tree=fileTree({path,api:async()=>listing(dir('nested'))})
  await tree.expand(Infinity)
  assert.equal(tree.stats().total,24)
  assert.equal(tree.stats().reads,24)
  assert.equal(tree.stats().truncated,1)
  assert.ok(tree.text().endsWith('[已达上限]'))
})

test('batched sibling expansion amortizes calls and cached reveals cost no more reads',async()=>{
  const groups=[]
  const tree=fileTree({path,listing:listing(...Array.from({length:32},(_,i)=>dir(String(i))),dir('.cache'),f('alias',true,true)),
    batch:async paths=>{
      groups.push(paths)
      return paths.map(path=>({path,...listing(f('weights.pt'))}))
    }})
  await tree.expand(Infinity)
  assert.deepEqual(groups.map(g=>g.length),[8,8,8,8])
  assert.deepEqual(groups.flat(),Array.from({length:32},(_,i)=>path+'/'+i))
  assert.equal(tree.stats().files,32)
  assert.equal(tree.stats().reads,32)
  await tree.expand(1)
  assert.equal(await tree.ensure(path+'/15'),true)
  assert.equal(tree.stats().files,1)
  assert.equal(await tree.ensure(path+'/16'),true)
  assert.equal(tree.stats().files,2)
  await tree.expand(Infinity)
  assert.equal(groups.length,4)
  assert.equal(tree.stats().reads,0)
})
test('batch denies mismatched paths and keeps independent successes on partial failure',async()=>{
  const calls=[]
  const tree=fileTree({path,listing:listing(dir('a'),dir('b'),dir('c')),batch:async paths=>{
    calls.push(paths)
    if(calls.length===1)return [
      {path:paths[0],...listing(f('ok'))},
      {path:paths[1],error:'权限不足'},
      {path:'/elsewhere',...listing(f('bad'))}
    ]
    if(calls.length===2)return []
    return paths.map(path=>({path,...listing(),truncated:true}))
  }})
  await tree.expand(2)
  assert.equal(tree.stats().errors,2)
  assert.ok(tree.text().includes('ok'))
  assert.ok(!tree.text().includes('bad'))
  assert.ok(tree.rows().some(r=>r.message==='权限不足'))
  await tree.expand(2)
  assert.deepEqual(calls[1],[path+'/b',path+'/c'])
  assert.equal(tree.stats().errors,2)
  await tree.expand(2)
  assert.equal(tree.stats().errors,0)
  assert.equal(tree.stats().truncated,2)
})
test('sync seeds unopened directories, retains folded branches and prunes renamed or retyped children',async()=>{
  const {tree,calls}=fixture()
  await tree.expand()
  const data=path+'/data',src=path+'/src'
  assert.equal(tree.sync(data,listing(f('seed.mat'),dir('indexes'))),true)
  assert.ok(!tree.text().includes('seed.mat'))
  assert.equal(await tree.ensure(data),true)
  assert.ok(tree.text().includes('seed.mat'))
  assert.deepEqual(calls,[path])
  assert.equal(await tree.ensure(data+'/indexes'),true)
  assert.ok(tree.text().includes('val.txt'))
  assert.equal(await tree.ensure(src),true)
  assert.ok(tree.text().includes('网络.py'))
  assert.deepEqual(calls,[path,data+'/indexes',src])
  await tree.toggle(data)
  assert.equal(tree.sync(data,listing(dir('indexes'),f('changed.mat'))),true)
  assert.ok(!tree.text().includes('changed.mat'))
  await tree.ensure(data)
  assert.ok(tree.text().includes('changed.mat')&&tree.text().includes('val.txt'))
  assert.equal(tree.sync(path,listing(dir('data'),dir('code'),f('notes.md'))),true)
  assert.ok(tree.text().includes('val.txt')&&!tree.text().includes('网络.py'))
  assert.ok(!tree.text().includes('src')&&!tree.text().includes('seed.mat'))
  assert.equal(tree.sync(src,listing(f('stale'))),false)
  assert.equal(tree.sync(path,listing(f('data',true,true),f('code'))),true)
  assert.ok(!tree.text().includes('val.txt'))
  for(const p of [data,data+'/indexes',path+'/code',path+'/..',path+'/ghost','/data/MVML2','/tmp',null]){
    assert.equal(await tree.ensure(p),false)
  }
  assert.equal(tree.sync(path,{path:'/wrong',entries:[]}),false)
  assert.equal(tree.sync(path,{error:'denied'}),false)
  assert.deepEqual(calls,[path,data+'/indexes',src])
})
test('ensure ignores hidden entries by default and handles / without a double separator',async()=>{
  const calls=[]
  const tree=fileTree({path:'/',listing:listing(dir('a'),dir('.secret')),api:async(_,o)=>{
    calls.push(o.path)
    return o.path==='/a'?listing(dir('b')):listing(f('leaf'))
  }})
  assert.equal(await tree.ensure('/.secret'),false)
  assert.equal(await tree.ensure('/a/b'),true)
  assert.equal(await tree.ensure('/a/b/leaf'),false)
  tree.setHidden(true)
  assert.equal(await tree.ensure('/.secret'),true)
  assert.deepEqual(calls,['/a','/a/b','/.secret'])
  assert.equal(tree.invalidate('/a'),true)
  assert.equal(tree.invalidate('/a/b'),false)
  assert.equal(tree.stats().files,1)
  assert.ok(tree.text('/.secret').includes('leaf'))
  assert.equal(await tree.ensure('/a/b'),true)
  assert.deepEqual(calls,['/a','/a/b','/.secret','/a','/a/b'])
})
test('sync reuses capacity when a full parent listing changes',()=>{
  const all=Array.from({length:3000},(_,i)=>f(i+'.csv'))
  const tree=fileTree({path,listing:listing(...all)})
  assert.ok(tree.sync(path,listing(...all.slice(1),f('new.txt'))))
  assert.equal(tree.stats().total,3000)
  assert.ok(tree.text().endsWith('new.txt'))
  assert.equal(tree.stats().truncated,0)
  assert.equal(tree.sync(path,listing(f('small'))),true)
  assert.equal(tree.stats().total,1)
})
test('pending batch respects synchronous updates, invalidations, deletions and recreated names',async()=>{
  let reply,calls=0
  const tree=fileTree({path,listing:listing(dir('a'),dir('b'),dir('c'),dir('d')),batch:paths=>{
    calls++
    return new Promise(resolve=>{reply=()=>resolve(paths.map(path=>({path,...listing(f('old.txt'))})))})
  }})
  const pending=tree.expand(2)
  assert.equal(tree.busy,true)
  assert.equal(await tree.ensure(path),true)
  const opened=tree.ensure(path+'/a')
  assert.equal(tree.sync(path+'/a',listing(f('new.txt'))),true)
  assert.equal(await opened,true)
  assert.equal(tree.invalidate(path+'/b'),true)
  assert.equal(tree.sync(path,listing(dir('a'),dir('b'),dir('d'))),true)
  assert.equal(tree.sync(path,listing(dir('a'),dir('b'),dir('c'),dir('d'))),true)
  reply()
  await pending
  assert.equal(calls,1)
  assert.ok(tree.text(path+'/a').includes('new.txt')&&!tree.text(path+'/a').includes('old.txt'))
  assert.ok(tree.text(path+'/b').includes('已折叠'))
  assert.ok(tree.text(path+'/c').includes('已折叠'))
  assert.ok(tree.text(path+'/d').includes('old.txt'))
  assert.equal(tree.stats().files,2)
})
test('ensure joins in-flight reads without cancelling unrelated siblings and respects cancellation',async()=>{
  let reply,calls=0
  const tree=fileTree({path,listing:listing(dir('x'),dir('y')),batch:paths=>{
    calls++
    return new Promise(resolve=>{reply=()=>resolve(paths.map(path=>({path,...listing(f('child'))})))})
  }})
  const pending=tree.expand(2)
  const opened=tree.ensure(path+'/x')
  reply()
  assert.equal(await opened,true)
  await pending
  assert.equal(calls,1)
  assert.equal(tree.stats().files,2)
  tree.invalidate(path+'/x')
  const next=tree.expand(2)
  const cancelled=tree.ensure(path+'/x')
  tree.cancel()
  assert.equal(await cancelled,false)
  reply()
  await next
  assert.equal(tree.stats().files,1)
  assert.equal(calls,2)
})
