import test from 'node:test'
import assert from 'node:assert/strict'
import {timeline,smoothPath} from '../web/metrics.js'
import {history} from '../web/trends.js'

const times=(...ms)=>timeline(ms.map(t=>({ts:1700000000000+t})))
const near=(a,b)=>assert.ok(Math.abs(a-b)<.006,`${a} should be near ${b}`)

test('timeline handles startup and preserves unequal sampling intervals up to 16 s',()=>{
  assert.deepEqual(times().x,[])
  assert.deepEqual(times(0).x,[100])
  const {x,gaps}=times(0,4000,20000)
  assert.deepEqual(x,[0,20,100])
  assert.deepEqual(gaps,[])
})
test('each long gap occupies 12.75 s and marks the first sample after it',()=>{
  const {x,gaps}=times(0,8500,24501,33001,123001)
  assert.deepEqual(gaps,[2,4])
  assert.equal(x.length,5)
  x.forEach((v,i)=>near(v,[0,20,50,70,100][i]))
})

const points=(xs,ys)=>xs.map((x,i)=>[x,ys[i],i])
const numbers=d=>d.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi).map(Number)
test('fewer than three samples never invent a curve',()=>{
  assert.equal(smoothPath([]),'')
  assert.equal(smoothPath([[100,10,0]]),'')
  const d=smoothPath([[0,15,0],[100,32,1]])
  assert.deepEqual(d.match(/[MLC]/g),['M','L'])
  assert.deepEqual(numbers(d),[0,15,100,32])
})

function checkCurve(data){
  const d=smoothPath(data)
  assert.equal(d.match(/[MLC]/g).join(''),'M'+'C'.repeat(data.length-1))
  const coords=numbers(d)
  assert.equal(coords.length,2+6*(data.length-1))
  for(let i=0;i<data.length;i++){
    const [x,y]=data[i]
    near(coords[6*i],x)
    near(coords[6*i+1],y)
    if(!i)continue
    // A cubic stays inside the convex hull of its endpoints and control points.
    for(const axis of [0,1]){
      const a=data[i-1][axis], b=data[i][axis]
      for(const offset of [2,4]){
        const c=coords[6*i-offset+axis]
        assert.ok(c>=Math.min(a,b)-.006 && c<=Math.max(a,b)+.006,`control ${c} outside [${a}, ${b}]`)
      }
    }
  }
  return coords
}
test('a three-sample valley has a horizontal tangent, including on uneven time steps',()=>{
  const d=checkCurve(points([0,13,100],[100,0,100]))
  near(d[5],0)
  near(d[9],0)
  assert.ok(d[4]<13 && d[8]>13)
  checkCurve(points([0,2,75,100],[56,56,56,56]))
})
test('varied loads hit every sample without overshooting between samples',()=>{
  let seed=91
  const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/2**32)
  for(let run=0;run<32;run++){
    let elapsed=0
    const samples=Array.from({length:60},()=>({ts:elapsed+=100+Math.floor(rand()*15000)}))
    checkCurve(points(timeline(samples).x,samples.map(()=>Math.round(rand()*100))))
  }
})


test('first observation uses a meter, not an invented history',()=>{
  const charts=history([{ts:0}])
  assert.match(charts.plot([25],'meter'),/rm-level.*width:25%/)
  assert.doesNotMatch(charts.plot([25],'meter'),/<path|rm-point/)
  assert.match(charts.detail('GPU',[25],'util'),/rm-latest/)
  assert.doesNotMatch(charts.detail('GPU',[25],'util'),/<path/)
})

test('only measured spans are filled, interruptions are marked, and missing tails stay unknown',()=>{
  const charts=history([0,8500,107000,115500,124000].map(ts=>({ts})))
  const chart=charts.detail('GPU',[0,79,6,100,null],'util')
  assert.equal(chart.match(/class="rm-line"/g).length,2)
  assert.equal(chart.match(/class="rm-bridge"/g).length,1)
  assert.equal(chart.match(/fill="url/g).length,2)
  assert.match(chart,/rm-gap/)
  assert.match(charts.gapLabel,/1 分 39 秒/)
  assert.match(chart,/rm-previous/)
  assert.doesNotMatch(chart,/rm-latest/)
  assert.match(chart,/<b>—<\/b>/)
  assert.match(charts.detail('GPU',[null,null,null,null,null],'util'),/暂无数据/)
})

test('time cursor survives polling by timestamp and keeps both readings synchronized',()=>{
  const section=()=>{
    const parts={'.rm-full':{},'.rm-guide':{style:{},firstElementChild:{style:{}}},b:{},time:{}}
    return {querySelector:k=>parts[k]}
  }
  const sections=[section(),section()]
  const root={dataset:{},classList:{toggle(){}},querySelectorAll:()=>sections,setAttribute(k,v){this[k]=v}}
  const bind=(times,trend,memoryTrend,at)=>history(times.map(ts=>({ts}))).bind(root,{trend,memoryTrend},at)
  const readings=()=>sections.map(s=>s.querySelector('b').textContent)
  bind([0,8500,17000],[40,60,100],[0,15,25])
  assert.deepEqual(readings(),['100%','25%'])
  root.onkeydown({key:'ArrowLeft',preventDefault(){}})
  assert.deepEqual(readings(),['60%','15%'])
  assert.equal(root.dataset.inspected,'8500')
  bind([8500,17000,25500],[60,100,null],[15,25,35],+root.dataset.inspected)
  assert.deepEqual(readings(),['60%','15%'])
  assert.equal(root['aria-valuenow'],1)
  bind([17000,25500,34000],[100,null,80],[25,35,40],+root.dataset.inspected)
  assert.deepEqual(readings(),['80%','40%'])
  assert.equal(root.dataset.inspected,undefined)
  root.onkeydown({key:'ArrowLeft',preventDefault(){}})
  assert.deepEqual(readings(),['—','35%'])
  assert.equal(sections[0].querySelector('.rm-guide').firstElementChild.hidden,true)
})
