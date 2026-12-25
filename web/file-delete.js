import {$,btn,bytes,close,esc,ic,join,modal,scoped,state,toast,top} from './ui.js'
import {fileArt} from './file-art.js'
import {planDelete} from './delete-plan.js'
import './file-delete.css'

const number=n=>n.toLocaleString('zh-CN')
function detail(stats){
  return [[stats.dirs,'个文件夹'],[stats.files,'个文件'],[stats.links,'个链接']]
    .filter(([n])=>n).map(([n,k])=>number(n)+' '+k).join(' · ')
}
const problem=e=>{
  const msg=e.message||'服务器未返回详情'
  if(/permission denied|SSH_FX_PERMISSION_DENIED/i.test(msg))return '权限不足，请检查目录的读取权限和上级目录的写入权限。'
  if(/SSH_FX_FAILURE/.test(msg))return '服务器拒绝操作，可能有新文件写入、权限不足或挂载点受保护。请刷新后核对目录。'
  return msg
}

export async function deleteSelection({files,dir,canChange,removed,refresh}){
  if(!files.length||$('.fm-delete'))return
  const api=scoped(),epoch=state.epoch,project=state.root
  const paths=files.map(f=>join(dir,f.name))
  for(const p of paths)canChange(p)
  const many=files.length>1,hasDir=files.some(f=>f.dir&&!f.link)
  const title=many?'删除这 '+number(files.length)+' 项？':hasDir?'删除文件夹及其内容？':files[0].link?'删除此链接？':'删除此文件？'
  const lines=files.slice(0,5).map(f=>`<div>${fileArt(f,many?23:39)}<bdi>${esc(f.name)}</bdi></div>`).join('')
  const d=modal(title,
    `<div class="fd-where">${ic('FolderOpen',15)}<bdi dir="ltr">${esc(dir)}</bdi></div>
    <div class="fd-selected${many?' fd-many':''}">${lines}${files.length>5?'<small>另有 '+number(files.length-5)+' 项</small>':''}</div>
    <div class="fd-summary" role="status"><span class="spinner"></span>正在清点${hasDir?'文件夹内容':'所选项目'}…</div>
    <div class="fd-note"></div>
    <div class="fd-progress" hidden><progress max="1" value="0"></progress><span></span></div>
    <div class="fd-error" role="alert" hidden></div>`,
    btn('dismiss','','取消')+'<button type="button" class="btn fd-stop" hidden>停止后续删除</button>'+
    '<button type="button" class="btn danger" data-act="yes" disabled>'+ic('Trash2',15)+'永久删除</button>','fm-delete')
  const el=s=>$(s,d),cancel=el('footer [data-act=dismiss]'),yes=el('[data-act=yes]'),x=el('.dhead button')
  const summary=el('.fd-summary'),note=el('.fd-note'),error=el('.fd-error'),progress=el('.fd-progress'),stop=el('.fd-stop')
  let plan,stopping=false,done=0
  d.initialFocus=()=>cancel
  d.onClose=()=>{void plan?.cancel()}
  const same=()=>state.online&&state.page==='files'&&state.epoch===epoch&&state.cwd===dir&&state.root===project
  function guard(){
    if(!d.isConnected||!same())throw Error('连接或项目已变更，操作已停止。')
    if(stopping)throw Error('已停止后续删除。')
  }
  function notify(msg){
    if(msg.phase==='scan'){
      summary.textContent='正在清点 · 已发现 '+number(msg.scanned)+' 项'
      return
    }
    if(msg.phase==='checking')return
    if(msg.phase==='progress'&&done===0)note.textContent='正在删除，请保持连接。停止操作不会恢复已删除的内容。'
    if(Number.isSafeInteger(msg.done))done=msg.done
    el('progress').value=done
    el('.fd-progress span').textContent='已删除 '+number(done)+' / '+number(plan.summary.total)+' 项'+(msg.current?' · '+msg.current:'')
  }
  function failed(err,started){
    if(!d.isConnected)return
    d.busy=false
    x.disabled=false
    stop.hidden=yes.hidden=true
    cancel.hidden=false
    cancel.textContent='关闭'
    if(!started)summary.textContent='清点未完成，未开始删除。'
    note.textContent=''
    error.textContent=problem(err)+(started?' 已确认删除 '+number(done)+' 项，请核对剩余内容。':'')
    error.hidden=false
    error.scrollIntoView({block:'nearest'})
    cancel.focus({preventScroll:true})
  }
  try{
    plan=await planDelete({api,dir,project,files,guard,notify})
    guard()
    const stats=plan.summary
    summary.innerHTML=`<strong>${detail(stats)}</strong><span>${bytes(stats.bytes)}</span>`
    const notes=[]
    if(stats.hidden)notes.push('包含 '+number(stats.hidden)+' 个隐藏项。')
    if(stats.links)notes.push('仅删除链接本身，保留链接目标。')
    if(hasDir&&plan.mode==='sftp'&&state.session!=='preview')notes.push('使用 SFTP 删除，请确认目录下没有其他挂载点。')
    notes.push('删除后无法在 Vela 中恢复。')
    note.textContent=notes.join('')
    yes.disabled=false
  }catch(e){await plan?.cancel();failed(e,false);return}
  stop.onclick=()=>{stopping=true;stop.textContent='正在停止…';stop.disabled=true}
  yes.onclick=async()=>{
    if(d.busy||yes.disabled||top()!==d)return
    d.busy=true
    yes.disabled=x.disabled=true
    yes.hidden=cancel.hidden=true
    stop.hidden=false
    stop.focus({preventScroll:true})
    note.textContent='正在复核所选项目，请保持连接。停止操作不会恢复已删除的内容。'
    progress.hidden=false
    el('progress').max=plan.summary.total
    const warn=e=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    try{
      guard()
      for(const path of paths)canChange(path)
      const total=await plan.execute()
      if(same()){
        removed(paths)
        await refresh()
        toast('已删除 '+number(total)+' 项')
      }
      if(d.isConnected)close(d)
    }catch(e){
      await plan.cancel()
      if(same()){
        try{await refresh(true)}catch{}
      }
      failed(e,true)
    }finally{
      window.removeEventListener('beforeunload',warn)
    }
  }
}
