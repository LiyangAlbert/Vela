import {paintSail} from '../../web/sail.js'
import {marks} from '../../web/marks.js'

const $=q=>document.querySelector(q)
const ico={
  windows:'<path fill="currentColor" stroke="none" d="M1.8 4 10.7 2.7V11H1.8Zm10.3-1.5L22.2 1V11H12.1ZM1.8 12.5h8.9v8.8L1.8 20Zm10.3 0h10.1V23l-10.1-1.5Z"/>',
  github:'<path fill="currentColor" stroke="none" d="M12 1a11 11 0 0 0-3.48 21.43c.55.1.75-.24.75-.53v-2.05c-3.06.66-3.7-1.3-3.7-1.3-.5-1.27-1.22-1.6-1.22-1.6-.99-.69.08-.67.08-.67 1.1.08 1.68 1.14 1.68 1.14.98 1.68 2.57 1.19 3.2.91.1-.71.39-1.19.7-1.46-2.44-.28-5.01-1.22-5.01-5.44 0-1.2.43-2.19 1.14-2.96-.12-.28-.5-1.4.11-2.92 0 0 .93-.3 3.03 1.13a10.5 10.5 0 0 1 5.52 0c2.1-1.43 3.02-1.13 3.02-1.13.61 1.52.23 2.64.11 2.92.71.77 1.14 1.76 1.14 2.96 0 4.23-2.57 5.16-5.02 5.43.4.34.75 1.01.75 2.04v3c0 .3.2.64.76.53A11 11 0 0 0 12 1Z"/>',
  open:marks.SquareTerminal,
  book:'<path d="M12 6.3C9.6 4.4 5.2 4 2.5 4.9v14.2c3.5-1.1 7-.4 9.5 1.3 2.5-1.7 6-2.4 9.5-1.3V4.9C18.8 4 14.4 4.4 12 6.3Zm0 0v14" stroke-width="1.6"/>',
  save:'<path d="M3 15.5v2.8Q3 21 5.7 21h12.6q2.7 0 2.7-2.7v-2.8M12 3v12m-5-5 5 5 5-5"/>',
  shield:'<path d="M12 2Q9 4 4 5v6q0 7 8 11 8-4 8-11V5q-5-1-8-3Zm-3.6 9.4 2.5 2.5 4.9-5"/>',
  external:'<path d="M6 18 18 6M7 6h11v11"/>',
  file:'<path d="M14 2.8H6a2 2 0 0 0-2 2v14.4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 11v7m-3-3 3 3 3-3"/>',
  right:'<path d="m9 5.5 6.5 6.5L9 18.5"/>',
  cancel:'<path d="M5 5 19 19M19 5 5 19"/>',
  sun:marks.Sun,moon:marks.Moon
}
const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+ico[name]+'</svg>'
for(const el of document.querySelectorAll('[data-icon]:empty')) el.innerHTML=icon(el.dataset.icon)

if($('#pack'))$('#offline').hidden=true
const root=document.documentElement
const canvas=$('.hero canvas')
const modeKey='vela.entry.appearance',systemTheme=matchMedia('(prefers-color-scheme: dark)')
let pref
try{pref=localStorage.getItem(modeKey)}catch{}
function appearance(){
  const dark=pref ? pref==='dark' : systemTheme.matches
  const theme=dark?'dark':'light'
  if(root.dataset.theme===theme)return
  root.dataset.theme=theme
  $('meta[name="theme-color"]').content=dark?'#10151f':'#ffffff'
  renderRibbons()
  $('#mode').innerHTML=icon(dark?'sun':'moon')
  $('#mode').title=dark?'切换至浅色模式':'切换至深色模式'
  $('#mode').setAttribute('aria-label',$('#mode').title)
}
appearance()
systemTheme.addEventListener('change',appearance)
$('#mode').onclick=()=>{
  pref=root.dataset.theme==='dark'?'light':'dark'
  appearance()
  try{localStorage.setItem(modeKey,pref)}catch{}
}

// A change in the hero dimensions (e.g. after a font load) also needs a repaint.
let paintTimer
function renderRibbons(){
  if(!canvas.getContext('2d'))return
  paintSail(canvas)
}
new ResizeObserver(()=>{
  clearTimeout(paintTimer)
  paintTimer=setTimeout(()=>{
    const rect=canvas.getBoundingClientRect()
    if(canvas.width!==Math.ceil(Math.min(2400,rect.width*2)) || canvas.height!==Math.ceil(rect.height*2))renderRibbons()
  },120)
}).observe($('.hero'))

const dialog=$('dialog')
const action=(name,fn,kind='soft')=>{
  const b=document.createElement('button')
  b.type='button'
  b.className=kind
  b.textContent=name
  b.onclick=()=>fn(b)
  return b
}
function show(title,markup,buttons=[],type=''){
  dialog.className=type
  $('#title').textContent=title
  $('#body').innerHTML=markup
  $('.actions').replaceChildren(...buttons)
  if(!dialog.open)dialog.showModal()
  else $('#close').focus()
  $('#body').scrollTop=0
}
const dismiss=()=>dialog.close()
$('#close').onclick=dismiss
dialog.onclick=e=>{if(e.target===dialog)dismiss()}
dialog.onclose=()=>{
  if(dialog.open)return
  $('#body').replaceChildren()
  $('.actions').replaceChildren()
}

function useFile(blob,name){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(a.href),12000)
}
const zipBytes=()=>Uint8Array.from(atob(QUICK),c=>c.charCodeAt(0))
const downloadZip=()=>useFile(new Blob([zipBytes()],{type:'application/zip'}),'Vela-Quickstart.zip')

let timer
function hideStatus(){
  clearTimeout(timer)
  $('#status').hidden=true
}
function launch(){
  hideStatus()
  $('#missing').hidden=true
  $('#launchStatus').textContent='请允许浏览器打开 Vela'
  $('#tip').textContent='如果工作台已经打开，请切换到该窗口。'
  $('#status').hidden=false
  timer=setTimeout(()=>{
    $('#launchStatus').textContent='工作台没有打开？'
    $('#tip').textContent='首次使用请安装 Windows 版 Vela。已安装可从 Windows 开始菜单启动。'
    $('#missing').hidden=false
  },2300)
}
$('#open').onclick=launch
$('#hide').onclick=hideStatus
document.addEventListener('visibilitychange',()=>{if(document.hidden)hideStatus()})
function reopen(){
  dismiss()
  $('#open').click()
}

async function installer(b){
 const info=$('#verify')
 b.disabled=true
 try{
  info.textContent='正在核对安装包…'
  let bytes
  if($('#pack'))bytes=Uint8Array.from(atob($('#pack').textContent),c=>c.charCodeAt(0))
  else{
   const r=await fetch('./'+SETUP,{cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'})
   if(!r.ok)throw Error('无法获取安装包。请刷新页面后重试。')
   bytes=new Uint8Array(await r.arrayBuffer())
  }
  if(!crypto.subtle)throw Error('请在支持 SHA-256 的安全浏览器环境中打开。')
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
  if(sha!==DIGEST||bytes.length!==SIZE)throw Error('校验不一致，已停止下载。请重新打开网页再试。')
  useFile(new Blob([bytes],{type:'application/octet-stream'}),SETUP)
  info.textContent='安装包校验通过。请打开下载的 EXE，完成安装后返回这里打开工作台。'
 }catch(err){info.textContent=err.message||'下载失败，请重试。'}finally{b.disabled=false}
}

function updates(){
  hideStatus()
  show('安装与更新',`
    <h3>Vela ${VERSION} · Windows 10 / 11 x64</h3>
    <p>首次使用请下载安装包，安装后再返回这里打开工作台。新版支持复制文件树、双栏整理和服务器内后台传输。</p>
    <h3>从旧版升级</h3>
    <p>保存编辑、结束文件传输并退出旧版 Vela。运行安装包即可覆盖安装，保留连接配置和主机指纹。</p>
    <details><summary>查看安装包 SHA-256</summary><code>${DIGEST}</code></details>
    <small>本页会在下载前核对安装包。此版本尚未进行 Windows 代码签名，请确认来源可信。</small>
    <small id="verify" role="status"></small>`,
    [action('打开工作台',reopen),action('下载安装包 · '+(SIZE/1048576).toFixed(2)+' MiB',installer,'primary')])
}
$('#updates').onclick=updates
$('#missing').onclick=updates

function guide(topic=0){
  const chapters=[
    ['连接服务器与使用终端','在 Windows 上安装并打开 Vela，添加 SSH 主机、用户名和可写的项目目录。首次登录请向管理员核对主机指纹。服务器需支持 SSH，文件传输和 ZIP 部署还需启用 SFTP。连接后，从「文件与代码」编辑文件，在「项目终端」中运行调试命令。'],
    ['保存与清除密码','在个人 Windows 账户的密码登录页勾选「记住密码」。登录成功后，密码保存在本机的 Windows 凭据管理器中。可在同一处清除，移除服务器记录也会清除对应密码。卸载前请单独清除。私钥与私钥口令仅供本次连接使用。'],
    ['准备项目环境','在「运行环境」中选择已有 Conda 或 venv 环境，或为项目安装基础环境、科学计算或 MVML 训练依赖。'],
    ['把项目交给模型','在已连接的工作台点击「复制项目说明」。分享前核对路径和环境，可在自定义说明中隐藏路径。把模型返回的完整 ZIP 拖入工作台，审核源码与命令后再部署。通过「运行记录」查看日志、图表并复制反馈。'],
    ['部署与后台运行','确认运行环境后，在「模型协作」中拖入项目 ZIP，审核文件和启动命令，再点击「部署并运行」。也可在「专注模式」核对命令、目录和环境，按 Ctrl + Enter 提交后台任务。确认服务器已启动后台任务后可断开，重连同一项目即可查看记录。交互终端适合调试，断连可能结束前台进程。'],
    ['查看资源监控','从侧栏打开「资源监控」，选择最近 15、30 或 60 次采样。点击设备展开利用率和显存曲线，移动鼠标或用方向键对照同一时刻的读数。虚线表示没有采样数据，较长的采样间隔会压缩显示。切换到「进程」可查看各卡的计算进程与显存占用。'],
    ['文件树与双栏整理','在「文件与代码」中按 Alt + T 开关文件树。点击箭头展开分支，点击文件夹名切换目录。「复制文件树」会复制展开结构和完整文件名。按 F6 可在两个目录之间复制或移动文件。'],
    ['断开后继续传输','在同一台服务器上复制或移动文件时，先打开「传输队列」。只有标记为「服务器后台」的传输可以在断连后继续，重连同一服务器和账号即可查看进度。本机上传、下载和其他前台传输需保持连接。'],
    ['工作台无法打开？','请确认本机已安装 Windows x64 版 Vela，并允许浏览器打开 vela://open 链接。若浏览器阻止唤起，可从 Windows 开始菜单打开 Vela。找不到应用时，请重新安装。']
  ]
  show('使用指南',chapters.map(([name,body],i)=>
    `<details ${i===topic?'open':''}><summary>${name}</summary><p>${body}</p></details>`).join(''),
    [action('安装与更新',updates),action('打开工作台',reopen,'primary')])
  if(topic)$('#body details[open]').scrollIntoView({block:'nearest'})
}
$('#help').onclick=()=>guide()
$('#trouble').onclick=()=>guide(8)
for(const entry of document.querySelectorAll('[data-topic]'))entry.onclick=()=>guide(Number(entry.dataset.topic))
$('#spec').onclick=()=>{
  const rules=RULES
  show('模型交付规范',`
    <p>本页提供通用规范。要附上当前项目目录和运行环境，请连接服务器后在工作台点击「复制项目说明」。</p>
    <h3>交付一个完整的 ZIP</h3>
    <p>根目录放入口文件、源码、依赖清单、README 和 <code>vela.json</code>。压缩包最大 64 MiB，数据与权重单独传输。</p>
    <pre class="sample">{
  "name": "快速验证",
  "command": "python3 -u train.py",
  "notes": "先核对数据路径和依赖"
}</pre>
    <h3>约定输入和输出目录</h3>
    <p>从 <code>VELA_PROJECT_ROOT</code> 读取项目数据。将 <code>metrics.json</code> 和图表写入 <code>VELA_OUTPUT_DIR</code>。</p>
    <details><summary>展开完整规范</summary><pre id="rules" tabindex="0"></pre></details>
    <small id="copied" role="status"></small>`,
    [action('关闭',dismiss),action('复制通用规范',async()=>{
      const result=$('#copied'),pre=$('#rules')
      try{
        await navigator.clipboard.writeText(rules)
        result.textContent='已复制通用规范，可粘贴给模型。'
      }catch{
        pre.closest('details').open=true
        pre.focus()
        const range=document.createRange()
        range.selectNodeContents(pre)
        const sel=getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
        result.textContent='已选中规范，请按 Ctrl+C 复制。'
      }
    },'primary')])
  $('#rules').textContent=rules
}

$('#example').onclick=downloadZip
