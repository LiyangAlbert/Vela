import { $, $$, actions, act, base, btn, busy, close, copy, decide, esc, fail, ic, input, join, modal, need, promptVal, save, state as s, toast, validName } from './ui.js'

export function absoluteDirectory(path) {
  const normalized = (path||'').replace(/\/{2,}/g,'/').replace(/\/$/,'') || (path==='/'?'/':'')
  if(!normalized.startsWith('/')||normalized.split('/').some(x=>x==='.'||x==='..')||/[\x00-\x1f\x7f]/.test(normalized))
    throw Error('请提供绝对目录路径，例如 /home/me/Research')
  return normalized
}
function entries(p=s.p){
  if(!p?.root)return []
  const list=Array.isArray(p.projects)?p.projects.filter(x=>x?.path):[]
  const active=list.find(x=>x.path===p.root)
  return [{...active,path:p.root,rules:p.rules||''},...list.filter(x=>x.path!==p.root)]
}
// Keep per-project choices scoped to this authenticated host, account and port.
export function activateDirectory(profile,path,previous) {
  const same=previous&&['host','user','port','pin'].every(k=>profile[k]===previous[k])
  const list=same?entries(previous):[]
  const entry=list.find(x=>x.path===path)||{path}
  return {...profile,root:path,rules:entry.rules||'',projects:[entry,...list.filter(x=>x.path!==path)]}
}
export function projectList(){
  const [current,...rest]=entries()
  return current?[current,...rest.sort((x,y)=>Number(!!y.pinned)-Number(!!x.pinned))]:[]
}
export const selectedEnv=()=>s.online&&s.p?.root===s.root?s.p?.projects?.find(x=>x.path===s.root)?.env||null:null
export const envLabel=()=>{
  const env=selectedEnv()
  return env?(env.kind==='conda'?'Conda':'venv')+' · '+(env.name||base(env.path)):s.stats?.project?'项目 .venv':s.stats?.python||'自动选择 Python'
}
async function persist(list){
  const p=s.p,last=p.projects
  p.projects=list
  try{await save()}catch(e){p.projects=last;throw e}
  if(s.p===p)actions.projectChange?.()
}
export async function chooseEnv(env) {
  if(!s.online||s.p?.root!==s.root)throw Error('当前项目已切换')
  if(env&&(!['conda','venv'].includes(env.kind)||absoluteDirectory(env.path)!==env.path))throw Error('环境类型或路径无效')
  const list=entries()
  list[0].env=env?{kind:env.kind,path:env.path,name:String(env.name||base(env.path)),python:String(env.python||'')}:null
  const p=s.p
  await persist(list)
  if(s.p===p&&!$('#tty')?.hidden)toast('环境将在新任务和新开的项目终端中生效')
}
actions.projects=()=>{
  if(!need())return
  const {epoch,root}=s
  const d=modal('项目目录',`<div class="prj-intro"><span>${ic('Server',15)} ${esc(s.p.name)}</span><span>各项目单独保存环境和模型规范</span></div>
  <label class="prj-filter">${ic('Search',16)}<input id="prj-query" type="search" aria-label="筛选项目" placeholder="按名称或路径筛选" autocomplete="off"></label>
  <div class="prj-list"></div>
  <div class="prj-foot">切换项目会关闭当前终端，已提交的后台任务继续运行。</div>`,
  btn('prjAdd','FolderOpen','打开目录','ghost')+'<div class="spacer"></div>'+btn('prjCreate','FolderPlus','新建项目','dark'),'prj-dialog')
  const search=$('#prj-query',d),box=$('.prj-list',d)
  const valid=()=>d.isConnected&&epoch===s.epoch&&root===s.root
  function draw(){
    const q=search.value.toLowerCase().trim()
    const list=projectList().filter(item=>[item.name,item.path].join(' ').toLowerCase().includes(q))
    box.innerHTML=list.map((x,i)=>{
      const current=x.path===root
      const cmd=(op,icon,title)=>btn('prj-'+op,icon,'','ghost sm',title,i)
      return `<div class="prj-entry${current?' current':''}"><button class="prj-open" data-act="prj-open" data-val="${i}" title="${current?'浏览项目目录':'切换项目'} · ${esc(x.path)}">
      ${ic(x.pinned?'Pin':'FolderOpen',20)}<span><b>${esc(x.name||base(x.path))}</b><small>${esc(x.path)}</small></span>
      ${current?'<em>当前</em>':''}</button>
      <span class="prj-env" title="${esc(x.env?.path||'项目 .venv 优先，否则使用服务器默认 Python')}">${esc(x.env?.name||'自动')}</span>
      <div class="row">${cmd('copy','Copy','复制路径')}${cmd('pin',x.pinned?'PinOff':'Pin',x.pinned?'取消置顶':'置顶')}${cmd('rename','Pencil','修改显示名称')}${current?'':cmd('forget','X','移除本机记录')}</div></div>`
    }).join('')||'<p class="hint">没有匹配的项目</p>'
    $$('[data-act]',box).forEach(el=>el.onclick=e=>{
      e.stopPropagation()
      const item=list[Number(el.dataset.val)]
      busy(el,async()=>{
        if(!valid())return
        const action=el.dataset.act.slice(4)
        if(action==='copy')return copy(item.path)
        if(action==='open'){
          if(item.path===root){close(d);return act('browse',root)}
          return actions.setRoot(el,item.path,{from:d})
        }
        const projects=entries(),idx=projects.findIndex(x=>x.path===item.path),entry={...projects[idx]}
        if(action==='rename'){
          const name=await promptVal('修改显示名称','只修改本机的显示名称，服务器路径保持不变',item.name||base(item.path),'保存')
          if(!name||!valid())return
          if(name.length>60)throw Error('项目显示名称限 60 个字符')
          entry.name=name
        }
        if(action==='pin')entry.pinned=!entry.pinned
        projects[idx]=entry
        if(action==='forget'){
          if(idx===0||!await decide('移除项目记录？','从本机移除 '+item.path+' 的环境选择和项目约定。服务器文件会保留。','移除',true)||!valid())return
          projects.splice(idx,1)
        }
        await persist(projects)
        if(valid())draw()
      }).catch(fail)
    })
  }
  search.oninput=draw
  draw()
  function openForm(create){
    const path=s.cwd||s.root
    const form=modal(create?'新建项目':'打开项目目录','<div class="stack">'+
      input('prj-parent',create?'父目录':'服务器绝对路径',path)+
      (create?input('prj-name','新目录名称','','例如 MVML'):'')+
      '<p class="hint">'+(create?'仅在现有父目录下新建一个空文件夹。':'打开已有非链接目录。你也可以在文件与代码中选择「设为项目」。')+'</p></div>',
      btn('dismiss','','取消')+btn('prj-confirm',create?'FolderPlus':'FolderOpen',create?'创建并切换':'打开项目','dark'),'small')
    const submit=$('[data-act=prj-confirm]',form)
    submit.onclick=()=>busy(submit,async()=>{
      if(!valid())return
      let dest=absoluteDirectory($('#prj-parent',form).value.trim())
      if(create){
        const name=$('#prj-name',form).value.trim()
        if(!validName(name)||name==='.vela')throw Error('请填写一个有效的项目目录名称')
        dest=join(dest,name)
      }
      await actions.setRoot(submit,dest,{create,from:d,form})
    }).catch(fail)
    const field=$(create?'#prj-name':'#prj-parent',form)
    field.select();field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
  }
  $('[data-act=prjAdd]',d).onclick=()=>openForm(false)
  $('[data-act=prjCreate]',d).onclick=()=>openForm(true)
  search.focus()
}
actions.prjSwitch=(_,path)=>actions.setRoot(null,path)
