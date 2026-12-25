// Read-only SFTP directory model. Rendering and copying use the same cached
// view, including omissions. Copying must never walk a new directory.
const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const folder=f=>f.dir===true&&!f.link
const sort=(a,b)=>Number(folder(b))-Number(folder(a))||names.compare(a.name,b.name)||(a.name<b.name?-1:a.name>b.name?1:0)
const leaf=name=>typeof name==='string'&&name!==''&&name!=='.'&&name!=='..'&&!/[/\p{Cc}\p{Cs}\u2028\u2029\uFFFD]/u.test(name)
const join=(path,name)=>path==='/'?'/'+name:path+'/'+name
const maxEntries=3000,maxReads=160,maxDepth=24
const entryLimit='已达 3,000 项上限，请单独查看子目录'
const readLimit='已达单次读取上限，点击继续展开'
const stamps=new WeakMap()
const rootName=path=>path.slice(path.lastIndexOf('/')+1)||'/'
function node(path,f,depth){
  const dir=folder(f)
  return {path,f,depth,dir,expanded:false,status:dir?'idle':'ready',message:'',truncated:false,omitted:0,children:[]}
}
function describe(row,root){
  const name=root?row.path:row.f.name
  if(row.f.link)return name+' [符号链接]'
  if(!row.dir)return name
  const desc=[]
  if(row.status==='error')desc.push('读取失败')
  else if(row.status==='limit')desc.push('已达上限')
  else if(row.status==='loading')desc.push('读取中')
  else if(!row.expanded)desc.push('已折叠')
  else{
    if(row.truncated)desc.push('清单不完整')
    if(row.hiddenCount)desc.push('已隐藏 '+row.hiddenCount+' 项')
  }
  return name+(name==='/'?'':'/')+(desc.length?' ['+desc.join(' · ')+']':'')
}
export function fileTree({api,batch,path,listing,hidden=false,change=()=>{},guard=()=>{}}){
  if(typeof path!=='string'||!path.startsWith('/')||(path!=='/'&&!path.slice(1).split('/').every(leaf)))
    throw Error('请先打开有效的目录')
  let root,nodes,active,snapshot,reads=0,dotEntries,navigation=0
  function reset(){
    root=node(path,{name:rootName(path),dir:true,link:false},0)
    nodes=new Map([[path,root]])
    dotEntries=0
    snapshot=null
  }
  const visible=n=>hidden||!n.f.name.startsWith('.')
  function settle(n){
    n.resolve?.()
    n.pending=n.resolve=null
  }
  function discard(n){
    for(const child of n.children)discard(child)
    if(n.f.name.startsWith('.'))dotEntries--
    nodes.delete(n.path)
    settle(n)
  }
  // An earlier directory can contain thousands of dotfiles. Reclaim hidden
  // branches before truncating a later visible directory. If visibility is
  // subsequently enabled, disclose the omission until the next refresh.
  function reclaim(wanted,owner){
    if(hidden||!dotEntries||nodes.size+wanted<=maxEntries+1)return
    for(const parent of nodes.values()){
      if(!dotEntries||nodes.size+wanted<=maxEntries+1)break
      if(!parent.children.length)continue
      parent.children=parent.children.filter(child=>{
        if(visible(child)||nodes.size+wanted<=maxEntries+1||
          child===owner||owner.path.startsWith(child.path+'/'))return true
        discard(child)
        parent.omitted++
        return false
      })
    }
  }
  const validList=(n,data)=>Array.isArray(data?.entries)&&(data.path===undefined||data.path===n.path)&&!data.error
  function populate(n,data,expanded=true){
    if(!validList(n,data))throw Error('未收到正确的目录清单')
    const seen=new Map(),entries=[]
    for(const f of data.entries){
      if(!leaf(f?.name)||seen.has(f.name)||typeof f.dir!=='boolean'||typeof f.link!=='boolean')continue
      seen.set(f.name,f)
      entries.push(f)
    }
    // A right-pane refresh is authoritative for its direct children. Preserve
    // expanded descendants of surviving folders, never a removed/retyped node.
    n.children=n.children.filter(child=>{
      const next=seen.get(child.f.name)
      if(next&&folder(next)===child.dir)return true
      discard(child)
      return false
    })
    const wanted=entries.filter(f=>!f.name.startsWith('.')&&!nodes.has(join(n.path,f.name))).length
    reclaim(wanted,n)
    const available=maxEntries+1-nodes.size+n.children.length
    n.omitted=0
    n.truncated=!!data.truncated||entries.length!==data.entries.length
    n.message=n.truncated?'清单不完整，部分项目未显示':''
    if(entries.length>available){
      // Prefer visible entries so many hidden files cannot suppress all rows.
      const retained=new Set(n.children.map(c=>c.f.name))
      entries.sort((a,b)=>Number(retained.has(b.name))-Number(retained.has(a.name))||
        !hidden&&(Number(a.name.startsWith('.'))-Number(b.name.startsWith('.')))||sort(a,b))
      for(const f of entries.splice(available)){
        if(!hidden&&f.name.startsWith('.'))n.omitted++
        else {n.truncated=true;n.message=entryLimit}
      }
    }
    n.children=entries.sort(sort).map(f=>{
      const old=nodes.get(join(n.path,f.name))
      if(old){old.f=f;return old}
      if(f.name.startsWith('.'))dotEntries++
      const item=node(join(n.path,f.name),f,n.depth+1)
      nodes.set(item.path,item)
      return item
    })
    n.status='ready'
    n.expanded=expanded
    if(!n.truncated&&!n.omitted){
      n.stamp=Symbol()
      stamps.set(data.entries,n.stamp)
    }else n.stamp=null
    settle(n)
  }
  function view(){
    if(snapshot)return snapshot
    const rows=[],stats={files:0,dirs:0,links:0,hidden:0,collapsed:0,errors:0,truncated:0,total:0,readLimit:0,reads}
    function visit(n,guides,last,prefix){
      const {path,f,depth,dir,expanded,status}=n
      const truncated=n.truncated||Boolean(hidden&&n.omitted)
      const message=hidden&&n.omitted?entryLimit:n.message
      const children=n.children.filter(visible)
      const hiddenCount=n.children.length-children.length+(!hidden?n.omitted:0)
      rows.push({path,f,depth,dir,expanded,status,message,truncated,childCount:children.length,hiddenCount,guides,last,prefix})
      if(n!==root){
        stats.total++
        stats[f.link?'links':dir?'dirs':'files']++
      }
      if(!dir)return
      if(status==='limit'&&message===readLimit)stats.readLimit++
      if(status==='error')stats.errors++
      else if(status==='limit'||expanded&&truncated)stats.truncated++
      else if(!expanded)stats.collapsed++
      if(!expanded)return
      stats.hidden+=hiddenCount
      const lines=n===root?[]:[...guides,!last]
      const indent=lines.map(show=>show?'│   ':'    ').join('')
      children.forEach((child,i)=>{
        const end=i===children.length-1
        visit(child,lines,end,indent+(end?'└── ':'├── '))
      })
    }
    visit(root,[],true,'')
    snapshot={rows,stats}
    return snapshot
  }
  function text(from=path){
    const rows=view().rows,start=rows.findIndex(r=>r.path===from)
    if(start<0)throw Error('所选项目已不在文件树中')
    const base=rows[start],lines=[describe(base,true)]
    for(let i=start+1;i<rows.length&&rows[i].depth>base.depth;i++){
      const row=rows[i]
      lines.push(row.prefix.slice(base.depth*4)+describe(row,false))
    }
    return lines.join('\n')
  }

  function emit(){snapshot=null;change()}
  function allowed(){
    try{return guard()!==false}catch{return false}
  }
  function cancelActive(){
    if(!active)return
    active=null
    for(const n of nodes.values())if(n.status==='loading'){
      n.status='idle'
      n.expanded=false
      settle(n)
    }
    emit()
  }
  function cancel(){navigation++;cancelActive()}
  function current(run){
    if(run!==active)return false
    if(allowed())return true
    cancel()
    return false
  }
  const belongs=(n,run)=>nodes.get(n.path)===n&&!run.invalid.has(n)
  function prepare(n,run){
    if(!belongs(n,run))return false
    if(n.status==='ready'){n.expanded=true;return false}
    const full=nodes.size>maxEntries&&(hidden||!dotEntries)
    if(n.depth>=maxDepth||full||reads>=maxReads){
      n.status='limit'
      n.message=n.depth>=maxDepth?'层级过深，请单独查看子目录':full?entryLimit:readLimit
      return false
    }
    reads++
    n.expanded=true
    n.status='loading'
    n.message=''
    return true
  }
  async function load(group,run){
    snapshot=null
    if(reads===group.length||Date.now()-run.notified>80){
      run.notified=Date.now()
      emit()
    }
    if(!current(run))return
    let replies,failure
    try{
      if(batch){
        replies=await batch(group.map(n=>n.path))
        if(!Array.isArray(replies)||replies.length!==group.length)throw Error('未收到完整的目录清单')
      }else replies=[await api('list',{path:group[0].path,noFollow:true})]
    }catch(e){failure=e||Error('目录读取失败')}
    if(!current(run))return
    for(let i=0;i<group.length;i++){
      const n=group[i]
      // A list navigation or mutation can replace just one item in an active
      // batch. Its late reply cannot resurrect that node or replace newer data.
      if(!belongs(n,run)||n.status!=='loading')continue
      try{
        if(failure)throw failure
        const data=replies[i]
        if(batch&&data?.path!==n.path)throw Error('返回路径与请求不一致')
        if(data?.error)throw Error(data.error)
        populate(n,data)
      }catch(e){
        n.status='error'
        n.expanded=false
        n.message=String(e?.message||'目录读取失败').slice(0,240)
        settle(n)
      }
    }
    snapshot=null
  }
  // Breadth-first, grouping siblings into one bridge call. Each directory
  // still counts towards maxReads. An older bridge uses four ordinary lists.
  async function walk(depth,from){
    if(depth!==Infinity&&(!Number.isInteger(depth)||depth<1))throw Error('无效的文件树层数')
    cancelActive()
    if(!from)for(const n of nodes.values())if(n.depth>=depth)n.expanded=false
    const run=active={notified:0,invalid:new Set()}
    reads=0
    snapshot=null
    let level=[from||root]
    try{
      while(level.length&&current(run)){
        // Move through cached levels without yielding a microtask between them.
        // This also lets a simultaneous navigation join the next pending read.
        const queue=level.filter(n=>{
          if(!belongs(n,run))return false
          if(n.status!=='ready')return true
          n.expanded=true
          return false
        })
        let cursor=0
        async function worker(){
          while(cursor<queue.length&&current(run)){
            const group=[]
            while(cursor<queue.length&&group.length<(batch?8:1)){
              const n=queue[cursor++]
              if(prepare(n,run))group.push(n)
            }
            if(group.length)await load(group,run)
          }
        }
        if(queue.length){
          if(batch)await worker()
          else await Promise.all(Array.from({length:Math.min(4,queue.length)},worker))
        }
        if(!current(run)||level[0].depth+1>=depth)break
        level=level.flatMap(n=>belongs(n,run)&&n.expanded?n.children.filter(c=>c.dir&&visible(c)):[])
      }
    }finally{
      if(active===run){active=null;emit()}
    }
  }
  function expand(depth=1){navigation++;return walk(depth)}
  async function toggle(target){
    const n=nodes.get(target)
    if(!n?.dir||!view().rows.some(r=>r.path===target))return
    const collapse=n.expanded
    cancel()
    if(collapse){n.expanded=false;emit();return}
    await walk(n.depth+1,n)
  }
  function sync(target,data,reveal=false){
    const n=nodes.get(target)
    if(!n?.dir||n.depth>=maxDepth||!validList(n,data)||!allowed())return false
    const expanded=reveal||n.expanded||n===root&&n.status!=='ready'
    if(reveal&&n.status==='ready'&&n.stamp&&!n.omitted&&stamps.get(data.entries)===n.stamp){
      if(n.expanded===expanded)return true
      n.expanded=expanded
    }else populate(n,data,expanded)
    emit()
    return true
  }
  function invalidate(target){
    const n=nodes.get(target)
    if(!n?.dir||!allowed())return false
    active?.invalid.add(n)
    for(const child of n.children)discard(child)
    settle(n)
    n.children=[]
    n.omitted=0
    n.expanded=n.truncated=false
    n.status='idle'
    n.message=''
    emit()
    return true
  }
  // Only resolve real directory entries already returned by an ancestor.
  // Reveal cached nodes synchronously. If a sibling batch is already reading
  // the requested path, wait just for that node without stopping the walk.
  async function ensure(target){
    const prefix=path==='/'?path:path+'/'
    if(typeof target!=='string'||target!==path&&!target.startsWith(prefix)||!allowed())return false
    const parts=target===path?[]:target.slice(prefix.length).split('/')
    if(parts.length>=maxDepth||parts.some(s=>!leaf(s)||!hidden&&s.startsWith('.')))return false
    const turn=++navigation
    let n=root,changed=false
    for(let i=0;i<=parts.length;i++){
      if(!n?.dir){if(changed)emit();return false}
      if(n.status!=='ready'){
        if(changed){emit();changed=false}
        if(n.status==='loading'){
          if(!n.pending)n.pending=new Promise(resolve=>{n.resolve=resolve})
          await n.pending
        }else await walk(n.depth+1,n)
        if(turn!==navigation||!allowed()||nodes.get(n.path)!==n||n.status!=='ready')return false
      }
      if(!n.expanded){n.expanded=true;changed=true}
      if(i<parts.length)n=nodes.get(join(n.path,parts[i]))
    }
    if(changed)emit()
    return true
  }
  reset()
  if(listing&&(!listing.path||listing.path===path))populate(root,listing)
  return {
    path,get busy(){return !!active},get hidden(){return hidden},
    rows:()=>view().rows,stats:()=>view().stats,text,toggle,cancel,
    expand,sync,invalidate,ensure,
    refresh(depth=1){cancel();reset();return expand(depth)},
    setHidden(value){
      if(hidden===!!value)return
      cancel()
      hidden=!!value
      emit()
    }
  }
}
