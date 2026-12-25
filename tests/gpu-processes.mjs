import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn, execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {gpuProcesses} from '../web/flow.js'
import {decodeGpuProcesses} from '../web/gpu-processes.js'

const cards='9, GPU-bb, [Not Supported], 0\n2, GPU-aa, 75.89, 29184'
test('GPU UUID, not row order, associates a multi-GPU process with per-device memory',()=>{
  const [b,a]=decodeGpuProcesses({cards,apps:'GPU-aa, 10, 10547\nGPU-bb, 10, 0\nGPU-aa, 22, N/A',
    names:'10\tpython\t/work/A, B\n22\tbad\x07name\trelative'})
  assert.deepEqual(b,{index:9,uuid:'GPU-bb',power:null,free:0,processes:[{pid:10,used:0,name:'python',cwd:'/work/A, B'}]})
  assert.deepEqual(a,{index:2,uuid:'GPU-aa',power:75.89,free:29184,processes:[
    {pid:10,used:10547,name:'python',cwd:'/work/A, B'},{pid:22,used:null,name:'',cwd:''}
  ]})
})
test('empty, unsupported, malformed, duplicate and unmatched GPU results stay distinct',()=>{
  const states=apps=>decodeGpuProcesses({cards,apps}).map(g=>g.processes)
  assert.deepEqual(states(''),[[],[]])
  assert.deepEqual(states(undefined),[null,null])
  assert.deepEqual(states('MIG-abc, 7, 12'),[null,null])
  assert.deepEqual(states('Warning: insufficient permissions'),[null,null])
  assert.deepEqual(states('GPU-aa, 7;touch bad, 98'),[[],null])
  assert.deepEqual(states('GPU-bb, 9, 10\nGPU-bb, 9, 12'),[null,[]])
  assert.deepEqual(decodeGpuProcesses({cards:cards+'\n2, GPU-cc, 0, 0',apps:''}),[])
})

// Run the actual SSH script locally. Only the fixture binary can be invoked as
// nvidia-smi and every referenced PID belongs to this test.
test('Linux probe reads a worker title and real cwd without exposing arguments or requiring Python',
  {skip:process.platform!=='linux'},async t=>{
    const temp=await mkdtemp(join(tmpdir(),'vela-gpu-'))
    t.after(()=>rm(temp,{force:true,recursive:true}))
    const root=join(temp,"项目 ' $(echo hello) ,a")
    await mkdir(root)
    await writeFile(join(temp,'nvidia-smi'),`#!/bin/sh
case "$1" in
  --query-gpu=index,uuid,power.draw,memory.free)
    [ "$MODE" = older ] && exit 2
    echo '2, GPU-aa, 75, 29800';;
  --query-gpu=index,uuid) echo '2, GPU-aa';;
  --query-compute-apps=gpu_uuid,pid,used_memory)
    case "$MODE" in
      older) exit 2;;
      denied) echo "GPU-aa, $WORKER, 999"; exit 4;;
      empty) exit 0;;
      many) i=0; while [ "$i" -lt 513 ]; do echo "GPU-aa, $WORKER, 999"; i=$((i+1)); done; exit 0;;
    esac
    echo "GPU-aa, $WORKER, 10547";;
  --query-compute-apps=gpu_uuid,pid,used_gpu_memory) echo "GPU-aa, $WORKER, 120";;
  *) exit 1;;
esac
`,{mode:0o700})
    const title='ray::WorkerDict.actor_rollout.update_actor'
    const worker=spawn('/bin/sh',['-c','echo ready; read name','--private=REDACTED'],{cwd:root,argv0:title})
    t.after(()=>worker.stdin.end())
    await once(worker.stdout,'data')
    const inspect=mode=>gpuProcesses(async(op,{cmd,timeout})=>{
      assert.equal(op,'exec')
      const {stdout,stderr}=await promisify(execFile)('/bin/sh',['-c',cmd],{
        timeout:timeout*1000,env:{PATH:temp+':/usr/bin:/bin',WORKER:String(worker.pid),MODE:mode}
      })
      assert.equal(stderr,'')
      for (const [,field] of stdout.matchAll(/^VELA1:\w+:(.*)$/gm))
        assert.doesNotMatch(Buffer.from(field,'base64').toString(),/--private|REDACTED/)
      return {out:stdout,code:0}
    },root)
    const [gpu]=await inspect('live')
    assert.deepEqual(gpu,{index:2,uuid:'GPU-aa',power:75,free:29800,processes:[{pid:worker.pid,used:10547,name:title,cwd:root}]})
    const [older]=await inspect('older')
    assert.equal(older.power,null)
    assert.equal(older.processes[0].used,120)
    assert.deepEqual((await inspect('empty'))[0].processes,[])
    for(const mode of ['denied','many'])assert.equal((await inspect(mode))[0].processes,null)
  })
