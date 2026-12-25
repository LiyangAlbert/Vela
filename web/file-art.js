import './file-art.css'
import {identify} from './file-types.js'
export {fileFamily,fileKind} from './file-types.js'

// One front-facing silhouette. Small folders need a wider paper gap, but
// just one gradient, and no shadows, to stay legible in dense listings.
function folder(id,compact){
  const edge=compact?38:34
  return `<defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="var(--fa-sky)"/><stop offset="1" stop-color="var(--fa-blue)"/></linearGradient>${compact?'':`<linearGradient id="${id}b" x2=".08" y2="1"><stop stop-color="#74b7fb"/><stop offset=".55" stop-color="#367adb"/></linearGradient>`}</defs>
    <path d="M4 22Q4 11 15 11H32C43 11 43 20 54 20H85Q96 20 96 31V68H4Z" fill="${compact?'#4e90ee':'url(#'+id+'b)'}"/>
    ${compact?'':'<rect x="8" y="25" width="84" height="26" rx="9" fill="#b4d9fc"/>'}
    <rect x="${compact?10:7}" y="28" width="${compact?80:86}" height="27" rx="8" fill="#eef8ff"/>
    <rect x="3" y="${edge}" width="94" height="${89-edge}" rx="11" fill="url(#${id})"/>
    ${compact?'':'<path d="M4 45Q4 35 14 35H86Q96 35 96 45" stroke="white" stroke-opacity=".53" stroke-width="1.4"/>'}`
}

const path=(d,w=6,color='currentColor')=>`<path d="${d}" stroke="${color}" stroke-width="${w}"/>`
const fill=(d,color='currentColor')=>`<path d="${d}" fill="${color}"/>`
const dot=(x,y,r=4)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`
function symbol(art,compact){
  const w=compact?7.5:5.3
  switch(art){
    case 'python':return path('M40 41L30 53L40 65M60 41L70 53L60 65',w)+path('M54 37L46 69',w-1,'var(--fa-gold)')
    case 'code':return path('M41 41L30 53L41 65M59 41L70 53L59 65',w)
    case 'matrix':{
      const centers=compact?[40,60]:[35,50,65],r=compact?7:5
      return centers.map(x=>centers.map(y=>{
        const opacity=x===y?1:x<y?0.8:0.47
        return `<rect x="${x-r}" y="${y+4-r}" width="${2*r}" height="${2*r}" rx="${r-2}" fill="currentColor" opacity="${opacity}"/>`
      }).join('')).join('')
    }
    case 'table':return '<rect x="30" y="37" width="40" height="34" rx="5" stroke="currentColor" stroke-width="'+(w-1)+'"/>'+path('M30 49H70M45 49V71'+(compact?'':'M30 60H70'),w-1.4)
    case 'database':return '<ellipse cx="50" cy="40" rx="19" ry="8" fill="currentColor"/>'+fill('M31 47Q50 59 69 47V56Q50 69 31 56ZM31 61Q50 74 69 61V69Q50 83 31 69Z')
    case 'model':return path('M50 35L31 66H69ZM50 35V55L31 66M50 55L69 66',compact?4.3:3.3)+dot(50,35,7)+dot(31,66,7)+dot(69,66,7)+dot(50,55,5.8)
    case 'config':return path('M30 43H70M30 65H70',w-1)+dot(42,43,7.8)+dot(58,65,7.8)
    case 'notebook':return path('M12 31H25M12 51H25M12 71H25',w+1)+path('M39 43H66M39 57H59',w-1)
    case 'markdown':return path('M28 64V43L40 56L52 43V64M66 43V64M59 57L66 64L73 57',w-1.2)
    case 'pdf':return path('M33 70C22 65 59 51 69 59C79 72 39 49 48 34C55 22 53 51 39 67Q36 71 33 70Z',compact?5.7:4.3)
    case 'log':return path('M27 56H38L46 39L55 71L63 54H73',w)
    case 'process':return path('M46 37L39 74M62 37L55 74M32 48H70M30 63H68',w-.6)
    case 'backup':return path('M32 49A19 19 0 1 1 33 65M31 38V50H43',w-1)+path('M51 48V57L58 61',w-1.3)
    case 'text':return path('M32 41H60M32 54H68M32 67H54',w-1)
    case 'audio':return path('M30 48V60M43 35V72M57 42V67M70 49V59',w)
    case 'video':return fill('M37 40Q37 33 44 37L67 50Q73 54 67 58L44 71Q37 75 37 68Z')
    case 'link':return path('M30 70Q30 51 49 51H69M55 37L69 51L55 65',w+.5)
    case 'binary':return path('M33 39V67M50 43Q50 38 55 38H62Q67 38 67 43V63Q67 68 62 68H55Q50 68 50 63Z',w-1)
    default:return ''
  }
}

function sheet(id,art,compact){
  const ink='var(--fa-ink)'
  const defs=compact?'':`<defs><linearGradient id="${id}" x1=".44" x2=".56" y2="1">
    <stop stop-color="var(--fa-light)"/><stop offset="1" stop-color="var(--fa-base)"/>
  </linearGradient></defs>`
  return defs+`<path d="M16 21Q16 9 28 9H57Q61 9 64 12L81 29Q84 32 84 36V79Q84 91 72 91H28Q16 91 16 79Z"
    fill="${compact?'var(--fa-base)':'url(#'+id+')'}" stroke="${ink}" stroke-opacity=".43" stroke-width="${compact?4:1.1}"/>
    <path d="M57 9Q61 9 64 12L81 29Q84 32 84 36Q84 31 78 31H69Q62 31 62 24V15Q62 9 57 9Z" fill="currentColor" opacity=".6"/>`+
    symbol(art,compact)
}

function illustration(id,art,compact){
  if(art==='folder')return folder(id,compact)
  if(art==='archive')return '<rect x="13" y="25" width="74" height="62" rx="10" fill="var(--fa-box)"/><rect x="8" y="15" width="84" height="22" rx="7" fill="var(--fa-lid)"/><path fill="#593300" fill-opacity=".11" d="M13 37H87V40H13Z"/><path fill="#fff4d4" d="M41 15H59V56L50 50L41 56Z"/>'+(!compact?path('M25 74H42',3,'#af642c'):'')
  if(art==='terminal')return `<rect x="6" y="13" width="88" height="74" rx="13" fill="var(--fa-shell)" stroke="#a9b8cf" stroke-opacity=".63" stroke-width="${compact?4:1.6}"/>`+path('M26 36L41 50L26 64',compact?8:6,'white')+path('M51 64H73',compact?8:6,'#8ce4c7')
  if(art==='photo')return `<rect x="7" y="13" width="86" height="74" rx="13" fill="#e3f2ff" stroke="#7796bc" stroke-opacity=".38" stroke-width="2"/>
    <rect x="12" y="18" width="76" height="64" rx="9" fill="#91cefc"/>
    <circle cx="32" cy="36" r="10" fill="#fff2b5"/>
    <path d="M12 63L27 51Q31 48 35 51L76 82H22Q12 82 12 72Z" fill="#439bd4"/>
    <path d="M26 82L58 45Q63 39 69 44L88 60V72Q88 82 78 82Z" fill="#228c93"/>
    <path d="M29 82L59 63Q68 57 77 61L88 66V72Q88 82 78 82Z" fill="#4fc4a5"/>`
  return sheet(id,art,compact)
}

let serial=0
export function fileArt(f,size=20){
  const {art}=identify(f)
  const px=Number.isFinite(size)?Math.max(12,Math.min(192,size)):20
  const compact=px<32
  const id='vela-fa-'+(++serial)
  return `<svg class="fa-art fa-${art}${compact?' fa-small':''}" style="--fa-size:${px}px" width="${px}" height="${px}" viewBox="0 0 100 100" aria-hidden="true" focusable="false" fill="none" stroke-linecap="round" stroke-linejoin="round">${illustration(id,art,compact)}</svg>`
}
