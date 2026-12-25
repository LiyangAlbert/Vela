import {$,$$,base,bytes,close,esc,fail,join,modal,need,scoped,state as s,toast,up} from './ui.js'
import {enqueue,start,end,enableRetry,skip,setTarget,trackBackground,watchBackground} from './queue.js'
import {active} from './transfer-stats.js'
import {transfers,copyName,descendant,pool} from './task-pool.js'
import {upload} from './transfer.js'
import {downloadBundle} from './downloads.js'
import {ensureFolders} from './upload-tree.js'
import {moveRemote,copyRemote} from './remote-ops.js'

const prompts=pool()
export function conflicting(path){
  return s.transfers.some(item=>active(item)&&[item.path,item.from,...(item.sources||[])].some(p=>p&&(descendant(p,path)||descendant(path,p))))
}
async function conflict(batch,path,existing,replace,opts){
  opts.onPhase('confirm')
  const choice=await prompts.run(()=>{
    opts.signal.throwIfAborted()
    const key=replace?'file':'other'
    if(batch[key])return batch[key]
    return new Promise(resolve=>{
      const d=modal('目标中已有同名项目',`<div class="fm-collision"><strong>${esc(base(path))}</strong>
        <p>${esc(up(path))} · ${existing.link?'链接':existing.dir?'文件夹':bytes(existing.size)}</p>
        ${!replace?'<p>保留两份会为新项目自动命名，原项目保持不变。</p>':''}
        ${batch.length>1?'<label><input type="checkbox"> 对本批次同类冲突应用此选择</label>':''}</div>`,
        `<button class="btn ghost" data-choice="skip">跳过</button>
        ${replace?'<button class="btn" data-choice="replace">替换文件</button>':''}
        <button class="btn dark" data-choice="keep">保留两份</button>`,'small')
      const cancel=()=>close(d)
      let result='skip'
      opts.signal.addEventListener('abort',cancel,{once:true})
      d.onClose=()=>{opts.signal.removeEventListener('abort',cancel);resolve(result)}
      for(const b of $$('[data-choice]',d))b.onclick=()=>{
        result=b.dataset.choice
        if($('input',d)?.checked)batch[key]=result
        close(d)
      }
    })
  })
  opts.signal.throwIfAborted()
  opts.onPhase('prepare')
  return choice
}

// A failed, non-overwriting rename must never silently turn into deletion.
// The default button keeps the original, and the choice is scoped to one paste.
function relocation(batch,details,signal){
  return prompts.run(()=>{
    signal.throwIfAborted()
    const {kind,path,to,dir}=details
    if(batch[kind])return batch[kind]
    return new Promise(resolve=>{
      const known=kind==='cross-device'
      const paths=[['原位置',path],['目标位置',to]].map(([k,p])=>`<div><dt>${k}</dt><dd><bdi dir="ltr">${esc(p)}</bdi></dd></div>`).join('')
      const d=modal(known?'跨文件系统移动':'无法直接移动',
        `<div class="fm-relocate">
        <p>${known?'两个目录位于不同的文件系统，无法直接重命名。':'服务器拒绝了直接移动。原件仍在，目标不存在，可能与挂载位置或目录权限有关。'}</p>
        <dl>${paths}</dl>
        <p>请先停止写入。选择「<strong>校验后移动</strong>」后，即使断开连接，后台任务仍会在校验并保存副本后${dir?'逐项':''}移除原件。只想保留两份，请选择「复制并保留原件」。</p>
        <p class="fm-note">看到「服务器后台」标记后可以断开。其他传输方式请保持连接。</p>
        <p class="fm-note">副本采用私有权限，不保留原有的全部权限和时间。${dir?'包含链接或特殊文件时停止复制。':''}</p>
        ${batch.length>1?'<label><input type="checkbox"> 对本批次同类失败应用此选择</label>':''}</div>`,
        `<button class="btn ghost" data-choice="cancel">取消</button>
        <button class="btn" data-choice="move">校验后移动</button>
        <button class="btn dark" data-choice="copy">复制并保留原件</button>`,'fm-relocation')
      let result='cancel'
      const abort=()=>close(d)
      signal.addEventListener('abort',abort,{once:true})
      d.onClose=()=>{signal.removeEventListener('abort',abort);resolve(result)}
      for(const b of $$('[data-choice]',d))b.onclick=()=>{
        result=b.dataset.choice
        if($('input',d)?.checked)batch[kind]=result
        close(d)
      }
    })
  })
}

async function target(api,item,batch,opts,same=false){
  const path=item.path
  const existing=await api('stat',{path})
  opts.signal.throwIfAborted()
  if(!existing.exists&&!batch.reserved.has(path)){
    batch.reserved.add(path)
    return {path,replace:false}
  }
  const allow=item.kind==='upload'&&existing.exists&&!existing.dir&&!existing.link&&
    (!existing.mode||existing.mode.startsWith('-'))&&!batch.reserved.has(path)
  const answer=same?'keep':await conflict(batch,path,existing,allow,opts)
  if(answer==='skip')return null
  if(answer==='replace'&&allow){
    batch.reserved.add(path)
    return {path,replace:true,expectedMtime:existing.mtime,expectedSize:existing.size}
  }
  const parent=up(path),name=base(path)
  for(let i=1;i<=1000;i++){
    opts.signal.throwIfAborted()
    const p=join(parent,copyName(name,item.folder,i))
    if(batch.reserved.has(p)||(await api('stat',{path:p})).exists||batch.reserved.has(p))continue
    batch.reserved.add(p)
    setTarget(item,p,base(p))
    return {path:p,replace:false}
  }
  throw Error('同名副本过多，请先重命名')
}

// Each remote action captures the originating project and its target paths.
// A failed upload keeps only its own File reference until the queue is cleared.
export function fileTasks({protect,mutated,refresh,treeChanged}){
  function report(items,verb){
    const submitted=items.filter(t=>t.background&&active(t)).length
    const kept=items.filter(t=>t.kept&&t.status==='success').length
    const ok=items.filter(t=>t.status==='success').length-kept
    const failed=items.filter(t=>t.status==='failed')
    const skipped=items.filter(t=>t.status==='skipped').length
    if(items.length===1&&failed.length)return toast(failed[0].error,'error')
    if(submitted||ok||kept||failed.length||skipped)toast([submitted?'已提交服务器后台 '+submitted+' 项，重连后可查看进度':'',ok?'已'+verb+' '+ok+' 项':'',kept?'已复制并保留原件 '+kept+' 项':'',skipped?'跳过 '+skipped+' 项':'',failed.length?failed.length+' 项失败，查看传输队列':''].filter(Boolean).join(' · '),failed.length?'error':'')
  }

  async function uploads(entries,root,epoch){
    if(!s.online||epoch!==s.epoch||!entries.length)return
    const api=scoped(),batch={length:entries.length,reserved:new Set()}
    const items=entries.map(({relative,file,dir})=>{
      const item=enqueue(dir?'mkdir':'upload',base(relative),join(root,relative),file?.size||0)
      item.folder=!!dir
      return item
    })
    await Promise.all(entries.map((entry,i)=>transfers.run(async()=>{
      const item=items[i]
      if(item.status!=='queued')return
      const opts=start(item)
      try{
        const relativeDir=entry.dir?entry.relative:entry.relative.slice(0,Math.max(0,entry.relative.lastIndexOf('/')))
        await ensureFolders(api,root,relativeDir,opts)
        if(!entry.dir){
          const dest=await target(api,item,batch,opts)
          if(!dest){skip(item);return}
          protect(dest.path)
          await upload(api,dest.path,entry.file,{...opts,...dest,beforePublish:protect})
          mutated(dest.path)
        }
        end(item)
      }catch(error){
        end(item,error)
        if(item.status==='failed'||item.status==='cancelled')enableRetry(item,retryEntry(entry,root,epoch))
      }
    })))
    if(s.epoch!==epoch)return
    report(items,'上传')
    if(descendant(s.cwd,root))await refresh()
  }
  const retryEntry=(entry,root,epoch)=>()=>uploads([entry],root,epoch)

  async function paste(clipboard,root){
    if(clipboard.epoch!==s.epoch||!clipboard.entries.length)return
    const api=scoped(),cut=clipboard.cut,entries=[...clipboard.entries]
    const batch={length:entries.length,reserved:new Set()}
    const items=entries.map(f=>{
      const t=enqueue(cut?'move':'copy',f.name,join(root,f.name),f.dir?null:f.size)
      t.from=f.path
      t.folder=!!f.dir
      return t
    })
    await Promise.all(items.map((t,i)=>transfers.run(async()=>{
      if(t.status!=='queued')return
      const f=entries[i],opts=start(t)
      try{
        if(t.path===f.path&&cut){skip(t);return}
        if(f.dir&&descendant(root,f.path))throw Error('不能将文件夹粘贴到自身或子目录')
        if(f.link)throw Error('不支持复制或剪切符号链接')
        protect(f.path)
        const dest=await target(api,t,batch,opts,t.path===f.path)
        if(!dest){skip(t);return}
        protect(dest.path)
        opts.expected={mtime:f.mtime,size:f.size,dir:!!f.dir}
        if(s.backgroundCopy){
          opts.limit=transfers.limit
          opts.onBackground=job=>trackBackground(t,job)
        }
        if(cut){
          opts.onBlocked=details=>relocation(batch,details,opts.signal)
          opts.onFallback=mode=>{
            t.kept=mode==='copy'
            t.verifiedMove=true
            if(t.kept)t.kind='copy'
            setTarget(t,dest.path,base(dest.path))
            protect(f.path)
          }
          opts.beforeRemove=()=>{protect(f.path);protect(dest.path)}
        }
        await (cut?moveRemote:copyRemote)(api,f.path,dest.path,opts)
        if((!cut||t.kept)&&!t.background)treeChanged?.(dest.path)
        if(cut){
          clipboard.entries=clipboard.entries.filter(x=>x!==f)
          if(!t.kept&&!t.background)mutated(f.path,dest.path)
        }
        if(!t.background)end(t)
      }catch(err){
        end(t,err)
        if(err.checkBackground)void watchBackground()
        if(!cut&&!err.noRetry&&t.status==='failed')enableRetry(t,()=>paste({cut:false,entries:[f],epoch:clipboard.epoch},root))
      }
    })))
    if(s.epoch!==clipboard.epoch)return
    report(items,cut?'移动':'复制')
    await refresh()
  }

  async function download(paths,folder=false){
    if(!need()||!paths.length)return
    const archive=folder||paths.length>1
    const path=paths.length>1?up(paths[0]):paths[0]
    const name=(paths.length>1?'Vela-'+(path==='/'?'files':base(path)):base(path))+(archive?'.zip':'')
    const item=enqueue('download',name,path)
    item.folder=archive
    item.sources=paths
    try{
      const opts=start(item)
      await downloadBundle(scoped(),paths,name,{...opts,archive})
      end(item)
      toast((item.browser?'已交给浏览器下载 · ':'已完成下载 · ')+(item.localName||item.name))
    }catch(e){
      end(item,e)
      if(e.name!=='AbortError'){
        enableRetry(item,()=>download(paths,folder))
        fail(e)
      }
    }
  }
  return {uploads,paste,download}
}
