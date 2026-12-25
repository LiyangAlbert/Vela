import { marks, compactMarks } from './marks.js'
import { FolderTree,Text,Link2,LocateFixed,Columns2,Scissors,ClipboardPaste,Pause,RotateCcw,Star,StarOff,LayoutGrid,List,Keyboard, Eraser, Minus, Moon, Pin, PinOff, Folders, Workflow, Image, ZoomIn, ZoomOut, PanelLeft, PanelLeftClose,Plus, ChevronDown,ChevronLeft,ChevronRight,ArrowUpRight,ArrowRight,ArrowLeft,ArrowUp,ArrowDown,MoreHorizontal, Terminal,SquareTerminal, Square,FolderOpen,Folder,FolderPlus,FolderUp, FileCode2,FilePlus2,FileText, File, FileArchive,Files, PackageOpen, Package,Upload,CloudUpload, Download, Trash2,Copy,Clipboard,ClipboardCheck, ClipboardList, CircleHelp, CircleCheck, CircleAlert,Check, X, Cpu, HardDrive,MemoryStick,Activity,Layers,Layers3,Radio,Play,RefreshCw,History, Settings2, Settings, SlidersHorizontal, KeyRound, ShieldCheck,Lock, LockKeyhole, Eye,EyeOff,Search,Command, CornerDownLeft, Pencil,Save, Zap, Box, FlaskConical, Code2, Braces, Sparkles, Blocks, BookOpen, ArrowDownToLine, Cable,Power,ChartNoAxesColumn, Gauge, FolderCode, AppWindow, Home, House, LayoutDashboard, Clock3, ListFilter, ArrowRightLeft, PanelBottom, Monitor, PanelTop, ArrowUpFromLine, CircleDashed, Maximize2,Minimize2, Sun, ExternalLink, MousePointer2, LineChart, ChevronsUpDown, Database, FileDiff, ArrowDownUp, Rss, Clock, Ellipsis, WifiOff, FileBox, Notebook, Orbit, Waves, Bell, Compass, AudioLines } from 'lucide'
const icons={FolderTree,Text,Link2,LocateFixed,Columns2,Scissors,ClipboardPaste,Pause,RotateCcw,Star,StarOff,LayoutGrid,List,Keyboard,Eraser,Minus,Moon,Pin,PinOff,Folders,Workflow,Image,ZoomIn,ZoomOut,PanelLeft,PanelLeftClose,Plus,ChevronDown,ChevronLeft,ChevronRight,ArrowUpRight,ArrowRight,ArrowLeft,ArrowUp,ArrowDown,MoreHorizontal,Terminal,SquareTerminal,Square,FolderOpen,Folder,FolderPlus,FolderUp,FileCode2,FilePlus2,FileText,File,FileArchive,Files,PackageOpen,Package,Upload,CloudUpload,Download,Trash2,Copy,Clipboard,ClipboardCheck,ClipboardList,CircleHelp,CircleCheck,CircleAlert,Check,X,Cpu,HardDrive,MemoryStick,Activity,Layers,Layers3,Radio,Play,RefreshCw,History,Settings2,Settings,SlidersHorizontal,KeyRound,ShieldCheck,Lock,LockKeyhole,Eye,EyeOff,Search,Command,CornerDownLeft,Pencil,Save,Zap,Box,FlaskConical,Code2,Braces,Sparkles,Blocks,BookOpen,ArrowDownToLine,Cable,Power,ChartNoAxesColumn,Gauge,FolderCode,AppWindow,Home,House,LayoutDashboard,Clock3,ListFilter,ArrowRightLeft,PanelBottom,Monitor,PanelTop,ArrowUpFromLine,CircleDashed,Maximize2,Minimize2,Sun,ExternalLink,MousePointer2,LineChart,ChevronsUpDown,Database,FileDiff,ArrowDownUp,Rss,Clock,Ellipsis,WifiOff,FileBox,Notebook,Orbit,Waves,Bell,Compass,AudioLines}
export const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s))
export const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export function ic(name,size=17){
 const [, ,parts]=icons[name]||icons.Square
 const shapes=size<=18&&Object.hasOwn(compactMarks,name)?compactMarks:marks
 return '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" width="'+size+'" height="'+size+'" aria-hidden="true">'+(Object.hasOwn(shapes,name)?shapes[name]:parts.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join(''))+'</svg>'
}
export function btn(id,icon,label='',style='',title='',value=''){
 return '<button type="button" data-act="'+id+'" data-val="'+esc(value)+'" class="btn '+style+(label?'':' icon')+'"'+(title?' title="'+esc(title)+'" aria-label="'+esc(title)+'"':'')+'>'+(icon?ic(icon,style.includes('sm')?15:17):'')+esc(label)+'</button>'
}
export const input=(id,label,value='',placeholder='',type='text',extra='')=>`<label>${label}<input id="${id}" type="${type}" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="${type==='password'?'new-password':'off'}" spellcheck="false" ${extra}></label>`
export const area=(id,label,value='',rows=3,ph='')=>`<label>${label}<textarea id="${id}" spellcheck="false" rows="${rows}" placeholder="${esc(ph)}">${esc(value)}</textarea></label>`
export const state={profiles:[],page:'home',online:false,p:null,project:'',root:'',cwd:'',stats:null,jobs:[],sample:[],log:'',jobId:'',rules:'',contexts:[],pkg:null,transfers:[],visHidden:false,epoch:0}
export const actions={}
export function toast(message,kind=''){
 let t=document.createElement('div');t.className='toast '+kind;t.innerHTML=ic(kind==='error'?'CircleAlert':'CircleCheck')+'<span>'+esc(message)+'</span>';$('#toasts').append(t); t.onclick=()=>t.remove();setTimeout(()=>t.remove(),kind==='error'?6900:3200)
}
export function fail(e){console.error(e);toast(e.message||String(e),'error')}
export function top(){return $$('.veil').at(-1)}
export function close(d=top()){if(!d)return; d.remove();d.previous?.focus?.({preventScroll:true}); d.onClose?.()}
export function modal(title,body,footer='',size=''){
 const d=document.createElement('div'); d.previous=document.activeElement;d.className='veil';d.innerHTML=`<section class="dialog ${size}" role="dialog" aria-modal="true"><div class="dhead"><h2>${title}</h2>${btn('dismiss','X','','ghost sm','关闭')}</div><div class="dbody">${body}</div>${footer?'<footer>'+footer+'</footer>':''}</section>`
 const heading=$('.dhead h2',d);heading.id='heading-'+crypto.randomUUID();$('.dialog',d).setAttribute('aria-labelledby',heading.id)
 document.body.append(d)
 d.addEventListener('keydown',e=>{
  if(e.key!=='Tab')return
  const f=$$('input:not([disabled]),button:not([disabled]),textarea,select',d).filter(x=>x.offsetParent&&!x.closest('[inert]'))
  if(e.shiftKey&&e.target===f[0]){e.preventDefault();f.at(-1)?.focus()}
  else if(!e.shiftKey&&e.target===f.at(-1)){e.preventDefault();f[0]?.focus()}
 })
 setTimeout(async()=>{
  if(d!==top())return
  const preferred=await d.initialFocus?.()
  if(d!==top()||d.contains(document.activeElement)||d.busy)return
  const first=preferred||$('input:not([type=file]):not([type=checkbox]),textarea',d)||$('footer button:last-child',d)||$('.dhead button',d)
  first?.focus({preventScroll:true})
 },50)
 return d
}
export function decide(title,msg,yes='确认',danger=false){
 return new Promise(resolve=>{const d=modal(esc(title),'<div class="confirm">'+esc(msg)+'</div>',btn('dismiss','','取消')+btn('yes','',yes,danger?'danger':'dark'),'small')
 d.onClose=()=>resolve(false);$('[data-act=yes]',d).onclick=()=>{resolve(true);close(d)}})
}
export function promptVal(title,label,initial='',yes='确定'){
 return new Promise(resolve=>{const d=modal(esc(title),input('answer',esc(label),initial),btn('dismiss','','取消')+btn('yes','',yes,'dark'),'small')
 d.onClose=()=>resolve(null);const submit=()=>{const s=$('#answer',d).value.trim();if(s){resolve(s);close(d)}}
 $('[data-act=yes]',d).onclick=submit;$('#answer',d).onkeydown=e=>{if(e.key==='Enter')submit()};setTimeout(()=>$('#answer',d)?.select(),80)})
}
actions.dismiss=b=>{const d=b.closest('.veil');if(!d?.busy)close(d)}
export async function act(name,v='',el){
 const fn=actions[name];if(!fn)return
 try{await fn(el||null,v)}catch(e){fail(e)}
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(b&&!b.disabled&&!b.classList.contains('waiting'))act(b.dataset.act,b.dataset.val,b)})
export async function busy(b,fn){
 if(!b)return fn(); if(b.disabled)return
 const d=b.closest('.veil')
 if(d)d.busy=true;b.disabled=true;b.classList.add('waiting')
 try{return await fn()}finally{if(d)d.busy=false;b.disabled=false;b.classList.remove('waiting')}
}
export async function copy(t){try{await navigator.clipboard.writeText(t)}catch{let a=document.createElement('textarea');document.body.append(a);a.value=t;a.select();const ok=document.execCommand('copy');a.remove();if(!ok)throw Error('浏览器阻止复制，请选中文本后按 Ctrl+C')}toast('已复制到剪贴板')}
export const quote=s=>"'"+String(s).replaceAll("'","'\\''")+"'"
export const join=(p,n)=>p.replace(/\/$/,'')+'/'+n
export const base=p=>p.split('/').filter(Boolean).pop()||'/'
export const up=p=>p.slice(0,p.lastIndexOf('/'))||'/'
export const validName=s=>s&&s!=='.'&&s!=='..'&&!/[\/\x00-\x1f]/.test(s)
export function bytes(n){const i=Math.min(Math.floor(Math.log(Math.max(1,n))/Math.log(1024)),4);return (n/1024**i).toFixed(i===0||n/1024**i>=100?0:1)+' '+['B','KB','MB','GB','TB'][i]}
export const time=ms=>new Date(ms).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
export const empty=(icon,title,desc,cta='')=>`<div class="empty"><div class="emptyico">${ic(icon,24)}</div><h3>${esc(title)}</h3><p>${esc(desc)}</p>${cta}</div>`
export const pageTitle=(title,description='',cta='')=>`<div class="page-title"><div><h1>${esc(title)}</h1>${description?'<p class="sub">'+esc(description)+'</p>':''}</div><div class="row">${cta}</div></div>`
export function store(k,v){try{if(v===undefined)return sessionStorage.getItem(k);if(v===null)sessionStorage.removeItem(k);else sessionStorage.setItem(k,v)}catch{return null}}
const pageId=crypto.randomUUID()
const token=location.hash.slice(1)||store('session')
if(location.hash){history.replaceState(null,'','/');store('session',token);store('connection',null)}
export async function api(op,body={}){
 let r
 if(!['pagehide','health','save','load','quit','connect'].includes(op))body={...body,session:state.session||''}
 try{r=await fetch('/rpc',{method:'POST',keepalive:op==='ptyClose'||op==='pagehide',headers:{'Content-Type':'application/json','X-Vela-Page':pageId,'X-Vela-Token':token||''},body:JSON.stringify({op,body})})}catch{throw Error('本机连接服务已关闭，请从开始菜单重新打开 Vela。')}
 if(!r.ok) throw Error(r.status===403?'会话已过期，请从开始菜单重新打开 Vela。':'请求失败（'+r.status+'）')
 const {result,error,errorKind}=await r.json()
 if(error){
   const failure=Error(error)
   if(errorKind)failure.kind=errorKind
   else if(/SSH_FX_FAILURE/.test(error)&&!['deleteOpen','deleteStep','removeChecked'].includes(op)){
     const step={copyCheck:body.commit?'移动或发布文件':'检查源路径与目标路径',list:'读取目录',stat:'检查路径',move:'重命名或保存文件',mkdir:'新建文件夹',copyBlock:'复制文件分块',compareBlock:'校验副本',removeVerified:'清理已校验的原件',remove:'删除项目',read:'读取文件',write:'写入文件'}[op]||'文件操作'
     failure.message=step+'失败。服务器未给出具体原因，请检查目录权限、空间及挂载状态（SSH_FX_FAILURE）。'
   }
   throw failure
 }
 return result
}
export function scoped(){
 const n=state.epoch
 return async (...args)=>{if(n!==state.epoch||!state.online)throw Error('连接或项目已变更');const res=await api(...args);if(n!==state.epoch)throw Error('连接或项目已变更');return res}
}
let saving=Promise.resolve()
export async function save(profiles=state.profiles){
 const rows=profiles.map(p=>({...p,projects:p.projects?.map(x=>x.path===p.root?{...x,rules:p.rules||''}:x)}))
 const payload=structuredClone(rows)
 saving=saving.catch(()=>{}).then(()=>api('save',payload))
 await saving
}
export const need=()=>{if(state.online)return true;act('connect');return false}
