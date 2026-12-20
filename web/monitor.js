import './monitor.css'
import { $, state, esc, ic, btn, pageTitle, empty, actions, act, scoped, copy, toast, input, modal, close, busy, fail } from './ui.js'
import { environments } from './flow.js'
import { selectedEnv, chooseEnv } from './projects.js'
import { launch } from './runs.js'
import { probeRuntime, verifyEnvironmentCommand, runtimeCommand, sciencePackages, mvmlPackages, torchChannels, torchVersion, systemPackages } from './runtime.js'

export {renderMonitor} from './resources.js'

function packageTable(box, data, query) {
  const rows = data.packages.split(/\r?\n/).flatMap(line=>{
    const at = line.indexOf('==')
    return at > 0 ? [[line.slice(0,at),line.slice(at+2)]] : []
  })
  const search = $('.vm-search input',box)
  const list = $('.vm-results',box)
  const count = $('.vm-count',box)
  const normalize = name => name.toLowerCase().replace(/[-_.]+/g,'-')
  function update(){
    const text = normalize(search.value.trim())
    const visible = rows.filter(([name]) => normalize(name).includes(text))
    count.textContent = text ? visible.length+' / '+rows.length : rows.length+' 个'
    list.innerHTML = visible.map(([name,version])=>
      '<div class="vm-item"><span>'+esc(name)+'</span><code>'+esc(version)+'</code></div>'
    ).join('') || '<div class="vm-message">'+(rows.length?'没有匹配的软件包':data.pip?'没有读取到软件包清单':'当前 Python 未检测到 pip')+'</div>'
    list.scrollTop = 0
  }
  search.value = query
  search.addEventListener('input',update)
  update()
}

const currentContext = (epoch,root) => state.online && epoch===state.epoch && root===state.root
const modes = { base:'基础环境', science:'科学计算与绘图', mvml:'MVML · PyTorch', package:'安装软件包', requirements:'安装 requirements.txt',pip:'准备项目 pip',smoke:'运行绘图自测' }
function projectReview(ctx, initial, spec='') {
  const {info,root,epoch} = ctx
  const d = modal(modes[initial],`<div class="stack vm-review">
    <div class="row note">${ic('FolderOpen',16)}<span>${esc(root.replace(/\/$/,'')+'/.venv')}</span></div>
    ${ctx.env?'<div class="hint">操作仅针对项目 .venv。已选的外部环境保持不变。</div>':''}
    ${initial==='mvml'?'<fieldset class="vm-channels"><legend>PyTorch '+torchVersion+' · 选择计算平台</legend>'+Object.entries(torchChannels).map(([key,title])=>'<label><input type="radio" name="vm-backend" value="'+key+'" '+(key==='cpu'?'checked':'')+'><span>'+title+'</span></label>').join('')+'</fieldset>':''}
    ${initial==='base'?'<label class="check"><input type="checkbox" data-science>同时安装科学计算和绘图包</label>':''}
    <section class="vm-plan"></section>
    <div class="hint">以当前 SSH 账号运行，已有环境会执行其中的 Python 代码。请确认项目和依赖来源可信。</div>
    <details class="vm-preview"><summary>查看完整脚本</summary><pre></pre></details>
    </div>`,btn('dismiss','','取消')+btn('vm-submit','Play','确认并运行','dark'),'wide')
  let mode, command
  function draw(){
    mode = $('[data-science]',d)?.checked ? 'science' : initial
    if (mode==='mvml') spec = $('input[name=vm-backend]:checked',d).value
    command = runtimeCommand(mode,spec)
    const plan = []
    if (mode!=='smoke') {
      plan.push((info.venv?'复用已有 .venv':'创建项目 .venv')+(!info.pip?'，尝试离线准备 pip':'')+'。')
      plan.push('补齐 data、outputs、.vela/jobs、.vela/releases，检查或创建 .vela/runtime/vela_runtime.py。')
    }
    if (mode==='mvml') {
      plan.push('需要 Python 3.10+。从 download.pytorch.org 安装 torch=='+torchVersion+'+'+spec+'，并通过 pip 安装 '+mvmlPackages.join('、')+'。')
      if(info.packages.torch) plan.push('当前 torch '+info.packages.torch+' 及依赖可能被替换。')
      plan.push(spec==='cpu'?'使用 CPU 验证矩阵运算和反向传播。':'需要兼容的 NVIDIA 驱动和可见的 GPU。可能下载数 GB 依赖，安装后将在首张可见卡验证反向传播。不会更改驱动。')
    }
    if (mode==='science') plan.push('通过 pip 联网安装并验证 '+sciencePackages.join('、')+'，会解析依赖，可能调整项目中的包版本。')
    if (mode==='package') plan.push('通过 pip 安装 '+spec+' 及依赖，可能调整项目中的包版本。')
    if (mode==='requirements') plan.push('读取项目根目录的 requirements.txt 并联网安装依赖。依赖文件可以引用其他包源并执行构建脚本。')
    plan.push('以演示数据生成 smoke.png 和 metrics.json，在运行记录中查看。验证结果保存在 .vela/runtime/checked-v1。')
    $('.vm-plan',d).innerHTML = plan.map(p=>'<div>'+ic('Check',16)+'<span>'+esc(p)+'</span></div>').join('')
    $('.vm-preview pre',d).textContent=command
  }
  draw()
  $('.vm-channels',d)?.addEventListener('change',draw)
  $('[data-science]',d)?.addEventListener('change',draw)
  const submit=$('[data-act=vm-submit]',d)
  submit.addEventListener('click',()=>busy(submit,async()=>{
    if (!currentContext(epoch,root)) throw Error('连接或项目已变更，请重新选择。')
    const checkbox = $('[data-science],.vm-channels',d)
    if (checkbox) checkbox.disabled=true
    try {
      await launch(command, '运行环境 · '+modes[mode]+(mode==='mvml'?' · '+torchChannels[spec]:''), {cwd:root, system:true})
      close(d)
      if (currentContext(epoch,root)) await act('nav','jobs')
    } finally { if (checkbox) checkbox.disabled=false }
  }).catch(fail))
}

function packageDialog(ctx) {
  const d = modal('安装软件包', `<div class="vm-setup">
    ${input('vm-package','软件包名或指定版本','','例如 numpy 或 numpy==2.2.0')}
    <p>安装到当前项目的 .venv。请在下一步核对命令。</p>
    </div>`,btn('dismiss','','取消')+btn('vm-review','ArrowRight','查看命令','dark'),'small')
  const field = $('#vm-package',d)
  function review() {
    const spec = field.value.trim()
    try { runtimeCommand('package',spec) }
    catch(e){ toast(e.message,'error'); field.focus(); return }
    if (!currentContext(ctx.epoch,ctx.root)) { close(d); toast('连接或项目已变更，请重新选择。','error'); return }
    close(d)
    projectReview(ctx,'package',spec)
  }
  $('[data-act=vm-review]',d).addEventListener('click',review)
  field.addEventListener('keydown',e=>{if (e.key==='Enter' && !e.isComposing) review()})
}

function systemReview({epoch,root,info}) {
  const command=systemPackages(info)
  if (!command) return
  const d=modal('补齐系统依赖',`<div class="stack">
    <p class="confirm">此操作会更改服务器的系统软件包，可能需要管理员权限。Vela 只复制下方命令并打开终端。请检查当前会话，手动粘贴并确认安装。</p>
    <pre class="vm-system">${esc(command)}</pre>
    <p class="hint">完成后请返回运行环境并刷新。如果使用自定义 Python，请安装与其版本匹配的 venv 和 pip。</p>
    </div>`,btn('dismiss','','取消')+btn('vm-terminal','SquareTerminal','复制并打开终端','dark'))
  const submit=$('[data-act=vm-terminal]',d)
  submit.addEventListener('click',()=>busy(submit,async()=>{
    if (!currentContext(epoch,root)) throw Error('连接或项目已变更。')
    await copy(command)
    if (!currentContext(epoch,root)) return
    close(d)
    if ($('#tty')?.hidden) await act('terminal')
  }).catch(fail))
}

const envLabel=env=>env?.kind==='conda'?'Conda':'venv'
const projectEnv=root=>root.replace(/\/$/,'')+'/.venv'
function picker(ctx){
  const {root,epoch,data,env}=ctx
  const paths=[...new Set([env?.path,...(data?.conda||[])])].filter(p=>p&&p!==projectEnv(root))
  const row=(path,title,active)=>`<button type="button" data-choice="${esc(path)}">${ic(active?'CircleCheck':'Box',17)}<span><strong>${esc(title)}</strong><code>${esc(path||projectEnv(root)+' · 缺失时使用默认 Python')}</code></span>${active?'<small>当前</small>':ic('ChevronRight',15)}</button>`
  const d=modal('切换项目环境',`<div class="stack">
    <div class="vm-choices">${row('','自动选择',!env)}${paths.map(p=>row(p,(p===env?.path?envLabel(env):'Conda')+' · '+p.split('/').filter(Boolean).at(-1),p===env?.path)).join('')}</div>
    ${input('vm-prefix','其他 Conda 或 venv 环境目录','','例如 /data/envs/mvml')}
    <p class="hint">绑定仅对当前项目生效。已启动的任务和终端保持原环境。</p>
    </div>`,btn('dismiss','','取消')+btn('vm-check','Search','检查路径','dark'))
  const check=$('[data-act=vm-check]',d),field=$('#vm-prefix',d)
  async function review(value){
    if(!currentContext(epoch,root))throw Error('连接或项目已变更')
    const path=value.trim().replace(/\/{2,}/g,'/').replace(/\/+$/,'').replace(/\/bin\/python(?:3(?:\.\d+)?)?$/,'')
    if(!path.startsWith('/')||new TextEncoder().encode(path).length>2048||/[\x00-\x1f\x7f:]/.test(path)||path.split('/').some(k=>k==='..'||k==='.'))throw Error('请输入环境目录的绝对路径')
    const reset=path===projectEnv(root)
    const details=await environments(scoped(),root,reset?null:{path})
    if(!d.isConnected||!currentContext(epoch,root))return
    if(!reset&&(!details.selected||!['venv','conda'].includes(details.kind)))throw Error('未识别该环境，请检查路径和解释器')
    const next=reset?null:{path,kind:details.kind,name:path.split('/').at(-1),python:details.python?.match(/\d+\.\d+(?:\.\d+)?/)?.[0]||''}
    const torch=details.packages?.match(/^torch==([^\n]+)/im)?.[1]
    const confirm=modal(reset?'恢复自动选择':'使用此环境',`<div class="stack">
      <h3>${esc(reset?'项目自动选择':envLabel(next))} · ${esc(details.python||'Python 版本未知')}</h3>
      <code class="vm-system">${esc(details.executable||'未找到可用 Python')}</code>
      <div class="hint">${esc(torch?'PyTorch '+torch:'未检测到 PyTorch')} · 仅检查环境元数据</div>
      <p class="confirm">请确认解释器来源可信。新任务和项目终端将优先使用该环境的 bin 目录。不会运行 Conda 激活脚本或安装依赖。</p></div>`,
      btn('dismiss','','返回')+btn('vm-select','Check','确认切换','dark'))
    const use=$('[data-act=vm-select]',confirm)
    use.onclick=()=>busy(use,async()=>{
      if(!currentContext(epoch,root))throw Error('连接或项目已变更')
      await chooseEnv(next)
      close(confirm);close(d)
      toast(next?'已绑定 '+next.name:'已恢复自动选择')
      if(state.root===root&&state.page==='env')await renderEnv()
    }).catch(fail)
  }
  check.onclick=()=>busy(check,()=>review(field.value)).catch(fail)
  field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)check.click()}
  $('.vm-choices',d).onclick=e=>{
    const button=e.target.closest('[data-choice]')
    if(button&&!d.busy){field.value=button.dataset.choice||projectEnv(root);check.click()}
  }
}

function interpreter(ctx){
  const {data,env,error}=ctx
  const name=env?envLabel(env)+' · '+env.path.split('/').at(-1):data?.project?'项目 .venv':'自动选择'
  const path=data?.executable||env?.path||'未找到可用解释器'
  const torch=data?.packages?.match(/^torch==([^\n]+)/im)?.[1]
  const driver=/^CUDA Version:/i.test(data?.cuda)
  const facts=[
    ['Python',data?.python?.replace(/^Python /i,'')],
    ['PyTorch',torch],
    [driver?'驱动支持的 CUDA':'CUDA 工具包',driver?data.cuda.replace(/^CUDA Version:\s*/i,''):data?.cuda?.match(/release ([\d.]+)/)?.[1]||data?.cuda],
    ['pip',data?.pip?.split(' from ')[0]?.replace(/^pip /,'')]
  ]
  return `<div class="vm-current">
    <div class="vm-titler"><div class="grow">
      <div class="row"><h2 class="clip" title="${esc(name)}">${esc(name)}</h2><span class="vm-status">${error?'读取失败':'当前环境'}</span></div>
      <div class="row"><code class="clip" title="${esc(path)}">${esc(path)}</code>${data?.executable?btn('vm-copy','Copy','','ghost sm','复制解释器路径',path):''}</div>
    </div><div class="row">${data?.executable?btn('vm-verify','CircleCheck','验证环境','sm ghost','预览依赖与反向传播自测命令'):''}${btn('projectTerminal','SquareTerminal','项目终端','sm')}${btn('vm-switch','ArrowRightLeft','切换环境','dark sm')}</div></div>
    ${error?'<p class="vm-error">'+esc(error)+'</p>':'<div class="vm-facts">'+facts.map(([k,v])=>'<div><small>'+esc(k)+'</small><strong title="'+esc(v)+'" class="clip">'+esc(v||'未检测到')+'</strong></div>').join('')+'</div>'}
    </div>`
}

function projectPanel(box,ctx){
  const {info,root,env}=ctx
  if(!info){box.innerHTML='<p class="vm-message">'+esc(ctx.issue||'无法检查项目状态')+'</p>';return}
  const canInit=!info.blocked&&info.base&&(info.hasVenv||info.venv)
  const systemNeeded=!info.blocked&&(!canInit||(!info.ensurePip&&!info.pip))
  const status=info.blocked?'检查目录':!canInit?'缺少依赖':info.ready?'已通过基础自测':info.venv?'已检测到 .venv':'待初始化'
  const desc=info.blocked?info.reason:!info.base?'需要 Python 3.8 或更高版本。':!canInit?'当前 Python 缺少 venv 模块。':env?'以下操作仅更改项目 .venv。切换回自动选择后即可在新任务使用。':''
  const control=(mode,icon,label,css='sm')=>btn('vm-action',icon,label,css,'',mode)
  const profiles=[
    ['base','Box','基础环境','独立 Python 与 Vela 绘图接口'],
    ['science','LineChart','科学计算','NumPy · SciPy · Matplotlib'],
    ['mvml','Layers','MVML 训练','PyTorch · CUDA 或 CPU']
  ]
  const extras=[
    systemNeeded&&systemPackages(info)&&control('system','SquareTerminal','查看系统依赖'),
    canInit&&info.ready&&control('smoke','Play','绘图自测'),
    canInit&&info.venv&&!info.pip&&control('pip','Package','准备 pip'),
    canInit&&info.venv&&info.requirements&&control('requirements','FileText','安装 requirements.txt'),
    canInit&&info.venv&&control('package','Plus','安装软件包')
  ].filter(Boolean)
  box.innerHTML=`<div class="vm-section"><h2>配置项目 .venv</h2><span>${esc(status)}</span></div>
    ${desc?'<p class="vm-help">'+esc(desc)+'</p>':''}
    ${canInit?'<div class="vm-profiles">'+profiles.map(([mode,icon,title,sub])=>`<button type="button" data-act="vm-action" data-val="${mode}" title="查看配置计划">
      ${ic(icon,20)}<span><strong>${title}</strong><small>${sub}</small></span>${ic('ChevronRight',15)}
    </button>`).join('')+'</div>':''}
    ${extras.length?'<div class="vm-extras">'+extras.join('')+'</div>':''}`
  box.onclick=e=>{
    const button=e.target.closest('[data-act=vm-action]')
    if(!button||!currentContext(ctx.epoch,root))return
    const mode=button.dataset.val
    if(mode==='system')return systemReview(ctx)
    if(mode==='package')return packageDialog(ctx)
    if(mode==='mvml'&&/^3\.[0-9](?:\.|$)/.test(info.python)){
      toast('MVML 预设需要 Python 3.10 或以上版本，可切换至已有的训练环境。','error')
      return
    }
    projectReview(ctx,mode)
  }
}

actions['vm-verify']=()=>act('run',{cmd:verifyEnvironmentCommand,label:'MVML · 验证当前 Python 环境',cwd:state.root})
actions['vm-copy']=(_,value)=>copy(value)
actions['vm-refresh']=()=>renderEnv()
export async function renderEnv(){
  if(state.page!=='env')return
  const {root,epoch}=state,view=$('#view')
  if(!state.online){
    view.innerHTML='<div class="pane">'+pageTitle('运行环境')+empty('Box','尚未连接服务器','连接后可查看项目环境。',btn('connect','Cable','连接服务器','dark'))+'</div>'
    return
  }
  const old=$('.vm-env',view)
  const query=old?.dataset.epoch===String(epoch)?$('.vm-search input',old)?.value||'':''
  const title=pageTitle('运行环境',root,btn('context','ClipboardList','复制项目说明','ghost sm')+btn('vm-refresh','RefreshCw','','sm','刷新环境'))
  view.innerHTML=`<div class="pane vm-page vm-env">${title}
    <section class="vm-frame vm-identity"><div class="vm-message">正在检查解释器…</div></section>
    <section class="vm-runtime"><div class="vm-message">正在检查项目环境…</div></section>
    <section class="vm-packages"></section></div>`
  const box=$('.vm-env',view)
  box.dataset.epoch=String(epoch)
  const active=()=>box.isConnected&&state.page==='env'&&currentContext(epoch,root)
  const ctx={root,epoch,env:selectedEnv()},api=scoped()
  await Promise.all([
    probeRuntime(api,root).then(info=>{ctx.info=info}).catch(e=>{ctx.issue=e.message}).then(()=>{
      if(active())projectPanel($('.vm-runtime',box),ctx)
    }),
    environments(api,root,ctx.env).then(data=>{ctx.data=data}).catch(e=>{ctx.error=e.message}).then(()=>{
      if(!active())return
      $('.vm-identity',box).innerHTML=interpreter(ctx)
      $('[data-act=vm-switch]',box).onclick=()=>picker(ctx)
      if(!ctx.data)return
      const target=$('.vm-packages',box)
      target.innerHTML=`<div class="vm-section"><h2>已安装软件包</h2><span class="vm-count"></span>
        <label class="vm-search">${ic('Search',15)}<input type="search" autocomplete="off" spellcheck="false" aria-label="搜索软件包" placeholder="搜索软件包"></label></div>
        <div class="vm-frame vm-results"></div>`
      packageTable(target,ctx.data,query)
    })
  ])
}
