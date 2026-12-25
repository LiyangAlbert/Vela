// Vela • SSH workflows. The only dependency is api('exec', {cmd, timeout}).
// Keep all user data in shell positional parameters, separate from scripts.
import {gpuScript, decodeGpuProcesses} from './gpu-processes.js'
const utf8 = new TextEncoder()
const decoder = new TextDecoder()
function quote(value) {
  if (typeof value !== 'string' || value.includes('\0')) throw Error('参数中包含无效字符')
  return "'" + value.replaceAll("'", "'\\''") + "'"
}
function pack(value) {
  const bytes = utf8.encode(value)
  let text = ''
  for (let offset=0; offset<bytes.length; offset+=8192) text+=String.fromCharCode(...bytes.subarray(offset,offset+8192))
  return btoa(text)
}
const unpack = b64 => decoder.decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))
const numeric = text => typeof text === 'string' && /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : null
function checkId(id) {
  if (typeof id !== 'string' || !/^\d{13}-[a-f0-9]{16}$/.test(id)) throw Error('任务编号无效')
  return id
}

const base = `
saved_locale=$LC_ALL
export LC_ALL=C
set -f
unset CDPATH
fail(){ printf '%s\\n' "$1" >&2; exit 64; }
field(){ printf '\\nVELA1:%s:' "$1"; printf '%s' "$2" | base64 | tr -d '\\n'; printf '\\n'; }
cd -- "$1" || fail '项目目录无法访问'
shift
`
async function remote(api, root, script, args = [], timeout = 15) {
  if (typeof root !== 'string' || !root.startsWith('/')) throw Error('请选择远程绝对路径')
  const cmd = ['exec bash --noprofile --norc -c', quote(base + script), 'vela', quote(root), ...args.map(quote)].join(' ')
  const {out, err, code, truncated} = await api('exec', {cmd, timeout})
  if (truncated) throw Error('服务器响应过长，请精简项目记录')
  if (code !== 0) throw Object.assign(Error((err || out || '远程操作失败').trim().slice(-1200)), {exitCode:code})
  const result = Object.create(null)
  for (const m of out.matchAll(/^VELA1:([a-zA-Z0-9_-]+):([a-zA-Z0-9+/=]*)$/gm)) result[m[1]] = unpack(m[2])
  if (!('ok' in result)) throw Error('未收到完整的服务器响应，请检查远程 Bash 及 coreutils')
  return result
}

// All automatic inspection is read-only. In particular the periodic dashboard
// never executes a project-supplied interpreter, activation script, pip or .pth.
const directories = `
owned_dir() { [ -d "$1" ] && [ ! -L "$1" ] && [ -O "$1" ]; }
project_venv() {
  owned_dir .venv && owned_dir .venv/bin &&
  [ -f .venv/pyvenv.cfg ] && [ ! -L .venv/pyvenv.cfg ] &&
  [ -f .venv/bin/python ] && [ -x .venv/bin/python ]
}
`
// A selected prefix is a local, user-approved preference. Never source
// activation scripts or run a prefix interpreter for metadata discovery.
function prefixArgs(env,detect=false) {
  if (env==null) return ['','']
  const path=normalizeRoot(env.path)
  if (path==='/'||path.includes(':')||utf8.encode(path).length>2048) throw Error('环境路径须为不含冒号的绝对目录，最大 2048 字节')
  if (!['conda','venv'].includes(env.kind) && !(detect&&!env.kind)) throw Error('请选择 Conda 或 venv 环境')
  return [path,env.kind||'']
}
const validatePrefix=`
verify_prefix(){
  local p=$1
  [ -n "$p" ] && [ "$(cd -P -- "$p" 2>/dev/null && pwd -P)" = "$p" ] &&
    [ -d "$p/bin" ] && [ ! -L "$p/bin" ] || fail '环境路径不存在或含有链接，请使用真实路径'
  for pyname in python python3; do
    [ -f "$p/bin/$pyname" ] && [ -x "$p/bin/$pyname" ] || fail "所选环境缺少可执行的 bin/$pyname，请重新选择环境"
  done
  if [ -f "$p/pyvenv.cfg" ] && [ ! -L "$p/pyvenv.cfg" ]; then
    env_kind=venv
  elif [ -d "$p/conda-meta" ] && [ ! -L "$p/conda-meta" ]; then
    env_kind=conda
  else fail '未找到 pyvenv.cfg 或 conda-meta，请核对环境路径'; fi
  [ -z "$2" ] || [ "$env_kind" = "$2" ] || fail '环境类型已变化，请重新选择环境'
}
`
const limitFunction = `
limit(){ if command -v timeout >/dev/null; then timeout -k 1 "$@"; else shift; "$@"; fi; }
`
const inventory = directories + limitFunction + `
py=$(type -P python3 || type -P python || :)
project=0
if project_venv; then
  project=1
  version=$(head -c 16384 .venv/pyvenv.cfg | awk -F= '/^version(_info)?[[:space:]]*=/{gsub(/[[:space:]]/,"",$2);print $2;exit}')
  [[ "$version" =~ ^[0-9]+([.][0-9]+){1,4} ]] && version="\${BASH_REMATCH[0]}" || version=''
  field python "Python \${version:-.venv}"
  field executable "\${PWD%/}/.venv/bin/python"
  field project yes
elif [ -n "$py" ]; then
  field python "$(limit 3 "$py" --version 2>&1 | head -n1)"
  field executable "$py"
fi
`
export async function probe(api, root) {
  const v = await remote(api, root, `
cpu_read(){ awk '/^cpu / {printf "%.0f %.0f", $2+$3+$4+$5+$6+$7+$8+$9, $5+$6; exit}' /proc/stat; }
first=$(cpu_read)
` + inventory + `
field host "$(hostname 2>/dev/null || uname -n)"
os=$(awk '/^PRETTY_NAME=/{sub(/^PRETTY_NAME=/,"");gsub(/^"|"$/,"");print;exit}' /etc/os-release 2>/dev/null)
field os "\${os:-$(uname -sr)}"
field ram "$(awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} /^MemFree:/{f=$2} END{if(t>0) print int((t-(a?a:f))/1024), int(t/1024)}' /proc/meminfo 2>/dev/null)"
field disk "$(df -Pk . 2>/dev/null | awk 'NR==2{gsub(/%/,"",$5);print $5}')"
field cores "$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN)"
sleep 0.18
field cpu "$(awk -v x="$first" -v y="$(cpu_read)" 'BEGIN{split(x,a);split(y,b);t=b[1]-a[1];if(t>0)printf "%.1f", 100*(t-b[2]+a[2])/t}')"
if type -P nvidia-smi >/dev/null; then
  field gpu "$(limit 5 nvidia-smi --query-gpu=index,name,memory.used,memory.total,utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | head -n 128)"
fi
if type -P git >/dev/null; then
  field git "$(git --version 2>/dev/null)"
  repo(){ git --no-pager --no-optional-locks -c core.fsmonitor=false -c safe.bareRepository=explicit -c log.showSignature=false "$@" 2>/dev/null; }
  field branch "$(repo symbolic-ref --short HEAD)"
  field commit "$(repo rev-parse --short --verify HEAD)"
fi
field ok yes`)
  const [mem, memTotal] = (v.ram || '').split(' ').map(numeric)
  const gpus = (v.gpu || '').split('\n').flatMap(row => {
    const cells = row.split(/,\s*/)
    if (cells.length < 5) return []
    const [used,total,util,temp] = cells.splice(-4).map(numeric)
    const index = cells.length>1 ? numeric(cells[0]) : null
    if(Number.isSafeInteger(index)) cells.shift()
    return [{index,name:cells.join(', '),used,total,util,temp}]
  })
  return {host:v.host || '', os:v.os || '', cpu:numeric(v.cpu), cores:numeric(v.cores), mem:mem ?? null,
    memTotal:memTotal ?? null, disk:numeric(v.disk), gpus, python:v.python || '', executable:v.executable || '',
    git:v.git || '', branch:v.branch || '', commit:v.commit || '', project:v.project === 'yes'}
}

// Only requested while viewing the monitor. Keep process paths out of probe(),
// its historical samples, and project handoff data.
export async function gpuProcesses(api, root) {
  return decodeGpuProcesses(await remote(api, root, limitFunction + gpuScript, [], 8))
}

const externalInventory=limitFunction + validatePrefix + `
verify_prefix "$1" "$2"
field kind "$env_kind"
field executable "$1/bin/python"
env_version=$(
  if [ "$env_kind" = venv ]; then
    head -c 16384 "$1/pyvenv.cfg" | awk -F= '/^version(_info)?[[:space:]]*=/{gsub(/[[:space:]]/,"",$2);print $2;exit}'
  else
    set +f
    for f in "$1"/conda-meta/python-[0-9]*.json "$1"/lib/python[0-9]*; do
      if [[ "\${f##*/}" =~ ^python-?([0-9]+[.][0-9]+([.][0-9]+)?) ]]; then printf '%s' "\${BASH_REMATCH[1]}"; break; fi
    done
  fi
)
if [[ "$env_version" =~ ^[0-9]+([.][0-9]+){1,4} ]]; then field python "Python \${BASH_REMATCH[0]}"; fi
`
export async function environments(api, root, env=null,{brief=false}={}) {
  const args=prefixArgs(env,true)
  const v = await remote(api, root, (env==null?inventory:externalInventory) + `
if [ -n "$1" ] || [ "$project" = 1 ]; then
  prefix=\${1:-.venv}
  field packages "$(
    set +f
    for site in "$prefix"/lib/python*/site-packages "$prefix"/lib/pypy*/site-packages; do
      [ -d "$site" ] && [ ! -L "$site" ] && [ ! -L "\${site%/*}" ] && [ ! -L "$prefix/lib" ] || continue
      for dist in "$site"/*.dist-info; do
        [ -d "$dist" ] && [ ! -L "$dist" ] || continue
        pkg=\${dist##*/}; pkg=\${pkg%.dist-info}
        if [[ "$pkg" =~ ^[a-zA-Z0-9._]+-[a-zA-Z0-9._+!]+$ ]]; then
          printf '%s==%s\\n' "\${pkg%-*}" "\${pkg##*-}"
        fi
      done
    done | head -c 131072)"
elif [ -n "$py" ]; then
  export PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_INPUT=1
  field pip "$(limit 4 "$py" -I -m pip --version 2>/dev/null | head -n1)"
  field packages "$(limit 10 "$py" -I -m pip list --format=freeze --no-color 2>/dev/null | head -c 131072)"
fi
if [ "$3" != quick ]; then
bin=$(type -P conda || :)
if [ -z "$bin" ]; then
  for b in "$HOME/miniconda3" "$HOME/anaconda3" "$HOME/miniforge3" "$HOME/mambaforge" /opt/conda /opt/miniconda3; do
    if [ -x "$b/bin/conda" ]; then bin="$b/bin/conda"; break; fi
  done
fi
if [ -n "$bin" ]; then
  field condaBin "$bin"
  field conda "$(CONDA_NO_PLUGINS=true limit 8 "$bin" env list --json 2>/dev/null | head -c 65536)"
fi
if [ -f "$HOME/.conda/environments.txt" ]; then field envlist "$(head -c 65536 "$HOME/.conda/environments.txt")"; fi
fi
if type -P nvcc >/dev/null; then
  field cuda "$(limit 3 nvcc --version 2>/dev/null | awk '/release/{print;exit}')"
elif type -P nvidia-smi >/dev/null; then
  field cuda "$(limit 4 nvidia-smi 2>/dev/null | grep -oE 'CUDA Version: [0-9.]+' | head -n1)"
fi
field ok yes`, [...args,brief?'quick':'full'], 38)
  let envs = []
  try { envs = JSON.parse(v.conda).envs || [] } catch {}
  const conda = [...new Set([...(Array.isArray(envs) ? envs : []), ...(v.envlist || '').split(/\r?\n/)]
    .filter(item => typeof item === 'string' && item.startsWith('/')))]
  const localPip = v.packages?.match(/^pip==([^\n]+)$/im)
  return {project:v.project === 'yes', selected:env!=null,kind:v.kind||(v.project==='yes'?'venv':'system'), python:v.python || '', executable:v.executable || '',
    pip:v.pip || (localPip ? 'pip ' + localPip[1] : ''), cuda:v.cuda || '',
    packages:v.packages || '', conda, condaBin:v.condaBin || ''}
}

const checkTree = `
umask 077
for part in .vela .vela/jobs; do
  if [ -L "$part" ] || { [ -e "$part" ] && { [ ! -d "$part" ] || [ ! -O "$part" ]; }; }; then
    fail '任务记录目录不是当前用户的普通目录'
  fi
done
`
const jobDir = checkTree + `
id=$1; dir=.vela/jobs/$id
[ -d "$dir" ] && [ -O "$dir" ] && [ ! -L "$dir" ] || fail '任务记录不存在'
`
// PID, process group, session, boot ID, Linux process start tick, UID and command
// arguments must all agree. Never trust a naked PID from a transferred project.
const alive = `
read -r boot </proc/sys/kernel/random/boot_id || boot=''
alive() {
  local ticks known line arg last prior
  [ -f "$dir/pid" ] && [ ! -L "$dir/pid" ] || return 1
  read -r pid ticks known < "$dir/pid" || return 1
  [[ "$pid" =~ ^[1-9][0-9]{0,8}$ && "$pid" -gt 1 && -n "$boot" && "$known" = "$boot" ]] || return 1
  [ -O "/proc/$pid" ] || return 1
  read -r line < "/proc/$pid/stat" 2>/dev/null || return 1
  set -- \${line##*) }
  [[ "$1" != Z && "$3" = "$pid" && "$4" = "$pid" && "\${20}" = "$ticks" ]] || return 1
  while IFS= read -r -d '' arg; do prior=$last; last=$arg; done < "/proc/$pid/cmdline" 2>/dev/null
  [[ "$prior" = vela-job && "$last" = "$id" ]]
}
`
const prepare = validatePrefix + `export VELA_PROJECT_ROOT="$PWD" VELA_JOB_ID="$1" MPLBACKEND=Agg
export VELA_USE_VENV=0 VELA_USE_RUNTIME=0 VELA_ENV_PREFIX= VELA_ENV_KIND=system
work=.
if [ "$5" != . ]; then
  work=".vela/releases/$5"
  owned_dir .vela/releases && owned_dir "$work" || fail '版本路径不是当前用户的普通目录'
fi
if [ "$6" = 0 ]; then
  if [ -L .vela/runtime ]; then fail '项目运行库不能为符号链接'; fi
  if [ -n "$7" ]; then
    verify_prefix "$7" "$8"
    VELA_ENV_KIND=$env_kind
    VELA_ENV_PREFIX=$7
    VELA_USE_VENV=1
  else
    if [ -L .venv ] || [ -L .venv/bin ] || [ -L .venv/pyvenv.cfg ]; then fail '项目环境包含不安全的符号链接'; fi
    if project_venv; then
      VELA_ENV_KIND=venv
      VELA_ENV_PREFIX="\${PWD%/}/.venv"
      VELA_USE_VENV=1
    fi
  fi
  if owned_dir .vela/runtime; then VELA_USE_RUNTIME=1; fi
  if [[ "$PWD" = *:* && ( "$VELA_USE_VENV" = 1 || "$VELA_USE_RUNTIME" = 1 ) ]]; then
    fail '项目路径包含冒号，无法安全启用 Python 环境'
  fi
fi
if [ "$work" = . ]; then export VELA_WORKDIR="$PWD"; else export VELA_WORKDIR="\${PWD%/}/$work"; fi
export VELA_OUTPUT_DIR="\${VELA_WORKDIR%/}/outputs/$1"
outputs="$work/outputs"
if [ -L "$outputs" ] || { [ -e "$outputs" ] && ! owned_dir "$outputs"; }; then
  fail '输出路径不是当前用户的普通目录'
fi
`
const activate = `
  if [ "$VELA_USE_VENV" = 1 ]; then
    [ -x "$VELA_ENV_PREFIX/bin/python" ] && [ -x "$VELA_ENV_PREFIX/bin/python3" ] || { printf '%s\\n' '所选环境不可用，请重新检查' >&2; exit 64; }
    unset PYTHONHOME VIRTUAL_ENV CONDA_PREFIX CONDA_DEFAULT_ENV
    if [ "$VELA_ENV_KIND" = conda ]; then
      export CONDA_PREFIX="$VELA_ENV_PREFIX" CONDA_DEFAULT_ENV="\${VELA_ENV_PREFIX##*/}"
    else
      export VIRTUAL_ENV="$VELA_ENV_PREFIX"
    fi
    export PATH="$VELA_ENV_PREFIX/bin:$PATH"
  fi
  if [ "$VELA_USE_RUNTIME" = 1 ]; then
    export PYTHONPATH="\${VELA_PROJECT_ROOT%/}/.vela/runtime\${PYTHONPATH:+:$PYTHONPATH}"
  fi
  unset VELA_USE_RUNTIME VELA_USE_VENV VELA_WORKDIR VELA_ENV_KIND VELA_ENV_PREFIX
`
const worker = `
dir="$VELA_PROJECT_ROOT/.vela/jobs/$1"
pid=$BASHPID
read -r boot </proc/sys/kernel/random/boot_id || exit 72
read -r line < "/proc/$pid/stat" || exit 72
set -f
set -- \${line##*) }
[[ "$3" = "$pid" && "$4" = "$pid" && -n "\${20}" ]] || exit 72
interrupted=0
trap 'interrupted=1' TERM
printf '%s %s %s\\n' "$pid" "\${20}" "$boot" >"$dir/pid.tmp" && mv -f -- "$dir/pid.tmp" "$dir/pid" || exit 72
# Publish the record only once this process owns an independent session.
mv -f -- "$dir/started.tmp" "$dir/started" || exit 72
export PYTHONUNBUFFERED=1 PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
(
  cd -- "$VELA_WORKDIR" || exit 72
${activate}
  exec "$BASH" --noprofile --norc "$dir/command"
)
rc=$?
[ "$interrupted" = 1 ] && rc=143
printf '%s %s\\n' "$rc" "$interrupted" >"$dir/result.tmp" && mv -f -- "$dir/result.tmp" "$dir/result"
exit "$rc"
`

const release = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/
const legacyLaunch = /^export VELA_PROJECT_ROOT="\$PWD"\ncd -- '\.vela\/releases\/([a-zA-Z0-9_-]+)' \|\| exit 1\n/
function normalizeRoot(root) {
  if (typeof root !== 'string' || !root.startsWith('/') || /[\x00-\x1f\x7f]/.test(root) || root.split('/').some(x => x === '..' || x === '.')) throw Error('请选择远程绝对路径')
  return root.replace(/\/{2,}/g,'/').replace(/\/$/,'') || '/'
}
function locationFor(root,id,version='.',system=false) {
  const base = normalizeRoot(root)
  if (version !== '.' && !release.test(version)) throw Error('工作目录不属于当前项目的部署版本')
  const cwd = version === '.' ? base : base.replace(/\/$/,'')+'/.vela/releases/'+version
  return {cwd,system,outputDir:cwd.replace(/\/$/,'')+'/outputs/'+id}
}

// Project terminals are fresh PTYs, never commands pasted into an unknown
// foreground program. Preview this exact script and obtain consent first.
export function terminalPlan(root, cwd,env=null) {
  root = normalizeRoot(root)
  const prefix = root.replace(/\/$/,'') + '/.vela/releases/'
  const candidate = cwd?.startsWith(prefix) ? cwd.slice(prefix.length) : ''
  const version = release.test(candidate) ? candidate : '.'
  const id = 'debug-' + crypto.randomUUID()
  const where = locationFor(root,id,version)
  const script = `set -e
fail(){ printf '%s\\n' "$1" >&2; exit 64; }
unset CDPATH
keepmask=$(umask)
umask 077
cd -- ${quote(root)}
[ "$(pwd -P)" = "$PWD" ] || fail '请选择真实项目路径'
set -- ${quote(id)} '' '' '' ${quote(version)} 0 ${prefixArgs(env).map(quote).join(' ')}
${directories}
if [ -L .vela ] || { [ -e .vela ] && ! owned_dir .vela; }; then fail '项目配置目录不可用'; fi
${prepare}
mkdir -p -- "$outputs" && owned_dir "$outputs" || fail '无法创建项目输出目录'
mkdir -- "$VELA_OUTPUT_DIR"
umask "$keepmask"
cd -- "$VELA_WORKDIR"
${activate}
export PYTHONUNBUFFERED=1 PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
export PS1='(Vela) \\w \\$ '
exec "$BASH" --noprofile --norc -i`
  const init = 'exec bash --noprofile --norc -c ' + quote(script)
  if (utf8.encode(init).length > 8192) throw Error('项目路径过长，无法开启调试环境')
  return {...where, init, script, env}
}

// Losing the SSH reply is not a reason to execute arbitrary user code twice.
// Only the detached worker publishes "started". Read that same job's receipt
// once if the transport failed, using the original session and project.
async function launch(api,root,script,args) {
  try {
    return await remote(api,root,script,args)
  } catch (error) {
    if (error?.exitCode === 64) throw error // Explicit preflight rejection.
    const id=args[0]
    try {
      return await remote(api,root,jobDir + alive + `
for item in started interpreter; do
  [ -f "$dir/$item" ] && [ ! -L "$dir/$item" ] || exit 75
done
alive || { [ -f "$dir/result" ] && [ ! -L "$dir/result" ]; } || exit 75
IFS= read -r -n 13 start <"$dir/started"
[[ "$start" =~ ^[0-9]{13}$ ]] || exit 75
{ IFS= read -r -n 8 kind; IFS= read -r -n 4096 executable; } <"$dir/interpreter"
field kind "$kind"
field executable "$executable"
field ok "$start"`, [id], 5)
    } catch {
      throw Error('无法确认任务 '+id+' 是否已启动。请重连原项目并核对运行记录，避免重复提交。', {cause:error})
    }
  }
}

export async function runJob(api,root,cmd,label='',options={}) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.includes('\0') || utf8.encode(cmd).length > 24576) throw Error('请输入有效的运行命令（最多 24 KB）')
  root=normalizeRoot(root)
  const cwd=normalizeRoot(options?.cwd || root), system=options?.system===true
  const prefix=root.replace(/\/$/,'')+'/.vela/releases/'
  const version=cwd===root?'.':cwd.startsWith(prefix)?cwd.slice(prefix.length):''
  const started=Date.now()
  const id=checkId(started + '-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''))
  const where=locationFor(root,id,version,system)
  const args=prefixArgs(system?null:options?.env)
  if (where.cwd !== cwd) throw Error('请选择项目根目录或当前项目的版本目录')
  label = (String(label).trim() || cmd.trim().split('\n')[0]).slice(0,120)
  if (label.includes('\0')) throw Error('任务名称中包含无效字符')
  const result = await launch(api,root,checkTree + directories + `
for tool in setsid nohup bash mv base64; do type -P "$tool" >/dev/null || fail "服务器缺少 $tool"; done
[ -r /proc/sys/kernel/random/boot_id ] || fail '此主机缺少 Linux 进程标识，无法安全管理后台任务'
[ "$(pwd -P)" = "$PWD" ] || fail '项目路径中含有符号链接，请选择真实路径'
${prepare}
mkdir -p -- .vela/jobs "$outputs" && owned_dir .vela && owned_dir .vela/jobs && owned_dir "$outputs" || fail '无法创建任务目录'
dir=.vela/jobs/$1
mkdir -- "$dir" && mkdir -- "$VELA_OUTPUT_DIR" || fail '无法创建独立的运行目录'
printf '%s' "$2" | base64 -d > "$dir/command" && printf '%s' "$3" > "$dir/label" || fail '无法保存运行命令'
printf '%s %s\\n' "$5" "$6" > "$dir/context" || fail '无法记录运行目录'
if [ -n "$VELA_ENV_PREFIX" ]; then python_path="$VELA_ENV_PREFIX/bin/python"
else python_path=$(type -P python3 || type -P python || :); fi
printf '%s\\n%s\\n' "$VELA_ENV_KIND" "$python_path" >"$dir/interpreter" || fail '无法记录解释器'
start=$(date +%s%3N)
[[ "$start" =~ ^[0-9]{13}$ ]] || start=$4
printf '%s\\n' "$start" >"$dir/started.tmp" || fail '无法记录开始时间'
if [ -n "$saved_locale" ]; then export LC_ALL="$saved_locale"; else unset LC_ALL; fi
trap '' HUP
nohup setsid bash --noprofile --norc -c ${quote(worker)} vela-job "$1" </dev/null >>"$dir/log" 2>&1 &
disown "$!" 2>/dev/null || :
for ((i=0; i<60; i++)); do
  if [ -s "$dir/started" ]; then
    field kind "$VELA_ENV_KIND"
    field executable "$python_path"
    field ok "$start"
    exit 0
  fi
  sleep 0.05
done
exit 75`, [id,pack(cmd),label,String(started),version,system?'1':'0',...args])
  return {id,cmd,label,started:Number(result.ok) || started,environment:jobEnvironment(result.kind,result.executable),...where}
}

// Job records are display-only. Never use their paths to select or execute a
// Python automatically, including when rerunning a historical command.
function jobEnvironment(kind,executable=''){
  if(!['conda','venv','system'].includes(kind))return null
  if(!executable && kind==='system')return {kind,path:'',executable:''}
  try {if(normalizeRoot(executable)!==executable)return null}catch{return null}
  if(kind!=='system'&&!executable.endsWith('/bin/python'))return null
  return {kind,executable,path:kind==='system'?'':executable.slice(0,-11)}
}

export async function listJobs(api, root) {
  const data = await remote(api, root, checkTree + alive + `
printf '\\nVELA1:jobs:'
if [ -d .vela/jobs ]; then
  set +f; total=0
  for id in $(cd .vela/jobs && printf '%s\\n' [0-9]*-* | grep -Ex '[0-9]{13}-[0-9a-f]{16}' | sort -r | head -n 100); do
    set -f
    dir=.vela/jobs/$id
    [ -d "$dir" ] && [ -O "$dir" ] && [ ! -L "$dir" ] || continue
    good=1
    for item in command label started; do
      [ -f "$dir/$item" ] && [ ! -L "$dir/$item" ] || good=0
    done
    [ "$good" = 1 ] || continue
    state=unknown; code=''; stopped=''
    if [ ! -e "$dir/result" ] && alive; then state=running
    elif [ -f "$dir/result" ] && [ ! -L "$dir/result" ]; then
      read -r code stopped <"$dir/result"
      if [[ "$code" =~ ^[0-9]{1,3}$ ]]; then
        if [ "$stopped" = 1 ]; then state=stopped
        elif [ "$code" = 0 ]; then state=success
        else state=failed; fi
      else code=''; fi
    fi
    IFS= read -r -d '' -n 13 started <"$dir/started"
    IFS= read -r -d '' -n 480 label <"$dir/label"
    IFS= read -r -d '' -n 24576 cmd <"$dir/command"
    version=;system=0
    if [ -f "$dir/context" ] && [ ! -L "$dir/context" ]; then
      read -r -n 180 version system <"$dir/context"
    fi
    kind=;executable=
    if [ -f "$dir/interpreter" ] && [ ! -L "$dir/interpreter" ]; then
      { IFS= read -r -n 8 kind; IFS= read -r -n 4096 executable; } <"$dir/interpreter"
    fi
    total=$((total + 800 + \${#cmd} + \${#executable}))
    [ "$total" -le 1460000 ] || break
    printf '%s\\0' "$id" "$state" "$code" "$started" "$label" "$cmd" "$version" "$system" "$kind" "$executable"
  done
fi | base64 | tr -d '\\n'
field ok yes`, [], 20)
  const fields = data.jobs.split('\0'), jobs = []
  for (let i = 0; i + 9 < fields.length; i += 10) {
    const [id,status,code,started,label,cmd,version,system,kind,executable] = fields.slice(i, i + 10)
    checkId(id)
    const legacy = !version && cmd.match(legacyLaunch)?.[1]
    const where = locationFor(root,id,release.test(version) ? version : legacy && release.test(legacy) ? legacy : '.',system === '1')
    if (!version || (version !== '.' && !release.test(version))) where.outputDir = ''
    jobs.push({id,status,code:numeric(code),started:numeric(started) || Number(id.split('-')[0]),label,cmd,environment:jobEnvironment(kind,executable),...where})
  }
  return jobs.sort((a,b) => b.started - a.started)
}

export async function getLog(api, root, id) {
  const data = await remote(api,root,jobDir + `
[ -f "$dir/log" ] && [ ! -L "$dir/log" ] || fail '任务日志不可用'
printf '\\nVELA1:log:'
tail -c 65536 "$dir/log" | base64 | tr -d '\\n'
field ok yes`, [checkId(id)])
  return data.log
}

export async function stopJob(api, root, id) {
  await remote(api, root,jobDir + alive + `
[ ! -e "$dir/result" ] && alive || fail '任务已结束或进程身份无法核验，未发送停止信号'
kill -TERM -- "-$pid" || fail '无法向当前任务发送停止信号'
for ((i=0; i<40; i++)); do
  if [ -f "$dir/result" ] || ! alive; then field ok yes; exit 0; fi
  sleep 0.1
done
fail '已发送停止请求，进程仍在退出。请稍后刷新任务状态。'`, [checkId(id)])
}
