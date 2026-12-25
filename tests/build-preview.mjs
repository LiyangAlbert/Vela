import {build} from 'esbuild'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
const result=await build({entryPoints:['tests/files-preview.js'],bundle:true,loader:{'.svg':'text'},minify:true,write:false,legalComments:'inline',target:'es2021',outdir:'demo'})
const code=ext=>result.outputFiles.find(f=>f.path.endsWith(ext)).text
const logo=readFileSync('assets/vela.png').toString('base64')
const css=`#workspace{border-radius:0}#bar .brand{height:100%;padding:0;gap:7px}#bar .brand img{width:26px;height:26px}#bar .brand svg{width:53px;height:auto}#bar .fm-demo-title{font-weight:550;padding-left:13px;margin-left:6px;border-left:1px solid var(--hair)}.fm-demo-note{font-size:12px;color:var(--dim)}@media(max-width:520px){#bar .fm-demo-title{display:none}#bar{gap:4px;padding-inline:11px}.fm-demo-note{font-size:11px}}`
const html=`<!DOCTYPE html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; object-src 'none'; connect-src 'none'; base-uri 'none'"><title>Vela 0.5.10 · 文件管理离线演示</title><style>${code('.css')}${css}</style><body><section id="workspace"><header id="bar"></header><main id="view"></main></section><div id="toasts" role="status"></div><script>${code('.js').replaceAll('DEMO_LOGO',logo).replaceAll('</script','<\\/script')}</script></body></html>`
mkdirSync('../out',{recursive:true})
writeFileSync('../out/Vela-Files-0.5.10.html',html)
