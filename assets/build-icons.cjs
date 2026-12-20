// Optional. Only needed after editing vela.svg. Requires ImageMagick 7 (magick),
// @resvg/resvg-js 2.6.2 and github.com/akavel/rsrc v0.10.2 on PATH.
const fs=require('node:fs')
const {execFileSync:run}=require('node:child_process')
const {Resvg}=require('@resvg/resvg-js')
process.chdir(__dirname)
const svg=fs.readFileSync('vela.svg')
const render=value=>new Resvg(svg,{fitTo:{mode:'width',value}}).render().asPng()
const full=render(512)
const png=data=>run('magick',['png:-','-strip','-depth','8','-define','png:compression-level=9','PNG32:-'],{input:data})
fs.writeFileSync('vela.png',png(full))
const widths=[256,128,64,48,40,32,24,20,16]
const header=Buffer.alloc(6+widths.length*16)
header.writeUInt16LE(1,2)
header.writeUInt16LE(widths.length,4)
let offset=header.length
const layers=widths.map((n,i)=>{
  const layer=n>=64?png(render(n)):run('magick',['png:-','-filter','Lanczos','-resize',String(n),'-strip','-depth','8','ico:-'],{input:full}).subarray(22)
  const start=6+i*16
  header[start]=header[start+1]=n%256
  header.writeUInt16LE(1,start+4)
  header.writeUInt16LE(32,start+6)
  header.writeUInt32LE(layer.length,start+8)
  header.writeUInt32LE(offset,start+12)
  offset+=layer.length
  return layer
})
fs.writeFileSync('vela.ico',Buffer.concat([header,...layers]))
run('rsrc',['-arch','amd64','-ico','vela.ico','-o','../native/vela_windows_amd64.syso'])
