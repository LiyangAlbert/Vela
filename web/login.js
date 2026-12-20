import './passwords.css'
import { linkMark } from './linkstate.js'
import { $, $$, btn, ic, input, bytes, modal, busy, api, decide, toast } from './ui.js'

// Use a real browser picker, but keep its OS-specific renderer out of the layout.
export function connectionSheet(p) {
 const d=modal('<span class="ssh-logo">'+ic('Server',22)+'</span>'+(p.id?'连接服务器':'添加服务器'),
 `<div class="stack login">
  <div class="address">${input('chost','主机地址',p.host,'IP 地址或主机名','text','autocapitalize="off" maxlength="255"')}${input('cport','端口',p.port||22,'','number','min=1 max=65535 inputmode=numeric')}</div>
  <div class="account">${input('cuser','用户名',p.user,'SSH 账户','text','autocapitalize="off" maxlength="255"')}${input('cname','<span>服务器名称 <small>可选</small></span>',p.name,'自定义名称','text','maxlength="80"')}</div>
  <div class="root-field">${input('croot','<span>项目目录 <small>可选</small></span>',p.root,'默认使用账户主目录','text','autocapitalize="off"')}${ic('FolderOpen',17)}</div>
  <div class="seg login-method" role="group" aria-label="登录方式"><button type="button" data-login="password">${ic('LockKeyhole',16)}密码</button><button type="button" data-login="key">${ic('KeyRound',16)}SSH 私钥</button></div>
  <div id="authFields"></div>
  <div class="row hint advice" hidden>${ic('ShieldCheck',16)}<span>密码默认仅用于本次连接。</span></div>
  <div id="connectErr" role="alert" hidden></div>
 </div>`,btn('dismiss','','取消')+`<button type="button" class="btn dark" data-act="signin">${linkMark('online',17)}<span>连接</span></button>`,'connection')
 let file=null,auth,available=false,saved=false,manual=false,checking=true,unavailable=false
 const val=k=>$('#'+k,d)?.value||''
 const match=()=>!!p.id&&!!p.pin&&val('chost').trim()===p.host&&val('cuser').trim()===p.user&&+val('cport')===p.port
 const savedMode=()=>auth==='password'&&saved&&match()&&!manual
 const advice=$('.advice',d)
 const setAdvice=()=>{
  const changed=saved&&!match()
  const key=auth==='key'
  const note=key?'私钥和口令仅用于本次登录。':unavailable?'无法访问 Windows 凭据管理器，可手动登录。':!available&&!checking?'密码仅用于本次登录。':''
  const warning=changed?'地址、端口或用户名已更改。连接成功后会清除原记录的密码。':''
  advice.hidden=!(warning||note)
  advice.classList.toggle('is-warning',changed)
  $('span',advice).textContent=warning||note
  if(key||!available)return
  const on=$('#rememberPassword',d).checked
  const update=saved&&match()
  $('#passwordNote',d).textContent=update?
   (on?'仅更新本机记录，不修改服务器密码':'本次使用新密码，保留原有记录'):
   (on?'登录后存入本机的 Windows 凭据管理器':'仅建议在个人电脑上开启')
 }
 function displayPassword(){
  setAdvice()
  if(auth!=='password')return
  const use=savedMode(),exists=saved&&match()
  $('#storedLogin',d).hidden=!use
  $('#manualLogin',d).hidden=use
  $('#passwordOptions',d).hidden=!available
  $('#cpass',d).disabled=use
  if(use){$('#cpass',d).value='';$('#rememberPassword',d).checked=false}
  $('#rememberLabel',d).textContent=exists?'更新已保存的密码':'记住密码'
  $('#passHeading',d).textContent=exists?'新登录密码':'登录密码'
  $('#useStored',d).hidden=!exists
 }
 function enterManually(replace){
  manual=true
  $('#rememberPassword',d).checked=replace
  displayPassword()
  if(!$('.dbody',d).inert)$('#cpass',d).focus()
 }
 async function removePassword(button){
  if(d.busy||!match())return
  if(!await decide('清除已保存的密码？','下次使用此账号连接时需要重新输入密码。当前会话和项目配置会保留。','清除密码',true))return
  if(!d.isConnected||!match())return
  await busy(button,async()=>{
   $('.dbody',d).inert=true
   try{
    await api('forgetPassword',{profileId:p.id,host:p.host,port:p.port,user:p.user,pin:p.pin})
    saved=false;manual=false
    report('');enterManually(false);toast('已清除本机密码')
   }finally{$('.dbody',d).inert=false}
  })
  $('#cpass',d)?.focus()
 }
 const report=message=>{const msg=$('#connectErr',d);msg.hidden=!message;msg.textContent=message;if(message)msg.scrollIntoView({block:'nearest'})}
 function secret(id,title,hint){
  const head=id==='cpass'?'<label id="passHeading" for="cpass">登录密码</label><button class="return-saved" id="useStored" type="button" hidden>'+ic('ArrowLeft',14)+'使用已保存的密码</button>':'<label for="phrase">私钥口令</label>'
  return `<div class="secret"><div class="secret-head">${head}</div><div class="pass-control"><input id="${id}" type="password" autocomplete="new-password" placeholder="${hint}" spellcheck="false" autocapitalize="off"><button class="eye btn icon ghost sm" type="button" aria-label="显示${title}" title="显示${title}">${ic('Eye',17)}</button></div>
    <span class="caps-tip" hidden>${ic('ArrowUp',13)}已开启大写锁定</span></div>`
 }
 let problem
 const clearProblem=()=>{
  if(problem){problem.removeAttribute('aria-invalid');problem.removeAttribute('aria-describedby');problem=null}
  report('')
 }
 const choose=mode=>{
  if(auth===mode||d.busy)return
  auth=mode;clearProblem();file=null
  $('.login-method',d).dataset.mode=mode
  $$('[data-login]',d).forEach(b=>{b.classList.toggle('on',b.dataset.login===mode);b.setAttribute('aria-pressed',b.dataset.login===mode)})
  const box=$('#authFields',d)
  box.innerHTML=mode==='password'?
  `<div id="storedLogin" hidden>
    <div class="credential-info"><span class="stored-mark">${ic('ShieldCheck',20)}</span>
     <div class="credential-copy"><strong>已保存密码</strong><small>使用当前 Windows 账户的凭据</small></div>
    </div>
    <div class="saved-actions">
     <button class="btn sm" id="replaceStored" type="button" aria-label="更换已保存的密码">更换</button>
     <button class="btn ghost sm" id="forgetStored" type="button" aria-label="清除已保存的密码">清除</button>
    </div>
   </div>
   <div id="manualLogin">${secret('cpass','登录密码','输入登录密码')}
    <label class="toggle-row" id="passwordOptions" hidden>
     <span class="credential-info">
      <span class="option-symbol">${ic('ShieldCheck',19)}</span>
      <span class="credential-copy"><strong id="rememberLabel">记住密码</strong><small id="passwordNote"></small></span>
     </span>
     <input type="checkbox" id="rememberPassword" role="switch" aria-labelledby="rememberLabel" aria-describedby="passwordNote" autocomplete="off">
    </label>
   </div>`:
  `<div class="stack">
    <div class="keyfield"><input type="file" id="ckey" hidden aria-label="选择本机私钥">
     <button type="button" class="keypick" aria-label="选择本机私钥">
      <span class="keytile">${ic('KeyRound',20)}</span><span class="grow" aria-live="polite"><strong class="clip"></strong><small class="clip"></small></span>
      <span class="keycta"></span>
     </button><button type="button" class="keyclear btn icon sm ghost" title="移除私钥" aria-label="移除私钥" hidden>${ic('X',16)}</button>
    </div>${secret('phrase','私钥口令','私钥未加密时留空')}
   </div>`
  const eye=$('.eye',d),pass=$('.secret input',d)
  const reveal=on=>{
   pass.type=on?'text':'password'
   eye.setAttribute('aria-pressed',String(on))
   eye.innerHTML=ic(on?'EyeOff':'Eye',17)
   eye.setAttribute('aria-label',eye.title=(on?'隐藏':'显示')+(mode==='key'?'私钥口令':'登录密码'))
  }
  const caps=$('.caps-tip',d)
  const updateCaps=e=>{caps.hidden=pass.type!=='password'||!e.getModifierState?.('CapsLock')}
  pass.onkeydown=pass.onkeyup=updateCaps
  pass.onblur=()=>{caps.hidden=true}
  $('.pass-control',d).addEventListener('focusout',e=>{if(!e.currentTarget.contains(e.relatedTarget))reveal(false)})
  eye.onmousedown=e=>{e.preventDefault()}
  eye.onclick=e=>{
   reveal(pass.type==='password')
   if(e.detail)pass.focus()
   updateCaps(e)
  }
  manual=false
  displayPassword()
  if(mode!=='key'){
   $('#rememberPassword',d).onchange=setAdvice
   $('#replaceStored',d).onclick=()=>{report('');enterManually(true)}
   const clear=$('#forgetStored',d)
   clear.onclick=()=>removePassword(clear).catch(e=>report(e.message))
   $('#useStored',d).onclick=()=>{manual=false;clearProblem();reveal(false);displayPassword();$('#replaceStored',d).focus()}
   pass.oninput=()=>{if(checking&&pass.value)manual=true}
   return
  }
  const picker=$('#ckey',d),zone=$('.keypick',d),clear=$('.keyclear',d)
  function setFile(next) {
   report('')
   if(next&&(!next.size||next.size>262144)){report('请选择非空私钥文件，最大为 256 KB。');next=null}
   if(next&&/\.pub$/i.test(next.name)){report('这是公钥文件，请选择不带 .pub 后缀的配对私钥。');next=null}
   if(next&&/\.ppk$/i.test(next.name)){report('请先使用 PuTTYgen 将私钥导出为 OpenSSH 格式。');next=null}
   if(next!==file)pass.value=''
   reveal(false);file=next
   if(!file)picker.value=''
   zone.classList.toggle('chosen',!!file);clear.hidden=!file
   $('.keytile',zone).innerHTML=ic(file?'ShieldCheck':'KeyRound',21)
   $('strong',zone).textContent=file?file.name:'选择本机私钥'
   $('small',zone).textContent=file?bytes(file.size)+' · 仅用于本次连接':'支持拖放 OpenSSH 或 PEM 文件'
   $('.keycta',zone).innerHTML=file?'更换':ic('FolderOpen',15)+'浏览文件'
   zone.title=file?.name||'选择本机私钥'
   zone.setAttribute('aria-label',file?'更换私钥 '+file.name:'选择本机私钥')
  }
  zone.onclick=()=>{if(!d.busy)picker.click()}
  clear.onclick=()=>{if(!d.busy){setFile(null);zone.focus()}}
  picker.onchange=()=>setFile(picker.files[0])
  zone.ondragover=e=>{e.preventDefault();e.stopPropagation();if(!d.busy)zone.classList.add('over')}
  zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('over')}
  zone.ondrop=e=>{
   e.preventDefault();e.stopPropagation();zone.classList.remove('over')
   if(d.busy)return
   if(e.dataTransfer.files.length!==1){report('每次请选择一个私钥文件。');return}
   picker.value='';setFile(e.dataTransfer.files[0])
  }
  setFile(null)
 }
 $$('[data-login]',d).forEach(b=>b.onclick=()=>choose(b.dataset.login));choose(p.auth==='key'?'key':'password')
 for(const field of $$('#chost,#cuser,#cport',d))field.addEventListener('input',()=>{
  report('')
  if(auth==='password'){
   manual=false
   $('#cpass',d).value=''
   $('#rememberPassword',d).checked=false
   if($('#cpass',d).type!=='password')$('.eye',d).click()
   displayPassword()
  }else setAdvice()
 })
 const status=api('passwordStatus',{profileId:p.id||''}).then(info=>{
  available=info?.available===true
  saved=available&&info?.saved===true
 }).catch(()=>{unavailable=true}).finally(()=>{
  checking=false
  if(d.isConnected)displayPassword()
 })
 if(p.id)d.initialFocus=async()=>{
  if(auth==='password')await status
  return $(auth==='key'?'.keypick':savedMode()?'[data-act=signin]':'#cpass',d)
 }
 d.onClose=()=>{file=null;$$('input',d).forEach(i=>i.value='')}
 const login=$('[data-act=signin]',d)
 d.setProgress=label=>{$('span',login).textContent=label}
 const invalid=(id,message)=>{problem=$('#'+id,d);throw Error(message)}
 $('.login',d).addEventListener('input',clearProblem)
 d.addEventListener('keydown',e=>{if(!e.isComposing&&e.key==='Enter'&&e.target.tagName==='INPUT'&&!['file','checkbox'].includes(e.target.type))login.click()})
 login.onclick=()=>!d.busy&&busy(login,async()=>{
  clearProblem()
  $('.dbody',d).inert=true
  try{
   if(auth==='password'&&checking)await status
   const host=val('chost').trim(),user=val('cuser').trim(),port=Number(val('cport')),name=val('cname').trim()||host
   if(!host||/[\s\x00-\x1f\x7f/@?#]/.test(host)||host.includes('://'))invalid('chost','请输入主机名或 IP，端口请单独填写。')
   if(!user||/[\x00-\x1f\x7f]/.test(user))invalid('cuser','请填写 SSH 用户名。')
   if(!Number.isInteger(port)||port<1||port>65535)invalid('cport','端口应在 1 至 65535 之间。')
   if(auth==='key'&&!file)throw Error('请选择本机私钥。')
   const use=savedMode()
   if(auth==='password'&&$('#manualLogin',d).hidden!==use){displayPassword();throw Error('请核对登录账号和密码。')}
   const credentials=auth==='key'?{key:await file.text(),passphrase:val('phrase')}:use?{useSavedPassword:true}:{password:val('cpass'),rememberPassword:available&&$('#rememberPassword',d).checked}
   if(auth==='key'&&!/^-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\r?$/m.test(credentials.key))throw Error('请检查文件内容，选择 OpenSSH 或 PEM 格式的私钥。')
   if(auth==='password'&&!use&&!credentials.password)invalid('cpass','请输入登录密码。')
   try{
    await d.signin({name,host,user,port,credentials,auth,root:val('croot').trim()})
   }catch(error){
    if(use&&d.isConnected&&/认证失败|未找到已保存|凭据管理器/.test(error.message)){
     if(/未找到已保存/.test(error.message))saved=false
     enterManually(false)
    }
    throw error
   }
  }finally{$('.dbody',d).inert=false;d.setProgress('连接')}
 }).catch(e=>{
  if(!d.isConnected)return
  report(e.message)
  if(problem){
   problem.setAttribute('aria-invalid','true')
   problem.setAttribute('aria-describedby','connectErr')
   problem.focus()
   return
  }
  if(auth==='password'&&!savedMode()&&/登录密码|认证失败|未找到已保存|凭据管理器/.test(e.message))$('#cpass',d).focus({preventScroll:true})
 })
 return d
}
