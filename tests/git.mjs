import {mkdtempSync as temp, rmSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {safe,redact} from '../web/capsule.js'

// Exercise the same Git scripts in a temporary local repository without a WebView.
const src=readFileSync(new URL('../web/git.js',import.meta.url),'utf8')
const quote=s=>"'"+String(s).replaceAll("'","'\\''")+"'"
const {reader,readStatus,parse,commit,fileDiff,blocked,sensitive,audit,decodeFields}=Function('quote','safe','redact',
  src.slice(src.indexOf('let trusted'),src.indexOf('function layout'))+
  '\nreturn {reader,readStatus,parse,commit,fileDiff,blocked,sensitive,audit,decodeFields}'
)(quote,safe,redact)
test("Versioning a trusted repository, with no network access",async t=>{
 const cwd=temp(join(tmpdir(),"vela's repo-"))
 const opts={cwd,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}}
 const git=(...args)=>execFileSync('git',args,opts)
 const rpc=async (op,{cmd})=>{
   const p=spawnSync('/bin/sh',['-c',cmd],opts)
   return {code:p.status,out:p.stdout,err:p.stderr}
 }
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 const run=reader(rpc,cwd)
 await assert.rejects(()=>run(readStatus),/仓库/)
 git('init','-q','-b','main')
 git('config','user.name','Fake')
 git('config','user.email','fake@invalid.test')
 const file="it's 测试.py"
 writeFileSync(join(cwd,file),'print(42)\n')
 let snap=parse(await run(readStatus))
 assert.equal(snap.branch,'main')
 assert.equal(snap.head,'')
 assert.equal(snap.rows[0].path,file)
 assert.match(await run(fileDiff,[file]),/\+print\(42\)/)
 await run(commit,[snap.branch,snap.head,'Initial',file])
 snap=parse(await run(readStatus))
 assert.equal(snap.history[0][2].trim(),'Initial')
 assert.equal(snap.rows.length,0)
 git('remote','add','origin','git@example.org:test/example.git')
 git('update-ref','refs/remotes/origin/main',snap.head)
 git('config','branch.main.remote','origin')
 git('config','branch.main.merge','refs/heads/main')
 writeFileSync(join(cwd,file),'print(21)\n')
 writeFileSync(join(cwd,'keep.md'),'leave staged\n')
 git('add','keep.md')
 assert.match(await run(fileDiff,[file]),/\+print\(21\)/)
 await run(commit,[snap.branch,snap.head,"中文提交",file])
 await assert.rejects(()=>run(commit,[snap.branch,snap.head,'stale',file]),/分支或版本/)
 snap=parse(await run(readStatus))
 assert.equal(snap.rows[0].path,'keep.md')
 assert.equal(snap.rows[0].status,'A ')
 assert.equal(snap.ahead,1)
 assert.equal(snap.endpoint,'git@example.org:test/example.git')
 const upstream=[snap.branch,snap.head,snap.baseoid,snap.endpoint,snap.dest]
 const seen=decodeFields(await run(audit,upstream))
 assert.match(seen.patch,/\+print\(21\)/)
 assert.equal(seen.names.split('\0')[0],file)
 git('remote','set-url','origin','https://user:secret@example.org/path')
 assert.equal(parse(await run(readStatus)).endpoint,'')
 await assert.rejects(()=>run(audit,upstream),/上游配置/)
 git('config','core.hooksPath','custom')
 await assert.rejects(()=>run(readStatus),/Git/)
 for (const p of ['.env','credentials.json','data/a','a.pt','id_rsa','.vela/jobs/label','../path','labels.mat','a.exe']) assert.ok(blocked(p),p)
 assert.ok(!blocked('src/图表.py'))
 assert.ok(sensitive('+api_key="makebelievekey"'))
})
