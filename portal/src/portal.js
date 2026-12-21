import {unpack,contextText} from '../../web/capsule.js'
import {runtimeContract} from '../../web/runtime.js'
import {marks} from '../../web/marks.js'

const $=q=>document.querySelector(q)
const ico={
  windows:'<path fill="currentColor" stroke="none" d="M2 2h9.3v9.3H2zm10.7 0H22v9.3h-9.3zM2 12.7h9.3V22H2zm10.7 0H22V22h-9.3z"/>',
  box:marks.PackageOpen,
  doc:'<path fill="currentColor" fill-opacity=".08" d="M7 2.8h7l5.5 5.5v10.5a2.4 2.4 0 0 1-2.4 2.4H7a2.4 2.4 0 0 1-2.4-2.4V5.2A2.4 2.4 0 0 1 7 2.8Z"/><path d="M13.7 3.3V7q0 1.5 1.5 1.5h3.6M8.4 12.2h7.2m-7.2 4h4.8"/>',
  open:marks.SquareTerminal,
  down:'<path d="m6 9 6 6 6-6"/>',
  book:'<path d="M12 6Q7 3 2.5 4.7v14.5Q7 17.5 12 20.4q5-2.9 9.5-1.2V4.7Q17 3 12 6Zm0 0v14"/>',
  play:'<circle cx="12" cy="12" r="9.3"/><path d="M10 8.75Q10 8 10.7 8.4l5.2 3.1q.8.5 0 1l-5.2 3.1q-.7.4-.7-.4Z" stroke="none" fill="currentColor"/>',
  save:'<path d="M3 15.5v2.8Q3 21 5.7 21h12.6q2.7 0 2.7-2.7v-2.8M12 3v12m-5-5 5 5 5-5"/>',
  shield:'<path d="M12 2Q9 4 4 5v6q0 7 8 11 8-4 8-11V5q-5-1-8-3Zm-3.6 9.4 2.5 2.5 4.9-5"/>',
  right:'<path d="m9 5.5 6.5 6.5L9 18.5"/>',
  left:'<path d="m15 5.5-6.5 6.5 6.5 6.5"/>',
  cancel:'<path d="M5 5 19 19M19 5 5 19"/>',
  question:'<circle cx="12" cy="12" r="9.3"/><path d="M9.3 9a2.8 2.8 0 1 1 4.2 2.6q-1.5.8-1.5 2m0 3h.01"/>',
  sun:marks.Sun,moon:marks.Moon
}
const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+ico[name]+'</svg>'
for(const el of document.querySelectorAll('[data-icon]')) el.innerHTML=icon(el.dataset.icon)

const root=document.documentElement
const modeKey='vela.entry.appearance',systemTheme=matchMedia('(prefers-color-scheme: dark)')
let pref
try{pref=localStorage.getItem(modeKey)}catch{}
function appearance(){
  const dark=pref ? pref==='dark' : systemTheme.matches
  root.dataset.theme=dark?'dark':'light'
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
  dialog.onkeydown=null
  $('#body').replaceChildren()
  $('.actions').replaceChildren()
}

$('#preview').onclick=()=>{
  const screens={light:'工作台',password:'密码登录','hosts-night':'管理服务器',git:'版本管理','files-day':'文件与代码','files-night':'深色文件',focus:'专注模式',focusdark:'深色专注',focuspty:'交互终端',run:'运行命令',night:'夜间模式',terminal:'终端面板',env:'运行环境',projects:'项目目录',monitor:'八卡监控'}
  const assets=JSON.parse($('#samples').textContent)
  const keys=Object.keys(screens)
  show('界面预览',`
    <div class="viewport">
      <button id="zoom" aria-label="放大截图" aria-pressed="false"><img id="screen" alt=""></button>
    </div>
    <div class="caption">
      <div class="pager">
        <button id="prev" class="round" aria-label="上一张"><i>${icon('left')}</i></button>
        <div class="viewPicker"><select aria-label="选择工作台界面"></select><i>${icon('down')}</i></div>
        <button id="next" class="round" aria-label="下一张"><i>${icon('right')}</i></button>
      </div>
      <span>截图中的服务器与训练记录均为模拟数据</span>
    </div>`,[],'gallery')
  const list=$('.pager select'),pic=$('#screen')
  keys.forEach((k,i)=>list.add(new Option((i+1)+' / '+keys.length+'　'+screens[k],k)))
  const viewport=$('.viewport'),zoom=$('#zoom')
  function magnify(on){
    zoom.setAttribute('aria-pressed',String(on))
    zoom.setAttribute('aria-label',on?'还原截图':'放大截图')
    if(!on)viewport.scrollTo(0,0)
  }
  zoom.onclick=e=>{
    if(zoom.getAttribute('aria-pressed')==='true')return magnify(false)
    const pos=pic.getBoundingClientRect()
    const cx=e.detail?(e.clientX-pos.left)/pos.width:.5
    const cy=e.detail?(e.clientY-pos.top)/pos.height:.5
    magnify(true)
    viewport.scrollTo(cx*pic.clientWidth-viewport.clientWidth/2,cy*pic.clientHeight-viewport.clientHeight/2)
  }
  function select(key){
    magnify(false)
    list.value=key
    pic.alt='Vela · '+screens[key]
    pic.src=assets[key]
  }
  const step=delta=>select(keys[(list.selectedIndex+delta+keys.length)%keys.length])
  list.onchange=()=>select(list.value)
  $('#prev').onclick=()=>step(-1)
  $('#next').onclick=()=>step(1)
  dialog.onkeydown=e=>{
    if(e.target===list || !['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault()
    step(e.key==='ArrowLeft'?-1:1)
  }
  select(root.dataset.theme==='dark'?'night':'light')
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
    $('#tip').textContent='首次使用请安装离线包。已安装可从 Windows 开始菜单启动。'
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
    <h3>Vela 0.4.8 · Windows 10 / 11 x64</h3>
    <p>首次使用请安装离线包，再返回这里打开工作台。已安装 0.4.8 的用户可以直接打开。</p>
    <h3>从旧版升级</h3>
    <p>保存编辑、结束文件传输并退出旧版 Vela。运行安装包即可覆盖安装，保留连接配置和主机指纹。</p>
    <details><summary>查看安装包 SHA-256</summary><code>${DIGEST}</code></details>
    <small>本页会在下载前核对安装包。此版本尚未进行 Windows 代码签名，请确认来源可信。</small>
    <small id="verify" role="status"></small>`,
    [action('打开工作台',reopen),action('下载离线包 · '+(SIZE/1048576).toFixed(2)+' MiB',installer,'primary')])
}
$('#updates').onclick=updates
$('#missing').onclick=updates

function guide(topic=0){
  const chapters=[
    ['连接服务器','在 Windows 上安装并打开 Vela，添加 SSH 主机、用户名和可写的项目目录。首次登录请向管理员核对主机指纹。服务器需支持 SSH，文件传输和 ZIP 部署还需启用 SFTP。'],
    ['保存与清除密码','在个人 Windows 账户的密码登录页勾选「记住密码」。登录成功后，密码保存在本机的 Windows 凭据管理器中。可在同一处清除，移除服务器记录也会清除对应密码。卸载前请单独清除。私钥与私钥口令仅供本次连接使用。'],
    ['准备项目环境','在「运行环境」中选择已有 Conda 或 venv 环境，或为项目安装基础环境、科学计算或 MVML 训练依赖。'],
    ['把项目交给模型','在已连接的工作台点击「复制项目说明」。分享前核对路径和环境，可在自定义说明中隐藏路径。把模型返回的完整 ZIP 拖入工作台，审核源码与命令后再部署。通过「运行记录」查看日志、图表并复制反馈。'],
    ['后台运行与调试','在工作台的「运行命令」或「专注模式」核对命令、目录和环境，按 Ctrl + Enter 提交。确认服务器已启动后台任务后可断开，重连同一项目即可查看记录。交互终端适合调试，断连可能结束前台进程。'],
    ['工作台无法打开？','请确认本机已安装 Windows x64 离线包，并允许浏览器打开 vela://open 链接。若浏览器阻止唤起，可从 Windows 开始菜单打开 Vela。找不到应用时，请重新安装。']
  ]
  show('使用指南',chapters.map(([name,body],i)=>
    `<details ${i===topic?'open':''}><summary>${name}</summary><p>${body}</p></details>`).join(''),
    [action('安装与更新',updates),action('打开工作台',reopen,'primary')])
  if(topic)$('#body').scrollTop=$('#body').scrollHeight
}
$('#help').onclick=()=>guide()
$('#trouble').onclick=()=>guide(5)
$('#spec').onclick=()=>{
  const draft=contextText({contract:runtimeContract})
  const rules=draft.slice(draft.indexOf('## 交付给 Vela'))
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

const picker=$('#archive'),drop=$('#drop'),area=$('#result')
$('#example').onclick=downloadZip
$('#try').onclick=()=>inspect(new File([zipBytes()],'Vela-Quickstart.zip'))
drop.onclick=()=>picker.click()
picker.onchange=()=>{
  const f=picker.files?.[0]
  picker.value=''
  if(f)inspect(f)
}
let drag
document.ondragover=e=>{
  e.preventDefault()
  if(dialog.open||!e.dataTransfer.types.includes('Files'))return
  document.body.classList.add('over')
  clearTimeout(drag)
  drag=setTimeout(()=>document.body.classList.remove('over'),200)
}
document.ondrop=e=>{
  e.preventDefault()
  document.body.classList.remove('over')
  if(dialog.open||!e.dataTransfer.types.includes('Files'))return
  inspect(e.dataTransfer.files.length===1?e.dataTransfer.files[0]:null)
}
function reset(){
  area.hidden=true
  drop.hidden=false
  area.replaceChildren()
  drop.focus({preventScroll:true})
}
let inspecting=false
async function inspect(file){
  if(inspecting)return
  inspecting=true
  drop.hidden=true
  area.className=''
  area.hidden=false
  area.textContent='正在本地检查 ZIP…'
  const head=document.createElement('strong'),note=document.createElement('small')
  const controls=document.createElement('div')
  controls.className='resultActions'
  try{
    if(!file||!file.name.toLowerCase().endsWith('.zip'))throw Error('请一次选择一个 ZIP 文件。')
    if(file.size>64*1024*1024)throw Error('文件超过 64 MiB，请将数据与权重分开上传。')
    const pkg=await unpack(new Uint8Array(await file.arrayBuffer()))
    const manifest=pkg.files.some(x=>x.path==='vela.json')
    head.textContent='结构检查通过 · '+pkg.files.length+' 个文件'
    const name=document.createElement('small')
    name.textContent=file.name
    name.className='filename'
    const code=document.createElement('code')
    code.textContent=pkg.cmd||'未识别入口命令'
    note.textContent=(manifest?'已找到 vela.json。':'建议在根目录添加 vela.json。')+'请在工作台重新选择该 ZIP，审核源码和命令后再部署。'
    controls.append(action('打开工作台',reopen,'link'),action('重新检查',reset,'link'))
    area.replaceChildren(head,name,code,note,controls)
  }catch(err){
    area.className='error'
    head.textContent='无法使用此代码包'
    note.textContent=err.message||'请检查文件格式或改用示例。'
    controls.append(action('重新选择',()=>picker.click(),'link'),action('返回',reset,'link'))
    area.replaceChildren(head,note,controls)
  }finally{inspecting=false}
}
