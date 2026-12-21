import {known,percent,segments,smoothPath,timeline} from './metrics.js'

export const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format
const position=(x,y)=>'left:'+x+'%;top:'+y+'%'
const ordinate=v=>100-Math.min(100,Math.max(0,v))

function duration(ms){
  const sec=Math.round(ms/1000)
  if(sec<60)return sec+' 秒'
  return Math.floor(sec/60)+' 分'+(sec%60?' '+sec%60+' 秒':'')
}

// The SVG scales only the curves. Markers are independent, fixed-size CSS
// circles. All plots share the same time mapping, even if one sensor drops out.
export function history(samples){
  const {x,gaps}=timeline(samples)
  const last=samples.length-1
  const t=i=>clock(samples[i].ts)
  const period=last>0?t(0)+' – '+t(last):last===0?t(0):'等待采样'
  const labels=last>0?'<span>'+t(0)+'</span><span>'+t(last)+'</span>':last===0?'<span></span><span>'+t(last)+'</span>':''
  const bands=gaps.map(i=>'<i class="rm-gap" style="left:'+x[i-1]+'%;width:'+(x[i]-x[i-1])+'%"></i>').join('')
  const gapLabel=gaps.length>1?gaps.length+' 段采样中断':gaps.length?'采样间隔约 '+duration(samples[gaps[0]].ts-samples[gaps[0]-1].ts):''
  let missing=false
  function plot(values,id,size='tiny'){
    const detail=size==='full'
    if(values.some(v=>!known(v)))missing=true
    // With no time span yet, use a level meter instead of a floating dot.
    if(!detail&&last===0&&known(values[0]))return `<div class="rm-plot rm-${size} rm-level" aria-hidden="true"><i style="width:${100-ordinate(values[0])}%"></i></div>`
    const groups=segments(samples,values,100,100,x)
    let paths='',dots=''
    for(const [k,group] of groups.entries()){
      const d=smoothPath(group)
      if(k){
        const [ax,ay]=groups[k-1].at(-1),[bx,by]=group[0]
        paths+='<path class="rm-bridge" d="M'+ax+','+ay+' L'+bx+','+by+'"/>'
      }
      if(d){
        const area=d+' V100 H'+group[0][0]+' Z'
        paths+='<path d="'+area+'" fill="url(#'+id+')"/><path class="rm-line" d="'+d+'"/>'
      }
      for(const [px,py,i] of group){
        const latest=i===last
        const pastEnd=k===groups.length-1&&i===group.at(-1)[2]&&!latest
        if(!latest&&!pastEnd&&group.length>1&&!(detail&&samples.length<=8))continue
        dots+='<i class="rm-point'+(latest?' rm-latest':pastEnd?' rm-previous':'')+'" style="'+position(px,py)+'"></i>'
      }
    }
    return `<div class="rm-plot rm-${size}" aria-hidden="true">
      ${detail?'<div class="rm-grid"></div>'+bands:''}
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">
        <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="100" gradientUnits="userSpaceOnUse">
          <stop stop-color="currentColor" stop-opacity=".16"/><stop offset="1" stop-color="currentColor" stop-opacity=".025"/>
        </linearGradient></defs>${paths}
      </svg>${dots}${detail?'<i class="rm-guide" hidden><i class="rm-point"></i></i>':''}
      ${groups.length?'':'<span class="rm-nodata">暂无数据</span>'}
    </div>`
  }
  function detail(name,values,kind){
    return `<section class="rm-detail-${kind}">
      <div class="rm-chart-head"><span>${name}</span><b>${percent(values[last])}</b><time></time></div>
      <div class="rm-chart-grid">
        <div class="rm-axis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
        ${plot(values,'rm-detail-'+kind,'full')}
        <div class="rm-times" aria-hidden="true">${labels}</div>
      </div></section>`
  }
  // One cursor selects the closest real measurement in both charts. A missing
  // reading stays unknown, including while scrubbing with the keyboard.
  function bind(root,g,inspectedTime){
    if(!root||last<0)return
    const charts=[...root.querySelectorAll('section')].map((el,index)=>({
      field:el.querySelector('.rm-full'),guide:el.querySelector('.rm-guide'),
      value:el.querySelector('b'),time:el.querySelector('time'),
      values:index?g.memoryTrend:g.trend
    }))
    let selected=last
    const show=(i,active=true)=>{
      selected=i
      if(active)root.dataset.inspected=String(samples[i].ts)
      else delete root.dataset.inspected
      const text=[t(i)]
      root.classList.toggle('rm-inspecting',active)
      for(const c of charts){
        const value=c.values[i],label=percent(value)
        text.push(label)
        c.value.textContent=label
        c.time.textContent=active?t(i):''
        c.guide.hidden=!active
        c.guide.style.left=x[i]+'%'
        const dot=c.guide.firstElementChild
        dot.hidden=!known(value)
        if(known(value))dot.style.top=ordinate(value)+'%'
      }
      root.setAttribute('aria-valuenow',i+1)
      root.setAttribute('aria-valuetext',text[0]+'，利用率 '+text[1]+'，显存 '+text[2])
    }
    for(const {field} of charts){
      field.onpointermove=field.onpointerdown=e=>{
        const rect=field.getBoundingClientRect(),at=100*(e.clientX-rect.left)/rect.width
        let nearest=0
        for(let i=1;i<x.length;i++)if(Math.abs(x[i]-at)<Math.abs(x[nearest]-at))nearest=i
        show(nearest)
      }
      field.onpointerleave=()=>show(last,false)
    }
    root.onfocus=()=>show(selected)
    root.onblur=()=>show(last,false)
    root.onkeydown=e=>{
      const keys={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:-last,End:last}
      if(e.key==='Escape'){root.blur();return}
      if(!Object.hasOwn(keys,e.key))return
      e.preventDefault()
      show(Math.max(0,Math.min(last,selected+keys[e.key])))
    }
    // A rolling window changes indexes on each poll. Keep the selected
    // observation until the user leaves or that timestamp is evicted.
    const index=samples.findIndex(point=>point.ts===inspectedTime)
    show(index<0?last:index,index>=0)
  }
  function note(){
    if(!samples.length)return ''
    if(gaps.length)return '已压缩较长的采样间隔，虚线段无读数'
    if(missing)return '缺失值显示为 —，虚线段无读数'
    return last===0?'等待后续采样':''
  }
  return {plot,detail,bind,period,note,gapLabel}
}
