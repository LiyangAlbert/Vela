// Run with Node >=22 on Linux. Only executes inside a private temporary folder.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {execFile,spawnSync} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {probe, environments, runJob, listJobs, getLog, stopJob, terminalPlan} from '../web/flow.js'

const exec = promisify(execFile)
const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'vela-flow-'))
const root = path.join(tmp,"proj '测试 $(echo bad) ~; echo")
await fs.mkdir(root)
async function api(op,{cmd,timeout},env=process.env) {
  assert.equal(op, 'exec')
  try {
    const {stdout,stderr} = await exec('/bin/sh',['-c',cmd], {timeout:timeout*1000,cwd:tmp,encoding:'utf8',maxBuffer:2e6,env})
    return {out:stdout,err:stderr,code:0}
  } catch (e) {return {out:e.stdout || '', err:e.stderr || e.message,code:e.code}}
}
async function waitFor(id,status){
  let task
  for (let i=0; i<20; i++) {
    task=(await listJobs(api,root)).find(r=>r.id===id)
    if (task?.status===status) break
    await sleep(100)
  }
  assert.equal(task?.status,status)
  return task
}
try {
  const info = await probe(api,root)
  assert.ok(info.host && info.os && info.memTotal > 0 && info.cpu >= 0 && info.disk >= 0)
  console.log('inventory OK',info.os,info.cpu,info.memTotal,info.git)
  const env = await environments(api,root)
  assert.ok(Array.isArray(env.conda) && typeof env.packages==='string')
  console.log('environments OK',env.python)
  assert.deepEqual(await listJobs(api,root),[])
  const script = "printf 'hello 中文\\n'\necho \"$PWD\"\nprintf '\\033[0m\\n'"
  const label = "演示: ' + \";< > $(touch injected)\nline 2"
  const one = await runJob(api,root,script,label)
  const result = await waitFor(one.id,'success')
  assert.equal(result.cmd,script)
  assert.equal(result.label,label)
  assert.equal(result.code,0)
  assert.equal(await getLog(api,root,one.id),'hello 中文\n'+root+'\n\x1B[0m\n')
  await assert.rejects(fs.stat(path.join(root,'injected')))
  console.log('successful command, quotes and Unicode OK')
  // Delay the actual setsid call to inspect the record before it is detached.
  const bin=path.join(tmp,'bin')
  await fs.mkdir(bin)
  await fs.writeFile(path.join(bin,'setsid'),`#!/bin/bash
export PATH="$ORIGINAL_PATH"
touch "$VELA_PROJECT_ROOT/preparing"
for ((i=0; i<100; i++)); do
  [ -e "$VELA_PROJECT_ROOT/release" ] && exec setsid "$@"
  sleep 0.02
done
exit 72
`,{mode:0o700})
  const slow=(op,body)=>api(op,body,{...process.env,PATH:bin+':'+process.env.PATH,ORIGINAL_PATH:process.env.PATH})
  const pending=runJob(slow,root,'echo launched','启动中')
  for(let i=0;i<60;i++){
    if(await fs.stat(path.join(root,'preparing')).catch(()=>false))break
    await sleep(20)
  }
  assert.ok(await fs.stat(path.join(root,'preparing')))
  assert.deepEqual((await listJobs(api,root)).map(j=>j.id),[one.id])
  await fs.writeFile(path.join(root,'release'),'')
  await waitFor((await pending).id,'success')
  console.log('slow worker startup never exposes an invalid pid record')
  let requests = 0
  const missingReply = async (...args) => {
    const response = await api(...args)
    if (++requests === 1) throw Error('lost reply')
    return response
  }
  const recovered = await runJob(missingReply,root,'echo one >> executions','回执核对')
  const saved = await waitFor(recovered.id,'success')
  assert.equal(requests,2)
  assert.equal(saved.started,recovered.started)
  assert.deepEqual(saved.environment,recovered.environment)
  assert.equal(await fs.readFile(path.join(root,'executions'),'utf8'),'one\n')
  requests = 0
  let followup=''
  const offline = async (op,{cmd}) => {
    if (requests++) followup=cmd
    throw Error('disconnected')
  }
  await assert.rejects(runJob(offline,root,'echo test'),/任务 \d{13}-[a-f0-9]{16} .*避免重复提交/)
  assert.equal(requests,2)
  assert.doesNotMatch(followup,/nohup|mkdir/)
  requests = 0
  const rejected = async (...args) => { requests++; return api(...args) }
  await assert.rejects(runJob(rejected,path.join(root,'missing'),'echo test'),/项目目录无法访问/)
  assert.equal(requests,1)
  console.log('lost receipt, disconnected SSH and preflight rejection OK')
  const two = await runJob(api,root,"printf 'no file\\n' >&2; exit 17")
  assert.equal((await waitFor(two.id,'failed')).code,17)
  assert.equal(await getLog(api,root,two.id),'no file\n')
  await assert.rejects(stopJob(api,root,two.id))
  console.log('failed command and stderr OK')
  const three = await runJob(api,root,'echo working; sleep 22; echo end')
  await waitFor(three.id,'running')
  const sigPath = path.join(root,'.vela/jobs',three.id,'pid')
  const stamp = await fs.readFile(sigPath,'utf8')
  await fs.writeFile(sigPath,stamp.replace(/ [0-9]+ /,' 0 '))
  await assert.rejects(stopJob(api,root,three.id))
  await waitFor(three.id,'unknown')
  await fs.writeFile(sigPath,stamp)
  await stopJob(api,root,three.id)
  await waitFor(three.id,'stopped')
  assert.ok(!(await getLog(api,root,three.id)).includes('end'))
  console.log('verified group termination and stale pid rejection OK')
  const long = await runJob(api,root,"head -c 70000 /dev/zero | tr '\\0' x")
  await waitFor(long.id,'success')
  assert.equal((await getLog(api,root,long.id)).length,65536)
  console.log('log clipping OK')
  assert.deepEqual({cwd:result.cwd,outputDir:result.outputDir,system:result.system},
    {cwd:root,outputDir:path.join(root,'outputs',one.id),system:false})
  assert.ok((await fs.stat(result.outputDir)).isDirectory())
  const release = path.join(root,'.vela/releases/20270101-103322-123456')
  await fs.mkdir(release,{recursive:true})
  const oldDir=path.join(root,'.vela/jobs',one.id)
  await fs.rm(path.join(oldDir,'context'))
  await fs.writeFile(path.join(oldDir,'command'),"export VELA_PROJECT_ROOT=\"$PWD\"\ncd -- '.vela/releases/20270101-103322-123456' || exit 1\necho OK")
  const old=(await listJobs(api,root)).find(j=>j.id===one.id)
  assert.equal(old.cwd,release)
  assert.equal(old.outputDir,'')
  console.log('legacy launch metadata OK')
  const setup=await runJob(api,root,'python3 -m venv --without-pip .venv','prepare',{system:true})
  const installed=await waitFor(setup.id,'success')
  assert.equal(installed.system,true)
  assert.equal(installed.outputDir,setup.outputDir)
  const runtime=path.join(root,'.vela/runtime')
  await fs.mkdir(runtime)
  await fs.writeFile(path.join(runtime,'fixture.py'), 'message = "项目模块"\n')
  const venv=path.join(root,'.venv')
  const fakePkg=path.join(venv,'lib','python3.161','site-packages')
  await fs.mkdir(path.join(fakePkg,'demo_test-2.1.5.dist-info'),{recursive:true})
  await fs.mkdir(path.join(fakePkg,'pip-99.12.dist-info'),{recursive:true})
  const python=path.join(venv,'bin/python')
  await fs.rename(python,python+'.real')
  await fs.writeFile(python,'#!/bin/sh\ntouch unintended_execution\nexit 1\n',{mode:0o700})
  const [pr,en]=await Promise.all([probe(api,root),environments(api,root)])
  for(const item of [pr,en]) {
    assert.equal(item.project,true)
    assert.equal(item.executable,python)
    assert.match(item.python,/^Python 3\./)
  }
  assert.match(en.packages,/demo_test==2\.1\.5/)
  assert.match(en.pip,/^pip /)
  await assert.rejects(fs.stat(path.join(root,'unintended_execution')))
  await fs.unlink(python)
  await fs.rename(python+'.real',python)
  console.log('project probing without executing untrusted interpreter OK')
  const runScript=`python - <<'PY'
import json,os,sys,fixture
report={k:os.environ.get(k) for k in ['VELA_PROJECT_ROOT','VIRTUAL_ENV','VELA_OUTPUT_DIR','VELA_JOB_ID','MPLBACKEND']}
report.update(cwd=os.getcwd(),msg=fixture.message,base=sys.prefix)
with open(os.path.join(report['VELA_OUTPUT_DIR'],'metrics.json'),'w') as f:json.dump(report,f)
PY`
  for(const cwd of [root,release,release]){
    const out=await runJob(api,root,runScript,'demo',{cwd})
    const done=await waitFor(out.id,'success')
    assert.equal(done.cwd,cwd)
    assert.equal(done.outputDir,path.join(cwd,'outputs',out.id))
    const report=JSON.parse(await fs.readFile(path.join(out.outputDir,'metrics.json'),'utf8'))
    assert.deepEqual(report,{VELA_PROJECT_ROOT:root,VELA_OUTPUT_DIR:out.outputDir,VELA_JOB_ID:out.id,
      MPLBACKEND:'Agg',VIRTUAL_ENV:venv,cwd,msg:'项目模块',base:venv})
  }
  console.log('project environment, runtime, repeatable isolated outputs OK')
  const system=await runJob(api,root,'echo "$VIRTUAL_ENV" "$PYTHONPATH"; echo "$MPLBACKEND"','system',{system:true})
  await waitFor(system.id,'success')
  const plainText=await getLog(api,root,system.id)
  assert.equal(plainText.includes(venv),false)
  assert.equal(plainText.includes(runtime),false)
  assert.ok(plainText.includes('Agg'))
  const bigCommand="#"+("'".repeat(24000))+"\necho ok"
  const big=await runJob(api,root,bigCommand,'large')
  assert.equal((await waitFor(big.id,'success')).cmd,bigCommand)
  await assert.rejects(runJob(api,root,bigCommand+'x'.repeat(1024)))
  console.log('system bypass and bounded long commands OK')
  const plan=terminalPlan(root,release)
  assert.equal(plan.cwd,release)
  assert.ok(plan.outputDir.startsWith(release+'/outputs/debug-'))
  assert.ok(terminalPlan(root,tmp).outputDir.startsWith(root+'/outputs/debug-'))
  const shell=spawnSync('/bin/sh',['-c',plan.init],{
    cwd:tmp,env:{...process.env,HISTFILE:'/dev/null'},encoding:'utf8',timeout:5000,
    input:'printf "%s\\n" "$PWD" "$VELA_OUTPUT_DIR" "$VIRTUAL_ENV" "$MPLBACKEND"\nexit\n'
  })
  assert.equal(shell.status,0)
  assert.equal(shell.stdout,[release,plan.outputDir,venv,'Agg',''].join('\n'))
  assert.ok((await fs.stat(plan.outputDir)).isDirectory())
  console.log('isolated project terminal plan and startup OK')

  const external=path.join(tmp,"env 研究 ' $(touch injected)")
  await exec('python3',['-m','venv','--without-pip',external])
  const choice={kind:'venv',path:external}
  const extPackage=path.join(external,'lib/python3.12/site-packages/torch-2.8.0+cu128.dist-info')
  await fs.mkdir(extPackage,{recursive:true})
  const check=await environments(api,root,choice,{brief:true})
  assert.equal(check.kind,'venv')
  assert.match(check.packages,/torch==2\.8\.0\+cu128/)
  assert.equal(check.executable,external+'/bin/python')
  assert.equal(check.project,false)
  await assert.rejects(environments(api,root,{kind:'conda',path:external}))
  const command='printf "%s\\n" "$VIRTUAL_ENV" "$CONDA_PREFIX" "$(type -P python3)"'
  for(const kind of ['venv','conda']){
    if(kind==='conda'){
      await fs.unlink(path.join(external,'pyvenv.cfg'))
      await fs.mkdir(path.join(external,'conda-meta'))
      await fs.writeFile(path.join(external,'conda-meta/python-3.10.7-test.json'),'{}')
      const conda=await environments(api,root,{path:external},{brief:true})
      assert.equal(conda.kind,'conda')
      assert.equal(conda.python,'Python 3.10.7')
    }
    const env={kind,path:external}
    const j=await runJob(api,root,command,'selected',{cwd:release,env})
    const done=await waitFor(j.id,'success')
    assert.deepEqual(j.environment,done.environment)
    assert.equal(done.environment.path,external)
    assert.equal(done.environment.kind,kind)
    const expected=[kind==='venv'?external:'',kind==='conda'?external:'',external+'/bin/python3',''].join('\n')
    assert.equal(await getLog(api,root,j.id),expected)
    const term=terminalPlan(root,release,env)
    const session=spawnSync('/bin/sh',['-c',term.init],{cwd:tmp,env:{...process.env,HISTFILE:'/dev/null'},encoding:'utf8',timeout:5000,input:command+'\nexit\n'})
    assert.equal(session.status,0,session.stderr)
    assert.equal(session.stdout,expected)
  }
  for(const f of [root,tmp,release])await assert.rejects(fs.stat(path.join(f,'injected')))
  await assert.rejects(runJob(api,root,'echo x','fail',{env:choice}))
  for(const bad of ['/',tmp+'/doesnotexist',tmp+'/x:y','relative','/a/../b','/a\nb',tmp+'/bad\0']){
    await assert.rejects(runJob(api,root,'echo x','fail',{env:{kind:'venv',path:bad}}))
  }
  await fs.symlink(external,path.join(tmp,'linked'))
  await assert.rejects(environments(api,root,{path:path.join(tmp,'linked')}))
  console.log('selected venv and Conda, refresh, terminal, failure isolation and quoting OK')
  const subdir=path.join(root,'.vela/releases/unsafe')
  await fs.mkdir(subdir)
  await fs.symlink(tmp,path.join(subdir,'outputs'))
  await assert.rejects(runJob(api,root,'echo bad','test',{cwd:subdir}))
  await fs.symlink(tmp,path.join(root,'.vela/releases/outside'))
  await assert.rejects(runJob(api,root,'echo bad','test',{cwd:path.join(root,'.vela/releases/outside')}))
  await assert.rejects(runJob(api,root,'echo bad','test',{cwd:path.join(root,'.vela/releases/nested/more')}))
  await assert.rejects(runJob(api,root,'echo bad','test',{cwd:'/'}))
  await fs.rename(runtime,runtime+'.real')
  await fs.symlink(tmp,runtime)
  await assert.rejects(runJob(api,root,'echo bad'))
  await assert.rejects(getLog(api,root,'../bad'))
  await assert.rejects(runJob(api,root,'\0'))
  await assert.rejects(runJob(api,'./elsewhere','false'))
  await fs.symlink(root,path.join(tmp,'.vela'))
  await assert.rejects(runJob(api,tmp,'echo bad'))
  console.log('rejected paths and symlinks OK')
} finally {
  await fs.rm(tmp,{recursive:true,force:true})
}
