import {fileFamily,fileGroups} from './file-types.js'

const colors={
  folder:'#5799ed',code:'#8875d8',data:'#34ab98',model:'#ba79c7',
  image:'#e98273',document:'#7a91b8',config:'#d8a346',archive:'#ca855a',
  media:'#de7199',link:'#57b9cd',other:'#9096a4'
}

// A filename-only estimate. Count the full stored size of each notebook,
// including outputs. Never read a file or follow a symlink to classify it.
const byExtension=new Map(),byName=new Map()
function language(key,label,color,extensions,names=''){
  const type={key,label,color}
  if(extensions)for(const ext of extensions.split(' '))byExtension.set(ext,type)
  if(names)for(const name of names.split(' '))byName.set(name,type)
}
language('python','Python','#3572a5','py pyw pyi')
language('cython','Cython','#fedf5b','pyx')
language('jupyter','Jupyter Notebook','#da5b0b','ipynb')
language('shell','Shell','#89e051','sh bash zsh fish slurm sbatch','.bashrc .zshrc')
language('cpp','C++','#f34b7d','cc cpp cxx hpp hh hxx')
language('c','C','#757575','c h')
language('cuda','CUDA','#3a4e3a','cu cuh')
language('matlab','MATLAB','#e16737','m')
language('r','R','#198ce7','r rmd')
language('julia','Julia','#a270ba','jl')
language('javascript','JavaScript','#f1e05a','js jsx mjs cjs')
language('typescript','TypeScript','#3178c6','ts tsx mts cts')
language('html','HTML','#e34c26','htm html')
language('css','CSS','#663399','css')
language('scss','SCSS','#c6538c','scss')
language('sass','Sass','#a53b70','sass')
language('less','Less','#4267b2','less')
language('vue','Vue','#41b883','vue')
language('svelte','Svelte','#ff3e00','svelte')
language('go','Go','#00add8','go')
language('rust','Rust','#dea584','rs')
language('java','Java','#b07219','java')
language('kotlin','Kotlin','#a97bff','kt kts')
language('ruby','Ruby','#cc342d','rb')
language('php','PHP','#4f5d95','php')
language('lua','Lua','#4444aa','lua')
language('swift','Swift','#f05138','swift')
language('scala','Scala','#c22d40','scala')
language('dart','Dart','#00b4ab','dart')
language('perl','Perl','#0298c3','pl')
language('sql','SQL','#e38c00','sql')
language('batch','Batchfile','#84a6da','bat cmd')
language('powershell','PowerShell','#5391fe','ps1 psm1 psd1')
language('makefile','Makefile','#427819','makefile','makefile gnumakefile')
language('dockerfile','Dockerfile','#384d54','dockerfile','dockerfile')

function add(bucket,group,value){
  let item=bucket.get(group.key)
  if(!item){
    item={...group,value:0,count:0}
    bucket.set(group.key,item)
  }
  item.value+=value
  item.count++
}
const ranked=map=>[...map.values()].filter(item=>item.value>0)
  .sort((a,b)=>b.value-a.value||b.count-a.count||a.key.localeCompare(b.key))
const families=new Map(Object.entries(fileGroups).map(([key,label])=>[key,{key,label,color:colors[key]}]))

export function composition(entries){
  const types=new Map(),languages=new Map(),sizes=new Map()
  let dirs=0,links=0,files=0,bytes=0
  for(const f of entries){
    const key=fileFamily(f)
    add(types,families.get(key),1)
    if(f.link){links++;continue}
    if(f.dir){dirs++;continue}
    if(f.mode&&typeof f.mode==='string'&&!f.mode.startsWith('-'))continue
    files++
    const size=Number.isFinite(f.size)&&f.size>0?f.size:0
    bytes+=size
    add(sizes,families.get(key),size)
    if(key!=='code'&&key!=='config')continue
    const name=String(f.name||'').toLowerCase(),dot=name.lastIndexOf('.')
    const group=byName.get(name)||(dot>=0&&byExtension.get(name.slice(dot+1)))
    if(group)add(languages,group,size)
  }
  return {total:entries.length,files,dirs,links,bytes,types:ranked(types),sizes:ranked(sizes),languages:ranked(languages)}
}
