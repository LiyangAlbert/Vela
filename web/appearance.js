import {api,actions,$$,ic,store,toast} from './ui.js'
const media=window.matchMedia('(prefers-color-scheme:dark)')
let preference='auto',serial=Promise.resolve()
const names={light:'浅色',dark:'深色',auto:'跟随系统'}
const icons={auto:'Monitor',light:'Sun',dark:'Moon'}
function apply(mode){
  preference=Object.hasOwn(names,mode)?mode:'auto'
  const actual=preference==='auto'?(media.matches?'dark':'light'):preference
  document.documentElement.dataset.theme=actual
  store('appearance',preference)
  $$('.appearance-toggle').forEach(b=>{b.innerHTML=symbol();b.title=b.ariaLabel=title()})
  $$('.theme-list button').forEach(b=>{
    const on=b.dataset.val===preference
    b.classList.toggle('on',on)
    b.setAttribute('aria-pressed',String(on))
  })
  window.dispatchEvent(new CustomEvent('vela-theme',{detail:actual}))
}
function next(){return document.documentElement.dataset.theme==='dark'?'light':'dark'}
const symbol=()=>ic(icons[next()],18)
const title=()=>'切换至'+names[next()]+'模式'
export const themeControl=()=>'<button class="btn sm ghost icon appearance-toggle" data-act="appearance" title="'+title()+'" aria-label="'+title()+'">'+symbol()+'</button>'
export const themePicker=()=>'<div class="theme-list seg">'+Object.keys(names).map(mode=>'<button aria-pressed="'+(mode===preference)+'" class="'+(mode===preference?'on':'')+'" data-act="appearance" data-val="'+mode+'">'+ic(icons[mode],16)+names[mode]+'</button>').join('')+'</div>'
export async function loadAppearance(){
  apply(store('appearance')||'auto')
  try{apply(await api('theme'))}catch{}
}
media.addEventListener('change',()=>{if(preference==='auto')apply('auto')})
actions.appearance=(_,mode)=>{
  const pick=mode||next()
  apply(pick)
  serial=serial.then(()=>api('theme',{mode:pick})).catch(()=>toast('已切换主题，本机保存失败','error'))
  return serial
}
