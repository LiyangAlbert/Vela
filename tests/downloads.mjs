import assert from 'node:assert/strict'
import test from 'node:test'
import {crc32} from 'node:zlib'
import {unzipSync} from 'fflate'
import {downloadBundle} from '../web/downloads.js'

function mock(t, parent, name, value) {
  const old = Object.getOwnPropertyDescriptor(parent, name)
  Object.defineProperty(parent, name, {value, configurable: true})
  t.after(() => old ? Object.defineProperty(parent, name, old) : delete parent[name])
}
function picker(t) {
  const out = {writes: []}
  mock(t, globalThis, 'showSaveFilePicker', ({suggestedName}) => {
    out.suggestedName = suggestedName
    return {name: 'saved-' + suggestedName, createWritable() {
      out.opened = true
      return {
        async write(bytes) { out.writes.push(Buffer.from(bytes)) },
        async close() { out.closed = true },
        async abort() { out.aborted = true }
      }
    }}
  })
  return out
}

const dir = {exists: true, dir: true, mode: 'drwxr-xr-x'}
const data = Buffer.alloc(1024 * 1024 + 13, 0x42)
const mtime = 1755670000
const file = {exists: true, size: data.length, mtime, mode: '-rw-r--r--'}
async function sftp(op, {path, offset, length, noFollow}) {
  if (op === 'stat') return path.endsWith('结果') ? dir : file
  assert.equal(noFollow, true)
  if (op === 'list') return {entries: path.endsWith('空目录') ? [] : [
    {...dir, name: '空目录'}, {...file, size: 0, name: '.hidden'}, {...file, name: '记录.mat'}
  ]}
  assert.equal(op, 'read')
  if (path.endsWith('.hidden')) return {size: 0, data: '', mtime}
  return {size: data.length, data: data.subarray(offset, offset + length).toString('base64'), mtime}
}

test('picker is synchronous with user gesture, before any await, and chunks are acknowledged', async t => {
  const output = picker(t), events = [], blocks = []
  const promise = downloadBundle(sftp, ['/secret/CON.txt'], '', {
    onPhase: (phase, info) => events.push([phase, info]),
    onProgress: (...args) => blocks.push(args)
  })
  assert.equal(output.suggestedName, '_CON.txt')
  assert.equal(await promise, data.length)
  assert.equal(output.closed, true)
  assert.deepEqual(output.writes.map(x => x.length), [1048576, 13])
  assert.deepEqual(Buffer.concat(output.writes), data)
  assert.deepEqual(events, [['picker', {}], ['transfer', {browser: false, localName: 'saved-_CON.txt'}], ['finalize', {}]])
  assert.deepEqual(blocks, [[1048576, data.length, 'CON.txt'], [data.length, data.length, 'CON.txt']])
})

test('one ZIP preserves empty directories, hidden files, Unicode names and CRC without parent paths', async t => {
  const output = picker(t), files = [], reports = []
  const count = await downloadBundle(sftp, ['/private/结果', '/private/train.py'], '文件', {
    archive: true, onFileDone: path => files.push(path), onPlan: plan => reports.push(plan)
  })
  assert.equal(output.suggestedName, '文件.zip')
  assert.equal(output.closed, true)
  assert.equal(count, 2 * data.length)
  assert.deepEqual(reports, [{files: 3, total: count}])
  assert.deepEqual(files, ['结果/.hidden', '结果/记录.mat', 'train.py'])
  const bytes = Buffer.concat(output.writes)
  assert.ok(!bytes.includes('/private'))
  const archive = unzipSync(bytes)
  assert.deepEqual(Object.keys(archive), ['结果/', '结果/空目录/', ...files])
  assert.equal(archive['结果/.hidden'].length, 0)
  assert.deepEqual(Buffer.from(archive['结果/记录.mat']), data)
  assert.deepEqual(Buffer.from(archive['train.py']), data)
  let pos = bytes.readUInt32LE(bytes.length - 6)
  for (const content of Object.values(archive)) {
    assert.equal(bytes.readUInt32LE(pos), 0x02014b50)
    assert.equal(bytes.readUInt32LE(pos + 16), crc32(content))
    pos += 46 + bytes.readUInt16LE(pos + 28) + bytes.readUInt16LE(pos + 30)
  }
})

test('large downloads use bounded four-MiB requests and apply disk backpressure', async t => {
  const out = picker(t), mb = 1024 * 1024, size = 5 * mb + 25
  const requests = []
  await downloadBundle(async (op, {offset, length}) => {
    assert.equal(op, 'read')
    assert.equal(out.writes.length, requests.length)
    requests.push([offset, length])
    return {size, data: Buffer.alloc(length, 65).toString('base64'), mtime}
  }, ['/checkpoint.bin'], '')
  assert.deepEqual(requests, [[0, mb], [mb, 4 * mb], [5 * mb, 25]])
  assert.ok(out.closed)
})

test('invalid or incomplete archive manifests never create output', async t => {
  const out = picker(t)
  const unsafe = ['..', '../evil', '/root', 'C:bad', 'a\\file', 'NUL.txt', 'file.', 'a\u202ereversed.txt']
  for (const list of [
    ...unsafe.map(name => ({entries: [{...file, name}]})),
    {entries: [{...dir, name: 'link', link: true}]},
    {entries: [{...file, name: 'pipe', mode: 'prw-r--r--'}]},
    {entries: [{...file, name: 'Labels'}, {...file, name: 'labels'}]},
    {entries: [], truncated: true}, {}
  ]) {
    const api = async op => op === 'stat' ? dir : list
    await assert.rejects(downloadBundle(api, ['/run'], 'run', {archive: true}))
  }
  assert.ok(!out.opened)
})

test('changed metadata, short reads and cancellation all abort uncommitted local output', async t => {
  for (const fail of ['mtime', 'size', 'empty', 'cancel']) {
    const out = picker(t), ctrl = new AbortController()
    const api = async (op, args) => {
      const result = await sftp(op, args)
      if (args.offset) {
        if (fail === 'empty') result.data = ''
        else if (fail === 'cancel') ctrl.abort()
        else result[fail]++
      }
      return result
    }
    await assert.rejects(downloadBundle(api, ['/file'], '', {signal: ctrl.signal}),
      fail === 'cancel' ? {name: 'AbortError'} : /发生变化|读取不完整/)
    assert.ok(out.aborted && !out.closed)
    assert.equal(out.writes.length, 1)
  }
})

test('paused download waits at the chunk boundary; picker cancellation never invokes SFTP', async t => {
  const out = picker(t)
  let released = false
  const gate = Promise.withResolvers(), stopped = Promise.withResolvers()
  const running = downloadBundle(sftp, ['/file'], 'file', {
    checkpoint: async () => {
      if (!released && out.writes.length === 1) {
        stopped.resolve()
        await gate.promise
      }
    }
  })
  await stopped.promise
  assert.equal(out.writes.length, 1)
  assert.ok(!out.closed)
  released = true
  gate.resolve()
  await running
  assert.equal(out.writes.length, 2)
  mock(t, globalThis, 'showSaveFilePicker', () => { throw new DOMException('cancel', 'AbortError') })
  let accessed = false
  await assert.rejects(downloadBundle(async () => { accessed = true }, ['/file'], ''), {name: 'AbortError'})
  assert.equal(accessed, false)
})

test('without disk APIs, memory fallback rejects a large file at the first block', async t => {
  mock(t, globalThis, 'navigator', {})
  let calls = 0
  await assert.rejects(downloadBundle(async () => {
    calls++
    return {size: 512 * 1024 * 1024, data: 'YQ=='}
  }, ['/large'], '', {picker: false}), /128 MiB/)
  assert.equal(calls, 1)
})

test('OPFS fallback publishes only committed bytes and removes only its own temporary downloads', async t => {
  const sizes = [], created = [], deleted = [], clicked = [], cleanup = []
  const expired = crypto.randomUUID() + '.part'
  const storage = {async getDirectory() {
    return {async getDirectoryHandle() {
      return {
        async *entries() {
          const file = {kind: 'file', getFile: async () => ({lastModified: 100})}
          yield ['other.part', file]
          yield [expired, file]
        },
        async getFileHandle(name) {
          created.push(name)
          const blocks = []
          let committed = false
          return {
            createWritable: () => ({
              write: block => blocks.push(block), close() { committed = true }, abort() {}
            }),
            getFile() { assert.ok(committed); return new Blob(blocks) }
          }
        },
        async removeEntry(name) { deleted.push(name) }
      }
    }}
  }}
  mock(t, globalThis, 'navigator', {storage})
  mock(t, globalThis, 'document', {body: {append() {}}, createElement: () => ({
    click() { clicked.push(this.download) }, remove() {}
  })})
  mock(t, URL, 'createObjectURL', blob => { sizes.push(blob.size); return 'blob:local' })
  mock(t, globalThis, 'addEventListener', (name, handler) => {
    if (name === 'pagehide') cleanup.push(handler)
  })
  await downloadBundle(sftp, ['/data'], 'view.mat', {picker: false})
  assert.deepEqual(clicked, ['view.mat'])
  assert.deepEqual(sizes, [data.length])
  assert.deepEqual(deleted, [expired])
  cleanup[0]()
  assert.ok(deleted.includes(created[0]))
  await assert.rejects(downloadBundle(async () => { throw Error('network') }, ['/fail'], '', {picker: false}))
  assert.ok(deleted.includes(created[1]))
  assert.ok(!deleted.includes('other.part'))
  assert.equal(clicked.length, 1)
})
