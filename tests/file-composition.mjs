import test from 'node:test'
import assert from 'node:assert/strict'
import {composition} from '../web/file-composition.js'
import {fileGroups} from '../web/file-types.js'

const file=(name,size=3)=>({name,size})
test('composition distinguishes links, directories and ordinary files without following any link',()=>{
  const rows=[
    {...file('dir.py',4096),dir:true},
    {...file('linked.py',5000),dir:true,link:true},
    {...file('pipe',42),mode:'prw-------'},
    {...file('main.py',27),mode:'-rw-r--r--'},
    file('TEST.PY',31),file('config.json',50),file('data.mat',2048)
  ]
  const result=composition(Object.freeze(rows.map(Object.freeze)))
  const {total,files,dirs,links,bytes,types,languages}=result
  assert.deepEqual([total,files,dirs,links,bytes],[7,4,1,1,2156])
  assert.deepEqual(languages,[{key:'python',label:'Python',color:'#3572a5',value:58,count:2}])
  assert.equal(types[0].key,'code')
  assert.equal(types.reduce((n,t)=>n+t.value,0),total)
  assert.deepEqual(result.sizes.map(t=>[t.key,t.value]),[['data',2048],['code',58],['config',50]])
  assert.equal(result.sizes.reduce((n,t)=>n+t.value,0),bytes)
  for(const type of types)assert.equal(type.value,type.count)
  assert.deepEqual(composition([...rows].reverse()),result)
})

test('source byte ranking ignores datasets, checkpoints, log and document sizes',()=>{
  const entries=['ml.mat','README.md','run.log','eval.csv','state.pt','article.tex','data.ipynb.zip'].map(n=>file(n,2**34))
  const result=composition(entries.concat(file('eval.PY',99),file('app.ipynb',120),
    file('main.m',8),file('lib.hpp',5),file('src.cpp',10),file('.bashrc',6),file('DOCKERFILE',1),file('Makefile',2)))
  assert.deepEqual(result.languages.map(t=>[t.label,t.value]),[
    ['Jupyter Notebook',120],['Python',99],['C++',15],['MATLAB',8],
    ['Shell',6],['Makefile',2],['Dockerfile',1]
  ])
  assert.equal(result.bytes,entries.length*2**34+251)
})

test('empty files, invalid sizes, missing languages and categories never create zero segments',()=>{
  assert.deepEqual(composition([]),{total:0,files:0,dirs:0,links:0,bytes:0,types:[],sizes:[],languages:[]})
  const result=composition([{name:'x.js'},file('zero.py',0),file('main.sh',Infinity),file('a.css',-1)])
  assert.deepEqual(result.languages,[])
  assert.equal(result.bytes,0)
  assert.equal(result.types[0].count,4)
})

test('all filter families and language segments have display labels, hex colors and unique keys',()=>{
  const r=composition([{dir:true},{link:true},...['mjs','css','go','html','ts','jsx','tsx','csv','json','pth','png','mp4','zip','md','bin'].map(e=>file('x.'+e))])
  assert.equal(r.types.length,Object.keys(fileGroups).length)
  assert.equal(r.languages.length,5)
  for(const group of [r.types,r.languages]){
    assert.equal(new Set(group.map(t=>t.key)).size,group.length)
    for(const t of group){
      assert.match(t.color,/^#[a-f0-9]{6}$/i)
      assert.ok(t.value>0&&t.count>0&&t.label)
    }
  }
})
