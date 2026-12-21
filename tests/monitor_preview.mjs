import {build} from 'esbuild'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'

const entry=`
import './web/base.css'
import {state,actions,ic} from './web/ui.js'
import {renderMonitor} from './web/resources.js'

const mode=document.querySelector('#sampleType')
const theme=document.querySelector('#theme')
function setTheme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light'
  theme.title=dark?'切换至浅色模式':'切换至深色模式'
  theme.setAttribute('aria-label',theme.title)
  theme.innerHTML=ic(dark?'Sun':'Moon',18)
}
theme.onclick=()=>setTheme(document.documentElement.dataset.theme!=='dark')
setTheme(matchMedia('(prefers-color-scheme: dark)').matches)

// Each refresh advances one simulated observation without rewriting the past.
const step=8500
let n,seed
function noise(){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0
  return seed/2147483648-1
}
function take(ts){
  const type=mode.value
  const idle=type==='idle'
  const gpus=Array.from({length:type==='empty'?0:type==='single'?1:8},(_,index)=>{
    const large=type==='mixed'&&index%2
    const target=idle?0:[96,88,0,42,91,0,12,64][index]
    const base=[32.4,26.4,0,18.2,34.8,0,6.4,23.7][index]
    const phase=n+index*3
    const load=target+Math.sin(phase*.49)*7+noise()*6-((phase%13)<2?18:0)
    let util=target?Math.round(Math.min(100,Math.max(0,load))):0
    let used=target?Math.round((base+Math.sin(phase*.4)*.35+noise()*.14-(n<7?2.3:0))*1024):0
    if(type==='three'&&index===1&&n<3){
      util=[79,6,100][n]
      used=[22016,3910,8356][n]
    }
    const temp=Math.round(31+index*.6+util*.34+noise())
    if(type==='missing'&&index===1&&((n>=12&&n<=14)||n===35))util=null
    return {index,name:large?'NVIDIA A100-SXM4-80GB':'NVIDIA A100-PCIE-40GB',
      total:(large?80:40)*1024,used,temp,util}
  })
  const cpu=idle?.4:+(31+noise()*6+Math.sin(n*.58)*8+Math.sin(n*.19)*5).toFixed(1)
  const mem=idle?8090:Math.round((145+Math.min(n,24)*.5+Math.cos(n*.35)*3+noise())*1024)
  n++
  return {gpus,ts,host:'gpu-lab',os:'Ubuntu 22.04.5 LTS',cores:80,cpu,mem,memTotal:645018,disk:12}
}
function start(){
  n=0
  seed=49
  const count=mode.value==='three'?3:36
  const now=Date.now()
  const sample=Array.from({length:count},(_,i)=>{
    const gap=mode.value==='gap'&&i<22?90000:0
    return take(now-(count-i-1)*step-gap)
  })
  state.epoch++
  Object.assign(state,{online:true,page:'monitor',sample,stats:sample.at(-1),root:'/workspace'})
  renderMonitor()
  if(state.stats.gpus.length)actions.rmRow(null,state.stats.gpus.length>1?'1':'0')
  document.querySelector('#view').scrollTop=0
}
mode.onchange=start
actions.rmRefresh=()=>{
  const latest=take(state.sample.at(-1).ts+step)
  state.sample.push(latest)
  if(state.sample.length>60)state.sample.shift()
  state.stats=latest
  renderMonitor()
}
start()
`

const r=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,write:false,minify:true,outdir:'tmp',target:'es2021',legalComments:'none'})
const get=ext=>r.outputFiles.find(f=>f.path.endsWith(ext)).text
const script=get('.js')
const hash=createHash('sha256').update(script).digest('base64')
const logo='data:image/svg+xml;base64,'+readFileSync('assets/vela.svg').toString('base64')
const wordmark=readFileSync('assets/wordmark.svg','utf8')
const license=readFileSync('node_modules/lucide/LICENSE','utf8').replaceAll('--','- -')
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Vela · 资源监控交互预览</title><link rel="icon" href="${logo}"><style>${get('.css')}
#workspace{border-radius:0}
#bar{width:100%;padding-inline:clamp(12px,3vw,48px);background:var(--surface);color:var(--ink)}
#bar>svg{width:48px;height:auto}
#bar label{flex-direction:row;align-items:center;white-space:nowrap;color:var(--dim);font-size:12px}
#bar select{width:auto;max-width:43vw;font-size:13px;padding:6px 9px;cursor:pointer}
#bar button{flex-shrink:0}
.pane.rm{max-width:1200px}
@media(max-width:430px){#bar{gap:5px}#bar>svg{width:40px}#bar select{max-width:37vw;font-size:12px;padding:5px}#bar label{gap:4px}}
@media(max-width:340px){#bar>svg{display:none}}
</style></head>
<body><section id="workspace"><header id="bar"><img width="29" height="29" alt="" src="${logo}">${wordmark}<div class="spacer"></div>
<label>模拟数据<select id="sampleType">
<option value="live">8 卡 · 训练中</option>
<option value="three">8 卡 · 3 次采样</option>
<option value="gap">8 卡 · 采样中断</option>
<option value="missing">8 卡 · 单项缺失</option>
<option value="idle">8 卡 · 空闲</option>
<option value="mixed">8 卡 · 混合型号</option>
<option value="single">单卡</option>
<option value="empty">无 GPU</option>
</select></label>
<button type="button" class="btn sm ghost icon" id="theme" aria-label="切换外观"></button></header>
<main id="view"></main></section><div id="toasts" role="status"></div><script>${script}</script></body></html><!--${license}-->`
mkdirSync('../out',{recursive:true})
writeFileSync('../out/Vela-Monitor-0.4.9.html',html)
