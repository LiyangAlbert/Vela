import {fileName} from './file-name.js'
import {$,bytes,close,copy,esc,fail,ic,join,modal,scoped,state,time,top,validName} from './ui.js'
import {safe} from './capsule.js'
import {imageName,readImage} from './transfer.js'
import {fileArt,fileFamily,fileKind} from './file-art.js'
import './file-peek.css'

const sample=64*1024
const textFile=/\.(?:txt|log|out|err|md|markdown|rst|tex|py|pyi|jl|r|m|rs|go|c|h|hpp|cpp|cs|cu|java|js|mjs|cjs|ts|tsx|jsx|vue|sh|bash|zsh|slurm|sbatch|sql|cfg|ini|conf|properties|yml|yaml|json|jsonl|toml|csv|tsv|css|xml|html?|diff|patch)$|^(?:makefile|dockerfile|readme|license|\.gitignore)$/i
const sensitive=p=>!safe(p.replace('/.vela/jobs/','/jobs/'))||/(?:^|\/)(?:private|passwords?|tokens?|auth|passwd|shadow)(?:[.\/]|$)/i.test(p)
const regular=f=>!f.link&&!f.dir&&(!f.mode||f.mode.startsWith('-'))
const fmt=f=>[fileKind(f),regular(f)?bytes(f.size):'',f.mtime?time(f.mtime*1000):''].filter(Boolean).join('  ·  ')

// Read just one range, even for very large live logs. UTF-8 may be split at
// either end. Never replace invalid bytes in the middle of a text sample.
async function excerpt(rpc,path,tail){
  let offset=0
  if(tail){
    const f=await rpc('stat',{path})
    if(!f.exists||!regular(f)||!Number.isSafeInteger(f.size))throw Error('文件已变化，请刷新目录')
    offset=Math.max(0,f.size-sample)
  }
  const data=await rpc('read',{path,offset,length:sample,noFollow:true})
  const raw=atob(data.data||'')
  if(!Number.isSafeInteger(data.size)||data.size<offset||raw.length!==Math.min(data.size-offset,sample))
    throw Error('文件已变化，请刷新预览')
  const truncated=offset+raw.length<data.size
  let start=0
  if(offset)while(start<3&&(raw.charCodeAt(start)&192)===128)start++
  let text
  try{
    const chunk=Uint8Array.from(raw.slice(start),c=>c.charCodeAt(0))
    if(chunk.includes(0))throw Error()
    text=new TextDecoder('utf-8',{fatal:true}).decode(chunk,{stream:truncated})
  }catch{throw Error('仅支持预览 UTF-8 文本')}
  if(/-----BEGIN [A-Z0-9 -]*PRIVATE KEY-----/.test(text))throw Error('已隐藏可能包含私钥的内容')
  return {text,size:data.size,mtime:data.mtime,truncated,offset}
}

// Keep the first record as data. Quoted newlines, escaped quotes and a final
// incomplete record at the byte boundary must not shift the other cells.
function records(text,sep,truncated){
  const rows=[]
  let row=[],field='',quoted=false,cropped=false
  function cell(){
    if(row.length<24)row.push(field)
    else cropped=true
    field=''
  }
  function end(){cell();rows.push(row);row=[]}
  for(let i=0;i<text.length;i++){
    if(rows.length===80)return {rows,cropped:true}
    const c=text[i]
    if(quoted){
      if(c!=='"')field+=c
      else if(text[i+1]==='"'){field+='"';i++}
      else quoted=false
    }else if(c==='"'&&!field)quoted=true
    else if(c===sep)cell()
    else if(c==='\n'||c==='\r'){end();if(c==='\r'&&text[i+1]==='\n')i++}
    else field+=c
  }
  if(!truncated&&!quoted&&(row.length||field))end()
  return {rows,cropped:cropped||truncated||quoted}
}

function tableHTML({rows}){
  const width=Math.max(...rows.map(row=>row.length))
  return '<table aria-label="表格预览"><tbody>'+rows.map((row,i)=>
    '<tr><th scope="row">'+(i+1)+'</th>'+Array.from({length:width},(_,j)=>{
      const value=esc(row[j]??'')
      return '<td><span title="'+value+'">'+value+'</span></td>'
    }).join('')+'</tr>').join('')+'</tbody></table>'
}

function folderHTML({entries=[],truncated}){
  const items=entries.filter(f=>typeof f.name==='string'&&validName(f.name)&&
    !/[\x7f\uFFFD]/.test(f.name)&&(state.visHidden||!f.name.startsWith('.')))
  const count=items.length
  const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
  const list=items.sort((a,b)=>Number(b.dir)-Number(a.dir)||collator.compare(a.name,b.name)).slice(0,80)
  const html=list.map(f=>'<li>'+fileArt(f,23)+fileName(f.name)+'<small>'+esc(regular(f)?bytes(f.size):fileKind(f))+'</small></li>').join('')
  return {html,summary:'当前层级 · '+count+' 项'+(truncated?' · 列表已截断':'')+(count>80?' · 显示前 80 项':'')}
}

const tool=(id,symbol,title)=>'<button type="button" class="fp-'+id+' btn sm icon ghost" aria-label="'+title+'" title="'+title+'">'+ic(symbol,16)+'</button>'
export function peekFiles({files,index,dir,open,download,isCurrent=()=>dir===state.cwd}){
  if(!files[index]||!state.online||!isCurrent())return
  const rpc=scoped(),epoch=state.epoch
  const d=modal('<span class="fp-title" aria-live="polite"></span>',
    '<div class="fp-head"><span class="fp-summary" role="status"></span><button type="button" class="btn sm ghost fp-mode" hidden></button>'+tool('refresh','RefreshCw','刷新预览')+'</div>'+
    '<div class="fp-stage" role="region" aria-label="只读预览" tabindex="0"></div>',
    '<button type="button" class="fp-path" aria-label="复制绝对路径"><span></span>'+ic('Copy',13)+'</button>'+
    '<button type="button" class="fp-download btn sm">'+ic('Download',15)+'<span>下载</span></button>'+
    '<button type="button" class="fp-open btn sm dark">打开</button>','fm-peek')
  $('.dhead h2',d).insertAdjacentHTML('afterend','<div class="fp-nav">'+tool('prev','ChevronLeft','上一项 · ←')+'<span></span>'+tool('next','ChevronRight','下一项 · →')+'</div>')
  const stage=$('.fp-stage',d),summary=$('.fp-summary',d),mode=$('.fp-mode',d),pathButton=$('.fp-path',d)
  const prev=$('.fp-prev',d),next=$('.fp-next',d),get=$('.fp-download',d),enter=$('.fp-open',d)
  let controller,url,delay,tail
  function reset(){
    clearTimeout(delay)
    controller?.abort()
    if(url){URL.revokeObjectURL(url);url=null}
  }
  d.onClose=reset
  function valid(){
    if(!d.isConnected)return false
    if(epoch===state.epoch&&state.online&&isCurrent())return true
    close(d)
    return false
  }
  function render(i,again=false){
    if(!valid()||!files[i])return
    reset()
    const f=files[index=i],path=join(dir,f.name)
    if([mode,get,enter,prev,next].includes(document.activeElement))stage.focus({preventScroll:true})
    const log=/\.(?:log|err|out)$/i.test(f.name)
    if(!again)tail=log
    controller=new AbortController()
    const {signal}=controller,live=()=>!signal.aborted&&valid()
    const guarded=(op,body)=>{
      if(!live())throw Error('已停止预览')
      return rpc(op,{...body,noFollow:true})
    }
    const info=meta=>{
      $('.fp-title',d).innerHTML=fileArt(f,32)+'<span>'+fileName(f.name)+'<small>'+esc(fmt(meta))+'</small></span>'
    }
    info(f)
    $('.fp-nav span',d).textContent=(i+1)+' / '+files.length
    prev.disabled=i===0;next.disabled=i===files.length-1
    pathButton.title=path+' · 复制路径'
    $('span',pathButton).innerHTML=fileName(path,{title:false})
    get.hidden=!download||(!f.dir&&!regular(f))||f.link
    $('span',get).textContent=f.dir?'下载 ZIP':'下载'
    get.setAttribute('aria-label',$('span',get).textContent)
    enter.hidden=!open||f.link||(!f.dir&&!regular(f))
    enter.textContent=f.dir?'打开文件夹':'打开'
    mode.hidden=true;mode.onclick=null
    summary.textContent='快速查看'
    stage.scrollTo(0,0)
    stage.innerHTML='<div class="fp-center"><i class="spinner" aria-label="正在读取"></i></div>'
    function message(reason){
      stage.innerHTML='<div class="fp-center">'+fileArt(f,94)+'<strong>'+fileName(f.name)+'</strong><p>'+esc(reason)+'</p>'+
        (f.mode?'<small>'+esc(f.mode)+'</small>':'')+'</div>'
    }
    function asText(text){
      const pre=document.createElement('pre')
      pre.textContent=text
      stage.replaceChildren(pre)
    }
    function textPreview(data){
      info({...f,size:data.size,mtime:data.mtime})
      const {text,truncated,offset}=data
      if(!text)return message('文件为空')
      const status=offset?'末尾 64 KiB':truncated?'开头 64 KiB':'完整文本'
      summary.textContent='UTF-8 · '+status
      if(/\.[ct]sv$/i.test(f.name)){
        const grid=records(text,/\.csv$/i.test(f.name)?',':'\t',truncated)
        if(grid.rows.length){
          let table=false
          mode.hidden=false
          mode.onclick=()=>{
            table=!table
            mode.textContent=table?'查看原文':'查看表格'
            if(table){
              stage.innerHTML=tableHTML(grid)
              summary.textContent='表格 · '+grid.rows.length+' 行'+(grid.cropped?' · 部分内容':'')
            }else{asText(text);summary.textContent='UTF-8 · '+status}
            stage.scrollTo(0,0)
          }
          return mode.onclick()
        }
      }
      asText(text)
      if(log){
        if(truncated||offset){
          mode.hidden=false;mode.textContent=tail?'查看开头':'查看末尾'
          mode.onclick=()=>{tail=!tail;render(index,true)}
        }
        if(tail)stage.scrollTop=stage.scrollHeight
      }
    }
    async function load(){
      if(!live())return
      if(f.link)return message('符号链接仅显示信息')
      if(sensitive(path))return message('此路径不自动预览内容')
      if(f.dir){
        const listing=await guarded('list',{path})
        if(!live())return
        const result=folderHTML(listing)
        summary.textContent=result.summary
        if(result.html)stage.innerHTML='<ul>'+result.html+'</ul>'
        else message('没有可显示的项目')
      }else if(!regular(f))message('特殊文件仅显示信息')
      else if(imageName(path)){
        const photo=await readImage(guarded,path,signal)
        if(!live())return
        const img=new Image()
        img.alt=f.name;img.decoding='async';img.draggable=false
        img.onerror=()=>{if(live())message('无法解码图片')}
        img.src=url=URL.createObjectURL(photo.blob)
        stage.replaceChildren(img)
        summary.textContent=photo.width+' × '+photo.height+' 像素'
      }else if(textFile.test(f.name)&&!(f.name.endsWith('.out')&&f.mode?.includes('x'))){
        const data=await excerpt(guarded,path,tail)
        if(live())textPreview(data)
      }else message(['data','model'].includes(fileFamily(f))?'仅显示文件信息，未读取数据内容':'此格式暂不支持快速预览')
    }
    // Coalesce arrow-key repeats before starting network reads.
    delay=setTimeout(()=>load().catch(err=>{if(live())message(err.message)}),65)
  }
  function step(delta){
    render(index+delta)
    if(!d.contains(document.activeElement))stage.focus({preventScroll:true})
  }
  async function run(fn){
    if(!valid()||!fn)return
    const f=files[index]
    close(d)
    try{await fn(f)}catch(e){fail(e)}
  }
  prev.onclick=()=>step(-1)
  next.onclick=()=>step(1)
  enter.onclick=()=>run(open)
  get.onclick=()=>run(download)
  pathButton.onclick=()=>copy(join(dir,files[index].name)).catch(fail)
  $('.fp-refresh',d).onclick=()=>render(index,true)
  d.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing||top()!==d)return
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')step(e.key==='ArrowLeft'?-1:1)
    else if(e.key==='Escape'||(e.key===' '&&!e.target.closest('button'))){if(!e.repeat)close(d)}
    else if(e.key==='Enter'&&!e.target.closest('button')&&!enter.hidden){if(!e.repeat)run(open)}
    else return
    e.preventDefault();e.stopPropagation()
  })
  render(index)
  stage.focus({preventScroll:true})
  return d
}
