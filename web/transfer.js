// All data travels over the local, authenticated bridge. No shell interpolation.
const CHUNK = 1024 * 1024;
const BLOB_MAX = 128 * CHUNK;
const encoder = new TextEncoder();
const busy = new Set();
const join = (parent, name) => (parent === '/' ? '' : parent) + '/' + name;
const dirname = path => path.slice(0, path.lastIndexOf('/')) || '/';
const basename = path => path.slice(path.lastIndexOf('/') + 1);
const unique = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');

function checked(path, allowRoot = false) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path)) throw Error('需要服务器上的绝对路径');
  const parts = path.split('/').filter(Boolean);
  if ((!allowRoot && !parts.length) || parts.some(p => p === '.' || p === '..')) throw Error('文件路径无效');
  return '/' + parts.join('/');
}

function cancel(signal) {
  if (signal?.aborted) throw new DOMException('传输已取消', 'AbortError');
}

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let raw = '';
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}

function decode(raw) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(raw || '');
  const str = atob(raw || ''), bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
  return bytes;
}

async function entry(api, path) {
  const found = await api('stat', {path});
  return found.exists ? found : null;
}

async function readChunks(api, path, max, signal, sink, opening) {
  let offset = 0, total, mtime;
  do {
    cancel(signal);
    const first = offset === 0 && opening?.block;
    const length = Math.min(opening?.block ? 4 * CHUNK : CHUNK, total === undefined ? max + 1 : total - offset);
    const r = first || await api('read', {path, offset, length});
    cancel(signal);
    if (!Number.isSafeInteger(r.size) || r.size < 0) throw Error('文件大小无效');
    if (total === undefined) {
      total = r.size; mtime = r.mtime;
      if (total > max) throw Error('文件超过 ' + Math.round(max / CHUNK) + ' MiB 限制');
      if (opening && (opening.meta.size !== total || opening.meta.mtime !== mtime)) throw Error('打开时远端文件发生变化，请重试');
    } else if (r.size !== total || r.mtime !== mtime) {
      throw Error('读取过程中远端文件发生变化，请重试');
    }
    const data = decode(r.data);
    if (data.length > length || data.length + offset > total || (!data.length && offset !== total)) throw Error('读取不完整，请重试');
    offset += data.length;
    await sink(data, offset, total);
  } while (offset < total);
  cancel(signal);
  return total;
}

export async function readText(api, path, max = 2 * CHUNK, opening) {
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  let text = '';
  await readChunks(api, checked(path), max, null, (chunk, done, total) => {
    if (chunk.includes(0)) throw Error('二进制文件，请下载查看');
    try { text += decoder.decode(chunk, {stream: done < total}); }
    catch { throw Error('文件不是 UTF-8 文本，请下载查看'); }
  }, opening);
  return text;
}

async function put(api, path, source, offset, opts) {
  const size = source.size ?? source.byteLength;
  if (size && offset === size) return;
  let block = CHUNK;
  do {
    await opts.checkpoint?.();
    cancel(opts.signal);
    const end = Math.min(offset + block, size);
    const data = source instanceof Uint8Array ? source.subarray(offset, end) : new Uint8Array(await source.slice(offset, end).arrayBuffer());
    if (data.length !== end - offset) throw Error('本地文件发生变化，请重新选择');
    cancel(opts.signal);
    const started = Date.now();
    const result = await api('write', {path, data: encode(data), offset, exclusive: !offset, mode: opts.mode ?? 0o600});
    // On long transfers, amortize RPC overhead while keeping the pause
    // boundary short on slower links. Do not pre-buffer the next block.
    if (opts.adaptive && size >= 8 * CHUNK) {
      const latency = Date.now() - started;
      if (latency < 650) block = Math.min(4 * CHUNK, block * 2);
      if (latency > 2400) block = Math.max(CHUNK, block / 2);
    }
    if (!offset) opts.created?.();
    if (result.size !== end) throw Error('远端写入长度不一致，请重试');
    offset = end;
    opts.onProgress?.(offset, size, path);
  } while (offset < size);
}

async function partialPath(path, file) {
  const input = [path, file.size, file.lastModified || 0];
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(input)));
  const key = [...new Uint8Array(digest).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  return join(dirname(path), '.vela-' + key + '.part');
}

// Compare every byte of an interrupted upload with its local source before resuming.
// A matching filename and size alone are insufficient.
async function verifiedOffset(api, path, file, partial, opts) {
  if (!partial) return 0;
  if (partial.link || partial.dir || partial.size > file.size) throw Error('检测到冲突的临时文件，请先检查 ' + path);
  opts.onPhase?.('verify', {verifyTotal: partial.size});
  const seen = await readChunks(api, path, file.size, opts.signal, async (bytes, done, total) => {
    const local = new Uint8Array(await file.slice(done - bytes.length, done).arrayBuffer());
    if (bytes.length !== local.length || bytes.some((v, i) => v !== local[i])) throw Error('中断的文件内容不一致，已保留原文件 ' + path);
    opts.onProgress?.(done, file.size, path, 'verify');
    await opts.checkpoint?.();
  });
  return seen;
}

async function sendFile(api, path, source, opts, resumable) {
  path = checked(path);
  if (busy.has(path)) throw Error('目标文件正在写入');
  busy.add(path);
  let temp, created = false;
  try {
    cancel(opts.signal);
    const existing = await entry(api, path);
    if (existing?.dir || existing?.link) throw Error('目标是目录或符号链接，无法覆盖');
    if (existing && !opts.replace) throw Error('远端已存在同名文件');
    if (opts.expectedSize != null && (!existing || existing.size !== opts.expectedSize)) throw Error('目标文件已改变，请重新确认');
    if (existing && opts.expectedMtime !== undefined && existing.mtime !== opts.expectedMtime) throw Error('文件已在远端修改，请重新打开后再保存');
    temp = resumable ? await partialPath(path, source) : join(dirname(path), '.vela-' + unique() + '.part');
    const partial = resumable ? await entry(api, temp) : null;
    const offset = await verifiedOffset(api, temp, source, partial, opts);
    cancel(opts.signal);
    opts.onPhase?.('transfer', {resumed: offset});
    if (!partial || offset !== source.size) {
      if (partial && !offset) await api('remove', {path: temp});
      await put(api, temp, source, offset, {
        signal: opts.signal,
        checkpoint: opts.checkpoint,
        adaptive: resumable,
        mode: existing?.perm === undefined ? 0o600 : existing.perm & 0o777,
        created: () => { created = true; },
        onProgress: (done, total) => opts.onProgress?.(done, total, path)
      });
    }
    await opts.checkpoint?.();
    cancel(opts.signal);
    if (existing && opts.replace) {
      const latest = await entry(api, path);
      if (!latest || latest.dir || latest.link || latest.mtime !== existing.mtime || latest.size !== existing.size)
        throw Error('目标文件在传输期间发生变化，未覆盖。请重新确认。');
    }
    await opts.beforePublish?.(path);
    cancel(opts.signal);
    opts.onPhase?.('finalize', {});
    await api('move', {path: temp, to: path, replace: !!existing && !!opts.replace,
      expected: {dir:false, size:source.size ?? source.byteLength}});
    return path;
  } catch (error) {
    if (created && !resumable) await api('remove', {path: temp}).catch(() => {});
    throw error;
  } finally {
    busy.delete(path);
  }
}

export async function writeText(api, path, text, opts = {}) {
  if (typeof text !== 'string') throw Error('请提供文本内容');
  return sendFile(api, path, encoder.encode(text), {replace: true, ...opts}, false);
}

export async function upload(api, path, file, opts = {}) {
  if (!Number.isSafeInteger(file?.size) || file.size < 0 || !file.slice) throw Error('请选择本地文件');
  return sendFile(api, path, file, opts, opts.resume !== false);
}

export async function download(api, path, opts = {}) {
  path = checked(path);
  cancel(opts.signal);
  const name = basename(path).replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || 'download';
  let handle, writer;
  if (globalThis.showSaveFilePicker && opts.picker !== false) {
    opts.onPhase?.('picker', {});
    try { handle = await globalThis.showSaveFilePicker({suggestedName: name}); }
    catch (err) {
      if (!['SecurityError', 'NotSupportedError'].includes(err?.name)) throw err;
    }
  }
  cancel(opts.signal);
  opts.onPhase?.('transfer', {localName: handle?.name || name, browser: !handle});
  const parts = [];
  try {
    if (handle) writer = await handle.createWritable();
    const count = await readChunks(api, path, writer ? Number.MAX_SAFE_INTEGER : BLOB_MAX, opts.signal, async (bytes, done, total) => {
      if (writer) await writer.write(bytes);
      else parts.push(bytes);
      opts.onProgress?.(done, total, path);
    });
    cancel(opts.signal);
    opts.onPhase?.('finalize', {});
    if (writer) await writer.close();
    else {
      const link = document.createElement('a'), url = URL.createObjectURL(new Blob(parts, {type: 'application/octet-stream'}));
      link.download = name;
      link.href = url;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    return count;
  } catch (error) {
    if (writer) await writer.abort().catch(() => {});
    throw error;
  }
}

function inspect(files) {
  if (!Array.isArray(files) || !files.length) throw Error('代码包中没有文件');
  const directories = new Set(), names = new Set();
  let size = 0;
  for (const {path, data, link} of files) {
    if (typeof path !== 'string' || !path || /[\\\x00-\x1f\x7f]/.test(path) || /^[a-z]:/i.test(path) ||
        link || !(data instanceof Uint8Array)) throw Error('代码包包含不安全的文件');
    const parts = path.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /^\.(git|vela)$/i.test(p) || encoder.encode(p).length > 255))
      throw Error('代码包路径不合法 ' + path);
    if (names.has(path) || directories.has(path)) throw Error('代码包中的文件名冲突 ' + path);
    names.add(path);
    let folder = '';
    for (const part of parts.slice(0, -1)) {
      folder = folder ? folder + '/' + part : part;
      if (names.has(folder)) throw Error('文件与目录同名 ' + folder);
      directories.add(folder);
    }
    size += data.length;
  }
  return {directories, size};
}

async function ensureBase(api, root, signal) {
  let here = '/';
  for (const part of root.split('/').filter(Boolean)) {
    cancel(signal);
    here = join(here, part);
    const dir = await entry(api, here);
    if (!dir?.dir || dir.link) throw Error('请选择真实项目目录，不可穿过符号链接 ' + here);
  }
  for (const part of ['.vela', 'releases']) {
    cancel(signal);
    here = join(here, part);
    const dir = await entry(api, here);
    if (!dir) await api('mkdir', {path: here});
    else if (!dir.dir || dir.link) throw Error('版本目录不可用 ' + here);
  }
  return here;
}

// Always stage separately. Only a completed upload becomes a named release.
export async function deploy(api, root, files, opts = {}) {
  root = checked(root, true);
  const {directories, size} = inspect(files);
  const base = await ensureBase(api, root, opts.signal);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const name = stamp + '-' + unique().slice(0, 10);
  const stage = join(base, '.pending-' + name), target = join(base, name);
  const created = [];
  let done = 0, next = 0, failure;
  cancel(opts.signal);
  await api('mkdir', {path: stage});
  created.push(stage);
  try {
    for (const relative of directories) {
      cancel(opts.signal);
      const path = join(stage, relative);
      await api('mkdir', {path});
      created.push(path);
    }
    cancel(opts.signal);
    opts.onPhase?.('transfer', {target});
    const worker = async () => {
      try {
        while (!failure && next < files.length) {
          const file = files[next++], path = join(stage, file.path);
          let transferred = 0;
          await put(api, path, file.data, 0, {
            signal: opts.signal,
            created: () => created.push(path),
            onProgress: current => {
              done += current - transferred;
              transferred = current;
              opts.onProgress?.(done, size, file.path);
            }
          });
          opts.onFileDone?.(file.path);
        }
      } catch (error) { failure ||= error; }
    };
    await Promise.all(Array.from({length: Math.min(files.length, 4)}, worker));
    if (failure) throw failure;
    cancel(opts.signal);
    opts.onPhase?.('finalize', {});
    await api('move', {path: stage, to: target, replace: false});
    return target;
  } catch (error) {
    // Remove only paths we created; a disconnected host may retain an unpublished staging area.
    for (const path of created.reverse()) {
      try { await api('remove', {path}); } catch { break; }
    }
    throw error;
  }
}

// Only passive, size-bounded raster formats are eligible for browser previews.
// Check dimensions from the container before handing data to a browser decoder.
export const imageLimit = 8 * CHUNK;
export const imageName = path => /\.(?:png|jpe?g|webp)$/i.test(path);
export function imageInfo(path, b) {
  const reject = () => { throw Error('图片格式不匹配、已损坏或包含动画'); };
  if (!imageName(path) || b.length < 24 || b.length > imageLimit) reject();
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const at = (i, s) => [...s].every((c,k) => b[i+k] === c.charCodeAt(0));
  const u16 = i => view.getUint16(i);
  const u32 = i => view.getUint32(i);
  const dims = (type, width, height) => {
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024)
      throw Error('图片过大，请下载查看。预览最长边为 8192 像素，最多 1677 万像素。');
    return {type:'image/'+type,width,height};
  };
  if (/\.png$/i.test(path)) {
    if (u32(0) !== 0x89504e47 || u32(4) !== 0x0d0a1a0a || u32(8) !== 13 || !at(12,'IHDR')) reject();
    let data = false;
    for (let i=8; i+12<=b.length; ) {
      const length = u32(i), end = i+12+length;
      if (end>b.length || at(i+4,'acTL') || at(i+4,'fcTL') || at(i+4,'fdAT') || (i!==8 && at(i+4,'IHDR'))) reject();
      if (at(i+4,'IDAT')) data=true;
      if (at(i+4,'IEND') && !length && data && end===b.length) return dims('png',u32(16),u32(20));
      i=end;
    }
  } else if (/\.jpe?g$/i.test(path)) {
    if (u16(0)!==0xffd8 || u16(b.length-2)!==0xffd9) reject();
    for (let i=2; i+4<=b.length; ) {
      if (b[i++]!==255) reject();
      while (b[i]===255) i++;
      const marker=b[i++];
      if (marker===0xda || marker===0xd9 || i+2>b.length) reject();
      const len=u16(i);
      if (len<2 || i+len>b.length) reject();
      if ([0xc0,0xc1,0xc2].includes(marker) && len>=8) return dims('jpeg',u16(i+5),u16(i+3));
      i+=len;
    }
  } else {
    const le32 = i => view.getUint32(i,true);
    const le24 = i => b[i] | (b[i+1]<<8) | (b[i+2]<<16);
    if (!at(0,'RIFF') || !at(8,'WEBP') || le32(4)!==b.length-8) reject();
    let canvas, frame;
    for (let i=12;i+8<=b.length;) {
      const len=le32(i+4),p=i+8;
      if (p+len>b.length || at(i,'ANIM') || at(i,'ANMF')) reject();
      if (at(i,'VP8X')) {
        if (len!==10 || b[p]&2 || canvas) reject();
        canvas=dims('webp',le24(p+4)+1,le24(p+7)+1);
      } else if (at(i,'VP8 ')) {
        if (len<10 || le24(p+3)!==0x2a019d || frame) reject();
        frame=dims('webp',view.getUint16(p+6,true)&0x3fff,view.getUint16(p+8,true)&0x3fff);
      } else if (at(i,'VP8L')) {
        if (len<5 || b[p]!==0x2f || frame) reject();
        const bits=le32(p+1);
        frame=dims('webp',(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1);
      }
      i=p+len+(len&1);
    }
    if (frame && (!canvas || frame.width===canvas.width && frame.height===canvas.height)) return frame;
  }
  reject();
}

export async function readImage(api, path, signal, opening) {
  path=checked(path);
  if (!imageName(path)) throw Error('仅预览 PNG、JPEG 和 WebP 静态图片');
  cancel(signal);
  const f=opening?.meta ?? await entry(api, path);
  if (!f || f.dir || f.link || (f.mode && !f.mode.startsWith('-'))) throw Error('请选择普通图片文件');
  if (!Number.isSafeInteger(f.size) || f.size<24 || f.size>imageLimit) throw Error('仅预览 8 MiB 以内的完整图片');
  const bytes=new Uint8Array(f.size);
  await readChunks(api, path, imageLimit, signal, (data, offset, size)=>{
    if(size!==f.size) throw Error('图片已变化，请重试');
    bytes.set(data,offset-data.length);
  }, opening);
  const info=imageInfo(path,bytes);
  return {...info,blob:new Blob([bytes],{type:info.type})};
}
