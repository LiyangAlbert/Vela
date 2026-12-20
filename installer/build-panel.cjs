// Regenerate panel.bmp with node build-panel.cjs. Same tools as assets/build-icons.cjs.
const {readFileSync, writeFileSync} = require('node:fs')
const {execFileSync} = require('node:child_process')
const {Resvg} = require('@resvg/resvg-js')
process.chdir(__dirname)
const leaf = readFileSync('../assets/vela.svg', 'utf8')
  .replace(/<svg[^>]*>/, '<svg x="42" y="55" width="80" height="80" viewBox="0 0 128 128">')

const panel = `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
  <defs>
    <linearGradient id="sky" x2=".35" y2="1">
      <stop stop-color="#f0f7ff"/>
      <stop offset=".34" stop-color="#fafdff"/>
      <stop offset=".75" stop-color="#dbedff"/>
      <stop offset="1" stop-color="#bfdbff"/>
    </linearGradient>
    <linearGradient id="fold" x1=".5" y1=".25" x2=".83" y2="1">
      <stop stop-color="#fbfdff"/>
      <stop offset=".65" stop-color="#afd2fc"/>
      <stop offset="1" stop-color="#99c4fd"/>
    </linearGradient>
    <linearGradient id="curl" x1=".87" y1=".14" x2=".14" y2=".88">
      <stop stop-color="#fbfdff"/>
      <stop offset=".53" stop-color="#86b8ff"/>
      <stop offset="1" stop-color="#dcebff"/>
    </linearGradient>
    <linearGradient id="mist" x1=".45" y1=".3" x2=".66" y2="1">
      <stop stop-color="#fff"/>
      <stop offset="1" stop-color="#a8cbfa" stop-opacity=".27"/>
    </linearGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0H164V314H0Z"/>
  <path fill="url(#fold)" opacity=".8" d="M-1 258C50 212 120 242 165 157V315H-1Z"/>
  <path fill="url(#curl)" opacity=".74" d="M-1 285C59 259 107 259 165 189V315H-1Z"/>
  <path fill="url(#mist)" opacity=".78" d="M-1 208C43 226 64 294 165 264V315H-1Z"/>
  <path fill="url(#mist)" opacity=".75" d="M-1 302C44 278 121 298 165 234V315H-1Z"/>
  ${leaf}
</svg>`

const input = new Resvg(panel, {fitTo: {mode: 'zoom', value: 4}}).render().asPng()
const bmp = execFileSync('magick', ['png:-', '-resize', '164x314!', '-alpha', 'off',
  '-units', 'PixelsPerCentimeter', '-density', '37.801', '-type', 'TrueColor', '-depth', '8', 'BMP3:-'], {input})
writeFileSync('panel.bmp', bmp)
