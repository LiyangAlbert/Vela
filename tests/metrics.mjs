import test from 'node:test'
import assert from 'node:assert/strict'
import {gpuRows,gpuTotals,sortedRows,segments,capacity,percent,ratio,freeLabel} from '../web/metrics.js'
import {probe} from '../web/flow.js'

const card=(index,util,used=5120,name='A100')=>({index,name,util,used,total:40960,temp:34})
test('probe reads explicit IDs, gaps, comma in model name and missing values',async()=>{
  const probeWith=rows=>probe(async(op,{cmd})=>{
    assert.equal(op,'exec')
    assert.match(cmd,/--query-gpu=index,name,memory.used,memory.total,utilization.gpu,temperature.gpu/)
    return {out:'VELA1:gpu:'+Buffer.from(rows).toString('base64')+'\nVELA1:ok:eWVz\n',code:0}
  },'/workspace')
  const st=await probeWith('10, NVIDIA, Test, 2, 100, 0, N/A\n3, GPU, N/A, 40000, [Not Supported], 41')
  assert.deepEqual(st.gpus.map(g=>[g.index,g.name,g.used,g.util,g.temp]),[[10,'NVIDIA, Test',2,0,null],[3,'GPU',null,null,41]])
  assert.equal((await probeWith('Test, 1, 40000, 10, 38')).gpus[0].name,'Test')
  assert.deepEqual((await probeWith('')).gpus,[])
})
test('history follows IDs across reordering and skips missing or changed models',()=>{
  const now=[card(8,9),card(2,0)]
  const older=[[card(2,99),card(8,23)],[card(2,3)],[card(8,95,10,'old')],now]
  const [a,b]=gpuRows(now,older.map(gpus=>({gpus})))
  assert.deepEqual(a.trend,[23,undefined,undefined,9])
  assert.deepEqual(a.memoryTrend,[12.5,null,null,12.5])
  assert.equal(a.peak,23)
  assert.equal(b.peak,99)
  assert.equal(b.free,35840)
})
test('sort is numeric, stable by ID, missing data last in either direction',()=>{
  const rows=gpuRows([card(10,2),card(4,null),card(2,2),card(5,100)],[])
  assert.deepEqual(sortedRows(rows,'util',true).map(g=>g.index),[2,10,5,4])
  assert.deepEqual(sortedRows(rows,'util',false).map(g=>g.index),[5,2,10,4])
  assert.deepEqual(rows.map(g=>g.index),[10,4,2,5])
})
test('aggregate requires complete readings and keeps unknown separate from zero',()=>{
  const all=gpuTotals(gpuRows([card(2,0,0),card(5,80)],[]))
  assert.deepEqual(all,{average:40,used:5120,total:81920})
  const partial=gpuTotals(gpuRows([card(2,0),card(1,null,null)],[]))
  assert.deepEqual(partial,{average:null,used:null,total:null})
  assert.equal(percent(ratio(0,40960)),'0%')
  assert.equal(percent(ratio(0,0)),'—')
  assert.equal(capacity(0,40960),'0 / 40 GiB')
  assert.equal(freeLabel(512),'512 MiB')
  assert.equal(freeLabel(null),'—')
})
test('history breaks at gaps and plots by time on a fixed 0–100 scale',()=>{
  const samples=[0,8500,17000,25500,50000].map(ts=>({ts}))
  const lines=segments(samples,[0,100,null,50,70],104,106)
  assert.deepEqual(lines,[[[2,103,0],[19,3,1]],[[53,53,3]],[[102,33,4]]])
  assert.deepEqual(segments([],[],104,106),[])
  assert.deepEqual(segments([{ts:0}],[0],104,106),[[[102,103,0]]])
})
