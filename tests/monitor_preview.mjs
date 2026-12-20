import {build} from 'esbuild'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
const entry=`
import './web/base.css'
import {state,actions} from './web/ui.js'
import {renderMonitor} from './web/resources.js'
const mode=document.querySelector('#sampleType')
const count=34
let seq=0
function take(n){
 const type=mode.value
 const idle=type==='idle'
 const mixed=type==='mixed'
 const gpus=Array.from({length:type==='empty'?0:type==='single'?1:8},(_,index)=>{
   const other=mixed&&index%2
   const target=idle?0:[93,76,0,24,88,0,6,51][index]
   const variation=Math.sin((n+seq)*1.21+index)*6+Math.sin(n*.55+index*2)*8+Math.cos((n+index)*3.6)*4
   const util=target?Math.round(Math.min(100,Math.max(0,target+variation))):0
   const total=(other?80:40)*1024
   const used=idle?0:Math.round([32.4,27.3,0,18.2,34.8,0,6.4,23.7][index]*1024)
   return {index,name:other?'NVIDIA A100-SXM4-80GB':'NVIDIA A100-PCIE-40GB',total,used:used&&n+seq<8?Math.round(used*.7):used,
     temp:Math.round(32+index*.65+util*.36),util}
 })
 return {gpus,ts:Date.now()-(count-1-n)*8500,host:'gpu-lab',os:'Ubuntu 22.04.5 LTS',
   cores:80,cpu:idle?.4:+(31+Math.cos(n*2.9)*8+Math.sin(n*.7)*11).toFixed(1),
   disk:12,mem:idle?8090:Math.round((152+.46*n+Math.cos(n*.45)*4)*1024),memTotal:645018}
}
function show(){
 const sample=Array.from({length:count},(_,i)=>take(i))
 Object.assign(state,{online:true,page:'monitor',sample,stats:sample.at(-1),root:'/workspace'})
 renderMonitor()
}
mode.onchange=()=>{state.epoch++;show()}
actions.rmRefresh=()=>{seq++;show()}
show()
`
const r=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,write:false,minify:true,outdir:'tmp',target:'es2021',legalComments:'none'})
const get=ext=>r.outputFiles.find(f=>f.path.endsWith(ext)).text
const logo='data:image/svg+xml;base64,'+readFileSync('assets/vela.svg').toString('base64')
const license=readFileSync('node_modules/lucide/LICENSE','utf8').replaceAll('--','- -')
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'">
<title>Vela · 资源监控交互预览</title><link rel="icon" href="${logo}"><style>${get('.css')}
#bar{width:100%;padding-inline:clamp(13px,3vw,48px);font-size:13px}
#bar b{font:650 21px 'Segoe UI',sans-serif;letter-spacing:-1px;color:#1f2731}
#bar label{flex-direction:row;align-items:center;white-space:nowrap;color:#707987;font-size:12px}
#bar select{width:auto;max-width:43vw;font-size:12px;padding:4px 8px}
.pane.rm{max-width:1200px}
</style></head>
<body><section id="workspace"><header id="bar"><img width="29" height="29" alt="" src="${logo}"><b>Vela</b><div class="spacer"></div><label>模拟数据<select id="sampleType"><option value="live">8 卡 · 训练中</option><option value="idle">8 卡 · 空闲</option><option value="mixed">8 卡 · 混合型号</option><option value="single">单卡</option><option value="empty">无 GPU</option></select></label></header><main id="view"></main></section><div id="toasts" role="status"></div><script>${get('.js')}</script></body></html><!--${license}-->`
mkdirSync('../out',{recursive:true})
writeFileSync('../out/Vela-Monitor-0.4.8.html',html)
