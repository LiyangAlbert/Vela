import {state as s,actions,save,toast,time} from './ui.js'

const valid=id=>/^\d{13}-[0-9a-f]{16}$/.test(id)
const entry=p=>p?.projects?.find(x=>x.path===p.root)
export function lastSession(p){
 const id=entry(p)?.lastJob
 return valid(id)?' · 上次任务 '+time(+id.slice(0,13)):''
}
export function resume(){
 const record=entry(s.p)
 s.jobId=valid(record?.lastJob)?record.lastJob:''
 return ['focus','jobs'].includes(record?.lastView)?record.lastView:'home'
}
// Only metadata goes to the per-user profile. Commands and logs stay on the host.
export async function remember(view,id){
 if(!s.online||!s.p||s.root!==s.p.root)return
 const p=s.p
 let item=entry(p)
 if(!item){item={path:s.root};p.projects=[item,...(p.projects||[])]}
 const patch={}
 if(valid(id)&&id!==item.lastJob)patch.lastJob=id
 if(['focus','jobs','home'].includes(view)&&view!==item.lastView&&(view!=='home'||item.lastView))patch.lastView=view
 if(!Object.keys(patch).length)return
 Object.assign(item,patch)
 try{await save()}catch{if(s.p===p)toast('未能保存本机浏览位置。可从服务器的「运行记录」找回任务。','error')}
}
actions.rememberJob=()=>remember(null,s.jobId)
