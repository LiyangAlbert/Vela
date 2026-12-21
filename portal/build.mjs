// Run after installer/build.sh. Both entry points use the same installer and application version.
import {readFileSync,writeFileSync,readdirSync,mkdirSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import {contextText} from '../web/capsule.js'
import {runtimeContract} from '../web/runtime.js'

const file=path=>new URL(path,import.meta.url)
const read=(path,encoding)=>readFileSync(file(path),encoding)
const {version}=JSON.parse(read('../package.json','utf8'))
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid Vela release version')
const setup=`Vela-Setup-${version}-x64.exe`
const webfile=`Vela-Web-${version}.html`
const exe=read('../../out/'+setup),quick=read('../assets/Vela-Quickstart.zip')
const sha=(bytes,format='hex')=>createHash('sha256').update(bytes).digest(format)
const svg=read('../assets/vela.svg')

// Materialize only the public handoff text. Browser code has no archive reader.
const instructions=contextText({contract:runtimeContract})
const start=instructions.indexOf('## 交付给 Vela')
if(start<0)throw Error('Missing project handoff section')
const data={VERSION:version,RULES:instructions.slice(start),QUICK:quick.toString('base64'),SIZE:exe.length,SETUP:setup,DIGEST:sha(exe)}
const define=Object.fromEntries(Object.entries(data).map(([k,x])=>[k,JSON.stringify(x)]))
const js=(await build({
  entryPoints:[fileURLToPath(file('src/portal.js'))],define,bundle:true,
  target:'es2021',minify:true,charset:'utf8',write:false
})).outputFiles[0].text

// Inline the five illustrations so both entry points work without any icon requests.
const common=read('src/index.html','utf8')
  .replace(/<i\b[^>]*\bdata-icon="(terminal|deploy|monitor|doc|box)"[^>]*>/g,
    (tag,name)=>tag+read('src/icons/'+name+'.svg','utf8').trim())
  .replaceAll('@@VERSION@@',version)
  .replaceAll('@@WEBFILE@@',webfile)
  .replace('@@WORDMARK@@',()=>read('../assets/wordmark.svg','utf8'))
  .replaceAll('@@ICON@@','data:image/svg+xml;base64,'+svg.toString('base64'))
  .replace('@@CSS@@',()=>read('src/style.css','utf8'))
  .replace('@@JS@@',()=>js)
const csp="default-src 'none'; script-src 'sha256-"+sha(js,'base64')+"'; img-src data: 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src "
const online=common.replace('@@CSP@@',csp+"'self'").replace('@@PACK@@','')
const offline=common.replace('@@CSP@@',csp+"'none'").replace('@@PACK@@','<div id="pack" hidden>'+exe.toString('base64')+'</div>')

// Only retire obsolete generated files in this portal's own output directory.
mkdirSync(file('dist/'),{recursive:true})
writeFileSync(file('dist/'+setup),exe)
writeFileSync(file('dist/index.html'),online)
writeFileSync(file('dist/.nojekyll'),'')
writeFileSync(file('../../out/'+webfile),offline)
rmSync(file('dist/shots'),{recursive:true,force:true})
for(const name of readdirSync(file('dist/'))){
  if(name!==setup&&/^Vela-Setup-\d+\.\d+\.\d+-x64\.exe$/.test(name))rmSync(file('dist/'+name))
}
console.log('Portal',setup,exe.length,sha(exe))
