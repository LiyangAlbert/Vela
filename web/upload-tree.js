// Scan local metadata first. No server request or file contents are needed
// until the complete selection has passed validation.
const maxItems = 20000, maxDepth = 64
const encoder = new TextEncoder()
function limit(n) {
  if (n > maxItems) throw Error('单次上传最多 20,000 项（含目录），请分批选择')
}

function parts(relative) {
  if (typeof relative !== 'string') throw Error('上传路径无效')
  const names = relative.split('/', maxDepth + 1)
  if (names.length > maxDepth) throw Error('上传路径最多 64 层')
  for (const name of names) validateName(name)
  return names
}

function validateName(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' ||
      /[\/\\\x00-\x1f\x7f]/.test(name) || /^[a-z]:/i.test(name) || /[\ud800-\udfff]/u.test(name))
    throw Error('上传路径包含无效的文件名或目录名')
  if (name.length > 255 || encoder.encode(name).length > 255)
    throw Error('文件名或目录名超过 255 字节')
}

function checkFile(file, name) {
  if (!file || file.name !== name || typeof file.slice !== 'function' ||
      !Number.isSafeInteger(file.size) || file.size < 0)
    throw Error('无法读取本地文件或文件名已变化 · ' + name)
}

function tree() {
  const rows = [], paths = new Map()
  function reserve(relative, dir, implicit = false) {
    if (implicit && paths.get(relative) === 'dir') return
    if (paths.has(relative)) throw Error('上传路径重复或文件与目录同名 · ' + relative)
    limit(paths.size + 1)
    paths.set(relative, dir ? 'dir' : 'file')
  }
  function add(file) {
    const relative = file?.webkitRelativePath || file?.name
    const names = parts(relative)
    checkFile(file, names.pop())
    let path = ''
    for (const name of names) {
      path = path ? path + '/' + name : name
      reserve(path, true, true)
    }
    reserve(relative, false)
    rows.push({relative, file})
  }
  return {rows, reserve, add}
}

export function fromInput(files) {
  limit(files.length)
  const batch = tree()
  for (const file of files) batch.add(file)
  return batch.rows
}

async function* children(entry) {
  if (entry.kind === 'directory') {
    yield* entry.values()
    return
  }
  // Chromium may return at most 100 children per page. Only an empty
  // page signals EOF, even if the previous page was shorter than 100.
  const reader = entry.createReader()
  while (true) {
    const page = await new Promise((ok, fail) => reader.readEntries(ok, fail))
    if (!page.length) return
    yield* page
  }
}

async function visit(batch, entry, parent = '', depth = 1) {
  if (depth > maxDepth) throw Error('上传路径最多 64 层')
  validateName(entry.name)
  const relative = parent ? parent + '/' + entry.name : entry.name
  const dir = entry.isDirectory || entry.kind === 'directory'
  if (!dir && !entry.isFile && entry.kind !== 'file') throw Error('无法读取本地项目 · ' + relative)
  batch.reserve(relative, dir)
  if (!dir) {
    batch.rows.push({relative, entry})
    return
  }
  let empty = true
  for await (const child of children(entry)) {
    empty = false
    await visit(batch, child, relative, depth + 1)
  }
  if (empty) batch.rows.push({relative, dir: true})
}

async function capture(item, fallback) {
  const entry = item.getAsEntry?.() || item.webkitGetAsEntry?.()
  if (entry) return {entry}
  const file = item.getAsFile?.() || fallback
  // Clipboard items may only expose getAsFile, even in browsers supporting
  // directory drops. Capture it while the drag/clipboard store is readable.
  if (item.getAsFileSystemHandle && (!file || (!item.getAsEntry && !item.webkitGetAsEntry))) {
    const handle = await item.getAsFileSystemHandle()
    if (handle) return {entry: handle}
  }
  if (!file) throw Error('无法读取拖入的项目，请重新选择')
  return {file}
}

export async function fromDrop(dataTransfer) {
  const files = dataTransfer.files || []
  limit(files.length)
  const items = Array.from(dataTransfer.items || []).filter(item => item.kind === 'file')
  if (!items.length) return fromInput(files)
  limit(items.length)
  if (files.length > items.length) throw Error('未能读取全部文件，请重新选择')
  // Never await inside a loop over live DataTransferItems.
  const roots = await Promise.all(items.map((item, i) => capture(item, files.length === items.length ? files[i] : null)))
  const batch = tree()
  for (const root of roots) {
    if (root.file) batch.add(root.file)
    else await visit(batch, root.entry)
  }
  // Fetch File references in bounded parallelism without changing the
  // traversal order. An unreadable entry rejects the entire selection.
  let next = 0
  async function worker() {
    while (next < batch.rows.length) {
      const i = next++
      const {entry, relative} = batch.rows[i]
      if (!entry) continue
      const file = entry.kind === 'file' ? await entry.getFile() :
        await new Promise((ok, fail) => entry.file(ok, fail))
      checkFile(file, relative.slice(relative.lastIndexOf('/') + 1))
      batch.rows[i] = {relative, file}
    }
  }
  try {
    await Promise.all(Array.from({length: Math.min(8, batch.rows.length)}, worker))
  } catch (error) {
    next = batch.rows.length
    throw error
  }
  return batch.rows
}

// root is the directory the user is already browsing. Check only descendants,
// using the bridge's Lstat to distinguish a directory from a symlink to one.
export async function ensureFolders(api, root, relativeDir, opts = {}) {
  if (typeof root !== 'string' || !root.startsWith('/') || /[\x00-\x1f\x7f]/.test(root) ||
      root.split('/').some(name => name === '.' || name === '..'))
    throw Error('请选择有效的服务器目录')
  let path = root.replace(/\/+$/, '') || '/'
  const names = relativeDir === '' ? [] : parts(relativeDir)
  if (encoder.encode((path === '/' ? '' : path) + '/' + relativeDir).length > 16384)
    throw Error('服务器路径过长')
  function check() {
    if (opts.signal?.aborted) throw new DOMException('传输已取消', 'AbortError')
  }
  async function request(op) {
    check()
    if (opts.checkpoint) await opts.checkpoint()
    check()
    try { return await api(op, {path}) }
    catch (error) {
      if (op !== 'mkdir' || error?.name === 'AbortError') throw error
      return {failure: error}
    }
    finally { check() }
  }
  check()
  for (const name of names) {
    path = (path === '/' ? '' : path) + '/' + name
    let st = await request('stat')
    if (st.exists === false && !st.link) {
      const result = await request('mkdir')
      // Concurrent uploads can both observe a missing parent. Accept a
      // competing create only if the resulting entry really is a directory.
      st = await request('stat')
      if (!st.exists && result?.failure) throw result.failure
    }
    if (!st.exists || !st.dir || st.link) throw Error('目标不是实际目录或是符号链接 · ' + path)
  }
  return path
}
