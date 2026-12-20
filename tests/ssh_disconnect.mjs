// Opt-in Linux integration test. From Studio, after building the web assets:
// VELA_LOOPBACK_SSH=1 node tests/ssh_disconnect.mjs
// Requires a regular user, ssh-keygen, /usr/sbin/sshd, Go and Node >=22.
// Uses an isolated loopback listener and throwaway keys. No daemon installation.
import assert from 'node:assert/strict'
import {execFile,spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import {setTimeout as sleep} from 'node:timers/promises'
import {promisify} from 'node:util'
import {getLog,listJobs,runJob,stopJob} from '../web/flow.js'

if (process.env.VELA_LOOPBACK_SSH !== '1') {
  console.log('Skipped loopback SSH test. Set VELA_LOOPBACK_SSH=1 to enable.')
  process.exit(0)
}

const exec = promisify(execFile)
const host = '127.0.0.1'
const {username:user,uid} = os.userInfo()
assert.ok(process.platform==='linux' && uid>0 && /^[a-zA-Z0-9_-]+$/.test(user))
const tmp = await fs.mkdtemp('/tmp/vela-ssh-')
const root = tmp + "/测试 ' project"
const cwd = root + '/.vela/releases/ssh-release'
let sshd,client,port,pin,key

async function eventually(predicate,description) {
  for (let i=0; i<80; i++) {
    const value=await predicate()
    if (value) return value
    await sleep(75)
  }
  throw Error('Timed out waiting for '+description)
}
async function stop(child,signal) {
  if (!child?.pid || child.exitCode!==null || child.signalCode!==null) return
  const done=once(child,'exit')
  child.kill(signal)
  await done
}
async function startSSH() {
  const probe=net.createServer().listen(0,host)
  await once(probe,'listening')
  port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  for (const name of ['host','login']) {
    await exec('ssh-keygen',['-q','-t','ed25519','-N','','-f',tmp+'/'+name])
  }
  pin=(await exec('ssh-keygen',['-lf',tmp+'/host.pub','-E','sha256'])).stdout.split(' ')[1]
  key=await fs.readFile(tmp+'/login','utf8')
  const config = tmp+'/sshd_config'
  await fs.writeFile(config,`ListenAddress ${host}:${port}
PidFile ${tmp}/pid
HostKey ${tmp}/host
AuthorizedKeysFile ${tmp}/login.pub
AllowUsers ${user}
PermitRootLogin no
DisableForwarding yes
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
AuthenticationMethods publickey
Subsystem sftp internal-sftp
LogLevel ERROR
`)
  const server='/usr/sbin/sshd'
  await exec(server,['-t','-f',config])
  sshd=spawn(server,['-D','-e','-f',config],{stdio:['ignore','ignore','inherit']})
  await eventually(async()=>Number(await fs.readFile(tmp+'/pid','utf8').catch(()=>''))===sshd.pid,'test sshd')
}
async function openVela() {
  client=spawn(tmp+'/vela',[],{cwd:tmp,env:{...process.env,HOME:tmp,XDG_CONFIG_HOME:tmp}})
  const [line]=await once(client.stdout,'data',{signal:AbortSignal.timeout(5000)})
  const url=new URL(line.toString().trim())
  assert.equal(url.hostname,host)
  let session
  const headers={'Content-Type':'application/json','Origin':url.origin,
    'X-Vela-Token':url.hash.slice(1),'X-Vela-Page':crypto.randomUUID()}
  const api=async(op,body={})=>{
    const response=await fetch(url.origin+'/rpc',{method:'POST',headers,
      body:JSON.stringify({op,body:{...body,session}}),signal:AbortSignal.timeout(15000)})
    assert.equal(response.status,200)
    const reply=await response.json()
    if (reply.error) throw Error(reply.error)
    return reply.result
  }
  const server={host,port,user}
  assert.equal((await api('connect',server)).pin,pin)
  session=(await api('connect',{...server,key,pin})).session
  assert.ok(session && (await api('session')).sftp)
  return api
}

try {
  await fs.mkdir(cwd,{recursive:true})
  await exec('go',['build','-buildvcs=false','-o',tmp+'/vela','.'],{cwd:new URL('../native/',import.meta.url)})
  await startSSH()
  const api=await openVela()
  // Each gate is opened from the test fixture. The first is only opened
  // while Vela is dead, so an early result or a restarted job cannot pass.
  const script=`wait_gate(){
  for ((i=0; i<500; i++)); do
    [ ! -d "$VELA_PROJECT_ROOT" ] && exit 1
    [ -f "$VELA_PROJECT_ROOT/$1" ] && return 0
    sleep 0.05
  done
  exit 2
}
echo start
wait_gate offline
echo "$PWD" > "$VELA_OUTPUT_DIR/path"
echo '{"epoch":7}' > "$VELA_OUTPUT_DIR/metrics.json"
echo continued
wait_gate finish
echo done`
  const job=await runJob(api,root,script,'部署验证',{cwd})
  const extra=await runJob(api,root,'echo running; for ((i=0; i<250; i++)); do [ -d "$VELA_PROJECT_ROOT" ] || break; sleep 0.1; done','普通命令')
  const pid=(await fs.readFile(root+'/.vela/jobs/'+job.id+'/pid','utf8')).split(' ')[0]
  assert.match(pid,/^[1-9]\d+$/)
  const handles=await Promise.all(['0','1','2'].map(fd=>fs.readlink('/proc/'+pid+'/fd/'+fd)))
  const log=root+'/.vela/jobs/'+job.id+'/log'
  assert.deepEqual(handles,['/dev/null',log,log])
  assert.equal((await listJobs(api,root)).filter(j=>j.status==='running').length,2)
  await stop(client,'SIGKILL')
  await fs.writeFile(root+'/offline','')
  await eventually(async()=> (await fs.readFile(log,'utf8')).includes('continued'),'offline progress')
  assert.equal(await fs.readFile(job.outputDir+'/path','utf8'),cwd+'\n')
  assert.deepEqual(JSON.parse(await fs.readFile(job.outputDir+'/metrics.json','utf8')),{epoch:7})
  console.log('Bridge killed. Release wrote metrics and logs while disconnected.')
  const next=await openVela()
  const rows=await listJobs(next,root)
  assert.equal(rows.length,2)
  const task=rows.find(j=>j.id===job.id)
  assert.equal(task.status,'running')
  assert.equal(task.cwd,cwd)
  assert.equal(task.cmd,script)
  assert.equal(task.label,job.label)
  assert.equal(task.outputDir,job.outputDir)
  assert.deepEqual(task.environment,job.environment)
  assert.equal(await getLog(next,root,job.id),'start\ncontinued\n')
  await stopJob(next,root,extra.id)
  const quit=once(client,'exit',{signal:AbortSignal.timeout(5000)})
  await next('quit')
  assert.equal((await quit)[0],0)
  await fs.writeFile(root+'/finish','')
  await eventually(()=>fs.stat(root+'/.vela/jobs/'+job.id+'/result').catch(()=>false),'offline completion')
  const reopened=await openVela()
  const history=await listJobs(reopened,root)
  const completed=history.find(j=>j.id===job.id)
  assert.equal(completed.status,'success')
  assert.equal(completed.code,0)
  assert.equal(history.find(j=>j.id===extra.id).status,'stopped')
  assert.equal(await getLog(reopened,root,job.id),'start\ncontinued\ndone\n')
  await reopened('disconnect')
  console.log('Fresh bridge recovered live tasks, stopped root task and quit cleanly.')
  console.log('Release finished offline. Third bridge recovered final status and complete logs.')
} finally {
  await stop(client,'SIGKILL')
  await stop(sshd,'SIGTERM')
  await fs.rm(tmp,{recursive:true,force:true})
}
