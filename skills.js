(()=>{
 const box=$('suggestions'),panel=$('skillPanel'),rows=$('skillRows'),filter=$('skillFilter')
 const local=[['model','模型与推理','model'],['new','新建对话','newChat'],['agents','子 Agent','agentOpen'],['files','浏览项目文件','files'],['skills','管理技能和命令','skillOpen'],['help','查看可用命令','skillOpen']].map(([name,description,action])=>({name,description,action,command:true,scope:'手机'}))
 let owner='',list=[],loading=null,error='',index=0,version=0
 const key=()=>engine+':'+id
 const prefix=s=>s.command?'/':'@'
 const storage=s=>'hiddenSkill:'+key()+':'+prefix(s)+s.name
 const hidden=s=>localStorage.getItem(storage(s))==='1'
 function load(force=false){
  if(owner===key()&&!force)return
  owner=key();list=[];error='';const seq=++version
  loading=api('skills').then(r=>{
   if(seq===version){error=r.warning||'';list=(r.skills||[]).filter(s=>!s.command||!local.some(x=>x.name===s.name))}
  }).catch(e=>{if(seq===version)error=e.message}).finally(()=>{
   if(seq!==version||owner!==key())return
   loading=null;if(panel.open)manage();else if(!box.hidden)draw()
  })
 }
 function token(){
  if(!id||msg.disabled||msg.selectionStart!==msg.selectionEnd)return
  const before=msg.value.slice(0,msg.selectionStart)
  const m=before.match(/(?:^|[\s，。！？])(@[\p{L}\p{N}_.:-]*)$/u)||before.match(/^(\/[\p{L}\p{N}_.:-]*)$/u)
  if(m)return {start:before.length-m[1].length,end:before.length,kind:m[1][0],q:m[1].slice(1).toLowerCase()}
 }
 function close(){box.hidden=true;box.replaceChildren();index=0}
 function choose(s,t){
  if(owner!==key()||pending)return
  if(t){const now=token();if(!now||now.start!==t.start||now.end!==t.end||now.kind!==t.kind)return close()}
  if(panel.open)panel.close()
  if($('appSettings').open)$('appSettings').close()
  if($('drawer').open)$('drawer').close()
  close()
  if(s.action){
   if(t)msg.setRangeText('',t.start,t.end,'end')
   msg.oninput();$(s.action).click();return
  }
  if(s.command&&!t)msg.setSelectionRange(0,0)
  const start=t?.start??msg.selectionStart,end=t?.end??msg.selectionEnd
  const value=s.command?'/'+s.name:'@{'+s.name+'}'
  msg.setRangeText(value+' ',start,end,'end');msg.focus();msg.oninput()
 }
 function button(s,t){
  const b=document.createElement('button')
  b.textContent=prefix(s)+s.name+' · '+s.scope+(s.description?' — '+s.description:'')
  b.onclick=()=>choose(s,t);return b
 }
 function match(s,q){return (s.name+' '+s.scope+' '+(s.description||'')).toLowerCase().includes(q)}
 function draw(){
  const t=token()
  if(!t||panel.open||document.activeElement!==msg)return close()
  load();box.hidden=false;box.replaceChildren();index=0
  for(const s of [...local,...list].filter(s=>prefix(s)===t.kind&&!hidden(s)&&match(s,t.q))){
   const b=button(s,t);b.setAttribute('role','option');b.setAttribute('aria-selected',String(!box.childElementCount));box.append(b)
  }
  if(!box.childElementCount)box.textContent=loading?'正在读取…':error||'没有匹配项'
 }
 function manage(){
  rows.replaceChildren()
  for(const s of [...list,...local].filter(s=>match(s,filter.value.trim().toLowerCase()))){
   const row=document.createElement('div');row.append(button(s))
   if(!s.action){const toggle=document.createElement('button');toggle.textContent=hidden(s)?'显示':'隐藏';toggle.onclick=()=>{if(hidden(s))localStorage.removeItem(storage(s));else localStorage.setItem(storage(s),'1');manage()};row.append(toggle)}
   rows.append(row)
  }
  if(loading||error||!list.length)rows.prepend(document.createTextNode(loading?'正在读取…':error||'当前对话暂无技能或自定义命令。'))
 }
 $('skillOpen').onclick=()=>{
  if(!id){$($('appSettings').open?'settingsNotice':'feedback').textContent='请先打开对话';return}
  close();filter.value='';panel.showModal();load(true);manage()
 }
 $('skillRefresh').onclick=()=>{load(true);manage()}
 $('skillClose').onclick=()=>panel.close();filter.oninput=manage
 window.updateSkills=draw
 msg.addEventListener('click',draw)
 document.addEventListener('pointerdown',e=>{if(e.target!==msg&&!box.contains(e.target))close()})
 msg.addEventListener('keydown',e=>{
  if(box.hidden||e.isComposing||e.ctrlKey||e.metaKey||e.shiftKey)return
  const options=box.children,n=options.length
  if(e.key==='Escape'){e.preventDefault();close();return}
  if(!n)return
  if(['Enter','Tab'].includes(e.key)){e.preventDefault();options[index].click()}
  if(['ArrowDown','ArrowUp'].includes(e.key)){
   e.preventDefault();options[index].setAttribute('aria-selected','false');index=(index+(e.key==='ArrowDown'?1:-1)+n)%n
   options[index].setAttribute('aria-selected','true');options[index].scrollIntoView?.({block:'nearest'})
  }
 })
 msg.addEventListener('keyup',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key))draw()})
})()
