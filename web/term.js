import { terminalPlan } from './flow.js'
import { selectedEnv } from './projects.js'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import './term.css'
import {linkMark} from './linkstate.js'
import { $, actions, state, btn, ic, need, scoped, copy, toast, decide, top, esc, fail, modal, close, busy, store } from './ui.js'

let current
const encoder = new TextEncoder()
const panel = () => $('#tty')
const shell = () => $('#shell')
const grip = () => $('#tty .grip')
const status = s => s.ended ? 'closed' : s.id ? 'open' : 'pending'
const active = s => !!s && s === current && !s.ended
const visible = s => s === current && !panel().hidden
const focus = s => { if (visible(s) && !top() && !s.searching) s.term.focus() }
const fontSize = () => Math.max(10, Math.min(24, Number(store('vela.term.size')) || 14))
const palette = () => ({
  background: document.documentElement.dataset.theme==='dark'?'#17191f':'#202228',
  foreground:'#eceef2',cursor:'#abebd6',cursorAccent:'#202228',selectionBackground:'#465868',
  selectionInactiveBackground:'#465868',black:'#42454c',
  red:'#fc918c',green:'#90d7b3',yellow:'#f0cc86',blue:'#93baff',magenta:'#d6adf2',
  cyan:'#8ad6e4',white:'#e1e4ea',brightBlack:'#a5aab7',brightRed:'#ffaea5',
  brightGreen:'#a5e7c3',brightYellow:'#ffdf9e',brightBlue:'#b1cdfc',brightMagenta:'#e6c4ff',
  brightCyan:'#b7edf6',brightWhite:'#ffffff'
})
const ctl = (name,icon,hint) => btn(name,icon,'','ghost sm',hint)
function refreshHeader(s) {
  if (s !== current) return
  const mode = status(s)
  const env=s.env?.name||s.env?.path?.split('/').at(-1)
  const names = {open:s.project?(env||'项目环境'):'SSH',pending:'连接中',closed:'已结束'}
  const toggle=s.project?'切换到普通 SSH 会话':'在新 Bash 会话中启用所选项目环境'
  const end=mode==='closed'?btn('termNew','RefreshCw','重新连接','ghost sm'):btn('termEnd','Power','结束会话','ghost sm')
  const more=`<div class="term-more">
    <button class="btn ghost sm icon" data-act="termMore" title="更多操作" aria-label="更多操作" aria-expanded="false" aria-controls="term-menu">${ic('Ellipsis',17)}</button>
    <div hidden id="term-menu" aria-label="终端操作">
      <div class="term-zoom">${ctl('termSmaller','Minus','减小字号 · Ctrl + -')}${btn('termReset','',s.term.options.fontSize+' px','ghost sm','恢复默认字号 · Ctrl + 0')}${ctl('termLarger','Plus','增大字号 · Ctrl + +')}</div>
      ${btn('termCopy','Copy','复制','ghost sm term-compact','复制选区或屏幕上的文字 · Ctrl + Shift + C')}
      ${mode==='open'?btn('termPaste','Clipboard','粘贴','ghost sm','粘贴 · Ctrl + Shift + V'):''}
      ${btn('termClear','Eraser','清屏','ghost sm term-compact','清屏 · Ctrl + L')}
      ${end}
    </div></div>`
  const tools = [
    mode==='closed' && ctl('termNew','RefreshCw','重新连接'),
    mode!=='pending' && btn('termProject',s.project?'Terminal':'Box',s.project?'普通终端':'项目环境','ghost sm term-mode',toggle),
    ctl('termFind','Search','查找终端输出 · Ctrl + Shift + F'),
    ctl('termCopy','Copy','复制选区或屏幕上的文字 · Ctrl + Shift + C'),
    ctl('termClear','Eraser','清屏 · Ctrl + L'),
    more,
    '<span class="term-size-slot" aria-hidden="true"></span>',
    ctl('termGrow',s.big?'Minimize2':'Maximize2',s.big?'恢复面板高度':'展开面板'),
    ctl('terminal','X','收起面板，保留终端会话 · Ctrl + `')
  ].filter(Boolean).join('')
  $('#tty .ttop').innerHTML =
    '<div class="term-lhs">'+ic('Terminal',19)+'<strong>终端</strong>'+
    '<span class="term-ind '+mode+'" title="'+esc(s.env?.path||names[mode])+'">'+(mode==='pending'?'':linkMark(mode==='open'?'online':'offline',16))+'<bdi>'+esc(names[mode])+'</bdi></span>'+
    '<bdi class="term-path" title="启动目录 · '+esc(s.path)+'">'+esc(s.path)+'</bdi></div>'+
    '<div class="term-controls">'+tools+'</div>'
}
function more(open) {
  const menu=$('#term-menu')
  if(!menu)return
  menu.hidden=!open
  $('#tty [data-act=termMore]').setAttribute('aria-expanded',String(open))
}
actions.termMore=()=>more($('#term-menu')?.hidden)
function zoom(s,delta) {
  if(!s)return
  const size=delta===0?14:Math.min(24,Math.max(10,s.term.options.fontSize+delta))
  s.term.options.fontSize=size
  store('vela.term.size',String(size))
  $('#tty [data-act=termReset]').textContent=size+' px'
  resize(s)
}
actions.termSmaller=()=>zoom(current,-1)
actions.termLarger=()=>zoom(current,1)
actions.termReset=()=>zoom(current,0)

function setupFind(s) {
  // Keep search outside the redrawable session header. No search text is retained on disk.
  const bar=document.createElement('div')
  bar.className='term-search'
  bar.setAttribute('role','search')
  bar.hidden=true
  bar.innerHTML=ic('Search',16)+
    '<input aria-label="查找终端输出" autocomplete="off" spellcheck="false" maxlength="256" placeholder="查找终端输出">'+
    '<small role="status"></small>'+ctl('termPrevious','ArrowUp','上一个 · Shift + Enter')+
    ctl('termNext','ArrowDown','下一个 · Enter')+ctl('termCloseFind','X','退出查找 · Esc')
  panel().append(bar)
  s.findBar=bar
  const input=$('input',bar)
  const signal=s.abort.signal
  input.addEventListener('input',()=>{
    clearTimeout(s.findTimer)
    s.findTimer=setTimeout(()=>find(s,'input'),90)
  })
  bar.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='Enter'&&e.target===input){e.preventDefault();find(s,e.shiftKey?'previous':'next')}
    if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();input.select()}
    if(e.key==='Escape'){e.preventDefault();actions.termCloseFind()}
  })
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.term-more'))more(false)
    if(s.searching&&!bar.contains(e.target))actions.termCloseFind()
  },{signal,capture:true})
  panel().addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!$('#term-menu')?.hidden){
      more(false)
      $('#tty [data-act=termMore]')?.focus()
    }
  },{signal})
  panel().addEventListener('click',e=>{
    if(e.target.closest('#term-menu button')&&!e.target.closest('.term-zoom'))more(false)
  },{signal})
  panel().addEventListener('focusin',e=>{
    if(!e.target.closest('.term-more'))more(false)
  },{signal})
  window.addEventListener('vela-theme',()=>{s.term.options.theme=palette()},{signal})
}
function find(s,direction) {
  if(!s || s!==current || !s.searching)return
  clearTimeout(s.findTimer)
  const input=$('input',s.findBar)
  const value=input.value
  if(!value)s.term.clearSelection()
  const ok=!value||(direction==='previous'?s.search.findPrevious(value):s.search.findNext(value,{incremental:direction==='input'}))
  $('small',s.findBar).textContent=ok?'':'无匹配'
  if(direction!=='input')input.focus()
}
actions.termFind=()=>{
  const s=current
  if(!s)return
  more(false)
  s.searching=true
  panel().classList.add('term-searching')
  s.findBar.hidden=false
  const input=$('input',s.findBar)
  const selected=s.term.getSelection()
  if(selected && selected.length<=256 && !/[\r\n]/.test(selected))input.value=selected
  input.focus()
  input.select()
  find(s,'input')
}
actions.termPrevious=()=>find(current,'previous')
actions.termNext=()=>find(current,'next')
actions.termCloseFind=()=>{
  const s=current
  if(!s?.searching)return
  clearTimeout(s.findTimer)
  s.searching=false
  s.findBar.hidden=true
  panel().classList.remove('term-searching')
  s.term.clearSelection()
  focus(s)
}
function resize(s) {
  if (!visible(s) || !shell().clientWidth || !shell().clientHeight) return
  s.fit.fit()
  grip().setAttribute('aria-valuenow', Math.round(panel().getBoundingClientRect().height))
  if (!s.id || s.ended) return
  clearTimeout(s.resizing)
  s.resizing = setTimeout(async () => {
    if (!active(s) || !visible(s)) return
    const {cols,rows} = s.term
    if(s.cols === cols && s.rows === rows) return
    s.cols = cols
    s.rows = rows
    try { await s.rpc('ptyResize', {id:s.id,cols,rows}) }
    catch (e) { if (active(s)) finish(s,e) }
  }, 80)
}
function height(s,h) {
  const max = Math.max(150,($('#workspace').clientHeight || innerHeight) - ($('#bar')?.offsetHeight || 0) - 26)
  const min = Math.min(max,178)
  const target = Math.round(Math.min(max, Math.max(min,h)))
  panel().style.height = target+'px'
  panel().style.setProperty('--term-menu-height',target-58+'px')
  grip().setAttribute('aria-valuemin',min)
  grip().setAttribute('aria-valuemax',max)
  grip().setAttribute('aria-valuenow',target)
  if (!s.big) s.height = target
}
function drag(s) {
  const g = grip(), opts = {signal:s.abort.signal}
  g.innerHTML=ic('ChevronsUpDown',16)
  g.tabIndex = 0
  g.setAttribute('role','separator')
  g.setAttribute('aria-orientation','horizontal')
  g.setAttribute('aria-label','调整终端高度')
  g.setAttribute('aria-controls','shell')
  g.title='拖动或按上下键调整高度，双击展开面板'
  g.addEventListener('keydown', e=>{
    if(e.key === 'Enter'){ e.preventDefault(); actions.termGrow(); return }
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return
    e.preventDefault()
    if(s.big){s.big=false; refreshHeader(s)}
    const v = e.key==='Home'?0:e.key==='End'?innerHeight:panel().offsetHeight+(e.key==='ArrowUp'?24:-24)
    height(s,v)
  },opts)
  let from
  g.addEventListener('pointerdown',e=>{
    if(e.button!==0)return
    e.preventDefault()
    g.setPointerCapture(e.pointerId)
    from={id:e.pointerId,y:e.clientY,h:panel().offsetHeight}
    g.classList.add('moving')
  },opts)
  g.addEventListener('pointermove',e=>{
    if(from?.id!==e.pointerId)return
    if(s.big){s.big=false; refreshHeader(s)}
    height(s,from.h+from.y-e.clientY)
  },opts)
  g.addEventListener('lostpointercapture',()=>{from=null;g.classList.remove('moving')},opts)
  g.addEventListener('dblclick',()=>actions.termGrow(),opts)
  window.addEventListener('resize',()=>height(s,s.big?innerHeight:s.height),opts)
  s.observer=new ResizeObserver(()=>resize(s))
  s.observer.observe(shell())
}
function encode(bytes) {
  let data=''
  for(let i=0; i<bytes.length; i+=8192) data+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(data)
}
function enqueue(s,bytes) {
  if (!active(s) || !s.id || !bytes.length) return
  if(s.pending+bytes.length>1024*1024){toast('输入过大，请改用文件上传','error');return}
  s.pending+=bytes.length
  s.queue.push(bytes)
  if (!s.writing) void drain(s)
}
// Preserve keystroke order. Batch input arriving during an in-flight request
// instead of making one local and one remote round trip per character.
async function drain(s) {
  s.writing=true
  try {
    while (active(s) && s.queue.length) {
      const parts=s.queue
      s.queue=[]
      const bytes=parts.length===1?parts[0]:new Uint8Array(s.pending)
      if (parts.length>1) {
        let offset=0
        for (const part of parts){bytes.set(part,offset);offset+=part.length}
      }
      for(let offset=0;offset<bytes.length&&active(s);offset+=32768) {
        await s.rpc('ptyWrite',{id:s.id,data:encode(bytes.subarray(offset,offset+32768))})
      }
      s.pending-=bytes.length
    }
  } catch(e) {finish(s,e)}
  finally {s.writing=false}
}
async function pump(s) {
  while (active(s) && s.id) {
    const {data,closed,dropped}=await s.rpc('ptyRead',{id:s.id})
    if(!active(s))return
    if(dropped) s.term.writeln('\r\n\x1b[33m[输出过快，已略过 '+Number(dropped)+' 字节]\x1b[0m')
    if(data) {
      const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      await new Promise(done=>s.term.write(bytes,done))
    }
    if(closed) {finish(s);return}
  }
}
function finish(s,error) {
  if(!active(s))return
  s.ended=true
  s.term.options.disableStdin=true
  if (error && s.id) s.rpc('ptyClose',{id:s.id}).catch(()=>{})
  s.id=''
  s.term.writeln('\r\n\x1b[90m[终端会话已结束]\x1b[0m')
  refreshHeader(s)
  if(error)fail(error)
}
async function paste(s, text) {
  if(!active(s)||!s.id||!text||top())return
  if (encoder.encode(text).length>768*1024) return toast('粘贴内容过长，请使用文件上传','error')
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text))return toast('内容包含终端控制字符，已取消粘贴','error')
  if (/[\r\n]/.test(text)) {
    const count=text.split(/\r\n|\r|\n/).length
    const ok=await decide('粘贴到终端', '剪贴板包含 '+count+' 行，换行可能直接执行命令。请核对内容。\n\n'+text,'粘贴')
    if (!ok) {focus(s);return}
  }
  if (active(s) && visible(s)) { focus(s); s.term.paste(text) }
}
function keyboard(s) {
  const term=s.term
  shell().addEventListener('paste', e=>{
    e.preventDefault();e.stopPropagation()
    paste(s,e.clipboardData?.getData('text/plain')).catch(fail)
  },{capture:true,signal:s.abort.signal})
  term.attachCustomKeyEventHandler(e=>{
    if(!e.ctrlKey || e.altKey || e.metaKey)return true
    const key=e.key.toLowerCase()
    let action
    if (key==='`' || e.code==='Backquote') action=actions.terminal
    if (key==='c'&&(e.shiftKey||term.hasSelection())) action=actions.termCopy
    if (key==='v'&&e.shiftKey) action=actions.termPaste
    if (key==='l') action=actions.termClear
    if (key==='f') action=actions.termFind
    if (['=','+','-','0'].includes(key)) action=()=>zoom(s,key==='0'?0:key==='-'?-1:1)
    if (!action) return true
    e.preventDefault()
    if(e.type==='keydown')Promise.resolve(action()).catch(fail)
    return false
  })
  term.onData(data=>enqueue(s,encoder.encode(data)))
  term.onBinary(data=>enqueue(s,Uint8Array.from(data,c=>c.charCodeAt(0))))
}
const startPath=()=>state.page==='focus'&&actions.focusDir?actions.focusDir():state.cwd||state.root
function setup(plan) {
  const s=current={
    path:plan?.cwd||startPath(), project:!!plan, env:plan?.env, rpc:scoped(), abort:new AbortController(), fit:new FitAddon(),
    search:new SearchAddon(),
    term:new Terminal({theme:palette(),allowTransparency:false,cursorBlink:true,cursorStyle:'bar',
      cursorWidth:2,disableStdin:true,fontSize:fontSize(),lineHeight:1.27,scrollback:6000,allowProposedApi:false,
      fontFamily:'"Cascadia Mono",Consolas,"Microsoft YaHei UI",monospace',linkHandler:null,
      rightClickSelectsWord:true,macOptionIsMeta:true}),
    writing:false,queue:[],pending:0,ended:false,id:'',big:false
  }
  panel().hidden=false
  refreshHeader(s)
  height(s,Math.round(innerHeight*.39))
  s.term.loadAddon(s.fit)
  s.term.open(shell())
  s.term.loadAddon(s.search)
  setupFind(s)
  keyboard(s)
  drag(s)
  resize(s)
  return s
}
async function start(plan,prepared) {
  const s=setup(plan)
  try {
    const {cols,rows}=s.term
    const {id}=prepared || await s.rpc('ptyOpen',{path:s.path,cols,rows,init:plan?.init})
    if(!active(s)){s.rpc('ptyClose',{id}).catch(()=>{});return}
    s.id=id
    s.cols=prepared ? null : cols
    s.rows=prepared ? null : rows
    s.term.options.disableStdin=false
    refreshHeader(s)
    resize(s)
    focus(s)
    await pump(s)
  } catch(e){finish(s,e)}
}
export const hasTerminal=()=>!!current&&!current.ended
export function shutdownTerm() {
  const s=current;current=null
  if(s){
    const id=s.id
    s.ended=true
    s.queue=[]
    s.id=''
    // pagehide also goes through this path. Send the keepalive request
    // before any layout or renderer teardown can abort it.
    if(id)void s.rpc('ptyClose',{id}).catch(()=>{})
    clearTimeout(s.resizing)
    clearTimeout(s.findTimer)
    s.findBar?.remove()
    s.abort.abort()
    s.observer?.disconnect()
    s.term.dispose()
  }
  if(panel()){
    panel().classList.remove('term-searching')
    panel().hidden=true
    shell().replaceChildren()
    grip().classList.remove('moving')
    $('#tty .ttop').replaceChildren()
  }
}
actions.terminal=()=>{
  if(!need())return
  if(!current){void start().catch(fail);return}
  actions.termCloseFind()
  more(false)
  panel().hidden=!panel().hidden
  if(!panel().hidden){resize(current);focus(current)}
}
actions.termGrow=()=>{
  const s=current;if(!s)return
  s.big=!s.big
  height(s,s.big?innerHeight:s.height)
  refreshHeader(s)
  resize(s)
  focus(s)
}
function reviewTerminal(project) {
  if (!need()) return
  const s=current, rpc=scoped(), epoch=state.epoch, root=state.root
  const env=project?selectedEnv():null
  const plan=project?terminalPlan(root,startPath(),env):null
  const path=plan?.cwd||startPath()
  const item=(title,value)=>'<div class="term-review-item"><strong>'+title+'</strong><code>'+esc(value)+'</code></div>'
  const source=env?item(env.kind==='conda'?'Conda 环境':'Python 环境',env.path)+
    '<div class="hint">新 Bash 会话使用所选环境中的 Python，设置 PATH 和 '+(env.kind==='conda'?'CONDA_PREFIX':'VIRTUAL_ENV')+'，不执行激活脚本。</div>':
    '<div class="hint">新 Bash 会话优先使用项目的 .venv，未配置时沿用服务器环境。不加载登录脚本。</div>'
  const details=plan?source+item('调试输出',plan.outputDir)+
    '<details class="term-review"><summary>查看启动脚本</summary><pre>'+esc(plan.script)+'</pre></details>':
    '<div class="hint">使用服务器账户的默认交互 Shell。</div>'
  const text='<div class="stack">'+item('启动目录',path)+details+
    (!s||s.ended?'':'<div class="note warn">切换将关闭当前终端，前台程序可能退出。已提交的后台任务不受影响。</div>')+'</div>'
  const d=modal(plan?'打开项目终端':'切换到普通终端',text,btn('dismiss','','取消')+btn('openPlannedTerm','SquareTerminal','新建会话','dark'))
  const ok=$('[data-act=openPlannedTerm]',d)
  const same=()=>current===s && epoch===state.epoch && state.online && root===state.root &&
    (!project || ((env?.path===selectedEnv()?.path) && (env?.kind===selectedEnv()?.kind)))
  ok.onclick=()=>busy(ok,async()=>{
    if(!same()) throw Error('终端、项目或环境已变更，请重新打开')
    const {cols,rows}=s?.term||{cols:100,rows:20}
    const prepared=await rpc('ptyOpen',{path,cols,rows,init:plan?.init})
    if(!same() || !d.isConnected) {
      await rpc('ptyClose',{id:prepared.id}).catch(()=>{})
      return
    }
    close(d)
    shutdownTerm()
    void start(plan?{...plan,env}:null,prepared).catch(fail)
  }).catch(fail)
}
actions.projectTerminal=()=>reviewTerminal(true)
actions.termProject=()=>reviewTerminal(!current?.project)
actions.termNew=()=>{
  if(current?.project)return reviewTerminal(true)
  if(current&&!current.ended)return
  shutdownTerm()
  actions.terminal()
}
actions.termClear=()=>{const s=current;if(!s)return;s.term.clear();focus(s)}
actions.termEnd=async()=>{
  const s=current
  if(s && await decide('结束终端会话','当前终端中的前台进程可能退出。已通过任务面板启动的后台任务会继续运行。','结束会话',true) && current===s)shutdownTerm()
}
actions.termCopy=async()=>{
  const s=current;if(!s)return
  let text=s.term.getSelection()
  if(!text){
    const b=s.term.buffer.active,lines=[]
    for(let i=0;i<s.term.rows;i++)lines.push(b.getLine(b.viewportY+i)?.translateToString(true)||'')
    text=lines.join('\n').trimEnd()
  }
  if(text)await copy(text)
  focus(s)
}
actions.termPaste=async()=>{
  const s=current;if(!active(s) || !s.id)return
  focus(s)
  let text
  try{text=await navigator.clipboard.readText()}
  catch{toast('请在终端按 Ctrl+V 粘贴');return}
  await paste(s,text)
}
