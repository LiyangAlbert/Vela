import {$,$$,copy,esc,fail,ic,scoped,state,up} from './ui.js'
import {fileArt} from './file-art.js'
import {fileName} from './file-name.js'
import {fileTree} from './file-tree-model.js'
import {treeReader} from './tree-reader.js'
import {descendant} from './task-pool.js'
import './file-tree.css'

const tool=(key,icon,title,extra='')=>`<button type="button" class="ft-tool ft-${key==='text'?'mode':key}" data-tree="${key}" title="${title}" aria-label="${title}" ${extra}>${ic(icon,15)}</button>`
const number=n=>n.toLocaleString('zh-CN')
const levels=['1','2','3','all']
const step=34
const preference=(key,value)=>{
  try{
    if(value==null)return localStorage.getItem('vela.files.'+key)
    localStorage.setItem('vela.files.'+key,value)
  }catch{}
}
function guides(r){
  if(!r.depth)return ''
  return '<span class="ft-lines" aria-hidden="true">'+r.guides.map(on=>on?'<i></i>':'<i class="off"></i>').join('')+
    '<i class="ft-elbow'+(r.last?' last':'')+'"></i></span>'
}
function rowHTML(r,i){
  const title=r.message||r.path
  const twist=r.dir?`<button class="ft-twist" data-tree="toggle" tabindex="-1" title="${r.expanded?'折叠':'展开'}文件夹">${r.status==='loading'?'<span class="spinner"></span>':ic(r.expanded?'ChevronDown':'ChevronRight',14)}</button>`:'<span class="ft-twist"></span>'
  return `<div role="treeitem" aria-level="${r.depth+1}" aria-label="${esc(r.f.name)}" ${r.dir?'aria-expanded="'+r.expanded+'"':''} class="ft-row${r.dir?' ft-dir':''}${r.message?' ft-issue':''}" data-path="${esc(r.path)}" id="ft-node-${i}" data-idx="${i}">
    ${guides(r)}${twist}
    <button class="ft-main" tabindex="-1" title="${esc(title)}" data-tree="reveal">
      ${fileArt(r.f,20)}${fileName(r.f.name)}
    </button>
    ${r.message?'<span class="ft-warning" title="'+esc(r.message)+'">'+ic('CircleAlert',14)+'</span>':''}
    ${tool('more','MoreHorizontal','更多操作','tabindex="-1" aria-haspopup="menu" aria-expanded="false"')}
  </div>`
}

// A single sidebar lives for the connected project. Reattaching it preserves
// the expanded nodes, scroll offset and selection across list navigation.
export function fileTreePanel({reveal,store,refreshList}){
  const epoch=state.epoch,project=state.root
  const reader=treeReader(scoped())
  const d=document.createElement('aside'),grip=document.createElement('div')
  const levelsHTML=levels.map(k=>'<button data-depth="'+k+'" title="'+(k==='all'?'展开全部':'展开至第 '+k+' 层')+'">'+(k==='all'?'全部':k+' 层')+'</button>').join('')
  d.className='fm-tree'
  d.id='fm-tree'
  d.style.setProperty('--ft-step',step+'px')
  d.setAttribute('aria-label','文件树')
  d.innerHTML=`<header class="ft-head"><strong>${ic('FolderTree',20)}文件树</strong>
      ${tool('home','LocateFixed','以当前目录为根') }${tool('refresh','RefreshCw','刷新文件树')}${tool('close','PanelLeftClose','收起文件树 · Alt + T')}
    </header>
    <div class="ft-toolbar">
      <div class="ft-depth" role="group" aria-label="展开层级">${levelsHTML}</div>
      ${tool('hidden','EyeOff','显示文件树隐藏项')}${tool('text','FileText','预览将复制的文本')}
    </div>
    <div class="ft-stage">
      <div class="ft-scroll" tabindex="0" role="tree" aria-label="文件树"><div class="ft-rows"></div></div>
      <textarea class="ft-text" aria-label="将复制的文件树文本" spellcheck="false" readonly wrap="off" hidden></textarea>
    </div>
    <div class="ft-notice" role="status" hidden></div>
    <footer><span class="ft-count" aria-live="polite">正在读取…</span>
      <button class="ft-stop btn sm" data-tree="stop" hidden>停止</button>
      <button class="ft-copy btn sm" data-tree="copy" title="复制展开的结构及完整文件名 · Ctrl + C" disabled>${ic('Copy',15)}复制文件树</button>
    </footer>`
  grip.className='ft-grip'
  grip.tabIndex=0
  grip.setAttribute('role','separator')
  grip.setAttribute('aria-label','调整文件树宽度')
  grip.setAttribute('aria-orientation','vertical')
  grip.setAttribute('aria-controls','fm-tree')
  grip.title='拖动调整宽度，双击还原'
  const el=q=>$(q,d),scroll=el('.ft-scroll'),rowsEl=el('.ft-rows'),text=el('textarea.ft-text'),notice=el('.ft-notice')
  let tree,visible,depth='1',asText=false,selected='',rows=[],first=-1,last=-1,frame,disposed=false
  let savedTop=0,restoreFocus=false,previewPath='',listing,width=Number(preference('treeWidth'))||278
  const alive=()=>!disposed&&state.online&&epoch===state.epoch&&state.root===project&&state.page==='files'
  const active=()=>rows.findIndex(r=>r.path===selected)
  const resize=new ResizeObserver(()=>{dismiss();queueWindow();size()})
  resize.observe(scroll)
  function size(next,save=false){
    if(!d.isConnected||!visible)return
    const max=Math.min(490,Math.max(225,Math.floor(d.parentNode.clientWidth*.46)))
    if(next!=null)width=Math.min(max,Math.max(225,Math.round(next)))
    const value=Math.min(width,max)
    d.style.setProperty('--tree-size',value+'px')
    grip.setAttribute('aria-valuenow',value)
    grip.setAttribute('aria-valuemin',225)
    grip.setAttribute('aria-valuemax',max)
    if(save)preference('treeWidth',width)
  }
  let drag
  grip.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault()
    drag={start:e.clientX,prev:d.getBoundingClientRect().width}
    grip.setPointerCapture(e.pointerId)
    grip.classList.add('resizing')
  }
  grip.onpointermove=e=>{if(drag)size(drag.prev+e.clientX-drag.start)}
  grip.onlostpointercapture=()=>{drag=null;grip.classList.remove('resizing');size(null,true)}
  grip.ondblclick=()=>size(278,true)
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return
    e.preventDefault();e.stopPropagation()
    size(d.offsetWidth+(e.key==='ArrowLeft'?-16:16),true)
  }
  // Keep a small overscan region. Large remote folders must not instantiate
  // thousands of SVG symbols and ResizeObservers in the sidebar.
  function draw(){
    if(asText||disposed||!visible)return
    const a=Math.max(0,Math.min(rows.length-Math.ceil(scroll.clientHeight/step),Math.floor(scroll.scrollTop/step))-12)
    const b=Math.min(rows.length,Math.ceil((scroll.scrollTop+scroll.clientHeight)/step)+12)
    if(a===first&&b===last)return
    dismiss()
    first=a;last=b
    rowsEl.style.paddingTop=a*step+'px'
    // Reuse the visible rows when expanding a branch or moving the viewport.
    // Retain focus and avoid recreating SVGs and measured filename elements.
    const needed=new Set(rows.slice(a,b).map(row=>row.path))
    const mounted=new Map()
    for(const item of Array.from(rowsEl.children)){
      if(needed.has(item.dataset.path))mounted.set(item.dataset.path,item)
      else item.remove()
    }
    let cursor=rowsEl.firstElementChild
    for(let i=a;i<b;i++){
      const row=rows[i],old=mounted.get(row.path),prev=old?.treeRow
      let item=old
      if(!prev||prev.prefix!==row.prefix||prev.expanded!==row.expanded||
        prev.status!==row.status||prev.message!==row.message||prev.dir!==row.dir||prev.f.link!==row.f.link){
        if(cursor)cursor.insertAdjacentHTML('beforebegin',rowHTML(row,i))
        else rowsEl.insertAdjacentHTML('beforeend',rowHTML(row,i))
        item=cursor?cursor.previousElementSibling:rowsEl.lastElementChild
        old?.remove()
      }else{
        if(item!==cursor)rowsEl.insertBefore(item,cursor)
        if(Number(item.dataset.idx)!==i){item.id='ft-node-'+i;item.dataset.idx=i}
      }
      item.treeRow=row
      cursor=item.nextElementSibling
    }
    marker();highlight()
  }
  function queueWindow(){
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(draw)
  }
  function marker(){
    for(const item of $$('.ft-row',rowsEl)){
      if(item.dataset.path===(previewPath||state.cwd))item.setAttribute('aria-current','location')
      else item.removeAttribute('aria-current')
    }
  }
  function highlight(){
    const previous=el('.ft-current')
    if(previous){
      previous.classList.remove('ft-current')
      for(const tool of $$('.ft-tool',previous))tool.tabIndex=-1
    }
    const item=el('#ft-node-'+active())
    if(item){
      item.classList.add('ft-current')
      scroll.setAttribute('aria-activedescendant',item.id)
      for(const tool of $$('.ft-tool',item))tool.tabIndex=0
    }else scroll.removeAttribute('aria-activedescendant')
  }
  function select(i){
    if(!rows[i])return
    selected=rows[i].path
    const edge=parseFloat(getComputedStyle(scroll).paddingTop)
    if(i*step<scroll.scrollTop)scroll.scrollTop=i*step
    else if((i+1)*step+edge>scroll.scrollTop+scroll.clientHeight)
      scroll.scrollTop=(i+1)*step+2*edge-scroll.clientHeight
    draw();highlight()
    scroll.focus({preventScroll:true})
  }
  function paint(){
    if(!tree||!visible||!d.isConnected||!alive())return
    rows=tree.rows()
    const s=tree.stats(),root=rows[0]
    if(active()<0)selected=tree.path
    const busy=tree.busy
    el('.ft-stop').hidden=!busy
    scroll.setAttribute('aria-busy',String(busy))
    el('.ft-copy').disabled=busy||root.status!=='ready'
    el('.ft-copy').hidden=busy
    for(const b of $$('[data-depth]',d))b.setAttribute('aria-pressed',String(b.dataset.depth===depth))
    const eye=el('.ft-hidden')
    if(eye.getAttribute('aria-pressed')!==String(tree.hidden))eye.innerHTML=ic(tree.hidden?'Eye':'EyeOff',15)
    eye.setAttribute('aria-pressed',String(tree.hidden))
    eye.title=tree.hidden?'在文件树中隐藏点文件':'在文件树中显示隐藏项'
    eye.setAttribute('aria-label',eye.title)
    const mode=el('[data-tree=text]')
    if(mode.getAttribute('aria-pressed')!==String(asText))mode.innerHTML=ic(asText?'FolderTree':'FileText',15)
    mode.setAttribute('aria-pressed',String(asText))
    mode.title=asText?'返回文件树':'预览将复制的文本'
    mode.setAttribute('aria-label',mode.title)
    scroll.hidden=asText;text.hidden=!asText
    const counts=[number(s.dirs)+' 个文件夹',number(s.files)+' 个文件']
    if(s.links)counts.push(number(s.links)+' 个链接')
    if(s.hidden)counts.push('已隐藏 '+number(s.hidden)+' 项')
    el('.ft-count').title=counts.join(' · ')
    el('.ft-count').innerHTML=(busy?'读取中 · ':'')+number(s.total)+' 项'+(s.hidden&&!busy?'<span> · 隐藏 '+number(s.hidden)+'</span>':'')
    const issue=rows.find(r=>r.message)
    notice.hidden=!issue
    notice.textContent=issue?issue.f.name+' · '+issue.message+(s.errors+s.truncated>1?'（共 '+(s.errors+s.truncated)+' 处）':''):''
    notice.title=notice.textContent
    if(asText)text.value=tree.text()
    else{
      first=last=-1
      rowsEl.style.height=rows.length*step+'px'
      draw()
    }
  }
  function start(path,data){
    tree?.cancel()
    depth='1';selected=path;asText=false
    savedTop=scroll.scrollTop=text.scrollTop=0
    tree=fileTree({path,listing:data,hidden:state.visHidden,guard:alive,change:paint,
      api:(_,args)=>reader.list(args.path,{guarded:true}),
      batch:reader.fast?reader.batch:undefined})
    paint()
    if(!data)tree.expand(1).catch(fail)
  }
  function show(on){
    dismiss()
    visible=on
    d.hidden=grip.hidden=!on
    const button=$('.fm-tools [data-act=vfTree]')
    button?.setAttribute('aria-pressed',String(on))
    button?.setAttribute('aria-controls',d.id)
    button?.setAttribute('aria-expanded',String(on))
    if(on){size();paint()}
    else tree?.cancel()
  }
  function toggle(path){
    if(!alive())return
    const on=!!path||!visible
    preference('showTree',on?'1':'0')
    if(!on){
      savedTop=scroll.scrollTop
      show(false)
      $('#vf-list')?.focus({preventScroll:true})
      return
    }
    show(true)
    if(path||!tree||!descendant(state.cwd,tree.path)){
      const next=path||state.cwd
      if(path||listing?.path===next)start(next,listing?.path===next?listing:null)
    }else{
      scroll.scrollTop=savedTop
      draw()
    }
    if(!asText)scroll.focus({preventScroll:true})
  }
  function update(data,navigating=false){
    if(!alive())return
    listing=data
    if(navigating)previewPath=''
    const path=data.path
    if(!tree||!descendant(path,tree.path)){
      if(visible&&(!tree||navigating))start(path,data)
      else if(!visible&&navigating){tree?.cancel();tree=null}
      return
    }
    if(navigating&&path!==tree.path)depth=''
    if(!tree.sync(path,data,navigating&&visible)){
      if(navigating&&visible)start(path,data)
      return
    }
    if(!navigating||!visible)return
    marker()
    const original=tree
    tree.ensure(path).then(ok=>{
      if(!alive()||tree!==original||state.cwd!==path||!visible||!ok)return
      selected=path
      highlight()
      const i=active()
      if(!asText&&i>=0){
        if(i*step<scroll.scrollTop||i*step+step+6>scroll.scrollTop+scroll.clientHeight){
          scroll.scrollTop=Math.max(0,i*step-scroll.clientHeight*.4)
          draw()
        }
      }
    }).catch(fail)
  }
  function mount(){
    const wrap=$('.fm-browser')
    wrap.prepend(d,grip)
    if(visible==null)visible=preference('showTree')==='1'||(preference('showTree')!=='0'&&wrap.clientWidth>=1000)
    show(visible)
    if(visible){
      scroll.scrollTop=savedTop
      draw()
      if(restoreFocus)scroll.focus({preventScroll:true})
    }
  }
  function beforeRender(){
    dismiss()
    if(visible)savedTop=scroll.scrollTop
    restoreFocus=d.contains(document.activeElement)
    listing=null
  }
  function destroy(){
    dismiss()
    disposed=true
    tree?.cancel()
    reader.forget()
    resize.disconnect()
    cancelAnimationFrame(frame)
    d.remove();grip.remove()
  }
  function changed(path){
    if(!alive()||!path)return
    reader.forget(path)
    const parent=up(path)
    reader.forgetOne(parent)
    // The active folder receives a full fresh listing after the mutation.
    // For an inactive folder, discard just that branch, never unrelated ones.
    if(!tree)return
    if(descendant(tree.path,path)){
      tree.cancel();tree=null
      if(visible&&listing?.path!==path&&listing)start(listing.path,listing)
    }else if(parent!==state.cwd)tree.invalidate(parent)
  }
  function toggleRow(row){
    if(!row?.dir)return
    depth=''
    return tree.toggle(row.path)
  }
  async function execute(action,row){
    if(!alive())return
    if(action==='close')return toggle()
    if(action==='home')return toggle(state.cwd)
    if(!tree){if(action==='refresh')return refreshList();return}
    if(action==='toggle')return toggleRow(row)
    if(action==='path'&&row)return copy(row.path)
    if(action==='stop'){depth='';return tree.cancel()}
    if(action==='copy'&&!el('.ft-copy').disabled)return copy(tree.text())
    if(action==='branch'&&row&&!tree.busy)return copy(tree.text(row.path))
    if(action==='clip'&&row){store(row);$('#vf-list')?.focus({preventScroll:true});return}
    if(action==='reveal'&&row){
      const target=row.dir?row.path:up(row.path)
      if(target===state.cwd&&row.dir)await tree.ensure(row.path)
      return reveal(row)
    }
    if(action==='text'){asText=!asText;paint();return}
    if(action==='hidden'){
      tree.setHidden(!tree.hidden)
      if(depth&&depth!=='1')return tree.expand(depth==='all'?Infinity:Number(depth))
      return
    }
    if(action==='refresh'||levels.includes(action)){
      depth=action==='refresh'?(depth||'1'):action
      scroll.scrollTop=text.scrollTop=0
      const n=depth==='all'?Infinity:Number(depth)
      if(action!=='refresh')return tree.expand(n)
      reader.forget()
      const sameRoot=tree.path===state.cwd
      const scan=tree.refresh(n)
      if(sameRoot)await refreshList({reuse:true,guarded:true})
      return scan
    }
  }
  // A single on-demand menu keeps the name column stable, even in deep trees.
  let closeMenu
  function dismiss(){closeMenu?.()}
  function openMenu(i,point){
    const row=rows[i]
    if(!row||!alive()||!tree)return
    const again=closeMenu&&row.path===selected&&!point
    dismiss()
    select(i)
    if(again)return
    const trigger=el('#ft-node-'+i+' .ft-more')
    if(!trigger)return
    const menu=document.createElement('div'),events=new AbortController()
    const {signal}=events
    menu.className='fm-pop vf-menu ft-menu'
    menu.id='ft-menu'
    menu.setAttribute('role','menu')
    menu.setAttribute('aria-label',row.f.name)
    const option=(action,icon,label,key='')=>`<button role="menuitem" class="btn ghost ft-${action}" data-tree="${action}" tabindex="-1">${ic(icon,16)}${label}${key?'<kbd>'+key+'</kbd>':''}</button>`
    const canCopy=row.depth&&!row.f.link&&(!row.f.mode||row.dir||row.f.mode.startsWith('-'))
    menu.innerHTML=option('reveal',row.dir?'ArrowUpRight':'LocateFixed',row.dir?'进入此目录':'在文件列表中定位','Enter')+'<hr>'+
      (canCopy?option('clip','Copy',row.dir?'复制文件夹':'复制文件'):'')+
      option('path','Link2','复制绝对路径','Ctrl ⇧ C')+
      (row.dir&&row.depth&&row.expanded&&!tree.busy?option('branch','FolderTree','复制此分支的文件树'):'')
    trigger.setAttribute('aria-expanded','true')
    trigger.setAttribute('aria-controls',menu.id)
    document.body.append(menu)
    const rect=trigger.getBoundingClientRect(),top=point?.clientY??rect.bottom+4
    const x=point?.clientX??rect.right-menu.offsetWidth
    const y=top+menu.offsetHeight<=innerHeight-8?top:(point?.clientY??rect.top-4)-menu.offsetHeight
    menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px'
    menu.style.top=Math.max(8,y)+'px'
    closeMenu=()=>{
      closeMenu=null
      events.abort()
      trigger.setAttribute('aria-expanded','false')
      trigger.removeAttribute('aria-controls')
      if(menu.contains(document.activeElement))scroll.focus({preventScroll:true})
      menu.remove()
    }
    const outside=e=>{if(!menu.contains(e.target)&&!trigger.contains(e.target))dismiss()}
    document.addEventListener('pointerdown',outside,{capture:true,signal})
    document.addEventListener('focusin',outside,{signal})
    window.addEventListener('resize',dismiss,{signal})
    const offset=scroll.scrollTop
    scroll.addEventListener('scroll',()=>{if(scroll.scrollTop!==offset)dismiss()},{signal,passive:true})
    const items=$$('button',menu)
    menu.onclick=e=>{
      const action=e.target.closest('button')?.dataset.tree
      if(!action)return
      dismiss()
      execute(action,row).catch(fail)
    }
    menu.onkeydown=e=>{
      e.stopPropagation()
      const key=e.key
      if(key==='Tab'){dismiss();return}
      if(key==='Escape'){e.preventDefault();dismiss();return}
      if((e.ctrlKey||e.metaKey)&&key.toLowerCase()==='c'){
        e.preventDefault()
        dismiss()
        execute(e.shiftKey?'path':'copy',row).catch(fail)
        return
      }
      const n=items.length,index=items.indexOf(document.activeElement)
      const next={ArrowDown:(index+1)%n,ArrowUp:(index+n-1)%n,Home:0,End:n-1}[key]
      if(Number.isInteger(next)){e.preventDefault();items[next].focus()}
    }
    items[0].focus({preventScroll:true})
  }
  scroll.addEventListener('scroll',queueWindow,{passive:true})
  // Begin only an intentional directory read on press. The click joins the
  // guarded request and remains the sole owner of navigation and selection.
  scroll.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='mouse'||e.button!==0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||!alive())return
    const row=e.target.closest('.ft-main')?.closest('.ft-row')?.treeRow
    if(row?.dir&&row.path!==state.cwd)reader.list(row.path,{guarded:true}).catch(()=>{})
  })
  scroll.addEventListener('contextmenu',e=>{
    const item=e.target.closest('.ft-row')
    if(item||e.target===scroll&&e.button===0){
      e.preventDefault()
      openMenu(item?Number(item.dataset.idx):active(),e.button===2?e:null)
    }
  })
  d.addEventListener('click',e=>{
    const button=e.target.closest('[data-tree],[data-depth]')
    if(!button||button.disabled)return
    const item=button.closest('.ft-row')
    if(button.dataset.tree==='more')return openMenu(Number(item.dataset.idx))
    if(item)select(Number(item.dataset.idx))
    execute(button.dataset.tree||button.dataset.depth,rows[active()]).catch(fail)
  })
  d.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented||$('.veil'))return
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='r'){
      e.preventDefault();e.stopPropagation()
      if(!e.repeat)refreshList().catch(fail)
      return
    }
    const key=e.key,i=active(),row=rows[i]
    if((key==='ContextMenu'||key==='F10'&&e.shiftKey)&&scroll.contains(e.target)){
      e.preventDefault()
      if(!e.repeat)openMenu(i)
      return
    }
    if(key==='Escape'||e.altKey&&key.toLowerCase()==='t'){
      e.preventDefault();e.stopPropagation()
      if(!e.repeat)toggle()
      return
    }
    if((e.ctrlKey||e.metaKey)&&key.toLowerCase()==='c'){
      if(e.target===text&&text.selectionStart!==text.selectionEnd&&!e.shiftKey)return
      e.preventDefault()
      if(!e.repeat)execute(e.shiftKey?'path':'copy',row).catch(fail)
      return
    }
    if(e.target!==scroll||!row||e.ctrlKey||e.metaKey||e.altKey)return
    if(['ArrowDown','ArrowUp','Home','End'].includes(key))select(({ArrowDown:i+1,ArrowUp:i-1,Home:0,End:rows.length-1})[key])
    else if(key==='ArrowLeft'&&(!row.dir||!row.expanded))select(rows.findIndex(r=>r.path===up(row.path)))
    else if(key==='ArrowRight'&&row.expanded){if(row.childCount)select(i+1)}
    else if(['ArrowLeft','ArrowRight','Enter',' '].includes(key)){
      if(!e.repeat)execute(key==='Enter'?'reveal':'toggle',row).catch(fail)
    }else return
    e.preventDefault()
  })
  return {project,epoch,mount,beforeRender,update,toggle,destroy,changed,
    read:(path,opts)=>reader.list(path,opts),
    displayKey:reader.displayKey,
    navigating(path){dismiss();listing=null;previewPath=path;marker()},
    // Share verified, read-only batches with the optional composition scan.
    get batch(){return reader.fast?reader.batch:undefined},
    mark(path){if(previewPath!==path){previewPath=path;marker()}},
    failed(message){
      if(visible&&!tree)el('.ft-count').textContent=message
    }}
}
