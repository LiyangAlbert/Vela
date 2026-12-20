import {cleanCommand,hasFence} from '../web/command.js'
import {test} from 'node:test'
import {strict as assert} from 'node:assert'

test('only unwrap a single block and preserve the literal shell body',()=>{
 const script="  python3 - <<'PY'\nprint('test')\nPY\n"
 for (const kind of ['','sh','Shell','BASH']){
  for (const f of ['```','~~~','````']){
   const text='\n'+f+kind+'\n'+script+'\n'+f+'\n'
   assert.equal(cleanCommand(text),script)
   assert.equal(cleanCommand(text.replaceAll('\n','\r\n')),script)
  }
 }
 assert.ok(!hasFence(script))
 assert.equal(cleanCommand(script),script)
})
test('reject mixed replies, unsupported languages or multiple blocks',()=>{
 for (const text of [
  'context\n```bash\necho 1\n```',
  '```sh\nhello\n```\n```sh\nbye\n```',
  '```python\nprint(10)\n```',
  '```sh\n\n```',
  '~~~bash\ntrue\n```',
  ' ```sh\necho 1\n```\nexplanation',
  '```bash\necho 1'
 ]){
  assert.ok(hasFence(text))
  assert.equal(cleanCommand(text),text)
 }
})
