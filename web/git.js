import "./git.css"
import { $, $$, ic, esc, pageTitle, empty, state, scoped, act, quote, decide, toast } from "./ui.js"
import { redact, safe } from "./capsule.js"

let trusted='', serial=0, writing=false
const decode=s=>new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(s),x=>x.charCodeAt(0)))
const iconBtn=(name,icon,label,style='')=>'<button type="button" class="btn '+style+'" data-git="'+name+'">'+ic(icon,16)+esc(label)+'</button>'
const blocked=path=> !safe(path) || path.length>1024 || /[\\\ufffd]/.test(path) ||
  path.split('/').some(s=>!s||s==='.'||/^(\.github|\.gitlab|\.gitattributes|\.gitmodules|\.lfsconfig|\.husky|\.vscode|data(sets?)?|indices|index|weights?|checkpoints?|logs?|runs?|outputs?|artifacts?|results?|wandb|secrets?|keys?|private|cache|\.cache|id_rsa.*)$/i.test(s)) ||
  /\.(?:pkl|pickle|pth?|pt|bin|onnx|h5|hdf5|npy|npz|mat|ckpt|safetensors|csv|tsv|parquet|jsonl|xlsx?|dcm|nii|db|sqlite3?|arrow|feather|pdf|docx?|rar|7z|gz|tar|zip|log|exe|so|dll|ipynb)$/i.test(path) ||
  /(?:^|\/)(?:secret|tokens?|passwords?|credentials?|auth|config\.local|api[_-]?key)(?:[.-]|$)/i.test(path)
const sensitive = text => /-----BEGIN [A-Z0-9 -]*PRIVATE KEY-----|(?:sk-(?:proj-|ant-)?|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{14,}|(?:password|passwd|api[_-]?key|access[_-]?token|secret[_-]?key)["']?\s*[:=]\s*["']?[\w./+-]{6,}|https?:\/\/[^\s/]+@/i.test(text)
const flags = [
  'core.fsmonitor=false','safe.bareRepository=explicit','log.showSignature=false',
  'diff.ignoreSubmodules=all','submodule.recurse=false','color.ui=false','core.pager=cat',
  'credential.interactive=false','maintenance.auto=false','gc.auto=0'
].map(x=>'-c '+x).join(' ')
const gate = [
  'set -euo pipefail; export LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=ssh:https GIT_ASKPASS=/bin/false SSH_ASKPASS=/bin/false',
  'export GIT_SSH_COMMAND="ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oForwardAgent=no"',
  'die(){ echo "$*" >&2; exit 1; }',
  'command -v git >/dev/null || die "服务器尚未安装 Git。"',
  'cd -- "$1" || die "项目目录无法访问。"; shift',
  '[ -d .git ] && [ ! -L .git ] || die "请选择包含 .git 的仓库根目录。Vela 不会初始化或修改此目录。"',
  'g(){ command git --no-pager --no-optional-locks '+flags+' "$@"; }',
  'g rev-parse --is-inside-work-tree | grep -qx true || die "当前项目不是 Git 工作区。"',
  'if g config --local --name-only --get-regexp "^(include|includeif|filter|credential|http|url|gpg|diff|alias|protocol)\\.|^core\\.(sshcommand|worktree|gitproxy|hookspath)|^remote\\..*\\.(receivepack|proxy|vcs|mirror)$" >/dev/null; then die "工作区含自定义 Git 执行或网络配置。请在终端核对后操作。"; fi',
  'if g config --name-only --get-regexp "^filter\\..*\\.(clean|smudge|process)$" >/dev/null; then die "检测到 Git 内容过滤器。请在终端管理这个仓库。"; fi',
  'field(){ printf "VGT:%s:" "$1"; base64 | tr -d "\\n"; printf "\\n"; }',
  'branch=$(g symbolic-ref -q --short HEAD || :); head=$(g rev-parse -q --verify HEAD || :); ref=$(g symbolic-ref -q HEAD || :)',
  'up=""; endpoint=""; dest=""; baseoid=""; remote=""',
  'if [ -n "$ref" ] && [ -n "$head" ]; then',
  '  remote=$(g for-each-ref --format="%(upstream:remotename)" "$ref" | head -n1)',
  '  dest=$(g for-each-ref --format="%(upstream:remoteref)" "$ref" | head -n1)',
  '  up=$(g rev-parse --abbrev-ref --symbolic-full-name "@{u}" 2>/dev/null || :)',
  '  baseoid=$(g rev-parse --verify "@{u}" 2>/dev/null || :)',
  '  if [[ "$remote" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$ && "$dest" = refs/heads/* && -n "$baseoid" ]]; then',
  '    url=$(g remote get-url --push --all "$remote" 2>/dev/null || :)',
  '    if [[ "$url" =~ ^(https://[a-zA-Z0-9.-]+(:[0-9]+)?/|ssh://(git@)?[a-zA-Z0-9.-]+(:[0-9]+)?/|git@[a-zA-Z0-9.-]+:)[a-zA-Z0-9_./~-]+$ ]]; then endpoint=$url; fi',
  '  fi',
  'fi',
  'guard(){',
  '  [[ -n "$branch" && "$branch" = "$1" && "$head" = "$2" ]] || die "分支或版本已经发生变化，请刷新后再试。"',
  '  [ ! -f .git/MERGE_HEAD ] && [ ! -d .git/rebase-merge ] && [ ! -d .git/rebase-apply ] || die "合并或变基中，请先在终端完成操作。"',
  '  if g config --get core.hooksPath >/dev/null; then die "检测到自定义 Git 钩子，请使用终端。"; fi',
  '  for hook in .git/hooks/*; do [[ ! -f "$hook" || ! -x "$hook" || "$hook" = *.sample ]] || die "检测到可执行的 Git 钩子，请使用终端。"; done',
  '  if [ -n "$(g ls-files -u | head -c 2000)" ]; then die "存在未解决的合并冲突。"; fi',
  '}',
  'pathcheck(){',
  '  local full=$1',
  '  while [ "$full" != "." ] && [ "$full" != "/" ]; do',
  '    [ ! -L "$full" ] || die "已阻止符号链接。"; [[ "$full" == */* ]] || break; full=${full%/*}',
  '  done',
  '  if [ -e "$1" ]; then [ -f "$1" ] && [ "$(stat -c %s -- "$1")" -le 2097152 ] || die "仅支持 2 MiB 内的普通代码文件。"; fi',
  '}'
].join('\n')
const readStatus = [
  'printf %s "$branch" | field branch; printf %s "$head" | field head; printf %s "$up" | field up',
  'printf %s "$endpoint" | field endpoint; printf %s "$dest" | field dest; printf %s "$baseoid" | field baseoid',
  'g status --porcelain=v1 -z --no-renames --ignore-submodules=all -uall -- . ":(exclude).vela" ":(exclude).venv" ":(exclude)node_modules" ":(exclude)__pycache__" | head -c 220000 | field changes',
  'if [ -n "$head" ]; then g log -8 --no-decorate --date=short --format="%h%x00%ad%x00%<(150,trunc)%s%x00" | field history; fi',
  'if [ -n "$baseoid" ]; then g rev-list --left-right --count "$baseoid...$head" | field delta; fi'
].join('\n')
const fileDiff = [
  'export GIT_LITERAL_PATHSPECS=1; pathcheck "$1"',
  'if [ -n "$head" ] && { g ls-files --error-unmatch -- "$1" >/dev/null 2>&1 || g cat-file -e "$head:$1" 2>/dev/null; }; then',
  '  g diff --no-color --no-ext-diff --no-textconv --no-renames "$head" -- "$1"',
  'else',
  '  g diff --no-index --no-color --no-ext-diff --no-textconv -- /dev/null "$1" || [ "$?" = 1 ]',
  'fi'
].join('\n')
const commit = [
  'guard "$1" "$2"; shift 2; msg=$1; shift; export GIT_LITERAL_PATHSPECS=1',
  'for path; do pathcheck "$path"; done',
  'for path; do if [ -f "$path" ] && ! g ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then g add --intent-to-add -- "$path"; fi; done',
  'g commit --only -m "$msg" -- "$@"'
].join('\n')
const pushGuard = [
  'guard "$1" "$2"; [[ "$baseoid" = "$3" && "$endpoint" = "$4" && "$dest" = "$5" && -n "$endpoint" && -n "$baseoid" ]] || die "上游配置已改变，请刷新。"',
  'g merge-base --is-ancestor "$baseoid" "$head" || die "上游历史已分叉，请在终端检查。"'
].join('\n')
const audit = pushGuard + '\n' + [
  'g log --name-only --no-renames -z --format= --diff-merges=first-parent --no-ext-diff --no-textconv "$baseoid..$head" | field names',
  'g log -p --no-renames --diff-merges=first-parent --no-ext-diff --no-textconv --format="%s" "$baseoid..$head" | field patch'
].join('\n')
const push = pushGuard + '\ng push --porcelain --no-follow-tags --recurse-submodules=no "$remote" "$head:$dest"'
const decodeFields = out => Object.fromEntries(Array.from(out.matchAll(/^VGT:(\w+):([A-Za-z0-9+/=]*)$/gm),m=>[m[1],decode(m[2])]))
function reader(rpc,root) {
  return async (script,args=[])=>{
    const cmd=['exec bash --noprofile --norc -c',quote(gate+'\n'+script),'vela-git',quote(root),...args.map(quote)].join(' ')
    const r=await rpc('exec',{cmd, timeout:script===push?90:30})
    if (r.truncated || r.out.length>1900000) throw Error("Git 输出过大，请改用终端。")
    if (r.code!==0) {
      if (script===push) throw Error("推送未确认。请在终端检查服务器上的凭据、远程权限和分支状态。")
      const detail=redact(r.err||(script===commit?r.out:'')||'').trim().slice(0,300)
      throw Error(detail || '未能读取 Git 状态。请在终端核对仓库。')
    }
    return r.out
  }
}
function parse(out) {
  const meta=decodeFields(out)
  if (typeof meta.changes!=='string' || meta.changes.length>=220000 || (meta.changes && !meta.changes.endsWith('\0'))) throw Error("变更数量过多，请使用终端或先调整忽略规则。")
  const rows=meta.changes.split('\0').filter(Boolean).map(line=>{
    const status=line.slice(0,2),path=line.slice(3)
    return {status,path,protected:blocked(path)||status.includes('U')||['AA','DD'].includes(status)}
  })
  const [behind,ahead] = (meta.delta||'0 0').trim().split(/\s+/).map(Number)
  const history=(meta.history||'').trim().split('\0\n').filter(Boolean).map(line=>line.split('\0'))
  return {...meta,rows,history,behind,ahead}
}
function layout(repo) {
  const {rows,branch,head,history,up,ahead,behind,endpoint}=repo
  const protectedN = rows.filter(x=>x.protected).length
  const path = esc(redact(state.root))
  const items=rows.slice(0,400).map(({path,status,protected:locked},i)=>{
    const s=status.trim(), kind=s.includes('D')?'del':s==='??'||s==='A'?'add':'edit'
    const title = esc(redact(path))
    return '<div class="vg-file"><input type="checkbox" value="'+i+'" aria-label="选择 '+title+'" '+(locked?'disabled':'')+'><button type="button" data-file="'+i+'" title="'+title+'" '+(locked?'disabled':'')+'><span class="clip grow">'+title+'</span>'+(locked?ic('Lock',13):'<code class="'+kind+'">'+esc(s)+'</code>')+'</button></div>'
  }).join('')
  const detail=up?esc(up)+'　↑ '+ahead+'　↓ '+behind:'未设置上游'
  const canPush=branch&&up&&endpoint&&ahead>0&&!behind
  const historyRows=history.map(([oid,day,title])=>'<div class="vg-commit"><code>'+esc(oid)+'</code><span class="clip">'+esc(redact(title?.trim()))+'</span><time>'+esc(day)+'</time></div>').join('')
  return '<div class="vg-top"><div class="row grow">'+ic('GitBranch',18)+'<b class="clip">'+esc(branch||'分离的 HEAD')+'</b><code>'+esc(head.slice(0,8))+'</code><span class="muted clip" title="'+path+'">'+path+'</span></div><span class="muted clip">'+detail+'</span>'+
    (canPush?iconBtn('push','ArrowUpFromLine','推送 '+ahead+' 个提交','sm'):'')+'</div>'+
    (up&&!canPush&&ahead>0?'<p class="vg-note">请在终端核对上游分支和推送地址，仅支持已有的单一 SSH 或 HTTPS 上游及快进推送。</p>':'')+
    '<div class="vg-grid"><section class="vg-panel"><div class="spread vg-head"><b>工作区变更</b><span class="muted">'+rows.length+'</span></div>'+
    (items?'<div class="vg-files">'+items+'</div>':'<div class="vg-rest">'+ic('CircleCheck',22)+'工作区干净</div>')+
    (rows.length>400?'<p class="vg-note">只显示前 400 项。</p>':'')+
    (protectedN?'<p class="vg-note">'+protectedN+' 项受保护或有冲突，已锁定。</p>':'')+
    (items&&branch?'<div class="vg-form"><input type="text" maxlength="180" aria-label="提交说明" placeholder="描述这次改动">'+iconBtn('commit','Check','提交所选','dark')+'</div>':'')+'</section>'+
    '<section class="vg-panel vg-patch"><div class="vg-head row">'+ic('FileDiff',16)+'<b class="clip">查看差异</b></div><div class="vg-preview"><div class="vg-rest">'+ic('FileDiff',24)+(items?'点按文件名，查看相对 HEAD 的改动':'下一次变更会显示在这里')+'</div></div></section></div>'+
    '<p class="vg-note">上游状态来自服务器本地记录。已排除 .vela 与常见环境目录，勾选后提交整个文件。</p>'+
    '<h3 class="vg-hist-title">最近提交</h3><section class="vg-history">'+(historyRows||'<p class="sub">还没有提交记录</p>')+'</section>'
}
function patchView(patch) {
  if (!patch.trim()) return '<div class="vg-rest">当前内容与 HEAD 相同</div>'
  const raw=redact(patch)
  return '<pre>'+raw.slice(0,128000).split('\n').slice(0,1600).map(s=>{
    const kind=s.startsWith('+')?'add':s.startsWith('-')?'del':s.startsWith('@@')?'range':''
    return '<span class="'+kind+'">'+(esc(s)||' ')+'</span>'
  }).join('')+'</pre>'+(raw.length>128000 || raw.split('\n').length>1600?'<p class="vg-note">差异较长，已截断预览。</p>':'')
}

export async function renderGit() {
  const n=++serial, root=state.root, epoch=state.epoch, rpc=scoped()
  const current=()=>state.page==='git' && n===serial && state.epoch===epoch && root===state.root
  if (!current()) return
  const ticket=epoch+'\n'+root
  const box=document.createElement('div')
  box.className='pane vg'
  box.innerHTML=pageTitle("版本管理","在服务器仓库中查看改动，按文件提交。",iconBtn('terminal','SquareTerminal','终端','ghost')+iconBtn('refresh','RefreshCw','刷新'))+'<div class="vg-content"></div>'
  $('#view').replaceChildren(box)
  const body=$('.vg-content',box)
  const action=name=>$('[data-git="'+name+'"]',box)
  action('terminal').onclick=()=>act('terminal')
  action('refresh').onclick=()=>{if(!writing) renderGit()}
  if (!state.online) {
    body.innerHTML=empty('GitBranch','连接服务器查看版本','选择一个已有 Git 仓库的项目目录。',iconBtn('connect','Cable','连接服务器','dark'))
    action('connect').onclick=()=>act('connect')
    return
  }
  if (trusted!==ticket) {
    body.innerHTML=empty('GitBranch','读取这个项目的版本','只在你信任的仓库中使用 Git。首次读取工作区状态与最近提交，不会拉取或推送代码。','<p class="mono vg-path">'+esc(redact(root))+'</p>'+iconBtn('trust','ShieldCheck','信任并读取','dark'))
    action('trust').onclick=()=>{if(current()){trusted=ticket;renderGit()}}
    return
  }
  body.innerHTML='<div class="vg-rest"><i class="spinner"></i>正在读取仓库</div>'
  const run=reader(rpc,root)
  let repo, revision=0
  try {
    repo=parse(await run(readStatus))
    if (!current()) return
    body.innerHTML=layout(repo)
  } catch(e) {
    if (current()) body.innerHTML=empty('FolderCode','暂时无法读取仓库',e.message,iconBtn('shell','SquareTerminal','打开终端'))
    const terminal=action('shell')
    if (terminal) terminal.onclick=()=>act('terminal')
    return
  }
  const selected=()=>$$('.vg-file input:checked:not(:disabled)',box).map(el=>repo.rows[Number(el.value)]).filter(x=>x&&!x.protected).map(x=>x.path)
  const note=$('.vg-form input',box)
  function sync(){
    const count=selected().length
    if (action('commit')) {
      action('commit').disabled=!count||!note.value.trim()||writing
      action('commit').textContent=count?'提交 '+count+' 个文件':'提交所选'
    }
    for (const name of ['push','refresh']) if (action(name)) action(name).disabled=writing
  }
  sync()
  box.oninput=sync
  for(const button of $$('button[data-file]:not(:disabled)',box)) button.onclick=async()=>{
    const row=repo.rows[Number(button.dataset.file)]
    if (!row||row.protected||!current()) return
    const seq=++revision
    $$('.vg-file',box).forEach(x=>x.classList.toggle('active',x.contains(button)))
    $('.vg-patch b',box).textContent=redact(row.path)
    const area=$('.vg-preview',box)
    area.innerHTML='<div class="vg-rest"><i class="spinner"></i></div>'
    try{
      const diff=await run(fileDiff,[row.path])
      if (current()&&seq===revision) area.innerHTML=patchView(diff)
    } catch(e) { if(current()&&seq===revision) area.innerHTML=empty('CircleAlert','无法预览',e.message) }
  }
  const mutate=(name,fn)=>async()=>{
    if (!current()||writing) return
    writing=true
    action(name).classList.add('waiting')
    sync()
    let done=false
    try { done=await fn() }
    catch(e){if(current()) toast(redact(e.message),'error')}
    finally {
      writing=false
      action(name)?.classList.remove('waiting')
      if (done && current()) await renderGit()
      else if(current()) sync()
      else if(state.page==='git' && state.epoch===epoch) renderGit()
    }
  }
  const args=[repo.branch,repo.head]
  if (action('commit')) action('commit').onclick=mutate('commit',async()=>{
    const paths=selected(),msg=note.value.trim()
    if (!paths.length||paths.length>24||!msg) throw Error('请填写说明，每次选择 1 至 24 个代码文件。')
    if (sensitive(msg)) throw Error('提交说明疑似包含凭据，请先移除。')
    const approved=await decide('提交到 '+redact(repo.branch)+'？',msg+'\n\n'+paths.map(redact).join('\n')+'\n\n将把所选文件的全部改动提交到服务器本地仓库，包含未暂存部分。未选择的文件保持原样。','确认提交')
    if (!approved||!current()) return false
    for (const path of paths) {
      const patch=await run(fileDiff,[path])
      if (sensitive(patch)||/^(Binary files |GIT binary patch|(?:new|old) mode 1[26])/m.test(patch)) throw Error('文件可能包含敏感或二进制信息，已取消提交。请在终端核对。')
      if (!current()) return false
    }
    await run(commit,[...args,msg,...paths])
    toast('已提交所选文件')
    return true
  })
  if (action('push')) action('push').onclick=mutate('push',async()=>{
    const payload=[...args,repo.baseoid,repo.endpoint,repo.dest]
    const {names,patch}=decodeFields(await run(audit,payload))
    const paths=[...new Set(names.split('\0').filter(Boolean))]
    if (paths.some(blocked)||sensitive(patch)||/^(Binary files |GIT binary patch|(?:new|old) mode 1[26])/m.test(patch)) throw Error('待推送内容包含受保护的文件或疑似凭据，请在终端检查提交历史。')
    if (!current()) return false
    const target=repo.endpoint.replace(/^git@/,'').replace(/^ssh:\/\/git@/,'ssh://')
    const approved=await decide('推送 '+repo.ahead+' 个提交？',target+'\n'+redact(repo.branch)+' → '+redact(repo.dest)+'\n'+repo.head.slice(0,12)+' · '+paths.length+' 个文件\n\n'+paths.slice(0,12).map(redact).join('\n')+(paths.length>12?'\n…':'')+'\n\n推送将更新已有上游。不使用强制推送，工作区未提交的修改不会上传。','确认推送')
    if (!approved||!current()) return false
    await run(push,payload)
    toast('已推送到已有上游分支')
    return true
  })
}
