// Compare a single directory level. Matching names never imply matching content.
export function relation(entry,other){
  if(!other)return 'only'
  const type=e=>e.link?'link':e.dir?'dir':!e.mode||e.mode.startsWith('-')?'file':'special'
  if(type(entry)!==type(other))return 'type'
  if(type(entry)==='file'&&entry.size!==other.size)return 'size'
  return 'both'
}
export function matcher(source,target){
  if(!source||!target||source.truncated||target.truncated||source.path===target.path)return null
  const a=new Map(source.entries.map(f=>[f.name,f]))
  const b=new Map(target.entries.map(f=>[f.name,f]))
  return {left:f=>relation(f,b.get(f.name)),right:f=>relation(f,a.get(f.name))}
}
export function matchName(query){
  // Preserve literal searches (including spaces and brackets). Accept an extension list.
  const q=query.trim().toLowerCase()
  if(!q)return ()=>true
  const suffixes=q.split(/[ ,，]+/)
  if(suffixes.length<=20&&suffixes.every(x=>/^\*\.[^*/?]+$/.test(x))){
    const endings=suffixes.map(x=>x.slice(1))
    return f=>endings.some(x=>f.name.toLowerCase().endsWith(x))
  }
  return f=>f.name.toLowerCase().includes(q)
}
export const pairLabels={only:'仅目标有',size:'大小不同',type:'类型不同',both:'同名'}
