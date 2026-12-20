// Shared by the collaboration prompt and the project environment page.
export const runtimeContract = [
  'Vela 运行约定',
  '• 使用 python3 启动。运行任务优先使用为项目选定的 Conda 或 venv（将 bin 放在 PATH 前面，不运行激活脚本）。未手动选择时优先使用项目 .venv，其次为服务器默认 Python。通过 VELA_PROJECT_ROOT 引用项目数据，原始数据只读。',
  '• 任务提供独立的 VELA_OUTPUT_DIR 和 MPLBACKEND=Agg。在输出目录直接保存 metrics.json（对象，指标值用有限数字）及 PNG 图，禁止硬编码服务器路径、联网安装和写入全局环境。',
  '• 初始化后可直接 from vela_runtime import output_path, save_metrics, line_plot, save_figure。仅使用文件名，例如 save_metrics({"loss": 0.2})、line_plot([0.6, 0.4, 0.2], "loss.png")。output_path("table.csv") 返回 pathlib.Path。前述接口仅用标准库。',
  '• 安装 matplotlib 后可用 save_figure(fig, "curve.png")。未初始化时读取 os.environ["VELA_OUTPUT_DIR"] 自行保存结果。依赖请在 requirements.txt 声明。'
].join('\n')
export const sciencePackages = ['numpy','scipy','pandas','matplotlib','pillow','tqdm','scikit-learn']
// https://pytorch.org/get-started/previous-versions/#v291
// Select a concrete build tag. A plain version constraint could keep a
// pre-existing CPU build even when the user chooses a CUDA channel.
export const mvmlPackages = [...sciencePackages,'h5py','pyyaml']
export const torchVersion = '2.9.1'
export const torchChannels = Object.freeze({cpu:'CPU',cu126:'CUDA 12.6',cu128:'CUDA 12.8'})
const names = [...mvmlPackages,'pip','torch','torchvision','transformers','seaborn','opencv-python','pytorch-lightning']
const version = x => typeof x==='string' && /^\d[0-9a-z.+!-]{0,36}$/i.test(x) ? x : ''
export function runtimeSummary(info) {
  if (!info) return '尚未探测项目运行环境。'
  const status = info.blocked ? '项目环境待检查' : info.ready ? '已通过基础自测' : '未就绪，可在「运行环境」中一键初始化'
  const packages = names.filter(k=>version(info.packages?.[k])).map(k=>k+'=='+version(info.packages[k]))
  return ['Vela 运行库'+status,version(info.python) && 'Python '+version(info.python),
    info.venv && '项目 .venv 中检测到的包（非完整列表）'+(packages.length?' '+packages.join(', '):' 暂无')].filter(Boolean).join('。')
}

const helper = String.raw`"""Vela project runtime. Python standard library only."""
import io, json, math, os, struct, tempfile, zlib
from pathlib import Path

def output_path(name):
    name = str(name)
    if not name or name in ('.', '..') or '/' in name or '\\' in name or any(ord(c)<32 for c in name):
        raise ValueError('expected a single output filename')
    root = Path(os.environ.get('VELA_PROJECT_ROOT', os.getcwd())).absolute()
    out = Path(os.environ.get('VELA_OUTPUT_DIR', root / 'outputs')).absolute()
    if root not in out.parents or root.resolve() != root or out.resolve() != out:
        raise ValueError('unsafe output directory')
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = out / name
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError('unsafe output path')
    return path

def _write(name, data):
    path = output_path(name)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with tmp:
            tmp.write(data)
        os.replace(tmp.name, path)
    finally:
        if os.path.exists(tmp.name):
            os.unlink(tmp.name)
    return path

def save_metrics(values):
    if not isinstance(values, dict):
        raise TypeError('metrics must be a dict')
    return _write('metrics.json', json.dumps(values, ensure_ascii=False, allow_nan=False, indent=2).encode('utf-8'))

def save_figure(fig, filename='figure.png', dpi=160):
    buf = io.BytesIO()
    fig.savefig(buf, format='png', dpi=dpi, bbox_inches='tight')
    return _write(filename, buf.getvalue())

def line_plot(values, filename='plot.png'):
    """Draw a finite numeric series as an RGB PNG without a plotting dependency."""
    data = [float(x) for x in values]
    if not data or not all(map(math.isfinite, data)):
        raise ValueError('expected a nonempty series of finite numbers')
    w, h = 900, 420
    rows = [bytearray(b'\xff' * (w*3)) for _ in range(h)]
    ink, blue = (87,99,119), (40,110,255)
    def stroke(a,b,x,y,r,color):
        # Draw short antialiased segments with round caps.
        dx,dy=x-a,y-b
        if max(abs(dx),abs(dy))>16:
            u,v=(x+a)/2,(y+b)/2
            stroke(a,b,u,v,r,color)
            stroke(u,v,x,y,r,color)
            return
        d=dx*dx+dy*dy or 1
        for j in range(max(0,int(min(b,y)-r-1)),min(h,int(max(b,y)+r+2))):
            row=rows[j]
            for i in range(max(0,int(min(a,x)-r-1)),min(w,int(max(a,x)+r+2))):
                t=min(1,max(0,((i-a)*dx+(j-b)*dy)/d))
                alpha=min(1,r+0.5-math.hypot(i-a-t*dx,j-b-t*dy))
                if alpha>0:
                    for k,c in enumerate(color):
                        row[3*i+k] += round((c-row[3*i+k])*alpha)
    def label(text, x, y):
        step=min(13,98/len(text)) if x<100 else 13
        glyphs = {
          '0':'20 40 51 63 66 58 49 29 18 06 03 11 20',
          '1':'02 30 39|09 59',
          '2':'02 11 20 40 51 62 63 54 09 69',
          '3':'01 20 40 61 62 53 34 54 65 67 58 49 29 18 07',
          '4':'49 40 06 66',
          '5':'60 10 04 24 44 65 67 58 49 29 18 07',
          '6':'51 40 20 11 03 06 18 29 49 58 67 66 55 44 24 05',
          '7':'00 60 19',
          '8':'24 13 02 11 20 40 51 62 53 44 24 05 07 18 29 49 58 67 65 44',
          '9':'18 29 49 58 66 63 51 40 20 11 02 03 14 25 45 64',
          '.':'38 39','-':'05 65','+':'05 65|32 38','e':'06 66 65 54 43 23 14 05 07 18 29 49 68'
        }
        for c in text:
            for path in glyphs[c].split('|'):
                pts=[(x+int(a)*(step*1.5/13),y+int(b)*1.5) for a,b in path.split()]
                for a,b in zip(pts,pts[1:]):
                    stroke(*a,*b,0.92,ink)
            x+=step
    lo,hi=min(data),max(data)
    if hi==lo:
        delta=max(0.5,abs(lo)*0.1)
        lo,hi=lo-delta,hi+delta
    if not math.isfinite(hi-lo):
        raise ValueError('rescale the data before plotting')
    points=[]
    for i,v in enumerate(data):
        x=492 if len(data)==1 else 116+round(752*i/(len(data)-1))
        points.append((x,368-340*((v-lo)/(hi-lo))))
    if len(points)>3000:
        buckets={}
        for x,y in points:
            buckets.setdefault(x,[]).append(y)
        points=[(x,y) for x,ys in buckets.items() for y in (min(ys),max(ys))]
    fade=[bytes(round(c+(255-c)*j/368) for c in (208,227,255)) for j in range(369)]
    for (a,b),(x,y) in zip(points,points[1:]):
        for i in range(a,x):
            for j in range(round(b+(i-a)*(y-b)/(x-a)),369):
                rows[j][i*3:i*3+3]=fade[j]
    for i in range(5):
        y=28+i*85
        for x in range(116,868,10):
            rows[y][x*3:x*3+15]=bytes((211,221,233))*5
        text=format(hi-(hi-lo)*(i/4),'.3g')
        label(text,max(3,99-13*len(text)),y-7)
    label('1',111 if len(data)>1 else 487,389)
    if len(data)>1:
        label(str(len(data)),877-13*len(str(len(data))),389)
    for a,b in zip(points,points[1:]):
        stroke(*a,*b,2.2,blue)
    if len(points)<50:
        for pt in points:
            stroke(*pt,*pt,5.5,blue)
            stroke(*pt,*pt,2.8,(255,255,255))
    def chunk(tag, body):
        return struct.pack('>I',len(body))+tag+body+struct.pack('>I',zlib.crc32(tag+body))
    pixels = b''.join(b'\x00'+row for row in rows)
    png = b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))
    return _write(filename,png+chunk(b'IDAT',zlib.compress(pixels))+chunk(b'IEND',b''))
`

// Probe and initialization share the same guards. Inspection does not run the
// project executable, .pth files, third-party imports, or the installed helper.
const inspect = String.raw`import os, sys, stat, re, json, importlib.util
from pathlib import Path

root = Path.cwd()
runtime = Path('.vela/runtime')
module = runtime / 'vela_runtime.py'
marker = runtime / 'checked-v1'
env = Path('.venv')
py = env / 'bin/python'
cfg = env / 'pyvenv.cfg'
dirs = (Path('.vela'), Path('.vela/jobs'), Path('.vela/releases'), runtime, Path('data'), Path('outputs'))
source = r'''__SOURCE__'''.encode()
info = dict(base='.'.join(map(str,sys.version_info[:3])), venv=False, ready=False, packages={},
            hasVenv=bool(importlib.util.find_spec("venv")), ensurePip=bool(importlib.util.find_spec("ensurepip")))

def reject(msg):
    if inspecting:
        print('VELA_RUNTIME '+json.dumps(dict(info, blocked=True, reason=msg)))
        sys.exit(0)
    raise SystemExit(msg)

def check(p, directory=True):
    if p.is_symlink():
        reject('检测到符号链接 '+str(p))
    if p.exists():
        s = p.stat()
        if s.st_uid != os.geteuid() or (directory and not stat.S_ISDIR(s.st_mode)) or (not directory and not stat.S_ISREG(s.st_mode)):
            reject('请检查路径类型与所有者 '+str(p))
        if s.st_mode & stat.S_IWOTH:
            reject('请先取消所有人写入权限 '+str(p))
    return p.exists()

def signature():
    return ('vela1:%d:%d:%d:%d' % (cfg.stat().st_mtime_ns, py.stat().st_ino, py.stat().st_mtime_ns, module.stat().st_mtime_ns)).encode()

if str(root) == '/' or ':' in str(root) or not os.access(root, os.W_OK):
    reject('需要当前账号可写的项目子目录，路径不能包含冒号')
if os.environ.get('VELA_PROJECT_ROOT') and not inspecting and Path(os.environ['VELA_PROJECT_ROOT']) != root:
    reject('请在所选项目根目录初始化')
check(root)
for folder in dirs:
    check(folder)
if check(module,False) and (module.stat().st_size != len(source) or module.read_bytes() != source):
    reject('已有不同版本的 vela_runtime.py，请先手动核对并移走旧文件')
if check(marker,False) and (marker.stat().st_size>160 or not marker.read_bytes().startswith(b'vela1:')):
    reject('请核对运行库下已有的 checked-v1 文件')
if check(env):
    for folder in (env/'bin', env/'lib', env/'include'):
        check(folder)
    if not check(cfg,False) or not py.is_file() or not os.access(py,os.X_OK) or cfg.stat().st_size>65536:
        reject('已有 .venv 缺少有效配置或解释器，请先核对该目录')
    text = cfg.read_text(errors='replace')
    match = re.search(r'(?im)^version(?:_info)?\s*=\s*(3\.\d+(?:\.\d+)?)',text)
    if not match or not re.search(r'(?im)^home\s*=',text):
        reject('请检查 .venv/pyvenv.cfg 是否为 Python 3 虚拟环境配置')
    if int(match[1].split('.')[1]) < 8:
        reject('项目虚拟环境需要 Python 3.8 或更新版本')
    info.update(venv=True, python=match[1])
    lib = env/'lib'/('python'+'.'.join(match[1].split('.')[:2]))
    check(lib)
    site = lib/'site-packages'
    if check(site):
        for entry in site.glob('*.dist-info'):
            name, _, ver = entry.name[:-10].partition('-')
            name = name.lower().replace('_','-')
            if name in __NAMES__ and not entry.is_symlink() and entry.is_dir() and re.fullmatch(r'[0-9][0-9.a-zA-Z+!-]{0,36}',ver):
                info['packages'][name]=ver
        info['pip'] = 'pip' in info['packages'] and (site/'pip/__main__.py').is_file()
    info['ready'] = all(d.is_dir() for d in dirs) and module.is_file() and marker.is_file() and marker.read_bytes()==signature()
req = Path('requirements.txt')
info['requirements'] = req.is_file() and not req.is_symlink()
`.replace('__NAMES__',JSON.stringify(names)).replace('__SOURCE__',()=>helper)

const choose = String.raw`set -eu
unset CDPATH PYTHONPATH PYTHONHOME VIRTUAL_ENV
umask 077
python_bin=''
for exe in "$(type -P python3 || :)" /usr/bin/python3 /usr/local/bin/python3 "$(type -P python || :)"; do
  case "$exe" in /*) ;; *) continue;; esac
  case "$exe" in "$PWD"/.venv/*|"$PWD"/.vela/*) continue;; esac
  if [ -x "$exe" ] && "$exe" -I -S -B -c 'import sys; sys.exit(sys.version_info < (3,8))' 2>/dev/null; then python_bin=$exe; break; fi
done`
const quoted = x => "'"+x.replaceAll("'","'\\''")+"'"

export async function probeRuntime(api, root) {
  if (typeof root!=='string' || !root.startsWith('/') || /[\x00-\x1f]/.test(root) || root.split('/').some(x=>x==='.' || x==='..')) throw Error('请选择远程项目目录')
  const script = `unset CDPATH
cd -P -- "$1" || exit 1
if type -P apt-get >/dev/null; then echo VELA_SYS_apt; elif type -P dnf >/dev/null; then echo VELA_SYS_dnf; fi
if [ "$(id -u)" = 0 ]; then echo VELA_USER_admin; fi
if [ "$PWD" != "$1" ] && [ "$PWD/" != "$1" ]; then echo 'VELA_RUNTIME {"blocked":true,"reason":"请选择非链接项目目录"}'; exit 0; fi
${choose}
if [ -z "$python_bin" ]; then echo 'VELA_RUNTIME {}'; exit 0; fi
"$python_bin" -I -S -B - <<'VELA_RUNTIME_CHECK'
inspecting=True
${inspect}
print("VELA_RUNTIME "+json.dumps(info))
VELA_RUNTIME_CHECK`
  const cmd='exec bash --noprofile --norc -c '+quoted(script)+' vela '+quoted(root)
  const {out,err,code}=await api('exec',{cmd,timeout:12})
  if(code!==0) throw Error((err || '项目环境探测失败').slice(-450))
  const data = /^VELA_RUNTIME (\{.*\})$/m.exec(out)
  if (!data) throw Error('服务器未返回完整的项目环境信息')
  const v=JSON.parse(data[1])
  const packages = Object.fromEntries(names.filter(k=>version(v.packages?.[k])).map(k=>[k,v.packages[k]]))
  const venv=!!v.venv, pip=venv && !!v.pip
  return {
    base:version(v.base), python:version(v.python)||version(v.base), packages,
    manager:/^VELA_SYS_(apt|dnf)$/m.exec(out)?.[1]||'',admin:/^VELA_USER_admin$/m.test(out),
    ready:!!v.ready && venv && !v.blocked, blocked:!!v.blocked,reason:String(v.reason||''),
    hasVenv:!!v.hasVenv,ensurePip:!!v.ensurePip, venv,pip, requirements:!!v.requirements,
    science:venv && sciencePackages.every(k=>!!packages[k])
  }
}

export function systemPackages(info) {
  const args = {apt:'apt-get install python3 python3-venv python3-pip',dnf:'dnf install python3 python3-pip'}[info?.manager]
  return args ? (info.admin?'':'sudo ')+args : ''
}

// Generate a complete, reviewable background job. No install or write is
// performed during inspection or when merely opening the preview.
const provision = String.raw`import subprocess, tempfile
science = __SCIENCE__
if mode == 'mvml':
    ver = info.get('python') or info['base']
    if tuple(map(int,ver.split('.')[:2])) < (3,10):
        reject('MVML 预设需要 Python 3.10 或以上版本，请切换解释器或准备新的项目')
    if spec != 'cpu':
        try:
            subprocess.run(['nvidia-smi','-L'],timeout=10,check=True)
        except (OSError, subprocess.SubprocessError):
            reject('未能验证 NVIDIA 驱动，请检查 GPU 或选择 CPU 构建')
    science = __MVML__
if not info['venv'] and not info['hasVenv']:
    reject('缺少 Python venv 模块，请先在运行环境中查看系统依赖')
if mode in ('pip','package','requirements','smoke') and not info['venv']:
    reject('项目虚拟环境已变更，请重新初始化')
if mode == 'requirements' and not info['requirements']:
    reject('请核对项目根目录的 requirements.txt')
if mode == 'smoke' and not info['ready']:
    reject('请先初始化项目')
out = Path(os.environ.get('VELA_OUTPUT_DIR',''))
if out.parent != root/'outputs' or out.resolve()!=out:
    reject('请从项目根目录提交任务并使用独立输出目录')
check(out)

def run(*args):
    subprocess.run([str(py),'-I','-B',*args],check=True)

for folder in (*dirs, out):
    folder.mkdir(mode=0o700,exist_ok=True)
    check(folder)
if not info['venv']:
    print('创建项目 .venv')
    env.mkdir(mode=0o700)
    subprocess.run([sys.executable,'-I','-S','-B','-m','venv','--without-pip','.venv'],check=True)
else:
    print('复用已有项目 .venv')
run('-c', "import sys,pathlib; sys.exit(0 if pathlib.Path(sys.prefix).resolve()==pathlib.Path('.venv').resolve() and sys.prefix!=sys.base_prefix else '虚拟环境校验失败')")
if not module.exists():
    with module.open('xb') as f:
        f.write(source)
if module.read_bytes() != source:
    reject('项目运行库发生变更')
if mode != 'smoke':
    os.environ['PIP_CONFIG_FILE'] = os.devnull
    if not info.get('pip'):
        can_bootstrap = subprocess.call([str(py),'-I','-B','-c','import ensurepip'],stderr=subprocess.DEVNULL)==0
        if can_bootstrap:
            print('使用 Python 自带的离线 pip 安装包')
            rc = subprocess.call([str(py),'-I','-B','-m','ensurepip','--default-pip'])
            if rc and mode!='base':
                reject('pip 准备失败，请检查上方日志')
        elif mode!='base':
            reject('缺少 ensurepip，请检查系统 Python 的 venv 支持')
        else:
            print('未找到 ensurepip，继续使用标准库')
    if mode in ('science','mvml','package','requirements'):
        deps = science if mode in ('science','mvml') else ['-r','./requirements.txt'] if mode=='requirements' else ['--',spec]
        print('将指定依赖安装到项目 .venv')
        pip = ['-m','pip','--isolated','--disable-pip-version-check','--require-virtualenv','--no-input','--no-cache-dir']
        if mode=='mvml':
            channel = 'https://download.pytorch.org/whl/'+spec
            print('安装 PyTorch __TORCH__+'+spec)
            run(*pip,'install','--only-binary=:all:','--index-url',channel,'torch==__TORCH__+'+spec)
        run(*pip,'install',*deps)
        if mode=='mvml':
            run(*pip,'check')
    if mode=='pip':
        run('-m','pip','--version')

os.environ['MPLBACKEND']='Agg'
if mode in ('science','mvml'):
    cache=runtime/'matplotlib'
    check(cache)
    cache.mkdir(mode=0o700,exist_ok=True)
    os.environ['MPLCONFIGDIR']=str(cache.absolute())
    run('-c','import numpy, scipy, pandas, matplotlib.pyplot, PIL, tqdm, sklearn')
    print('科学计算与绘图库导入成功')
if mode=='mvml':
    run('-c', r"""
import sys, h5py, yaml, scipy.io, torch
backend=sys.argv[1]
print('PyTorch',torch.__version__,'CUDA runtime',torch.version.cuda)
if backend=='cpu' and torch.version.cuda is not None:
    raise SystemExit('期望 CPU 构建，请检查 torch 安装结果')
if backend!='cpu':
    if not torch.cuda.is_available() or backend!='cu'+str(torch.version.cuda).replace('.',''):
        raise SystemExit('CUDA 运行检查失败，请核对驱动版本和 GPU 可见性')
    print('GPU',torch.cuda.get_device_name(0),'张数',torch.cuda.device_count())
device='cpu' if backend=='cpu' else 'cuda:0'
x=torch.ones((4,2),device=device,requires_grad=True)
(x.T@x).sum().backward()
if not torch.isfinite(x.grad).all().item():
    raise SystemExit('反向传播检查失败')
print('MVML 矩阵运算与反向传播检查通过',device)
""",spec)
# Import from the verified module without project-local import shadowing.
os.environ['VELA_PROJECT_ROOT']=str(root)
run('-c', r"""
import json, os, sys
from pathlib import Path
sys.path.insert(0,str(Path('.vela/runtime').absolute()))
from vela_runtime import save_metrics, line_plot
values=[1.0,0.76,0.56,0.46,0.43,0.30,0.27,0.19]
graph=line_plot(values, 'smoke.png')
record=save_metrics({'smoke_test':True,'example_points':len(values),'example_last_value':values[-1]})
if graph.read_bytes()[:8] != bytes.fromhex('89504e470d0a1a0a') or not json.loads(record.read_bytes())['smoke_test']:
    raise SystemExit('输出文件校验失败')
print('标准库示例通过，已生成 smoke.png 和 metrics.json。数据为演示序列。')
""")
with tempfile.NamedTemporaryFile(dir=runtime,delete=False) as f:
    f.write(signature())
os.replace(f.name,marker)
print('项目运行环境已通过自测')
`.replace('__SCIENCE__',JSON.stringify(sciencePackages)).replace('__MVML__',JSON.stringify(mvmlPackages)).replaceAll('__TORCH__',torchVersion)

export function runtimeCommand(mode='base', spec='') {
  if (mode==='mvml' && (typeof spec!=='string'||!Object.prototype.hasOwnProperty.call(torchChannels,spec))) throw Error('请选择支持的 PyTorch 构建')
  if (!['base','science','mvml','smoke','pip','package','requirements'].includes(mode)) throw Error('未知环境操作')
  if (mode==='package' && (typeof spec!=='string' || !/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?(?:==[A-Za-z0-9][A-Za-z0-9_.+!-]*)?$/.test(spec) || spec.length>200))
    throw Error('请输入一个包名，可用 == 指定版本。')
  return `# Vela · ${mode}
${choose}
[ -n "$python_bin" ] || { echo '需要 Python 3.8 或更新版本' >&2; exit 1; }
"$python_bin" -I -S -B -u - <<'VELA_INIT'
inspecting=False
mode=${JSON.stringify(mode)}
spec=${JSON.stringify(mode==='package'||mode==='mvml'?spec:'')}
${inspect}
${provision}
VELA_INIT`
}

// Invoked only from a reviewed foreground action. External environments
// remain untouched. The job log carries diagnostics even if imports fail.
export const verifyEnvironmentCommand = String.raw`# MVML · 检查当前环境，不安装软件包
python3 -I -B - <<'VELA_CHECK_ENV'
import sys, os, importlib, json, platform
from pathlib import Path
print("解释器", sys.executable, "Python", platform.python_version())
result = {}
failed = []
for name in ('numpy', 'scipy.io', 'sklearn', 'h5py', 'torch'):
    try:
        mod = importlib.import_module(name)
        root = name.split('.')[0]
        result[root] = str(sys.modules[root].__version__)
        print(root, result[root])
        if name == 'torch':
            result['cuda_available'] = mod.cuda.is_available()
            result['cuda_runtime'] = mod.version.cuda or 'CPU'
            result['gpu_count'] = mod.cuda.device_count()
            device='cuda:0' if result['cuda_available'] else 'cpu'
            print('CUDA runtime', result['cuda_runtime'], 'GPU', result['gpu_count'], '验证设备', device)
            a = mod.ones((4, 2), device=device, requires_grad=True)
            (a.T @ a).sum().backward()
            if not mod.isfinite(a.grad).all().item():
                raise RuntimeError('反向传播失败')
    except Exception as exc:
        print(name, type(exc).__name__, str(exc)[:300])
        failed.append(name)
result['mvml_ready'] = not failed
with (Path(os.environ['VELA_OUTPUT_DIR']) / 'metrics.json').open('x') as f:
    json.dump(result, f, allow_nan=False)
if failed:
    raise SystemExit('需要检查的依赖 ' + ', '.join(failed))
print('MVML 核心依赖与反向传播检查通过')
VELA_CHECK_ENV`
