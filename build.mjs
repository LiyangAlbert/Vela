import { build } from 'esbuild'
import {serverPaint} from './web/marks.js'
import fs from 'node:fs'
import {gzipSync} from 'node:zlib'
const dir='native/static/'
fs.mkdirSync(dir,{recursive:true})
const result=await build({entryPoints:['web/app.js'],loader:{'.svg':'text'},bundle:true,metafile:true,minify:true,write:false,legalComments:'none',target:'es2021',outdir:dir})
for(const f of result.outputFiles){fs.writeFileSync(f.path+'.gz',gzipSync(f.contents,{level:9}));console.log(f.path, f.contents.length)}
for(const a of ['vela.png','Vela-Quickstart.zip'])fs.copyFileSync('assets/'+a,dir+a)
fs.writeFileSync(dir+'index.html',fs.readFileSync('web/index.html','utf8').replace('<!--server-paint-->',serverPaint()+serverPaint(true)))
const names=new Set()
for(const f of Object.keys(result.metafile.inputs))if(f.includes('node_modules/')){const a=f.split('node_modules/').pop().split('/');names.add(a.slice(0,a[0].startsWith('@')?2:1).join('/'))}
let notice='Vela 0.5.10 · Third-party notices\n'
for(const name of names){
 const p='node_modules/'+name+'/',pkg=JSON.parse(fs.readFileSync(p+'package.json'))
 const f=fs.readdirSync(p).find(f=>/^license(\.(md|txt))?$/i.test(f))
 notice+='\n\n'+name+' '+pkg.version+' · '+pkg.license+'\n'+(f?fs.readFileSync(p+f,'utf8'):'')
 if(!f) console.log('check license',name)
}
fs.mkdirSync('dist',{recursive:true})
fs.writeFileSync('dist/NOTICE.txt',notice)
// License notices for the Go runtime and vendored-at-build Go packages.
import {execFileSync} from 'node:child_process'
import path from 'node:path'
const go=(...args)=>execFileSync('go',args,{cwd:'native',encoding:'utf8'}).trim()
const goModules=go('list','-m','-f','{{if not .Main}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}','github.com/kr/fs','github.com/pkg/sftp','golang.org/x/crypto','golang.org/x/sys').split('\n').map(line=>line.trim().split('|'))
for(const [name,v,folder] of [['Go',go('env','GOVERSION'),go('env','GOROOT')],...goModules]){
 const license=fs.readFileSync(path.join(folder,'LICENSE'),'utf8')
 fs.appendFileSync('dist/NOTICE.txt','\n\n'+name+' '+v+'\n'+license)
}
