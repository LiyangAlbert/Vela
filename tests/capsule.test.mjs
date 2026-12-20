import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {zipSync,strToU8} from 'fflate'
import {unpack,contextText,feedbackText,redact,diffLines} from '../web/capsule.js'

const pack = contents=>zipSync(Object.fromEntries(Object.entries(contents).map(([k,v])=>[k,typeof v==='string'?strToU8(v):v])))
const quick = readFileSync(new URL('../assets/Vela-Quickstart.zip',import.meta.url))
test('read Python-generated quickstart, manifest and UTF-8 notes', async()=>{
  const project=await unpack(quick)
  assert.equal(project.cmd,'python3 -u train.py')
  assert.match(project.notes,/合成验证集/)
  assert.equal(project.files.length,3)
  assert.equal(diffLines("a","b").length,2)
})
test('Normalize wrappers, preserve nested files and strip ignored metadata',async()=>{
  const project=await unpack(pack({'code/目录/中文.txt':'样例','code/main.py':'print(1)','__MACOSX/._junk':'junk','code/.git/config':'junk','code/.vela/tmp/f':'junk'}))
  assert.deepEqual(project.files.map(f=>f.path),['目录/中文.txt','main.py'])
  assert.equal(project.cmd,'python3 -u main.py')
  assert.match(project.notes,/3 个/)
  assert.equal(new TextDecoder().decode(project.files[0].data),'样例')
  const stored=await unpack(zipSync({'main.py':strToU8('print(1)'), 'model/__init__.py':new Uint8Array(0)},{level:0}))
  assert.deepEqual(stored.files.map(f=>f.path), ['main.py','model/__init__.py'])
})
test('Reject unsafe names, links, hidden credentials and duplicate files',async()=>{
  for (const name of ['../a','dir/../../bad','/absolute','a\\..\\bad','~/../b','..','./a','foo//b','C:\\dir\\app.py','f\u202ea.py','foo\nbar','CON.py','secrets.toml','dir/.env.local','id_rsa','a/.ssh/config','.pypirc','tls.key']) {
    await assert.rejects(()=>unpack(pack({[name]:'test'})),undefined,name)
  }
  await assert.rejects(()=>unpack(pack({'main.py':'a','MAIN.PY':'another'})))
  await assert.rejects(()=>unpack(pack({'main.py':'a','main.py/hidden':'another'})))
  await assert.rejects(()=>unpack(pack({'demo.py':'-----BEGIN OPENSSH PRIVATE KEY-----\nvalue'})))
  await assert.rejects(()=>unpack(pack({'link':[strToU8('target'),{os:3,attrs:0o120777<<16}]})))
})
test('Bad ZIP data and oversized outputs fail closed',async()=>{
  await assert.rejects(()=>unpack(new Uint8Array()))
  await assert.rejects(()=>unpack(quick.subarray(0,quick.length-1)))
  const corrupted=zipSync({'test':strToU8('abc')},{level:0})
  corrupted[34]^=2
  await assert.rejects(()=>unpack(corrupted))
  const lie=pack({'text':'a'.repeat(200000)})
  const view=new DataView(lie.buffer,lie.byteOffset,lie.byteLength)
  const header=view.getUint32(lie.length-6,true)
  view.setUint32(22,10,true)
  view.setUint32(header+24,10,true)
  await assert.rejects(()=>unpack(lie),/长度异常/)
  const giant=pack({'text':'abc'})
  const s=new DataView(giant.buffer,giant.byteOffset,giant.byteLength)
  s.setUint32(22,64<<20,true)
  s.setUint32(s.getUint32(giant.length-6,true)+24,64<<20,true)
  await assert.rejects(()=>unpack(giant))
})
test('Invalid commands and manifests fail without errors becoming command text',async()=>{
  for (const data of ['{}bad','{"command":true}','{"command":"python\\nwhoami"}','[]']) {
    await assert.rejects(()=>unpack(pack({'vela.json':data,'train.py':'print()'})))
  }
})
test('Do not copy credentials, host or unselected paths',()=>{
  const project='/home/tester/analysis',probe={host:'host42',os:'Linux',branch:'experiments'}
  const txt=contextText({project,probe,command:"python -u train.py",files:[{path:'a.py',text:'API_TOKEN="private-value"\nprint("go")'},{path:'.env',text:'private=yes'}],paths:['.git/config','/home/admin/data.txt','code/tools.py']})
  assert.match(txt,/VELA_PROJECT_ROOT/)
  assert.match(txt,/tools.py/)
  assert.match(txt,/print\("go"\)/)
  assert.doesNotMatch(txt,/host42|tester|admin|private|\.git\/config/)
  for (const original of ['--password example-secret','TOKEN=example-secret','AWS_SECRET_ACCESS_KEY=example-secret','token: example-secret','https://user:example-secret@example.org','Authorization: Bearer example-secret','ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMJ1 example-secret','-----BEGIN RSA PRIVATE KEY-----\nexample-secret','Authorization: Basic example-secret','{"password":"example-secret"}']) {
    assert(!redact(original).includes('example-secret'),original)
  }
  const f=feedbackText({project,probe,job:{cmd:"python train.py --api_key value",status:"success",code:0},log:'AP=0.9812 at 192.168.12.4\n/root/app/train.py'})
  assert.match(f,/退出码 0/)
  assert.match(f,/AP=0.9812/)
  assert.doesNotMatch(f,/host42|value|192\.168|\/root/)
})

import {projectOutline, depSummary, stripIdentity} from '../web/capsule.js'
import {runtimeContract} from '../web/runtime.js'
test('Only lists permitted project structure and never reads code or user data',async()=>{
  const calls=[]
  const paths=await projectOutline(async(op,{path})=>{
    calls.push([op,path])
    if(op==='stat') return {dir:true,link:false}
    if(path==='/lab/src')return {entries:[{name:'metrics.py'},{name:'patient_456.py'},{name:'.env'},{name:'image.png'}]}
    if(path!=='/lab'||op!=='list')throw Error('Unexpected access')
    return {entries:[{name:'src',dir:true},{name:'train.py'},{name:'data',dir:true},{name:'auth.py'},{name:'.env'},
            {name:'patient1234',dir:true},{name:'lab.credentials.yaml'},{name:'results.csv'},{name:'.ssh',dir:true},{name:'model.pt'},
            {name:'poison.py',link:true},{name:'treatment0123456789.py'},{name:'requirements.txt'},{name:'weights',dir:true}]}
  },'/lab')
  assert.deepEqual(calls,[['list','/lab'],['stat','/lab/src'],['list','/lab/src']])
  assert.deepEqual(paths,['data/','src/','weights/','requirements.txt','train.py','src/metrics.py'])
})
test('One-click handoff includes actual scoped dependencies, machine info and runtime contract',()=>{
  const env={packages:'numpy==1.26.0\ninternal_sdk==0.1\npydantic @ file:///home/personal\ntorch==2.1.0',pip:'pip 23.0.0 from /home/personal/python'}
  const runtime={packages:{torch:'2.4.1+cu124',scipy:'1.10.0'}}
  assert.equal(depSummary(env,runtime),'numpy==1.26.0, pip==23.0.0, scipy==1.10.0, torch==2.4.1+cu124')
  const identity={root:'/work/privateA',user:'researcher',host:'my-lab.lan',knownHost:'mt17'}
  const probe={os:'Ubuntu',python:'Python 3.11.1',cores:16,memTotal:32768,gpus:[{name:'A100',total:40960}]}
  const text=contextText({probe,identity,runtime,env,contract:runtimeContract,paths:['train.py','src/foo.py','server-password.py'],files:[
     {path:'train.py',text:'print("researcher mt17 my-lab.lan")\nhost="10.0.0.1"\nroot="/work/privateA"\npassword="private-test"\nprint("ok")'},
     {path:'config.py',text:'-----BEGIN OPENSSH PRIVATE KEY-----\nhidden-key\n-----END OPENSSH PRIVATE KEY-----'}]})
  for(const term of ['vela.json','name','command','notes','VELA_PROJECT_ROOT','VELA_OUTPUT_DIR','output_path','save_figure','save_metrics','line_plot','outputs/<任务 ID>/','3.11.1','A100','32.0 GiB','40960','torch==2.4.1+cu124','train.py','print("ok")'])assert.ok(text.includes(term),term)
  assert.doesNotMatch(text,/mt17|researcher|my-lab\.lan|hidden-key|privateA|private-test|10\.0\.0\.1|personal|server-password|internal_sdk/)
  assert.doesNotMatch(stripIdentity('https://alice:pwd@private.io/key foo@bar.com 2001:db8::1 192.168.0.1'),/alice|private.io|foo|bar\.com|2001|db8|192/)
})
test('Limits oversized contextual text while retaining ZIP rules',()=>{
  const files=Array.from({length:18},(_,i)=>({path:i+'.py',text:'def func():\n  return 1\n'.repeat(3000)}))
  const text=contextText({files,contract:runtimeContract})
  assert.ok(text.length<76000)
  assert.match(text,/已省略/)
  assert.match(text,/vela\.json/)
})

test('Absolute paths only appear in explicit location fields and can be suppressed',()=>{
 const root='/home/alice/研究A',identity={root,user:'alice',host:'compute.lab'}
 const environment={kind:'conda',path:'/opt/envs/mvml',executable:'/opt/envs/mvml/bin/python'}
 const source=root+'/.vela/releases/20261215-115911-abcde12345',output=source+'/outputs/task123'
 const locations={root,source,browse:source+'/src',output,environment,job:true}
 const input={project:'研究A',identity,locations,probe:{host:'compute.lab'},job:{cmd:'python3 train.py',status:'failed',code:1},
  env:{packages:'torch==2.6.0+cu124'},log:'alice@compute.lab token=badvalue\n'+output+'\n'+environment.path}
 const report=feedbackText(input)
 for(const v of [root,source,output,environment.executable,'Conda','torch==2.6.0+cu124'])assert.ok(report.includes(v),v)
 assert.doesNotMatch(report,/compute\.lab|badvalue|alice@/)
 const text=contextText({...input,notes:'token=badvalue'})
 assert.match(text,/\/home\/alice\/研究A/)
 assert.doesNotMatch(text,/compute\.lab|badvalue/)
 locations.showAbsolute=false
 for(const txt of [feedbackText(input),contextText(input)]){
   assert.doesNotMatch(txt,/\/home\/|\/opt\/envs|\/outputs\/task123|compute\.lab|badvalue/)
   assert.match(txt,/Conda/)
   assert.match(txt,/torch==2\.6\.0\+cu124/)
 }
})
