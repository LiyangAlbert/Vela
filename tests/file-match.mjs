import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matcher,matchName,relation} from '../web/file-match.js'

test('match names literally and filter extension sets without evaluating regex input',()=>{
 const file={name:'A[1].csv'}
 assert.ok(matchName('*.mat *.CSV')(file))
 assert.ok(matchName('*.MAT，*.csv')(file))
 assert.ok(matchName('[1]')(file))
 assert.ok(matchName('*.tar.gz')({name:'abc.Tar.gz'}))
 assert.equal(matchName('.*')(file),false)
 assert.equal(matchName('*.mat')({name:'abc.mat.py'}),false)
})
test('a comparison never infers file identity or compares directory sizes',()=>{
 const a={path:'/a',entries:[{name:'__proto__',size:4},{name:'b',link:true}]}
 const b={path:'/b',entries:[{name:'__proto__',size:7},{name:'c',dir:true}]}
 const cmp=matcher(a,b)
 assert.equal(cmp.left(a.entries[0]),'size')
 assert.equal(cmp.right(b.entries[1]),'only')
 assert.equal(cmp.left({name:'C'}),'only')
 assert.equal(cmp.right({name:'b',dir:true}),'type')
 assert.equal(relation({dir:true,size:0},{dir:true,size:1}),'both')
 assert.equal(relation({size:4,mtime:50},{size:4,mtime:0}),'both')
})
test('incomplete, missing and same-path listings do not advertise differences',()=>{
 const a={path:'/a',entries:[]}, b={path:'/b',entries:[],truncated:true}
 assert.equal(matcher(a,b),null)
 assert.equal(matcher(b,a),null)
 assert.equal(matcher(a,a),null)
 assert.equal(matcher(a,null),null)
})
