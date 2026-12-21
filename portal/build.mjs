// Run from portal/ after installer/build.sh, with the signed or unsigned installer in ../../out/.
import {readFileSync as read,writeFileSync as write,copyFileSync as cp,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {contextText} from '../web/capsule.js'
import {runtimeContract} from '../web/runtime.js'
const {build}=createRequire(new URL('../package.json',import.meta.url))('esbuild')
const setup='Vela-Setup-0.4.8-x64.exe'
const exe=read('../../out/'+setup),quick=read('../assets/Vela-Quickstart.zip')
const sha=(bytes,format='hex')=>createHash('sha256').update(bytes).digest(format)
const svg=read('../assets/vela.svg')
// Materialize only the public handoff text. Browser code has no archive reader.
const instructions=contextText({contract:runtimeContract})
const start=instructions.indexOf('## 交付给 Vela')
if(start<0)throw Error('Missing project handoff section')
const define=Object.fromEntries(Object.entries({RULES:instructions.slice(start),QUICK:quick.toString('base64'),SIZE:exe.length,SETUP:setup,DIGEST:sha(exe)}).map(([k,x])=>[k,JSON.stringify(x)]))
// Keep the original navy artwork on the website in both interface themes.
// Only the imported ribbon renderer reads this expression. The app builds separately.
define['document.documentElement.dataset.theme']='"dark"'
const js=(await build({entryPoints:['src/portal.js'],define,bundle:true,target:'es2021',minify:true,charset:'utf8',write:false})).outputFiles[0].text
const template=read('src/index.html','utf8')
const shots=['light','password','hosts-night','git','files-day','files-night','focus','focusdark','focuspty','run','night','terminal','env','projects','monitor']
const online={},offline={}
mkdirSync('dist/shots',{recursive:true})
for(const shot of shots){
 const name='shots/'+shot+'.png'
 cp('src/'+name,'dist/'+name)
 online[shot]=name
 offline[shot]='data:image/png;base64,'+read('src/'+name).toString('base64')
}
const common=template.replace('@@WORDMARK@@',()=>read('../assets/wordmark.svg','utf8')).replaceAll('@@ICON@@','data:image/svg+xml;base64,'+svg.toString('base64')).replace('@@CSS@@',()=>read('src/style.css','utf8')).replace('@@JS@@',()=>js)
const csp="default-src 'none'; script-src 'sha256-"+sha(js,'base64')+"'; img-src data: 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src "
mkdirSync('dist',{recursive:true})
write('dist/index.html',common.replace('@@SHOTS@@',JSON.stringify(online)).replace('@@CSP@@',csp+"'self'").replace('@@PACK@@',''))
cp('../../out/'+setup,'dist/'+setup)
write('dist/.nojekyll','')
write('../../out/Vela-Web-0.4.8-r3.html',common.replace('@@SHOTS@@',JSON.stringify(offline)).replace('@@CSP@@',csp+"'none'").replace('@@PACK@@','<div id="pack" hidden>'+exe.toString('base64')+'</div>'))
console.log('Portal',setup,exe.length,sha(exe))
