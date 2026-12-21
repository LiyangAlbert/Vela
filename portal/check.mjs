// Run after build.mjs. Neither the installer nor the bundled script is executed.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

const read = (path, encoding) => readFileSync(new URL(path, import.meta.url), encoding)
const sha = (data, encoding = 'hex') => createHash('sha256').update(data).digest(encoding)
const setup = 'Vela-Setup-0.4.8-x64.exe'
const exe = read('../../out/' + setup)
const web = read('dist/index.html', 'utf8')
const local = read('../../out/Vela-Web-0.4.8-r7.html', 'utf8')
assert(read('dist/' + setup).equals(exe), 'Installer copy differs from build output')

const scripts = [...web.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
assert.equal(scripts.length, 1)
const js = scripts[0][1]
// A constant esbuild override once removed the painter's runtime theme check.
assert(js.includes('document.documentElement.dataset.theme') && web.includes('radial-gradient('), 'Missing adaptive ribbon artwork')
assert(!/代码包检查|试用示例|<input\b[^>]*type="file"|ondragover|ondrop|ZIP 结构不完整/.test(web), 'Portal contains an upload or archive check')
assert(web.includes('vela://open') && web.includes('## 交付给 Vela'), 'Launch link or handoff rules missing')
assert(js.includes(sha(exe)) && js.includes(setup), 'Installer name or digest missing')
assert(js.includes(read('../assets/Vela-Quickstart.zip', 'base64')), 'Wrong sample ZIP')
const policy = web.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)?.[1]
assert(policy?.split(';').map(s => s.trim()).includes(`script-src 'sha256-${sha(js, 'base64')}'`), 'Invalid script CSP')
assert(policy.includes("connect-src 'self'"), 'Expected same-origin fetches only')
assert(!/@@[A-Z_]+@@/.test(web) && !/id="pack"/.test(web), 'Unresolved placeholder or inline installer on web')

// Inline SVG fragments share the page's ID namespace, including on file://.
const markup = web.replace(scripts[0][0], '')
const collectIds = html => [...html.matchAll(/\sid=["']([^"']+)["']/g)].map(m => m[1])
const ids = collectIds(markup)
assert.equal(new Set(ids).size, ids.length, 'Duplicate HTML or SVG ID')
for (const name of ['terminal', 'deploy', 'monitor', 'doc', 'box']) {
  const svg = markup.match(new RegExp(`<i\\b[^>]*data-icon="${name}"[^>]*>\\s*(<svg\\b[^>]*>[\\s\\S]*?</svg>)\\s*</i>`))?.[1]
  assert(svg, 'Missing inline icon: ' + name)
  const fragments = collectIds(svg)
  for (const [, ref] of svg.matchAll(/\b(?:url\(\s*|(?:href|src)\s*=\s*)["']?([^"'\s)]+)/gi)) {
    assert(ref.startsWith('#') && fragments.includes(ref.slice(1)), `Unresolved or external reference in ${name}: ${ref}`)
  }
}

const samples = web.match(/<div\b[^>]*\bid="samples"[^>]*>([^<]+)<\/div>/)?.[1]
assert(samples, 'Missing preview manifest')
const shots = Object.entries(JSON.parse(samples))
assert.equal(shots.length, 15)
const embedded = {}
for (const [id, path] of shots) {
  assert(/^[a-z0-9-]+$/.test(id) && path === `shots/${id}.png`, 'Unexpected preview path')
  const png = read('src/' + path)
  assert(read('dist/' + path).equals(png), 'Preview differs from source: ' + id)
  embedded[id] = 'data:image/png;base64,' + png.toString('base64')
}

// The two pages may differ only in network permissions, images and installer.
const expected = web.replace("connect-src 'self'", "connect-src 'none'").replace(samples, JSON.stringify(embedded))
const pack = '<div id="pack" hidden>' + exe.toString('base64') + '</div>'
assert(local.includes(pack), 'Wrong offline installer')
assert(local.replace(pack, '') === expected, 'Offline page differs from the verified web build')
console.log(`Verified CSP, installer, sample ZIP and ${shots.length} previews. Offline SHA-256: ${sha(local)}`)
