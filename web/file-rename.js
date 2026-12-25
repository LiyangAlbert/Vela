import {$,$$,btn,close,esc,ic,modal,scoped,state,toast} from './ui.js'
import {renamePlan,runRename} from './rename-plan.js'
import './file-rename.css'

const modes=[['replace','替换文字'],['affix','前后缀'],['number','按序编号']]
const field=(key,title,placeholder='',value='',extra='')=>`<label>${title}<input name="${key}" type="text" value="${value}" maxlength="255" placeholder="${placeholder}" spellcheck="false" autocomplete="off" ${extra}></label>`
const pageSize=60
export function renameMany({files,dir,canChange,mutated,refresh}){
  if(!files.length)return
  if(files.some(f=>f.link))throw Error('请先取消选择符号链接')
  const epoch=state.epoch,api=scoped()
  const chosen=files.map(f=>({...f}))
  let mode='replace',page=0,plan,stop=false
  const d=modal('批量重命名',`
    <div class="rn-path">${ic('Folder',15)}<bdi title="${esc(dir)}">${esc(dir)}</bdi><span>${chosen.length} 项</span></div>
    <div class="seg" role="group" aria-label="命名方式">${modes.map(([id,label])=>`<button type="button" data-rule="${id}">${label}</button>`).join('')}</div>
    <div class="rn-fields" data-options="replace">${field('find','查找','输入要替换的文字')}${field('replace','替换为','留空可删除匹配文字')}</div>
    <div class="rn-fields" data-options="affix" hidden>${field('prefix','前缀','如 train_')}${field('suffix','后缀','如 _v2')}</div>
    <div class="rn-fields" data-options="number" hidden>${field('label','统一名称','如 sample_')}${field('start','起始编号','','1','inputmode="numeric"')}
      <label>最少位数<select name="width">${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}" ${n===3?'selected':''}>${'1'.padStart(n,'0')}</option>`).join('')}</select></label>
    </div>
    <div class="rn-preview"><div class="rn-top"><b>预览</b><span>保留扩展名</span><div class="rn-pages" hidden>
      <button type="button" title="上一页" aria-label="上一页">${ic('ChevronLeft',14)}</button><span></span>
      <button type="button" title="下一页" aria-label="下一页">${ic('ChevronRight',14)}</button></div></div>
      <div class="rn-list" tabindex="0" aria-label="名称变更预览"></div>
    </div>
    <div class="rn-warning" role="alert" hidden></div>`,
    '<span class="rn-count" role="status"></span>'+btn('dismiss','','取消')+
    '<button type="button" class="btn rn-stop" hidden>停止</button><button type="button" class="btn dark rn-submit" disabled>重命名</button>',
    'rn-dialog')
  const $d=selector=>$(selector,d)
  const submit=$d('.rn-submit'),halt=$d('.rn-stop'),counter=$d('.rn-count'),list=$d('.rn-list')
  const warning=$d('.rn-warning'),pager=$d('.rn-pages')
  const previous=$('button:first-child',pager),next=$('button:last-child',pager)
  const dismiss=$d('footer [data-act=dismiss]')
  const setWarning=text=>{warning.hidden=!text;warning.textContent=text}
  function showPage(){
    const pages=Math.ceil(plan.rows.length/pageSize)
    pager.hidden=pages===1
    previous.disabled=page===0
    next.disabled=page===pages-1
    $('span',pager).textContent=(page+1)+' / '+pages
    list.innerHTML=plan.rows.slice(page*pageSize,(page+1)*pageSize).map(({file,name,issue})=>
      `<div class="rn-line${issue?' rn-error':file.name===name?' rn-same':''}">
        <bdi>${esc(file.name)}</bdi>${ic('ArrowRight',13)}<bdi>${esc(name)}${issue?`<small>${esc(issue)}</small>`:''}</bdi></div>`
    ).join('')
    list.scrollTop=0
  }
  previous.onclick=()=>{page--;showPage()}
  next.onclick=()=>{page++;showPage()}
  function update(){
    if(d.busy)return
    const opts={mode}
    for(const f of $$('[name]',d))opts[f.name]=f.value
    plan=renamePlan(chosen,opts)
    const count=plan.changes.length
    submit.disabled=!!plan.error||!count
    counter.textContent=plan.error?(plan.issues.length?plan.issues.length+' 项需调整':'请检查输入'):count?
      '修改 '+count+' 项'+(count<chosen.length?' · 跳过 '+(chosen.length-count)+' 项':''):
      mode==='replace'&&!opts.find?'输入查找文字':'没有名称变更'
    setWarning(plan.error)
    page=plan.issues.length?Math.floor(plan.rows.indexOf(plan.issues[0])/pageSize):0
    showPage()
  }
  function choose(id){
    mode=id
    for(const b of $$('[data-rule]',d)){
      b.classList.toggle('on',b.dataset.rule===id)
      b.setAttribute('aria-pressed',String(b.dataset.rule===id))
    }
    for(const opt of $$('[data-options]',d))opt.hidden=opt.dataset.options!==id
    update()
  }
  for(const b of $$('[data-rule]',d))b.onclick=()=>{choose(b.dataset.rule);$d('[data-options]:not([hidden]) input').focus()}
  d.oninput=update
  choose(mode)
  halt.onclick=()=>{stop=true;halt.disabled=true;halt.textContent='正在停止'}
  const live=()=>d.isConnected&&state.online&&state.epoch===epoch&&state.cwd===dir&&state.page==='files'
  submit.onclick=async()=>{
    if(d.busy||submit.disabled)return
    let done=0,sent=false,finished=false
    stop=false
    d.busy=true
    submit.disabled=submit.hidden=dismiss.hidden=true
    halt.disabled=false;halt.hidden=false;halt.textContent='停止'
    const controls=$$('[data-rule],input,select,.dhead button',d)
    for(const el of controls)el.disabled=true
    setWarning('')
    halt.focus()
    const check=()=>{
      if(!live())throw Error('连接或目录已变更，请重新选择')
      if(stop)throw Error('已停止')
    }
    const notify=(stage,index,count)=>{
      sent=stage==='moving'
      counter.textContent=(sent?'重命名中 ':'检查名称 ')+(index+1)+' / '+count
    }
    const changed=(path,to)=>{
      done++;sent=false
      if(live())mutated(path,to)
    }
    try{
      await runRename(plan,{api,dir,canChange,mutated:changed,check,notify})
      finished=true
      if(live())toast('已重命名 '+done+' 项')
    }catch(err){
      const msg=(done?'已完成 '+done+' 项。':'')+err.message+(sent?'。请核对最后一项的名称。':'')
      if(!live()||sent||done){
        finished=true
        toast(msg,'error')
      }else{
        setWarning(stop?'':msg)
        counter.textContent=stop?'已停止，未改名':'未改名'
      }
    }finally{
      d.busy=false
      if(finished){
        if(d.isConnected)close(d)
      }else{
        for(const el of controls)el.disabled=false
        submit.disabled=submit.hidden=dismiss.hidden=false
        halt.hidden=true
        $d('[data-options]:not([hidden]) input').focus()
      }
      if(state.epoch===epoch&&state.online&&state.cwd===dir&&(sent||done))await refresh()
    }
  }
}
