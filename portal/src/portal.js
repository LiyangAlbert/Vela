import {paintSail} from '../../web/sail.js'
import {unpack,contextText} from '../../web/capsule.js'
import {runtimeContract} from '../../web/runtime.js'
import {marks} from '../../web/marks.js'
const $=q=>document.querySelector(q)
const ico={
 windows:'<path d="M2 3.7 11 2.5v9H2Zm10.5-1.4L22 1v10.5h-9.5ZM2 13h9v8.5l-9-1.3Zm10.5 0H22v10l-9.5-1.3Z" fill="currentColor" stroke="none"/>',
 box:marks.PackageOpen,doc:marks.ClipboardList,
 open:marks.SquareTerminal,
 help:'<path d="M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5Q17 3 12 6Zm0 0v15"/>',
 play:'<path d="m7 4 12 7a1.2 1.2 0 0 1 0 2L7 20q-2 1-2-1V5q0-2 2-1Z" fill="currentColor" fill-opacity=".1"/>',
 list:'<path d="M6 3h7l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM13 3v5h5M8 12h7m-7 4h4"/>',
 save:'<path d="M3 16v3q0 2 2 2h14q2 0 2-2v-3M12 3v12m-5-5 5 5 5-5"/>',
 shield:'<path d="M12 2Q9 4 4 5v6q0 7 8 11 8-4 8-11V5q-5-1-8-3Zm-4 9 3 3 5-5"/>',
 cancel:'<path d="M5 5 19 19M19 5 5 19"/>'
}
for(const el of document.querySelectorAll('i[data-icon]')){
 const size=el.closest('.tile')?23:el.closest('.primary')?20:17
 el.innerHTML='<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">'+ico[el.dataset.icon]+'</svg>'
}
const dialog=$('dialog')
const root=document.documentElement
const modeKey='vela.entry.appearance'
function setAppearance(dark){
 root.dataset.theme=dark?'dark':'light'
 $('#mode').innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+(dark?marks.Sun:marks.Moon)+'</svg>'
 $('#mode').title=dark?'切换至浅色模式':'切换至深色模式'
 $('#mode').setAttribute('aria-label',$('#mode').title)
}
let pref
try{pref=localStorage.getItem(modeKey)}catch{}
setAppearance(pref?pref==='dark':matchMedia('(prefers-color-scheme:dark)').matches)
$('#mode').onclick=()=>{
 setAppearance(root.dataset.theme!=='dark')
 paintSail($('canvas'))
 try{localStorage.setItem(modeKey,root.dataset.theme)}catch{}
}
dialog.addEventListener('close',()=>dialog.classList.remove('gallery'))
$('#preview').onclick=()=>{
 const screens={light:'工作台',password:'密码登录','hosts-night':'管理服务器',git:'版本管理','files-day':'文件与代码','files-night':'深色文件',focus:'专注模式',focusdark:'深色专注',focuspty:'交互终端',run:'命令弹窗',night:'夜间',terminal:'终端面板',env:'运行环境',projects:'项目目录',monitor:'八卡监控'}
 const assets=JSON.parse($('#samples').textContent)
 dialog.classList.add('gallery')
 show('界面预览','<div class="views"></div><img id="screen"><small>工作台截图 · 服务器和训练记录均为模拟数据</small>',[])
 function select(key){
   const pic=$('#screen')
   pic.src=assets[key]
   pic.alt='Vela '+screens[key]
   for(const b of $('.views').children)b.setAttribute('aria-pressed',String(b.dataset.key===key))
 }
 for(const [key,label] of Object.entries(screens)){
   const button=action(label,()=>select(key),'')
   button.dataset.key=key
   $('.views').appendChild(button)
 }
 select(root.dataset.theme==='dark'?'files-night':'files-day')
}
const action=(name,fn,kind='soft')=>{
 const b=document.createElement('button');b.type='button';b.className=kind;b.textContent=name
 b.onclick=()=>fn(b)
 return b
}
const dismiss=()=>dialog.close()
$('#close').onclick=dismiss
function show(title,markup,buttons){
 $('#title').textContent=title;$('#body').innerHTML=markup
 $('.actions').replaceChildren(...buttons)
 if(!dialog.open)dialog.showModal()
 dialog.scrollTop=0
}
function useFile(blob,name){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(a.href),12000)
}
const zipBytes=()=>Uint8Array.from(atob(QUICK),c=>c.charCodeAt(0))
const downloadZip=()=>useFile(new Blob([zipBytes()],{type:'application/zip'}),'Vela-Quickstart.zip')
const scheme='vela://open'
let timer
function launch(){
 const status=$('#status'),btn=$('#missing')
 status.hidden=false;btn.hidden=true;clearTimeout(timer)
 $('#launchStatus').textContent='请在浏览器中允许打开 Vela'
 $('#tip').textContent='如果工作台已打开，切换到该窗口即可。'
 timer=setTimeout(()=>{
  if(status.hidden)return
  $('#launchStatus').textContent='工作台没有打开？'
  $('#tip').textContent='首次使用或从 0.1 升级时，请安装离线包。已安装可从开始菜单启动。'
  btn.hidden=false
 },2100)
}
$('#open').onclick=launch
function reopen(){dismiss();launch();location.href=scheme}
$('#hide').onclick=()=>{$('#status').hidden=true}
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
 show('安装与更新','<h3>Vela 0.4.8 · Windows x64</h3><p>「管理服务器」图标改用细线轮廓和浅灰色哑光底，去掉了反光和厚边。命令提示符保留三种状态色。</p><h3>已有旧版</h3><p>先保存编辑并结束传输。若为 0.1.0，请先在工作台设置里退出 Vela。运行新版安装包即可原位覆盖，保留连接配置和主机指纹。</p><details><summary>查看 SHA-256</summary><code>'+DIGEST+'</code></details><small id="verify" role="status">此安装包尚未进行 Windows 代码签名。请仅安装可信来源的文件。</small>',
 [action('打开工作台',reopen),action('下载离线包 · '+(SIZE/1048576).toFixed(2)+' MiB',installer,'primary')])
}
$('#updates').onclick=updates;$('#missing').onclick=updates
$('#help').onclick=()=>show('使用指南','<h3>连接服务器</h3><p>在 Windows 上打开工作台，添加 SSH 主机、用户名和项目目录。首次登录请向管理员核对主机指纹。本页不会要求输入密码或私钥。</p><h3>记住密码</h3><p>仅建议在个人 Windows 账户中启用。在工作台的密码登录页打开「记住密码」。登录成功后，密码将保存在本机的 Windows 凭据管理器中。在同一处可以更换或清除密码。移除服务器记录也会清除相应密码。私钥和私钥口令仅供本次连接使用。</p><h3>准备项目</h3><p>选择可信的项目目录，在「运行环境」中选用已有 Conda 或 venv，也可按项目安装基础环境、科学计算或 MVML 训练依赖。</p><h3>与模型协作</h3><p>在已连接的工作台点击「复制项目说明」，核对绝对路径后粘贴给模型。可在自定义说明里隐藏路径。将返回的完整 ZIP 拖入工作台，审核代码与启动命令后部署。打开「运行记录」查看日志与图表，复制反馈给模型。</p><h3>后台运行与调试</h3><p>在工作台标题旁点击「运行命令」，或从侧栏打开「专注模式」。核对命令、目录和环境后按 Ctrl + Enter 提交。后台任务确认启动后可断开，重新登录同一项目可恢复记录。交互终端适合实时调试，断连可能结束前台进程。</p><h3>连接遇到问题</h3><p>浏览器可能阻止唤起外部应用。若已安装，可以从开始菜单打开 Vela。远程服务器需支持 SSH，部署 ZIP 还需 SFTP。</p>',[action('安装与更新',updates),action('打开工作台',reopen,'primary')])
$('#spec').onclick=()=>{
 const draft=contextText({contract:runtimeContract})
 const rules=draft.slice(draft.indexOf('## 交付给 Vela'))
 show('模型交付规范','<p>这里是通用规范。连接后，在工作台点击「复制项目说明」，会自动加入当前服务器的环境、目录和项目约定。</p><pre tabindex="0"></pre><small id="copied" role="status"></small>',[action('关闭',dismiss),action('复制通用规范',async()=>{
  try{await navigator.clipboard.writeText(rules);$('#copied').textContent='已复制，可以核对绝对路径后粘贴给模型。可在自定义说明里隐藏路径。'}
  catch{const range=document.createRange();range.selectNodeContents($('#body pre'));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);$('#copied').textContent='已选中规范，请按 Ctrl+C 复制。'}
 },'primary')])
 $('#body pre').textContent=rules
}
$('#example').onclick=downloadZip
$('#try').onclick=()=>inspect(new File([zipBytes()],'Vela-Quickstart.zip'))
const picker=$('#archive')
$('#drop').onclick=()=>picker.click()
picker.onchange=()=>{const f=picker.files?.[0];picker.value='';if(f)inspect(f)}
let drag
document.ondragover=e=>{
 e.preventDefault()
 if(dialog.open)return
 document.body.classList.add('over');clearTimeout(drag);drag=setTimeout(()=>document.body.classList.remove('over'),200)
}
document.ondrop=e=>{
 e.preventDefault();document.body.classList.remove('over')
 if(dialog.open)return
 inspect(e.dataTransfer.files.length===1?e.dataTransfer.files[0]:null)
}
let inspecting=false
async function inspect(f){
 if(inspecting)return
 inspecting=true
 const area=$('#result')
 area.className='';area.hidden=false;area.textContent='正在本页校验 ZIP…'
 try{
  if(!f||!f.name.toLowerCase().endsWith('.zip'))throw Error('请一次选择一个 ZIP 文件。')
  if(f.size>64*1024*1024)throw Error('压缩包超过 64 MiB。请另行上传数据与权重。')
  const pkg=await unpack(new Uint8Array(await f.arrayBuffer()))
  const n=pkg.files.length,manifest=pkg.files.some(x=>x.path==='vela.json')
  const head=document.createElement('strong'),note=document.createElement('small'),code=document.createElement('code')
  head.textContent='结构检查通过 · '+n+' 个文件'
  code.textContent=pkg.cmd||'未识别入口命令'
  note.textContent=(manifest?'已找到 vela.json。':'建议在根目录添加 vela.json。')+'结构检查无法判断代码是否安全。请在工作台重新选择该文件并审核命令。'
  area.replaceChildren(head,code,note,action('打开工作台',reopen))
 }catch(e){
  area.className='error'
  const head=document.createElement('strong')
  head.textContent=e.message
  area.replaceChildren(head,action('重新选择',()=>picker.click()))
 }finally{inspecting=false}
}
paintSail($('canvas'))
let resize
window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(()=>paintSail($('canvas')),180)})
