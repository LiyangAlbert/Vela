import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {runtimeCommand,mvmlPackages,torchChannels,torchVersion} from '../web/runtime.js'

test('MVML pip scripts are bounded, isolated, use explicit channels and reverse-mode checks',()=>{
  for(const k of ['cpu','cu126','cu128']){
    assert.ok(torchChannels[k])
    const cmd=runtimeCommand('mvml',k)
    assert.ok(Buffer.byteLength(cmd)<=24576)
    assert.match(cmd,/--require-virtualenv/)
    assert.match(cmd,/--no-cache-dir/)
    assert.match(cmd,/--only-binary=:all:/)
    assert.match(cmd,/https:\/\/download\.pytorch\.org\/whl\//)
    assert.match(cmd,/\.backward\(\)/)
    assert.match(cmd,/torch\.cuda\.is_available/)
    assert.ok(cmd.includes('torch=='+torchVersion+'+'))
    assert.ok(cmd.includes('spec="'+k+'"'))
    assert.doesNotMatch(cmd,/sudo |--extra-index-url|--trusted-host|--user|--force-reinstall|--upgrade/)
    const script=cmd.split("<<'VELA_INIT'\n")[1].split('\nVELA_INIT')[0]
    for(const [exe,params,body] of [
      ['bash',['-n'],cmd],
      ['python3',['-I','-c','import ast,sys; ast.parse(sys.stdin.read())'],script]
    ]){
      const check=spawnSync(exe,params,{input:body,encoding:'utf8'})
      assert.equal(check.status,0,check.stderr)
    }
  }
  assert.ok(['numpy','scipy','scikit-learn','h5py','pyyaml'].every(pkg=>mvmlPackages.includes(pkg)))
})
test('MVML requires a reviewed channel from the allowlist',()=>{
  for(const k of [null,{},['cpu'],'__proto__','constructor','cu126; echo invalid','--extra-index-url','cu999','cpu\n','']){
    assert.throws(()=>runtimeCommand('mvml',k))
  }
})
