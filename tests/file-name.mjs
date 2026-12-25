import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

// Exercise the actual browser module, including its escaping helper.
const source=buildSync({
  entryPoints:[fileURLToPath(new URL('../web/file-name.js',import.meta.url))],
  loader:{'.css':'empty'},bundle:true,format:'iife',globalName:'names',write:false
}).outputFiles[0].text
const {fitName,fileName}=runInNewContext(source+';names',{
  crypto,location:{hash:''},document:{addEventListener(){}}
})
const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'})
const chars=s=>Array.from(segmenter.segment(s),x=>x.segment)
const measure=s=>chars(s).reduce((n,c)=>n+(/[^\x00-\x7f]/.test(c)&&c!=='…'?2:1),0)

test('unclipped names, hidden names, consecutive spaces and literal ellipses stay intact',()=>{
  for(const name of ['.gitignore','train  04.py','a…b','🦊数据','a','','archive.tar.gz']){
    assert.equal(fitName(name,measure(name),measure),name)
  }
})
test('display budgets preserve prefix, ending and compound suffixes',()=>{
  for(const tail of ['.mat','.pth.tar','.TAR.GZ','.tar.zst','.nii.gz','.csv.gz','.safetensors']){
    const original='results_training_supervised_1234'+tail
    const text=fitName(original,tail.length+5,measure)
    assert.ok(text.startsWith('re')&&text.includes('…')&&text.endsWith('4'+tail),text)
    assert.ok(measure(text)<=tail.length+5)
  }
  assert.equal(fitName('0123456789',3,measure),'0…9')
  assert.equal(fitName('0123456789',2,measure),'…9')
})
test('variable widths never bisect a combining mark, CJK character or emoji',()=>{
  for(const name of ['👨‍👩‍👧‍👦数据——文件e\u0301记录🇨🇳','结果_训练记录_第003次.mat','/root/experiments/2026/seed_123']){
    const original=chars(name)
    for(let width=5;width<measure(name);width++){
      const display=fitName(name,width,measure)
      const [left,right]=display.split('…')
      assert.ok(left&&right)
      assert.equal(left,original.slice(0,chars(left).length).join(''))
      assert.equal(right,original.slice(-chars(right).length).join(''))
      assert.ok(measure(display)<=width)
    }
  }
})
test('title and full text escape markup and remain independent of display changes',()=>{
  const name='unsafe<strong>"file"&.txt'
  const html=fileName(name)
  assert.ok(!html.includes('<strong>'))
  assert.equal(html.split('unsafe&lt;strong&gt;&quot;file&quot;&amp;.txt').length,3)
  assert.ok(!fileName(name,{title:false}).includes('title='))
})
