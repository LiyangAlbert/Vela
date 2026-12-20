// Export the same SVG geometry as the application for independent reuse.
import {mkdirSync,writeFileSync} from 'node:fs'
import {marks, compactMarks, serverGlyph, serverPaint} from '../web/marks.js'
const dest=new URL('marks/',import.meta.url)
mkdirSync(dest,{recursive:true})
const options=[
 ['server','Server','管理服务器'],
 ['version','GitBranch','版本管理']
]
const style=dark=>dark?['#cbd4df','#d6e3fb','#8ab8ff','#99b7ed']:['#455266','#293852','#4075d6','#466aab']
function glyph(index,dark,compact=false){
 const colors=style(dark)
 const shape=index===0?'<defs>'+serverPaint(dark)+'</defs>'+serverGlyph(compact,dark):(compact?compactMarks:marks)[options[index][1]]
 return '<g fill="none" color="'+colors[index]+'" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7">'+
 shape.replace(/class="(tip|prompt)"/, '$& color="'+colors[index?2:3]+'"')+'</g>'
}
for (const [i,[file,,title]] of options.entries()){
 for(const dark of [false,true])for(const small of [false,true]){
  const size=small?18:24
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" role="img"><title>${title}</title>${glyph(i,dark,small)}</svg>\n`
  writeFileSync(new URL(file+(dark?'-dark':'')+(small?'-compact':'')+'.svg',dest),svg)
 }
}
const proof=(dark,x)=>{
 const bg=dark?'#20232b':'#fafbfd'
 const fg=dark?'#edf2fa':'#303948'
 const tile=dark?['#333e53','#2c3647']:['#f3f7ff','#e5edff']
 const layer=dark?'night':'day'
 return `<g transform="translate(${x} 0)">
 <linearGradient id="${layer}" x1="0" x2=".4" y1="0" y2="1"><stop stop-color="${tile[0]}"/><stop offset="1" stop-color="${tile[1]}"/></linearGradient>
 <rect width="300" height="152" fill="${bg}"/>
 ${options.map(([,key,title],i)=>`<g transform="translate(${i*132+84} 65)">
  ${i?`<rect x="-34" y="-34" width="68" height="68" rx="21" fill="url(#${layer})"/>`:''}
  <g transform="translate(-22 -22) scale(1.833333)">${glyph(i,dark)}</g>
  <text y="61" text-anchor="middle" font-family="Noto Sans CJK SC, Microsoft YaHei UI, sans-serif" font-size="14" font-weight="500" fill="${fg}">${title}</text></g>`).join('')}
 </g>`
}
writeFileSync(new URL('preview.svg',dest),`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="152" viewBox="0 0 600 152"><title>Vela · 管理服务器和版本管理</title>${proof(false,0)}${proof(true,300)}</svg>\n`)
