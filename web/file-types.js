// Shared, DOM-independent taxonomy for icons, filters and composition.
export const fileGroups={folder:'文件夹',code:'代码',data:'数据',model:'模型',image:'图像',document:'文档',config:'配置',archive:'压缩包',media:'影音',link:'链接',other:'其他'}
const types=new Map()
function add(family,art,groups){
  for(const [extensions,label] of groups){
    const type={family,art,label}
    for(const extension of extensions.split(' '))types.set(extension,type)
  }
}
const directory={family:'folder',art:'folder',label:'文件夹'}
const link={family:'link',art:'link',label:'符号链接'}
const generic={family:'other',art:'file',label:'文件'}
add('code','python',[['py pyw pyi pyx','Python']])
add('code','code',[
  ['r rmd','R 脚本'],['m','MATLAB'],['jl','Julia'],['js jsx mjs cjs','JavaScript'],
  ['ts tsx mts cts','TypeScript'],['c h','C 源码'],['cc cpp cxx hpp hh hxx','C++ 源码'],
  ['cu cuh','CUDA'],['rs','Rust'],['go','Go 源码'],['java kt kts','JVM 源码'],
  ['html htm vue css scss sass less svelte','网页源码'],['rb php lua swift scala dart pl','源码'],['sql','SQL 脚本']
])
add('code','terminal',[['sh bash zsh fish','Shell'],['bat cmd ps1 psm1 psd1','命令脚本'],['slurm sbatch','Slurm 作业'],['makefile','Makefile']])
add('code','notebook',[['ipynb','Jupyter 笔记']])
add('config','config',[
  ['json jsonc json5','JSON'],['yml yaml','YAML'],['toml','TOML'],['xml','XML'],
  ['ini cfg conf config properties env lock service','配置文件'],['dockerfile','Dockerfile']
])
add('data','matrix',[
  ['mat','MAT 数据'],['npy npz','NumPy'],['h5 hdf hdf5','HDF5'],['pkl pickle joblib','序列化数据'],
  ['dcm dicom','DICOM'],['nii nrrd mhd','医学影像'],['arff idx ubyte tfrecord rec dat','数据文件']
])
add('data','table',[
  ['csv','CSV 表格'],['tsv','TSV 表格'],['xlsx xls xlsm','Excel 表格'],['ods numbers','电子表格'],
  ['parquet','Parquet'],['arrow feather','Arrow 数据'],['jsonl ndjson','JSON 行数据']
])
add('data','database',[['db sqlite sqlite3 db3','数据库'],['lmdb','LMDB']])
add('model','model',[
  ['pt pth','PyTorch'],['ckpt','模型检查点'],['safetensors','模型权重'],['onnx','ONNX 模型'],
  ['keras','Keras 模型'],['gguf ggml','语言模型'],['tflite pb','TensorFlow'],['weights params caffemodel','模型权重']
])
add('image','photo',[
  ['jpeg jpg jpe','JPEG 图像'],['png','PNG 图像'],['webp','WebP 图像'],['svg svgz','矢量图像'],
  ['gif','GIF 动图'],['tif tiff','TIFF 图像'],['bmp avif heif heic ico raw psd exr','图像']
])
add('archive','archive',[
  ['zip','ZIP 压缩包'],['tar tgz tar.gz tbz tbz2 tar.bz2 txz tar.xz tar.zst','TAR 归档'],
  ['7z','7Z 压缩包'],['rar gz bz2 xz zst lz4 whl npk','压缩包']
])
add('document','pdf',[['pdf','PDF 文档']])
add('document','markdown',[['md mdx markdown','Markdown']])
add('document','text',[
  ['txt','文本'],['doc docx rtf odt pages','文稿'],['ppt pptx key odp','演示文稿'],
  ['tex bib sty cls','LaTeX'],['rst org','标记文档']
])
add('document','log',[['log out err','日志']])
add('other','process',[['pid','进程编号']])
add('other','backup',[['save bak backup','备份文件']])
add('media','video',[['mp4 m4v mkv avi mov webm flv wmv','视频']])
add('media','audio',[['mp3 wav ogg flac aac m4a opus mid','音频']])
add('other','binary',[['bin','二进制文件'],['exe dll so dylib a o class pyc','程序文件']])
const named=new Map([
  ['makefile','makefile'],['gnumakefile','makefile'],['dockerfile','dockerfile'],['readme','txt'],['license','txt'],['.bashrc','sh'],
  ['.zshrc','sh'],['.gitignore','cfg'],['.gitattributes','cfg'],['.editorconfig','cfg']
])
export function identify(f){
  if(f.link)return link
  if(f.dir)return directory
  const name=String(f.name||'').toLowerCase()
  if(named.has(name))return types.get(named.get(name))
  if(name.endsWith('.nii.gz'))return types.get('nii')
  if(name.startsWith('.env.'))return types.get('env')
  const dot=name.lastIndexOf('.')
  if(dot===-1)return generic
  const ext=name.slice(dot+1)
  const type=(name.slice(dot-4,dot)==='.tar'&&types.get('tar.'+ext))||types.get(ext)
  if(type)return type
  if(dot>0 && /^[a-z0-9]{1,9}$/.test(ext))return {...generic,label:ext.toUpperCase()+' 文件'}
  return generic
}
export function fileKind(f){return identify(f).label}
export function fileFamily(f){return identify(f).family}
