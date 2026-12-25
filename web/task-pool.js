// All uploads and remote mutations share the same bounded worker pool.
// Downloads start in the original click handler for native save dialogs.
export function pool(initial=1){
  let limit=initial,active=0,head=0
  const work=[]
  function pump(){
    while(active<limit&&head<work.length){
      const job=work[head]
      work[head++]=null
      active++
      Promise.resolve().then(job.work).then(job.resolve,job.reject).finally(()=>{active--;pump()})
    }
    if(head===work.length){head=0;work.length=0}
  }
  return {
    get limit(){return limit},
    set limit(n){if([1,2,3].includes(n)){limit=n;pump()}},
    run(workFn){
      return new Promise((resolve,reject)=>{work.push({work:workFn,resolve,reject});pump()})
    }
  }
}
export const transfers=pool()
export function copyName(name,dir,number){
  const dot=dir?-1:name.lastIndexOf('.')
  const stem=dot>0?name.slice(0,dot):name
  const suffix=dot>0?name.slice(dot):''
  const tail=(number===1?' - 副本':' - 副本 '+number)+suffix
  const utf8=new TextEncoder()
  const chars=[...stem]
  while(chars.length&&utf8.encode(chars.join('')+tail).length>255)chars.pop()
  if(!chars.length)throw Error('文件名过长，请先重命名')
  return chars.join('')+tail
}
export function descendant(path,root){
  return path===root||path.startsWith(root==='/'?'/':root+'/')
}
