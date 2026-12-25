// Downloads use the authenticated, session-scoped SFTP bridge. Every caller
// supplies paths, never a command, remote temporary directory or public URL.
const CHUNK = 1024 * 1024
const MEMORY_LIMIT = 128 * CHUNK
const MAX_ITEMS = 100000, MAX_NAME_BYTES = 24 * CHUNK
const encoder = new TextEncoder()
const leaf = path => path.slice(path.lastIndexOf('/') + 1)
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i
const unsafe = /[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g
function suggested(value, archive) {
  const name = value.replace(unsafe, '_').replace(/[. ]+$/, '') || 'download'
  return (reserved.test(name) ? '_' : '') + name + (archive && !/\.zip$/i.test(name) ? '.zip' : '')
}
function checkPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[\0-\x1f\x7f]/.test(path) ||
      path.slice(1).split('/').some(p => !p || p === '.' || p === '..')) throw Error('请选择有效的远程路径')
}
function checkName(name) {
  if (typeof name !== 'string' || !name || name.replace(unsafe, '_') !== name ||
      /[. ]$/.test(name) || reserved.test(name) || encoder.encode(name).length > 255)
    throw Error('ZIP 中包含 Windows 无法安全解压的文件名，请先重命名 · ' + name)
}
function cancel(opts) {
  if (opts.signal?.aborted) throw new DOMException('下载已取消', 'AbortError')
}
async function checkpoint(opts) {
  cancel(opts)
  await opts.checkpoint?.()
  cancel(opts)
}
function checkedSize(size) {
  if (!Number.isSafeInteger(size) || size < 0) throw Error('远程文件大小无效或总大小超出范围')
  return size
}

// Resolve the complete manifest before touching the chosen local output.
// Only the selected basenames and their relative descendants appear in ZIP.
async function scan(api, paths, opts) {
  const entries = [], seen = new Set()
  let files = 0, total = 0, names = 0
  async function visit(path, relative, meta, depth) {
    cancel(opts)
    const dir = !!meta.dir
    if (meta.link || (meta.mode && !meta.mode.startsWith(dir ? 'd' : '-')))
      throw Error('无法打包链接或特殊文件 · ' + relative)
    const key = relative.normalize('NFC').toUpperCase()
    if (seen.has(key)) throw Error('ZIP 中存在同名或仅大小写不同的路径 · ' + relative)
    seen.add(key)
    const name = encoder.encode(relative + (dir ? '/' : ''))
    names += name.length
    if (depth > 128 || name.length > 65535 || names > MAX_NAME_BYTES || entries.length >= MAX_ITEMS)
      throw Error('目录层级或文件数量过多，请分批下载')
    const size = dir ? 0 : checkedSize(meta.size)
    entries.push({path, relative, name, dir, size, mtime: meta.mtime})
    if (!dir) {
      files++
      total = checkedSize(total + size)
      return
    }
    await checkpoint(opts)
    const result = await api('list', {path, noFollow: true})
    if (result.truncated || !Array.isArray(result.entries))
      throw Error('目录列表不完整，请分批选择文件 · ' + relative)
    for (const child of result.entries) {
      checkName(child.name)
      await visit(path + '/' + child.name, relative + '/' + child.name, child, depth + 1)
    }
  }
  for (const path of paths) {
    await checkpoint(opts)
    const meta = await api('stat', {path})
    if (!meta.exists) throw Error('文件已移走，请刷新目录 · ' + leaf(path))
    checkName(leaf(path))
    await visit(path, leaf(path), meta, 0)
  }
  return {entries, files, total}
}

function decode(raw, length) {
  if (typeof raw !== 'string' || raw.length > Math.ceil(length / 3) * 4) throw Error('远程数据块无效')
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(raw)
  const chars = atob(raw), data = new Uint8Array(chars.length)
  for (let i = 0; i < chars.length; i++) data[i] = chars.charCodeAt(i)
  return data
}

// ZIP STORE avoids recompressing large checkpoints. Sizes are known before
// reading. Data descriptors carry the CRC once the last block is written.
// Only directory metadata and one data block are retained per download.
const MAX32 = 0xffffffff
const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function record(size) {
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer)
  let pos = 0
  return {
    bytes,
    u16(n) { view.setUint16(pos, n, true); pos += 2 },
    u32(n) { view.setUint32(pos, n, true); pos += 4 },
    u64(n) { view.setBigUint64(pos, BigInt(n), true); pos += 8 },
    append(data) { bytes.set(data, pos); pos += data.length }
  }
}
function header(entry, central) {
  const {size, name, offset, mtime, dir} = entry
  const large = size >= MAX32, far = central && offset >= MAX32
  const extra = (large ? 16 : 0) + (far ? 8 : 0)
  const date = new Date(Math.min(4354819199, Math.max(315532800, mtime || 0)) * 1000)
  const field = large ? MAX32 : central ? size : 0
  const h = record((central ? 46 : 30) + name.length + (extra ? extra + 4 : 0))
  h.u32(central ? 0x02014b50 : 0x04034b50)
  if (central) h.u16(45)
  h.u16(extra ? 45 : 20)
  h.u16(dir ? 0x0800 : 0x0808) // UTF-8, descriptor for files only
  h.u16(0) // STORE
  h.u16((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1))
  h.u16(((Math.min(2107, Math.max(1980, date.getFullYear())) - 1980) << 9) |
    ((date.getMonth() + 1) << 5) | date.getDate())
  h.u32(central ? entry.crc : 0)
  h.u32(field); h.u32(field)
  h.u16(name.length); h.u16(extra ? extra + 4 : 0)
  if (central) {
    h.u16(0); h.u16(0); h.u16(0)
    h.u32(dir ? 0x10 : 0)
    h.u32(far ? MAX32 : offset)
  }
  h.append(name)
  if (extra) {
    h.u16(1); h.u16(extra)
    if (large) { h.u64(size); h.u64(size) }
    if (far) h.u64(offset)
  }
  return h.bytes
}
function descriptor({size, crc}) {
  const large = size >= MAX32
  const d = record(large ? 24 : 16)
  d.u32(0x08074b50); d.u32(crc)
  if (large) { d.u64(size); d.u64(size) }
  else { d.u32(size); d.u32(size) }
  return d.bytes
}
function trailer(count, offset, length) {
  const big = count >= 65535 || offset >= MAX32 || length >= MAX32
  const t = record(big ? 98 : 22)
  if (big) {
    t.u32(0x06064b50); t.u64(44); t.u16(45); t.u16(45)
    t.u32(0); t.u32(0); t.u64(count); t.u64(count); t.u64(length); t.u64(offset)
    t.u32(0x07064b50); t.u32(0); t.u64(offset + length); t.u32(1)
  }
  t.u32(0x06054b50); t.u16(0); t.u16(0)
  t.u16(Math.min(count, 65535)); t.u16(Math.min(count, 65535))
  t.u32(Math.min(length, MAX32)); t.u32(Math.min(offset, MAX32)); t.u16(0)
  return t.bytes
}

async function stream(api, plan, destination, opts) {
  const {entries} = plan
  let done = 0, position = 0
  const write = async bytes => {
    if (!bytes.length) return
    await destination.write(bytes)
    position = checkedSize(position + bytes.length)
  }
  for (const entry of entries) {
    await checkpoint(opts)
    if (opts.archive) {
      entry.offset = position
      await write(header(entry, false))
    }
    if (entry.dir) continue
    let offset = 0, crc = MAX32
    do {
      await checkpoint(opts)
      // Keep the first request small. For large checkpoints make better use
      // of the bridge's 4 MiB block limit and pay fewer SFTP round trips.
      const length = offset ? Math.min(4 * CHUNK, entry.size - offset) : CHUNK
      const result = await api('read', {path: entry.path, offset, length, noFollow: true})
      cancel(opts)
      if (entry.size == null) {
        plan.total = entry.size = checkedSize(result.size)
        entry.mtime = result.mtime
        opts.onPlan?.({files: 1, total: plan.total})
        destination.check?.(plan.total)
      }
      if (entry.size !== result.size || (entry.mtime != null && entry.mtime !== result.mtime))
        throw Error('远端文件在下载时发生变化，请重试 · ' + entry.relative)
      const bytes = decode(result.data, length)
      if (bytes.length > length || offset + bytes.length > entry.size || (!bytes.length && offset !== entry.size))
        throw Error('文件读取不完整，请重试 · ' + entry.relative)
      if (opts.archive) {
        for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
      }
      await write(bytes)
      offset += bytes.length
      done += bytes.length
      opts.onProgress?.(done, plan.total, entry.relative)
    } while (offset < entry.size)
    cancel(opts)
    if (opts.archive) {
      entry.crc = crc ^ MAX32
      await write(descriptor(entry))
    }
    opts.onFileDone?.(entry.relative)
  }
  if (!opts.archive) return done
  // Coalesce small central records instead of awaiting one disk write per item.
  const start = position, block = new Uint8Array(128 * 1024)
  let used = 0
  for (const entry of entries) {
    const bytes = header(entry, true)
    if (bytes.length + used > block.length) {
      await checkpoint(opts)
      await write(block.slice(0, used))
      used = 0
    }
    block.set(bytes, used)
    used += bytes.length
  }
  await write(block.subarray(0, used))
  await write(trailer(entries.length, start, position - start))
  return done
}

// Fall back to an origin-private temporary file where a save picker is
// unavailable. Never remove unrelated entries in the origin's file system.
const active = new Set()
async function reap(dir) {
  if (!dir.entries) return
  for await (const [name, handle] of dir.entries()) {
    if (active.has(name) || handle.kind !== 'file' || !/^[0-9a-f-]{36}\.part$/.test(name)) continue
    const file = await handle.getFile()
    if (Date.now() - file.lastModified > 24 * 3600 * 1000) await dir.removeEntry(name)
  }
}
function handoff(blob, name, remove) {
  const url = URL.createObjectURL(blob)
  let timer
  const cleanup = () => {
    clearTimeout(timer)
    globalThis.removeEventListener?.('pagehide', cleanup)
    URL.revokeObjectURL(url)
    remove?.()
  }
  try {
    const link = document.createElement('a')
    link.download = name
    link.href = url
    document.body.append(link)
    try { link.click() } finally { link.remove() }
    timer = setTimeout(cleanup, remove ? 300000 : 60000)
    timer.unref?.()
    globalThis.addEventListener?.('pagehide', cleanup, {once: true})
  } catch (error) {
    cleanup()
    throw error
  }
}
async function destination(handle, name) {
  if (handle) return handle.createWritable({mode: 'exclusive'})
  if (globalThis.navigator?.storage?.getDirectory) {
    const id = crypto.randomUUID() + '.part'
    let dir, file
    const remove = async () => {
      if (file && active.delete(id)) await dir.removeEntry(id).catch(() => {})
    }
    try {
      const root = await navigator.storage.getDirectory()
      dir = await root.getDirectoryHandle('vela-downloads-v1', {create: true})
      reap(dir).catch(() => {})
      active.add(id)
      file = await dir.getFileHandle(id, {create: true})
      const writer = await file.createWritable()
      let written = 0
      return {
        async write(data) { await writer.write(data); written += data.length },
        async close() {
          await writer.close()
          const data = await file.getFile()
          if (data.size !== written) throw Error('浏览器临时文件写入不完整，请重试')
          handoff(data.slice(0, data.size, 'application/octet-stream'), name, remove)
        },
        async abort() {
          try { await writer.abort() } finally { await remove() }
        }
      }
    } catch (error) {
      await remove()
      active.delete(id)
      if (error.name === 'QuotaExceededError') throw error
      // Private windows can expose the API but disallow storage access.
    }
  }
  const parts = []
  let size = 0
  function check(total) {
    if (total > MEMORY_LIMIT) throw Error('当前浏览器没有可用的磁盘写入接口，下载超过 128 MiB 请使用支持另存为的浏览器')
  }
  return {
    check,
    write(data) { check(size + data.length); size += data.length; parts.push(data) },
    close() { handoff(new Blob(parts, {type: 'application/octet-stream'}), name) },
    abort() { parts.length = 0 }
  }
}

export async function downloadBundle(api, paths, outputName, opts = {}) {
  if (!Array.isArray(paths) || !paths.length || (!opts.archive && paths.length !== 1))
    throw Error('请选择一个文件，或将多项打包下载')
  paths = paths.slice()
  paths.forEach(checkPath)
  const name = suggested(outputName || leaf(paths[0]), opts.archive)
  let handle, output
  cancel(opts)
  if (globalThis.showSaveFilePicker && opts.picker !== false) {
    opts.onPhase?.('picker', {})
    try { handle = await globalThis.showSaveFilePicker({suggestedName: name}) }
    catch (error) {
      if (!['SecurityError', 'NotSupportedError'].includes(error.name)) throw error
    }
  }
  cancel(opts)
  try {
    const path = paths[0]
    let plan = {entries: [{path, relative: leaf(path)}]}
    if (opts.archive) {
      opts.onPhase?.('scan', {})
      plan = await scan(api, paths, opts)
      opts.onPlan?.({files: plan.files, total: plan.total})
    }
    cancel(opts)
    output = await destination(handle, name)
    output.check?.(plan.total)
    opts.onPhase?.('transfer', {localName: handle?.name || name, browser: !handle})
    const count = await stream(api, plan, output, opts)
    await checkpoint(opts)
    opts.onPhase?.('finalize', {})
    await output.close()
    return count
  } catch (error) {
    try { await output?.abort() } catch {}
    if (error.name === 'QuotaExceededError') throw Error('浏览器临时存储空间不足，请释放磁盘空间或使用支持另存为的浏览器')
    throw error
  }
}
