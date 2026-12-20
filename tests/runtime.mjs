// Local integration only. No remote endpoint, package mirrors or privilege changes.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import {inflateSync} from 'node:zlib'
import {probeRuntime,runtimeCommand,runtimeContract,runtimeSummary,systemPackages} from '../web/runtime.js'
import {getLog,listJobs,runJob} from '../web/flow.js'

const run=promisify(execFile)
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'vela-runtime-test-'))
const root=path.join(tmp,"项目 '一' $(touch invalid) ＆")
const api=async(op,{cmd,timeout})=>{
  assert.equal(op,'exec')
  try {
    const {stdout,stderr}=await run('/bin/sh',['-c',cmd],{cwd:tmp,timeout:timeout*1000,maxBuffer:2000000})
    return {out:stdout,err:stderr,code:0}
  }catch(e){ return {out:e.stdout||'',err:e.stderr||String(e),code:e.code} }
}
async function job(cmd,system=true,expectSuccess=true,cwd=root){
  const task=await runJob(api,root,cmd,'运行库测试',{system,cwd})
  for(let i=0;i<180;i++) {
    const one=(await listJobs(api,root)).find(item=>item.id===task.id)
    if(one && ['success','failed'].includes(one.status)){
      const log=await getLog(api,root,task.id)
      assert.equal(one.status,expectSuccess?'success':'failed',log)
      assert.equal(one.cmd,cmd)
      assert.equal(one.system,system)
      return {...task,log}
    }
    await sleep(200)
  }
  assert.fail('job timeout')
}
try {
  await fs.mkdir(root)
  const first=await probeRuntime(api,root)
  assert.ok(first.hasVenv && first.base)
  assert.ok(!first.venv && !first.ready)
  assert.deepEqual(await fs.readdir(root),[])
  assert.match(runtimeContract,/VELA_OUTPUT_DIR/)
  assert.doesNotMatch(runtimeSummary({packages:{fake:'secret',numpy:'../../server'},python:'/host',venv:true}),/server|host|secret/)
  assert.throws(()=>runtimeCommand('package','x; echo invalid'))
  assert.match(runtimeCommand('package','torch==2.6.0+cu124'),/torch==2.6.0\+cu124/)
  assert.doesNotMatch(runtimeCommand('science'),/--upgrade|sudo |chmod|rm -rf/)
  assert.ok(Buffer.byteLength(runtimeCommand('base'))<=24576)
  assert.equal(systemPackages({manager:'apt',admin:true}),'apt-get install python3 python3-venv python3-pip')
  assert.equal(systemPackages({manager:'dnf'}),'sudo dnf install python3 python3-pip')
  assert.equal(systemPackages({manager:''}),'')
  console.log('Read-only probe, command validation and redaction passed')
  const init=await job(runtimeCommand('base'))
  const ready=await probeRuntime(api,root)
  assert.equal(ready.ready,true)
  assert.equal(ready.venv,true)
  if (first.ensurePip) assert.equal(ready.pip,true)
  assert.ok(!ready.science)
  const png=await fs.readFile(path.join(init.outputDir,'smoke.png'))
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(inflateSync(png.subarray(41,41+png.readUInt32BE(33))).length,420*(3*900+1))
  const metrics=JSON.parse(await fs.readFile(path.join(init.outputDir,'metrics.json')))
  assert.equal(metrics.smoke_test,true)
  const py=path.join(root,'.venv','bin','python')
  const before=await fs.lstat(py)
  const again=await job(runtimeCommand('base'))
  assert.match(again.log,/复用/)
  assert.equal((await fs.lstat(py)).ino,before.ino)
  const check=await job(runtimeCommand('smoke'))
  assert.notEqual(init.outputDir,check.outputDir)
  console.log('Offline initialization, real PNG, JSON, venv reuse and self-test passed')
  const release=path.join(root,'.vela/releases/new')
  await fs.mkdir(release)
  const task=await job(`python3 - <<'PY'
import json, sys, os, pathlib
from vela_runtime import output_path, save_metrics, line_plot, save_figure
assert os.environ['MPLBACKEND']=='Agg'
assert pathlib.Path(sys.prefix)==pathlib.Path(os.environ['VELA_PROJECT_ROOT'])/'.venv'
assert pathlib.Path(os.environ['VELA_OUTPUT_DIR']).parent==pathlib.Path.cwd()/'outputs'
line_plot([0,0,0], 'flat.png')
line_plot([-1.2], 'single.png')
save_metrics({'loss':0.1234})
for name in ('../hello','bad/name','/tmp/x','..',''):
    try: output_path(name)
    except ValueError: continue
    raise RuntimeError(name)
output_path('link').symlink_to('metrics.json')
try: output_path('link')
except ValueError: pass
else: raise Exception('symlink')
try: save_metrics({'loss':float('nan')})
except ValueError: pass
else: raise Exception('nan')
PY`,false,true,release)
  assert.equal(JSON.parse(await fs.readFile(path.join(task.outputDir,'metrics.json'))).loss,0.1234)
  await assert.rejects(fs.stat(path.join(root,'invalid')))
  console.log('Runtime contract from a release and invalid outputs passed')
  const external=path.join(tmp,'external')
  await fs.mkdir(external)
  for (const name of ['.venv','.venv/bin','.venv/lib','.vela/runtime','data']) {
    const p=path.join(root,name)
    await fs.rename(p,p+'.bak')
    await fs.symlink(external,p)
    assert.equal((await probeRuntime(api,root)).blocked,true)
    await job(runtimeCommand(),true,false)
    assert.deepEqual(await fs.readdir(external),[])
    await fs.unlink(p)
    await fs.rename(p+'.bak',p)
  }
  const source=path.join(root,'.vela/runtime/vela_runtime.py')
  await fs.writeFile(source,'raise Exception("test")')
  assert.equal((await probeRuntime(api,root)).blocked,true)
  await job(runtimeCommand(),true,false)
  assert.equal(await fs.readFile(source,'utf8'),'raise Exception("test")')
  const symlink=path.join(tmp,'alias')
  await fs.symlink(root,symlink)
  assert.equal((await probeRuntime(api,symlink)).blocked,true)
  console.log('Symlinks and unexpected existing helper rejected')
} finally {
  await fs.rm(tmp,{recursive:true,force:true})
}
