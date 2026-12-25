// Preserve the last extension, including common multi-part archive suffixes.
// Leading dots keep hidden files hidden. Directory names have no extension.
const encoder=new TextEncoder()
function splitName({name,dir}){
  const hidden=name.startsWith('.')?'.':''
  const body=name.slice(hidden.length)
  const suffix=!dir&&body.match(/(?:\.tar\.(?:gz|bz2|xz|zst)|\.[^.]+)$/i)?.[0]
  return suffix&&suffix!==body?[hidden,body.slice(0,-suffix.length),suffix]:[hidden,body,'']
}
function invalid(name){
  return !name.trim()||name==='.'||name==='..'||/[\/\\\p{Cc}\p{Cf}\p{Cs}\uFFFD\u2028\u2029]/u.test(name)
}
function transformed(stem,opts,index){
  const {mode,find='',replace='',prefix='',suffix='',start='1',width='3',label=''}=opts
  if(mode==='replace'){
    if(!find)return stem
    // Literal substitution, even if the replacement contains "$&" or "$1".
    const parts=stem.split(find)
    if(stem.length+(parts.length-1)*(replace.length-find.length)>255)return null
    return parts.join(replace)
  }
  if(mode==='affix')return prefix+stem+suffix
  if(mode==='number')return label+String(Number(start)+index).padStart(Number(width),'0')
  throw Error('未知的重命名方式')
}
export function renamePlan(files,opts){
  const invalidNumber=opts.mode==='number'&&(!/^\d{1,8}$/.test(opts.start??'1')||!/^[1-8]$/.test(opts.width??'3'))
  const previous=new Set(files.map(f=>f.name)),totals=new Map()
  const rows=files.map((file,index)=>{
    const [hidden,stem,ext]=splitName(file)
    const text=invalidNumber?stem:transformed(stem,opts,index)
    const name=text===null?'':hidden+text+ext
    let issue=''
    if(file.link)issue='请取消选择符号链接'
    else if(invalid(file.name))issue='原名称包含无效字符'
    else if(text===null||encoder.encode(name).length>255)issue='名称超过 255 字节'
    else if(!text.trim())issue='名称不能为空'
    else if(invalid(name))issue='名称包含无效字符'
    else if(name!==file.name&&previous.has(name))issue='名称已被选中项占用'
    totals.set(name,(totals.get(name)||0)+1)
    return {file,name,issue}
  })
  for(const row of rows)if(!row.issue&&totals.get(row.name)>1)row.issue='目标名称重复'
  const issues=rows.filter(r=>r.issue)
  const changes=rows.filter(r=>r.name!==r.file.name)
  return {rows,changes,issues,error:invalidNumber?'起始编号需为 0 至 99999999 的整数':issues.length?issues[0].issue:''}
}

function matches(file,now){
  return now?.exists&&!now.link&&now.dir===file.dir&&now.size===file.size&&now.mtime===file.mtime&&
    Number.isSafeInteger(now.size)&&Number.isSafeInteger(now.mtime)
}

// Check all destinations, including hidden entries and those beyond list's
// limit. The native commit checks both paths and snapshot again, under lock.
// Never retry a failed or missing rename receipt.
export async function runRename(plan,{api,dir,canChange,mutated,check,notify}){
  if(plan.error||!plan.changes.length)throw Error(plan.error||'没有可更改的项目')
  const path=dir.replace(/\/$/,'')+'/'
  const items=plan.changes.map(({file,name})=>({file,path:path+file.name,to:path+name}))
  const guard=item=>{check();canChange(item.path);canChange(item.to)}
  const count=items.length
  for(const item of items)guard(item)
  for(let i=0;i<count;i+=3){
    check()
    notify('checking',i,count)
    const group=items.slice(i,i+3)
    const results=await Promise.all(group.map(item=>Promise.all([
      api('stat',{path:item.path}),api('stat',{path:item.to})
    ])))
    for(const [j,[source,dest]] of results.entries()){
      const {file,to}=group[j]
      if(!matches(file,source))throw Error(file.name+' 已变更，请刷新目录')
      if(dest?.exists!==false)throw Error(dest?.exists?'名称已存在 · '+to.slice(path.length):'无法确认目标名称，请刷新目录')
    }
  }
  let done=0
  for(const item of items){
    guard(item)
    notify('moving',done,count)
    const {path,to,file:{dir,size,mtime}}=item
    const result=await api('copyCheck',{path,to,expected:{dir,size,mtime},commit:true,replace:false})
    if(result?.ok!==true)throw Error('未收到服务器确认')
    mutated(path,to)
    done++
  }
  return done
}
