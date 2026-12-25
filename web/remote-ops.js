// Same-session operations. Prefer server-side I/O with small JSON progress
// messages. Retain bounded SFTP transfer for restricted accounts.
const block = 4 * 1024 * 1024
const invalid = name => !name || name === '.' || name === '..' || /[\/\p{Cc}\uD800-\uDFFF\uFFFD]/u.test(name)
function checkPath(path) {
  if (typeof path !== 'string' || path[0] !== '/' || path.length > 16384 ||
      path.slice(1).split('/').some(invalid)) throw Error('请选择有效的服务器文件或目录')
}
function snapshot(entry) {
  const {dir, size, mtime} = entry
  if (entry.link || (entry.mode && !entry.mode.startsWith(dir ? 'd' : '-')))
    throw Error('不支持符号链接或特殊文件 · ' + entry.name)
  if (typeof dir !== 'boolean' || !Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(mtime))
    throw Error('文件信息不完整，请刷新目录')
  return {dir, size, mtime}
}
async function checkpoint(opts) {
  opts.signal?.throwIfAborted()
  await opts.checkpoint?.()
  opts.signal?.throwIfAborted()
}

async function preflight(api, path, to, opts) {
  checkPath(path)
  checkPath(to)
  if (path === to || to.startsWith(path + '/')) throw Error('不能粘贴到自身或子目录')
  await checkpoint(opts)
  const entry = await api('copyCheck', {path, to})
  const root = snapshot(entry)
  if (opts.expected && Object.keys(root).some(k => opts.expected[k] != null && opts.expected[k] !== root[k]))
    throw Error('源文件已改变，请刷新后重新选择')
  return {root,fast:entry.fastCopy===true,background:entry.backgroundCopy===true}
}

// A rename needs only the root. Plan a complete tree only when a copy is needed.
async function plan(api, path, root, opts) {
  const entries = [{suffix:'', expected:root}]
  let files = root.dir ? 0 : 1, total = root.dir ? 0 : root.size, length = 0
  for (const current of entries) {
    if (!current.expected.dir) continue
    await checkpoint(opts)
    const {entries:children, truncated} = await api('list', {path:path + current.suffix, noFollow:true})
    if (truncated || !Array.isArray(children)) throw Error('目录列表不完整，请分批操作')
    const names = new Set()
    for (const child of children) {
      if (typeof child.name !== 'string' || invalid(child.name) || names.has(child.name))
        throw Error('目录内存在无效或重复名称')
      names.add(child.name)
      const expected = snapshot(child)
      const suffix = current.suffix + '/' + child.name
      length += suffix.length
      if (entries.length >= 50000 || length > 8388608 || suffix.split('/').length > 129)
        throw Error('目录过大或过深，请分批操作')
      if (!expected.dir) { files++; total += expected.size }
      if (!Number.isSafeInteger(total)) throw Error('文件总大小超出范围')
      entries.push({suffix, expected})
    }
  }
  await checkpoint(opts)
  opts.onPlan?.({files, total})
  return {root, entries, files, total}
}

async function commit(api, path, to, expected, opts) {
  await checkpoint(opts)
  opts.onPhase?.('finalize', {})
  const result = await api('copyCheck', {path, to, expected, commit:true})
  if (!result?.ok) throw Error('无法确认文件已保存，请刷新目录')
  return to
}

// A receipt is the boundary between browser-owned and server-owned work.
// Only an explicit capability refusal can be retried through the older route.
async function submit(api,path,to,root,opts,move,renameOnly=false,kept=false){
  if(!opts.onBackground)return false
  await checkpoint(opts)
  await opts.beforeRemove?.(path,to)
  opts.signal?.throwIfAborted()
  const id=crypto.randomUUID().replaceAll('-','')
  opts.onPhase?.('submitting',{})
  const matches=j=>j?.id===id&&j.path===path&&j.to===to&&j.move===move&&j.renameOnly===renameOnly
  try{
    const reply=await api('bgStart',{id,path,to,expected:root,move,renameOnly,kept,limit:opts.limit||1})
    if(reply?.available===false&&!reply.job){
      opts.onPhase?.('scan',{})
      return false
    }
    const j=reply?.job
    if(!matches(j))throw Error('未收到完整的后台任务回执')
    opts.onBackground(j)
    return true
  }catch(err){
    // The channel can be lost after the worker started. Look up this exact
    // receipt once, never issue a second start or a foreground write.
    try{
      const recovered=(await api('bgList',{}))?.jobs?.find(matches)
      if(recovered){opts.onBackground(recovered);return true}
    }catch{}
    const msg=(err.message||'未收到提交结果').replace(/[。！]+$/,'')
    throw Object.assign(Error(msg+'。请先核对传输队列，避免重复提交。'),{noRetry:true,checkBackground:true})
  }
}

export async function moveRemote(api, path, to, opts = {}) {
  const {root,background}=await preflight(api,path,to,opts)
  // A direct rename is never allowed to turn into copy + delete unless
  // the user chooses that operation after the cross-device prompt.
  if(background&&await submit(api,path,to,root,opts,true,true))return to
  try {
    return await commit(api, path, to, root, opts)
  } catch (error) {
    // Only the bridge can establish that the source is still present and
    // the destination absent. A network failure is NOT such a confirmation.
    if (!opts.onBlocked || !['cross-device','rejected'].includes(error.kind) ||
        path.slice(0,path.lastIndexOf('/'))===to.slice(0,to.lastIndexOf('/'))) throw error
    opts.onPhase?.('confirm',{})
    const answer=await opts.onBlocked({kind:error.kind,message:error.message,path,to,dir:root.dir})
    if (answer!=='move' && answer!=='copy') throw new DOMException('已取消移动','AbortError')
    await checkpoint(opts)
    opts.onFallback?.(answer)
    return copyTree(api,path,to,{...opts,expected:root},answer)
  }
}

// Compare the complete staged tree before publishing it. Do not issue a
// single source removal until ALL files have passed the byte checks.
async function verifyTree(api,path,staging,entries,opts,total) {
  let checked=0
  opts.onPhase?.('compare',{verifyTotal:total})
  for(const entry of entries){
    const {expected,suffix}=entry
    if(expected.dir)continue
    let offset=0
    do {
      await checkpoint(opts)
      const length=Math.min(block,expected.size-offset)
      const result=await api('compareBlock',{path:path+suffix,to:staging+suffix,expected,
        offset,length,destination:entry.destination})
      if(result?.size!==offset+length||!result.destination)throw Error('校验未完成，已保留原件')
      const dst=snapshot(result.destination)
      if(dst.dir||dst.size!==expected.size||(entry.destination&&dst.mtime!==entry.destination.mtime))
        throw Error('校验时副本发生变化，已保留原件')
      entry.destination=dst
      checked+=length
      offset+=length
      opts.onProgress?.(checked,total,suffix.slice(1)||path.split('/').pop(),'compare')
    } while(offset<expected.size)
  }
}

async function cleanSource(api,path,to,entries,opts,total) {
  opts.onPhase?.('cleanup',{verifyTotal:total})
  let removed=0,checked=0
  try {
    // Only delete named entries from the original manifest, children first.
    // The native layer checks both snapshots, and uses rmdir for empty folders.
    for(let i=entries.length-1;i>=0;i--){
      const {expected,destination,suffix}=entries[i]
      const name=suffix.slice(1)||path.split('/').pop()
      // Re-read even if size and mtime match: v3 timestamps only have
      // second precision. Each request is bounded, including the final
      // block which removeVerified compares while holding the path locks.
      if(!expected.dir)for(let offset=0;offset+block<expected.size;offset+=block){
        const result=await api('compareBlock',{path:path+suffix,to:to+suffix,
          expected,destination,offset,length:block})
        if(result?.size!==offset+block||result.destination?.mtime!==destination.mtime)
          throw Error('移除前复核未完成')
        opts.onProgress?.(checked+offset+block,total,name,'cleanup')
      }
      await opts.beforeRemove?.(path,to)
      const result=await api('removeVerified',{path:path+suffix,to:to+suffix,
        expected:expected.dir?{dir:true}:expected,destination:expected.dir?{dir:true}:destination})
      if(!result?.ok)throw Error('未收到服务器确认')
      removed++
      if(!expected.dir){
        checked+=expected.size
        opts.onProgress?.(checked,total,name,'cleanup')
      }
    }
  } catch(error) {
    throw Error('副本已写入，移除原件时中断，已确认移除 '+removed+' 项。请核对两处路径。'+error.message)
  }
}

export function copyRemote(api,path,to,opts={}) {
  return copyTree(api,path,to,opts,null)
}

// Every action is a bounded unit of work, including verification. Waiting
// for the browser before the next one makes pause/cancel effective without
// a polling daemon or forwarding file payloads over the network.
async function serverCopy(api,path,to,expected,opts,move){
  await checkpoint(opts)
  const worker=await api('fastOpen',{path,to,expected,move})
  if(worker?.available===false)return false
  const id=worker?.id
  if(!worker?.available||!id)throw Error('未能确认服务器复制状态，请刷新目录')
  let phase='scan',total=0,files=0,finished=false,done=0,completed=0
  const step=async action=>{
    const r=await api('fastStep',{id,action})
    if(['done','cancelled','error'].includes(r?.phase))finished=true
    if(r?.phase==='error')throw Error(r.message||'服务器复制失败')
    if(!r?.phase)throw Error('未收到服务器确认')
    return r
  }
  function change(next){
    phase=next
    done=0
    opts.onPhase?.(next,{verifyTotal:total})
  }
  function track(r){
    if(!Number.isSafeInteger(r.done)||r.done<done||r.done>total||r.total!==total||
       !Number.isSafeInteger(r.completed)||r.completed<completed||r.completed>files||r.files!==files)
      throw Error('复制进度不一致，已停止操作')
    done=r.done
    completed=r.completed
    opts.onCompleted?.(completed)
    opts.onProgress?.(done,total,r.name||'',phase==='transfer'?undefined:phase)
  }
  try{
    opts.onRoute?.('server')
    while(true){
      await checkpoint(opts)
      const r=await step('next')
      if(r.phase==='scan'&&phase==='scan')continue
      if(r.phase==='transfer'&&phase==='scan'){
        if(!Number.isSafeInteger(r.total)||r.total<0||!Number.isSafeInteger(r.files)||r.files<0||
           (!expected.dir&&(r.files!==1||r.total!==expected.size)))throw Error('无法核对源文件大小')
        total=r.total
        files=r.files
        opts.onPlan?.({total,files})
        change('transfer')
      }else if(r.phase==='compare'&&phase==='transfer'){
        opts.onProgress?.(total,total,'')
        change('compare')
      }else if(r.phase==='ready'&&phase==='compare'&&r.completed===files&&r.total===total){
        opts.onProgress?.(total,total,'','compare')
        break
      }
      if(r.phase!==phase)throw Error('服务器复制顺序异常，已停止操作')
      track(r)
    }
    await checkpoint(opts)
    await opts.beforeRemove?.(path,to)
    await checkpoint(opts)
    change('finalize')
    const result=await step('publish')
    if(!move&&result.phase==='done')return true
    if(!move||result.phase!=='saved')throw Error('目标保存结果不确定')
    change('cleanup')
    for(;;){
      await opts.beforeRemove?.(path,to)
      const r=await step('clean')
      if(r.phase==='done'){
        opts.onProgress?.(total,total,'','cleanup')
        return true
      }
      if(r.phase!=='cleanup')throw Error('无法确认清理进度')
      track(r)
    }
  }catch(error){
    if(phase==='finalize'||phase==='cleanup'){
      const hint=phase==='cleanup'?'副本已写入，原件可能只移除了部分内容。':'请检查目标目录，未请求移除原件。'
      throw Object.assign(Error(hint+error.message),{noRetry:true})
    }
    throw error
  }finally{
    // Closing a worker never authorizes publication or source removal.
    if(!finished){
      try{await api('fastStep',{id,action:'cancel'})}catch{}
    }
  }
}

async function copyTree(api,path,to,opts,mode) {
  opts.onPhase?.('scan',{})
  const {root,fast,background}=await preflight(api,path,to,opts)
  if(background&&await submit(api,path,to,root,opts,mode==='move',false,mode==='copy'))return to
  if(fast&&await serverCopy(api,path,to,root,opts,mode==='move'))return to
  opts.onRoute?.('relay')
  const {total, entries} = await plan(api, path, root, opts)
  const staging = to.slice(0, to.lastIndexOf('/') + 1) + '.vela-copy-' + crypto.randomUUID()
  const created = []
  let done = 0
  opts.onPhase?.('transfer', {})
  try {
    for (const {suffix, expected} of entries) {
      const source = path + suffix, destination = staging + suffix
      if (expected.dir) {
        await checkpoint(opts)
        await api('mkdir', {path:destination, noFollow:true, mode:0o700})
        created.push(destination)
        continue
      }
      const name = suffix.slice(1) || path.split('/').pop()
      let offset = 0
      do {
        await checkpoint(opts)
        const length = Math.min(expected.size - offset, block)
        const result = await api('copyBlock', {path:source, to:destination, expected, offset, length})
        if (!offset) created.push(destination)
        if (result?.size !== offset + length) throw Error('复制长度不一致 · ' + name)
        done += length
        offset += length
        opts.onProgress?.(done, total, name)
      } while (offset < expected.size)
      opts.onFileDone?.(name)
    }
    if(mode)await verifyTree(api,path,staging,entries,opts,total)
    // Recheck source directory membership before making the copy visible.
    // A changed directory timestamp signals added, removed or renamed entries.
    for (const {suffix, expected} of entries) {
      if (suffix && !expected.dir) continue
      await checkpoint(opts)
      await api('copyCheck', {path:path + suffix, to, expected})
    }
    await commit(api, staging, to, root.dir ? {dir:true} : {dir:false, size:total}, opts)
  } catch (err) {
    if(err.kind==='uncertain')throw err
    // Only paths this operation created, in reverse order. Never recursively
    // remove a directory, even if another process populated it meanwhile.
    let consecutiveErrors = 0
    for (const name of created.reverse()) {
      try {
        await api('remove', {path:name, noFollow:true})
        consecutiveErrors = 0
      } catch {
        // One path might already be gone. Stop quickly on disconnect.
        if (++consecutiveErrors >= 3) break
      }
    }
    throw err
  }
  if(mode==='move')await cleanSource(api,path,to,entries,opts,total)
  return to
}
