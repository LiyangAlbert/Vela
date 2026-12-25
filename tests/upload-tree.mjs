import test from 'node:test'
import assert from 'node:assert/strict'
import {fromInput, fromDrop, ensureFolders} from '../web/upload-tree.js'

function file(path, name = path.split('/').at(-1)) {
  const obj = new File([], name)
  if (path.includes('/')) Object.defineProperty(obj, 'webkitRelativePath', {value: path})
  return obj
}
const leaf = name => ({name, isFile: true, file: ok => ok(file(name))})
function folder(name, pages = []) {
  return {
    name, isDirectory: true,
    createReader() {
      let cursor = 0
      return {readEntries(ok, fail) {
        const page = pages[cursor++] || []
        queueMicrotask(() => page instanceof Error ? fail(page) : ok(page))
      }}
    }
  }
}
const drag = (...entries) => ({items: entries.map(entry => ({kind: 'file', webkitGetAsEntry: () => entry}))})

test('file inputs preserve original File objects, order, hidden files and relative paths', () => {
  const paths = ['train.py', '实验 ⛰️/data/data.mat', '实验 ⛰️/data/.meta', '实验 ⛰️/model/data.mat']
  const files = paths.map(path => file(path))
  const rows = fromInput(files)
  assert.deepEqual(rows.map(row => row.relative), paths)
  for (const [i, row] of rows.entries()) assert.equal(row.file, files[i])
  assert.deepEqual(fromInput([]), [])
})

test('invalid path components and duplicate file/parent collisions reject the whole batch', async () => {
  for (const name of ['.', '..', '/absolute', 'x//a', 'x/../a', 'one/./a', 'a\\b', 'C:/x',
    'newline\n', 'a\x00b', 'a\x7fb', 'x/\ud800', '字'.repeat(86), 'x/'.repeat(64) + 'a']) {
    assert.throws(() => fromInput([file('ok'), file(name)]), /路径|文件名/)
  }
  for (const pair of [['a/b', 'a/b'], ['a', 'a/b'], ['a/b', 'a']])
    assert.throws(() => fromInput(pair.map(path => file(path))), /重复|同名/)
  assert.throws(() => fromInput([file('sub/a', 'b')]), /文件名/)
  await assert.rejects(fromDrop(drag(folder('A'), folder('A'))), /重复/)
  await assert.rejects(fromDrop(drag(folder('A', [[leaf('b/c')]]))), /无效/)
  await assert.rejects(fromDrop(drag(folder('..'))), /无效/)
})

test('enforce 20,000 unique items including implicit directories and 64 path components', async () => {
  const entries = Array.from({length: 19999}, (_, i) => 'data/' + i).map(path => file(path))
  assert.equal(fromInput(entries).length, entries.length)
  assert.throws(() => fromInput([...entries, file('extra')]), /20,000/)
  const deepPath = 'a/'.repeat(63) + 'x'
  assert.equal(fromInput([file(deepPath)])[0].relative, deepPath)
  let deep = leaf('x')
  for (let i = 0; i < 64; i++) deep = folder('a', [[deep]])
  await assert.rejects(fromDrop(drag(deep)), /64 层/)
})

test('drain every readEntries page, including short pages, preserving empty folders', async () => {
  const top = folder('top', [
    Array.from({length: 100}, (_, i) => leaf('sample' + i)),
    [folder('nested', [[folder('empty')], [leaf('data.mat')]])],
    [leaf('last.py')]
  ])
  const rows = await fromDrop(drag(top, folder('empty')))
  assert.equal(rows.length, 104)
  assert.deepEqual(rows[100], {relative: 'top/nested/empty', dir: true})
  assert.equal(rows[101].relative, 'top/nested/data.mat')
  assert.equal(rows[102].file.name, 'last.py')
  assert.deepEqual(rows[103], {relative: 'empty', dir: true})
})

test('capture every dragged root and clipboard file before the event store closes', async () => {
  const plain = file('note.txt')
  let live = true
  const store = {items: [
    {kind: 'string'},
    {kind: 'file', getAsFileSystemHandle() {
      assert.ok(live)
      return Promise.resolve({name: 'modern', kind: 'directory', async *values() {
        yield {kind: 'file', name: 'c', getFile: async () => file('c')}
      }})
    }},
    {kind: 'file', webkitGetAsEntry() {assert.ok(live); return folder('old', [[leaf('b')]])}},
    {kind: 'file', webkitGetAsEntry: () => null, getAsFile() {assert.ok(live); return plain}}
  ]}
  const result = fromDrop(store)
  store.items.length = 0
  live = false
  assert.deepEqual((await result).map(row => row.relative), ['modern/c', 'old/b', 'note.txt'])
  for (const items of [[], [{kind: 'string'}], [{kind: 'file', getAsFile: () => null}]]) {
    const rows = await fromDrop({items, files: [plain]})
    assert.equal(rows[0].file, plain)
  }
})

test('unreadable file, inaccessible child page and missing item reject instead of silently skipping', async () => {
  const bad = {...leaf('bad'), file: (_, fail) => fail(Error('file unavailable'))}
  await assert.rejects(fromDrop(drag(leaf('ok'), bad)), /file unavailable/)
  await assert.rejects(fromDrop(drag(folder('p', [[leaf('ok')], Error('page unavailable')]))), /page unavailable/)
  await assert.rejects(fromDrop({items: [{kind: 'file'}]}), /无法读取/)
  await assert.rejects(fromDrop({items: [{kind: 'file'}], files: [file('a'), file('b')]}), /全部文件/)
})

const dir = {exists: true, dir: true, link: false}
const absent = {exists: false}
test('prepare descendants without statting the already browsed directory, tolerate concurrent mkdir', async () => {
  const paths = new Set(['/root/already'])
  const ops = []
  const api = async (op, {path}) => {
    ops.push([op, path])
    if (op === 'stat') return paths.has(path) ? dir : absent
    assert.equal(op, 'mkdir')
    if (paths.has(path)) throw Error('concurrent create')
    paths.add(path)
  }
  assert.equal(await ensureFolders(api, '/root/', ''), '/root')
  assert.equal(ops.length, 0)
  const results = await Promise.all(['sub/a','sub/b'].map(name => ensureFolders(api, '/root', 'already/' + name)))
  assert.deepEqual(results, ['/root/already/sub/a', '/root/already/sub/b'])
  assert.ok(ops.every(([,path]) => path.startsWith('/root/already')))
  assert.equal(ops.filter(([op, path]) => op === 'mkdir' && path.endsWith('/sub')).length, 2)
  assert.equal(await ensureFolders(api, '/', 'data'), '/data')
})

test('folder preflight rejects traversal, links, type changes after mkdir and failed creates', async () => {
  for (const [root, name] of [['/', 'safe/../x'], ['/', '/abs'], ['/path', 'a/b/'], ['/a/..', 'sub']])
    await assert.rejects(ensureFolders(assert.fail, root, name), /目录|路径/)
  for (const st of [{...dir, dir: false}, {...dir, link: true}]) {
    for (const create of [false, true]) {
      const ops = []
      await assert.rejects(ensureFolders(async (op, {path}) => {
        assert.equal(path, '/path/a')
        ops.push(op)
        return create && ops.length === 1 ? absent : st
      }, '/path', 'a/b'), /实际目录|符号链接/)
      assert.deepEqual(ops, create ? ['stat', 'mkdir', 'stat'] : ['stat'])
    }
  }
  await assert.rejects(ensureFolders(async op => {
    if (op === 'stat') return absent
    throw Error('disk full')
  }, '/', 'x'), /disk full/)
})

test('abort before a call, in a pause checkpoint or after a server reply prevents subsequent mutation', async () => {
  for (const stage of ['before', 'checkpoint', 'reply']) {
    const ctl = new AbortController(), ops = []
    if (stage === 'before') ctl.abort()
    await assert.rejects(ensureFolders(async op => {
      ops.push(op)
      ctl.abort()
      return absent
    }, '/data', 'experiment/results', {signal: ctl.signal, checkpoint: async () => {
      if (stage === 'checkpoint') ctl.abort()
    }}), {name: 'AbortError'})
    assert.deepEqual(ops, stage === 'reply' ? ['stat'] : [])
  }
})
