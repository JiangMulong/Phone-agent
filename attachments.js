// Management uses only the authenticated bridge. Keep rows and previews in this dialog's lifetime.
;(()=>{
 const panel=$('attachmentCenter'),detail=$('attDetail'),body=$('attBody'),list=$('attList')
 const call=(action,values={})=>api('attachments',{action,...values},'codex')
 const labels={image:'图片',audio:'语音',file:'文件'}
 const state={ok:'',removed:'本机副本已清理',missing:'文件缺失',unknown:'待核查'}
 const sources={upload:'普通文件',history:'历史消息',branch:'分支',queue:'排队'}
 const pageSize=50,chosen=new Set()
 const size=n=>n<1000?n+' B':n<1e6?+(n/1000).toFixed(1)+' KB':n<1e9?+(n/1e6).toFixed(2)+' MB':+(n/1e9).toFixed(2)+' GB'
 const date=row=>row.time?new Date(row.time).toLocaleString('zh-CN'):'时间未知'
 const chat=row=>row.engine+':'+row.thread
 const project=key=>key?(data?.projects?.find(p=>p.id===key)?.name||'项目名称暂不可用'):'普通对话'
 const owner=row=>[providerNames[row.engine],project(row.projectId),row.title||'未命名对话',row.archived?'已归档':''].filter(Boolean).join(' · ')
 const local=row=>row.status==='ok'
 const clearable=row=>local(row)&&row.removable
 const read=row=>call('read',{key:row.key})
 let generation=0,scope='',rows=[],matches=[],pageNo=0,selecting=false,grid=false,busy=false
 let groups=new Map(),detailRow,observer,duplicates=new Set(),warnings=[],cacheBytes=0
 const note=text=>{$('attNotice').textContent=text}
 const current=g=>panel.open&&g===generation
 const visible=()=>matches.slice(pageNo*pageSize,(pageNo+1)*pageSize)
 const selected=()=>rows.filter(r=>chosen.has(r.key))
 function resetSelection(){
  selecting=false;chosen.clear()
 }
 function forget(){
  generation++;observer?.disconnect();rows=[];matches=[];duplicates.clear();groups.clear()
  list.replaceChildren();$('attPreview').replaceChildren();detailRow=null
  $('attProject').replaceChildren();$('attSearch').value=''
  resetSelection()
 }
 panel.onclose=()=>{if(!panel.open)forget()}
 detail.onclose=()=>{
  if(detail.open)return
  detailRow=null;$('attPreview').replaceChildren()
  for(const key of ['attMeta','attName','attResult','attInfo'])$(key).textContent=''
  for(const key of ['attDraft','attSave','attDelete','attJump'])$(key).onclick=null
 }
 function dismiss(){
  for(const name of ['attDetail','attachmentCenter','viewer','appSettings','drawer'])if($(name).open)$(name).close()
 }
 function lock(value){
  busy=value
  body.inert=value
  for(const key of ['attRefresh','attCopy','attRemove','attAll','attCancel','attDraft','attSave','attDelete','attJump'])$(key).disabled=value
  if(!value)syncSelection()
 }
 const auto=$('attAuto'),limit=$('attLimit')
 auto.checked=localStorage.attachmentAutoClear!=='off'
 limit.value=localStorage.attachmentLimit||'1000'
 if(!limit.value)limit.value='1000'
 auto.onchange=()=>{localStorage.attachmentAutoClear=auto.checked?'on':'off'}
 limit.onchange=()=>{localStorage.attachmentLimit=limit.value;totals()}
 function open(scopeKey,settings){
  forget()
  scope=scopeKey;grid=false;pageNo=0
  $('attTitle').textContent=scope?'本对话附件':'聊天附件'
  $('attOptions').open=settings;$('attOptions').hidden=!!scope
  $('attEngine').hidden=$('attProject').hidden=!!scope
  $('attType').value=$('attReview').value=''
  $('attOrder').value='time'
  $('attTotals').replaceChildren()
  $('attPages').hidden=true;$('attCount').textContent=''
  body.scrollTop=0
  panel.showModal()
  refresh('refresh',true)
 }
 for(const [name,launch] of [
  ['attachmentSettings',()=>open('',true)],['fileAttachments',()=>open('',false)],
  ['quickAttachments',()=>{if(id)open(engine+':'+id,false)}]
 ]){
  $(name).hidden=false;$(name).onclick=launch
 }
 $('attClose').onclick=()=>panel.close()
 $('attBack').onclick=()=>detail.close()
 $('attRefresh').onclick=()=>refresh()
 $('attRebuild').onclick=()=>refresh('rebuild')
 $('attClear').onclick=()=>refresh('clearCache')
 function options(key,all,choices,reset){
  const input=$(key),before=input.value
  input.replaceChildren(new Option(all,''))
  for(const [value,label] of choices)input.add(new Option(label,value))
  if(!reset&&choices.has(before))input.value=before
 }
 async function refresh(action='refresh',reset=false,success=''){
  const g=++generation
  lock(true)
  note(action==='duplicates'?'正在按内容检查重复…':'正在核对本机附件…')
  try{
   if(action==='clearCache'){
    await call(action)
    if(!current(g))return
    action='list';success='已整理索引缓存。'
   }
   const value=await call(action,{autoClear:auto.checked})
   if(!current(g))return
   if(!Array.isArray(value.rows))throw Error('请重启桥接后刷新页面')
   rows=value.rows.filter(r=>!scope||chat(r)===scope)
   warnings=value.warnings||[];cacheBytes=value.cacheBytes||0
   resetSelection()
   options('attEngine','全部引擎',new Map(Object.entries(providerNames)),reset)
   options('attProject','全部项目',new Map(rows.map(r=>['p'+(r.projectId||''),project(r.projectId)])),reset)
   const groups=new Map()
   for(const r of rows)if(local(r)&&r.digest){
    if(!groups.has(r.digest))groups.set(r.digest,new Set())
    groups.get(r.digest).add(r.physical||r.key)
   }
   duplicates=new Set([...groups].filter(([,items])=>items.size>1).map(([digest])=>digest))
   if(action!=='duplicates'&&$('attReview').value==='duplicate')$('attReview').value=''
   totals();filter();note(success)
  }catch(e){
   if(current(g)){
    if(action==='duplicates'){$('attReview').value='';filter()}
    note(success+e.message+'。请刷新重试。')
   }
  }finally{if(current(g))lock(false)}
 }
 function summarize(items){
  const seen=new Set(),counts={image:0,audio:0,file:0}
  let bytes=0
  for(const r of items){
   const key=r.physical||r.key
   if(!local(r)||seen.has(key))continue
   seen.add(key);bytes+=r.size;counts[r.type]+=r.size
  }
  return {bytes,counts}
 }
 function totals(){
  const root=$('attTotals'),meter=el('div',null,'attMeter'),legend=el('div',null,'attBar')
  const {bytes,counts}=summarize(rows)
  root.replaceChildren(el('strong',size(bytes)),' · '+rows.length+' 条记录')
  for(const [type,color] of [['image','#539bdd'],['audio','#43b699'],['file','#dc9c47']]){
   const part=el('span'),key=el('small',labels[type]+' '+size(counts[type]))
   for(const node of [part,key])node.style.setProperty('--tint',color)
   part.style.width=(bytes?counts[type]*100/bytes:0)+'%'
   meter.append(part);legend.append(key)
  }
  root.append(meter,legend,el('small','按可用副本估算，共享副本只计一次。旧记录时间可能为估算值。'))
  if(!scope){
   const candidates=rows.filter(clearable)
   if(candidates.length)root.append(el('small','可申请清理 '+candidates.length+' 项 · '+size(summarize(candidates).bytes)+'，仍需核实任务状态。'))
  }
  if(!scope&&+limit.value&&bytes>=+limit.value*1e6)root.append(el('em','已达到本机附件占用提醒值'))
  for(const warning of warnings)root.append(el('small',warning))
  $('attClear').textContent='清空缓存 · '+size(cacheBytes)
  $('attClear').disabled=!cacheBytes
 }
 function filter(){
  const q=$('attSearch').value.trim().toLowerCase(),type=$('attType').value,provider=$('attEngine').value
  const group=$('attProject').value,order=$('attOrder').value,review=$('attReview').value
  const older=Date.now()-90*86400000
  const checks={large:r=>r.size>5e6,old:r=>r.time>0&&r.time<older,archive:r=>r.archived,
   remove:clearable,duplicate:r=>local(r)&&duplicates.has(r.digest),issue:r=>['missing','unknown'].includes(r.status)}
  matches=rows.filter(r=>(!type||r.type===type)&&(!provider||r.engine===provider)&&(!group||group==='p'+(r.projectId||''))&&
   (!q||(r.name+' '+owner(r)).toLowerCase().includes(q))&&(!review||checks[review](r)))
  groups=new Map()
  if(order==='thread'){
   for(const r of matches){
    if(!groups.has(chat(r)))groups.set(chat(r),[])
    groups.get(chat(r)).push(r)
   }
   for(const [key,items] of groups)groups.set(key,summarize(items).bytes)
  }
  matches.sort((a,b)=>{
   if(review==='duplicate'&&a.digest!==b.digest)return a.digest.localeCompare(b.digest)
   if(order==='thread'&&chat(a)!==chat(b))return groups.get(chat(b))-groups.get(chat(a))||chat(a).localeCompare(chat(b))
   if(order==='size'&&a.size!==b.size)return b.size-a.size
   return b.time-a.time
  })
  pageNo=0;resetSelection();draw()
 }
 $('attSearch').oninput=filter
 for(const key of ['attType','attOrder','attProject','attEngine'])$(key).onchange=filter
 $('attReview').onchange=()=>{if($('attReview').value==='duplicate')refresh('duplicates');else filter()}
 $('attGrid').onclick=()=>{
  grid=!grid
  $('attType').value=grid?'image':''
  filter()
 }
 function pageBy(step){
  pageNo+=step;draw()
  $('attCount').scrollIntoView?.({block:'start'})
 }
 $('attPrev').onclick=()=>pageBy(-1)
 $('attNext').onclick=()=>pageBy(1)
 function syncSelection(){
  const items=selected(),all=visible().every(r=>chosen.has(r.key))
  $('attBatch').hidden=!selecting
  $('attSelect').hidden=selecting||!matches.length
  $('attAll').textContent=all?'取消本页':'选本页'
  $('attCancel').textContent='取消 · '+items.length
  $('attCopy').disabled=busy||!items.length||!items.every(local)||!menuCurrent()?.projectId
  $('attRemove').disabled=busy||!items.length||!items.every(clearable)
 }
 $('attSelect').onclick=()=>{selecting=true;draw()}
 $('attAll').onclick=()=>{
  const items=visible(),all=items.every(r=>chosen.has(r.key))
  for(const r of items)if(all)chosen.delete(r.key);else chosen.add(r.key)
  draw()
 }
 $('attCancel').onclick=()=>{resetSelection();draw()}
 function toggle(row,btn){
  selecting=true
  if(chosen.has(row.key))chosen.delete(row.key);else chosen.add(row.key)
  if(!btn.hasAttribute('aria-pressed'))return draw()
  btn.setAttribute('aria-pressed',String(chosen.has(row.key)))
  btn.querySelector('.attMark').textContent=chosen.has(row.key)?'☑':'☐'
  syncSelection()
 }
 function draw(){
  observer?.disconnect()
  list.replaceChildren()
  const duplicate=$('attReview').value==='duplicate',byThread=$('attOrder').value==='thread'&&!duplicate
  if($('attType').value!=='image')grid=false
  $('attGrid').setAttribute('aria-pressed',String(grid))
  $('attGrid').textContent=grid?'切换列表':'图片网格'
  list.classList.toggle('grid',grid)
  $('attCount').textContent=matches.length+' 条 · '+size(summarize(matches).bytes)
  if(!matches.length)list.append(el('small',duplicate?'未找到内容相同的独立副本':'没有匹配的附件'))
  let previous=''
  for(const row of visible()){
   const group=duplicate?row.digest:byThread?chat(row):''
   if(group&&group!==previous){
    const total=byThread?groups.get(group):0
    list.append(el('small',duplicate?'重复组 '+group.slice(0,8):owner(row)+' · '+size(total),'attGroup'))
    previous=group
   }
   const btn=el('button'),thumb=el('span',labels[row.type],'attThumb'),info=el('span',null,'attText')
   info.append(el('b',row.name),el('small',owner(row)),el('small',[size(row.size),state[row.status],date(row)].filter(Boolean).join(' · ')))
   btn.append(thumb,info)
   if(selecting){
    btn.setAttribute('aria-pressed',String(chosen.has(row.key)))
    btn.append(el('span',chosen.has(row.key)?'☑':'☐','attMark'))
   }
   btn.onclick=()=>selecting?toggle(row,btn):show(row)
   holdToManage(btn,()=>toggle(row,btn))
   list.append(btn)
   if(row.type==='image'&&local(row))observe(thumb,row)
  }
  const pages=Math.ceil(matches.length/pageSize)
  $('attPages').hidden=pages<=1
  $('attPrev').disabled=!pageNo;$('attNext').disabled=pageNo+1>=pages
  $('attPage').textContent=(pageNo+1)+' / '+pages
  syncSelection()
 }
 // Share the chat's 3-slot media queue. Keep only downscaled thumbnails on screen.
 const thumbs=new WeakMap()
 function observe(target,row){
  if(!window.IntersectionObserver)return
  if(!observer)observer=new IntersectionObserver(entries=>{
   for(const entry of entries){
    const node=entry.target
    if(!entry.isIntersecting||!node.isConnected||!panel.open)continue
    observer.unobserve(node)
    mediaQueue.push(async()=>{
     if(!node.isConnected||!panel.open)return
     try{
      const url=mediaURL(await read(thumbs.get(node)),'image')
      if(!node.isConnected||!panel.open)return
      const img=picture(url)
      await img.decode()
      if(!node.isConnected||!panel.open)return
      const canvas=el('canvas'),side=Math.min(img.naturalWidth,img.naturalHeight)
      canvas.width=canvas.height=grid?256:108
      canvas.getContext('2d').drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,canvas.width,canvas.height)
      node.replaceChildren(picture(canvas.toDataURL('image/webp',.78)))
     }catch{node.textContent='图片'}
    })
   }
   pumpMedia()
  },{root:body,rootMargin:'120px'})
  thumbs.set(target,row);observer.observe(target)
 }
 const extensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','audio/ogg':'ogg','audio/mpeg':'mp3','audio/wav':'wav'}
 function mediaURL(value,type){
  if(!Object.hasOwn(extensions,value.mime)||!value.mime.startsWith(type+'/'))throw Error('附件格式不支持')
  return 'data:'+value.mime+';base64,'+value.base64
 }
 function bytes(base64){
  const raw=atob(base64),buffer=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)buffer[i]=raw.charCodeAt(i)
  return buffer
 }
 function show(row){
  if(busy)return
  const area=$('attPreview')
  detailRow=row
  $('attName').textContent=row.name
  $('attMeta').textContent=owner(row)+' · '+sources[row.source]+' · '+size(row.size)+' · '+date(row)
  $('attResult').textContent=''
  area.replaceChildren()
  const usable=local(row)
  $('attDraft').hidden=!usable||row.type==='audio'||!id
  $('attSave').hidden=!usable||!menuCurrent()?.projectId
  $('attDelete').hidden=!clearable(row)
  $('attInfo').textContent=[
   !usable?state[row.status]:'',
   row.archived?'请先恢复归档对话才能打开。':'',
   !$('attDraft').hidden?'草稿目标为 '+providerNames[engine]+' · '+(menuCurrent()?.title||'当前对话')+'。':'',
   !menuCurrent()?.projectId?'切换到项目对话后可保存到该项目。':'',
   clearable(row)?'清理前将复核任务、队列和共享引用。':'此副本受保护，无法单独清理。'
  ].filter(Boolean).join(' ')
  $('attJump').hidden=row.archived||!row.thread
  $('attJump').textContent=Number.isInteger(row.messageIndex)?'跳转到原消息':'打开原对话'
  $('attJump').onclick=async()=>{
   if(pending||busy)return
   dismiss()
   await enterChat({provider:row.engine,id:row.thread})
   if(!isCurrent({provider:row.engine,id:row.thread})||!Number.isInteger(row.messageIndex))return
   const node=[...log.children].find(n=>logRows.get(n)?.index===row.messageIndex)
   if(node)node.scrollIntoView?.({block:'center'})
   else warn('已打开对话，原消息位置不可用')
  }
  $('attDraft').onclick=()=>operation(()=>draft(row))
  $('attSave').onclick=()=>operation(()=>save([row]))
  $('attDelete').onclick=()=>operation(()=>remove([row]))
  detail.showModal()
  if(!usable)return
  if(row.type==='file'&&!/\.(?:txt|md|csv|tsv|ini|json|xml|html?|css|js|cjs|ts|py|c|cpp|java|sh|ya?ml)$/i.test(row.name)){
   area.textContent='此格式不支持直接预览。可保存到项目后使用其他工具查看。'
   return
  }
  area.textContent='正在读取…'
  const g=generation
  read(row).then(value=>{
   if(!current(g)||!detail.open||row!==detailRow)return
   if(row.type==='image')area.replaceChildren(picture(mediaURL(value,'image')))
   else if(row.type==='audio')area.replaceChildren(audioPlayer(mediaURL(value,'audio')))
   else{
    const text=new TextDecoder().decode(bytes(value.base64.slice(0,65536)))
    area.replaceChildren(el('pre',text||'（空文件）'))
    if(value.base64.length>65536)area.append(el('small','只展示前 48 KB 文字'))
   }
  }).catch(e=>{if(current(g)&&detail.open&&row===detailRow)area.textContent=e.message})
 }
 function report(text){
  if(detail.open)$('attResult').textContent=text
  else note(text)
 }
 let operating=false
 panel.oncancel=detail.oncancel=e=>{if(operating)e.preventDefault()}
 async function operation(fn){
  if(busy||operating)return
  const g=generation
  operating=true;lock(true)
  $('attClose').disabled=$('attBack').disabled=true
  report('正在核对…')
  try{await fn()}catch(e){if(current(g))report(e.message)}
  finally{
   operating=false
   $('attClose').disabled=$('attBack').disabled=false
   if(current(g))lock(false)
  }
 }
 async function draft(row){
  if(!id||pending||!menuCurrent())throw Error('请先打开对话并等待当前操作完成')
  const g=generation,target=id,provider=engine,seq=epoch,value=await read(row)
  if(!current(g)||!detail.open||row!==detailRow||pending||target!==id||provider!==engine||seq!==epoch)throw Error('对话已变化，请重试')
  if(images.length+docs.length>=attachmentPolicy.maxCount)throw Error(attachmentPolicy.countError)
  if(row.type==='image')images.push(mediaURL(value,'image'))
  else if(row.type==='file'){
   const file=new File([bytes(value.base64)],row.name,{type:'application/octet-stream'})
   if(docs.reduce((n,f)=>n+f.size,file.size)>attachmentPolicy.maxDocumentBytes)throw Error(attachmentPolicy.sizeError)
   docs.push(file)
  }else throw Error('语音仅供回放和另存')
  dismiss();preview();warn(docs.length?fileNotice:'已加入当前草稿，尚未发送')
 }
 $('attCopy').onclick=()=>operation(()=>save(selected()))
 $('attRemove').onclick=()=>operation(()=>remove(selected()))
 async function save(items){
  const target=menuCurrent(),g=generation,seq=epoch,fromDetail=detail.open
  if(!target?.projectId||!items.length||!items.every(local))throw Error('请在项目对话中选择可用附件')
  if(items.length>50)throw Error('每次最多保存 50 项')
  const check=()=>{
   if(!current(g)||(fromDetail&&!detail.open)||seq!==epoch||!isCurrent(target)||target.projectId!==menuCurrent()?.projectId)throw Error('目标项目或对话已变化，请刷新后重试')
  }
  const folder=await api('fileList',{id:target.id,file:''},target.provider)
  check()
  if(!folder.manage||folder.manage.projectId!==target.projectId||folder.relative)throw Error('项目根目录不可写，请检查当前项目')
  if(!confirm('将这 '+items.length+' 项复制到当前项目根目录？\n'+folder.manage.cwd+'\n'+items.map(r=>r.name).join('\n')+'\n重名时停止，已保存的文件会保留。'))return report('')
  let done=0
  try{
   for(const row of items){
    check()
    report('正在保存 '+(done+1)+' / '+items.length)
    const value=await read(row)
    check()
    let name=row.name
    if(row.type!=='file'){
     mediaURL(value,row.type)
     name+='.'+extensions[value.mime]
    }
    if(items.length===1){
     name=prompt('保存到项目根目录，输入文件名',name)
     if(name===null)return report('')
     if(!name.trim())throw Error('文件名不能为空')
    }
    check()
    // Each preceding import can change the directory key on Android.
    const latest=done?await api('fileList',{id:target.id,file:''},target.provider):folder
    check()
    if(!latest.manage||latest.relative||latest.manage.projectId!==target.projectId||latest.manage.cwd!==folder.manage.cwd)
     throw Error('项目根目录已变化，请核对目标')
    const file={...latest.manage,dir:'',action:'import',name,base64:value.base64}
    await api('fileManage',{id:target.id,file},target.provider)
    done++
   }
  }catch(e){
   throw Error('已确认保存 '+done+' 项。'+(['TimeoutError','TypeError'].includes(e.name)?'未收到确认，请刷新项目目录核对。':e.message))
  }
  if(current(g)){
   report('已复制 '+done+' 项到当前项目根目录，请刷新文件列表查看。')
   if(!detail.open){resetSelection();draw()}
  }
 }
 async function remove(items){
  if(!items.length||!items.every(clearable))throw Error('只能清理允许移除的本机副本')
  if(items.length>50||new Set(items.map(chat)).size>10)throw Error('每次最多清理 50 项、10 个对话')
  const g=generation,fromDetail=detail.open
  const plan=await call('plan',{keys:items.map(r=>r.key)})
  if(!current(g)||(fromDetail&&!detail.open))return
  if(!plan.token||plan.count!==items.length)throw Error('清理范围已变化，请刷新后重试')
  if(!confirm('永久清理以下 '+plan.count+' 个本机副本（约 '+size(plan.bytes)+'）？\n'+items.map(r=>r.title+' · '+r.name).join('\n')+
   '\n清理后无法在本机回看或复用，可能影响创建分支。保留消息占位，不删除云端文件、项目文件或手机原件。空间可能不会立即释放。'))return report('')
  if(!current(g))return
  let status
  try{
   const result=await call('remove',{token:plan.token})
   status='已清理 '+result.count+' 个本机副本。'
   rev=''
  }catch(e){status=e.message+'。请核对清理结果。'}
  if(!current(g))return
  detail.close()
  await refresh('refresh',false,status)
 }
})()
