import {esc} from './ui.js'
import './file-name.css'

const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null
const ellipsis='…'
const compound=/\.(?:tar\.(?:gz|bz2|xz|zst|lz4)|nii\.gz|csv\.gz|pth\.tar|d\.ts)$/i
function longest(lo,hi,fits){
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2)
    if(fits(mid))lo=mid
    else hi=mid-1
  }
  return lo
}

// Keep both ends of the real name, even if rendered with a proportional font.
// A suffix is a budget, not a fixed character count (e.g. CJK vs. ASCII).
export function fitName(name,width,measure){
  if(measure(name)<=width)return name
  const parts=segmenter&&/[^\x00-\x7f]/.test(name)
    ?Array.from(segmenter.segment(name),g=>g.segment):Array.from(name)
  const n=parts.length
  if(n<3)return name
  const head=k=>parts.slice(0,k).join('')
  const tail=k=>parts.slice(-k).join('')
  const fits=(a,b)=>measure(head(a)+ellipsis+tail(b))<=width
  if(!fits(1,1))return measure(ellipsis+tail(1))<=width?ellipsis+tail(1):ellipsis
  const budget=(width-measure(ellipsis))*.43
  let end=longest(1,n-2,k=>measure(tail(k))<=budget&&fits(1,k))
  const ext=name.match(compound)?.[0]||name.match(/\.[\da-z]{1,14}$/i)?.[0]
  if(ext&&ext.length>=end&&ext.length<=n-2&&fits(1,ext.length)){
    // Prefer a distinguishing character before the dot if there is room.
    end=ext.length
    if(end<n-2&&fits(2,end+1))end++
  }
  const start=longest(1,n-end-1,k=>fits(k,end))
  return head(start)+ellipsis+tail(end)
}

export function fileName(name,{title=true}={}){
  const full=esc(name)
  return '<bdi class="vf-name" dir="ltr"'+(title?' title="'+full+'"':'')+'><vf-label><span class="vf-full">'+full+'</span></vf-label></bdi>'
}

// One observer for all views. The intact text defines intrinsic width, title,
// accessibility and copy. Only overflowing labels need canvas measurements.
if(globalThis.customElements&&globalThis.ResizeObserver&&!customElements.get('vf-label')){
  const ctx=document.createElement('canvas').getContext('2d')
  const resize=new ResizeObserver(entries=>{
    const updates=[]
    for(const {target:el,contentRect:{width}} of entries){
      if(!el.isConnected||!el.firstElementChild||!width)continue
      let visible
      if(ctx&&el.firstElementChild.offsetWidth>Math.round(width)){
        const style=getComputedStyle(el)
        ctx.font=style.font||[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ')
        if('letterSpacing' in ctx)ctx.letterSpacing=style.letterSpacing==='normal'?'0px':style.letterSpacing
        visible=fitName(el.textContent,width-1,s=>ctx.measureText(s).width)
        if(visible===el.textContent)visible=undefined
      }
      if(visible!==el.dataset.visible)updates.push([el,visible])
    }
    // Avoid alternating layout reads and DOM writes during a pane resize.
    for(const [el,visible] of updates){
      if(visible===undefined)delete el.dataset.visible
      else el.dataset.visible=visible
    }
  })
  customElements.define('vf-label',class extends HTMLElement{
    connectedCallback(){resize.observe(this)}
    disconnectedCallback(){resize.unobserve(this)}
  })
}
