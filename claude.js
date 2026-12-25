const configDialog=$('ccConfig')
const newDialog=$('newDialog')
function permissionText(key,provider){
 if(provider==='claude')return ({':read-only':'只提供读取、搜索和提问工具。',ask:'直接读取，编辑文件与命令按需审批。',':workspace':'允许编辑，执行命令仍需审批。',yolo:'允许编辑及执行命令，命令可能联网。仅在可信项目使用。'})[key]||''
 return permissionHints[key]||''
}
function engineUI(){
 const name=providerNames[engine]
 msg.placeholder='给 '+name+' 发消息'
}
async function configureClaude(settings){
 if(configDialog.open)return
 $('ccSave').textContent=newDialog.open?'保存并新建':'保存设置'
 $('ccError').textContent='正在读取…'
 $('ccKey').value=''
 $('ccSave').disabled=true
 configDialog.showModal()
 try{
  const cfg=settings||await api('ccConfig',{id:''},'claude')
  $('ccUrl').value=cfg.url
  $('ccModel').value=cfg.model
  $('ccKey').placeholder=cfg.configured?'已配置，留空保留原密钥':'请输入 API Key'
  $('ccError').textContent=''
  $('ccSave').disabled=false
 }catch(e){$('ccError').textContent=e.message}
}
$('ccCancel').onclick=()=>configDialog.close()
configDialog.oncancel=e=>{if($('ccCancel').disabled)e.preventDefault()}
configDialog.onclose=()=>{$('ccKey').value=''}
$('ccSettings').onclick=$('ccSetup').onclick=()=>configureClaude()
$('ccSave').onclick=async()=>{
 $('ccSave').disabled=$('ccCancel').disabled=true
 try{
  const cfg=await api('ccSave',{url:$('ccUrl').value.trim(),model:$('ccModel').value.trim(),key:$('ccKey').value.trim()},'claude')
  configDialog.close()
  if(newDialog.open)return createChat('claude',true)
  if(engine==='claude'&&id&&!data?.endpointChanged){
   const current=data?.threads.find(t=>t.id===id)
   if(current&&current.model!==cfg.model)await api('settings',{model:cfg.model,effort:current.effort})
  }
  if(picker.open)picker.close()
  $('feedback').textContent='Claude API 设置已保存'
  rev='';poll()
 }catch(e){$('ccError').textContent=e.message}
 finally{$('ccSave').disabled=$('ccCancel').disabled=false}
}
function activateChat(target,result){
 if(id&&(msg.value||images.length))drafts.set(engine+':'+id,{text:msg.value,images})
 engine=target;localStorage.chatEngine=engine
 id=result.threadId;data=result;rev=result.rev;follow=false;heartbeat=Date.now();failed=false
 archived=false;archiveRows=[];stopping='';listGeneration++
 $('search').value='';$('feedback').textContent='';warn('')
 log.replaceChildren();renderRequests(null)
 $('drawer').close();picker.close()
 const draft=drafts.get(engine+':'+id)
 drafts.delete(engine+':'+id)
 msg.value=draft?.text||'';images=draft?.images||[];preview();msg.oninput()
 engineUI();render(result)
}
async function readChat(provider,threadId){
 const result=await api('read',{id:threadId,rev:''},provider)
 if(result.threadId!==threadId||!result.threads.some(row=>row.id===threadId))throw Error('目标对话未就绪，请重试')
 activateChat(provider,result)
}
function lockChat(busy){
 opening=pending=msg.disabled=$('add').disabled=busy
 if(busy)epoch++
 updateBar()
}
async function enterChat(t){
 if(pending)return
 if(isCurrent(t)&&rev&&!failed){$('drawer').close();return}
 if(!id&&(msg.value||images.length)&&!confirm('当前草稿没有所属对话，丢弃并切换？'))return
 lockChat(true)
 $('feedback').textContent='正在打开 '+providerNames[t.provider]+'…'
 try{await readChat(t.provider,t.id)}
 catch(e){
  if($('drawer').open)$('feedback').textContent=e.message
  else warn(e)
  refreshStatuses()
 }finally{lockChat(false)}
}
function chooseEngine(projectId){
 if(pending||newDialog.open)return
 newDialog.dataset.project=projectId
 $('newProject').textContent=projectId?data?.projects.find(p=>p.id===projectId)?.name||'当前项目':'普通对话'
 $('newNotice').textContent=''
 for(const provider of providers){
  const label=$(provider+'Default')
  label.textContent='读取权限…'
  api('chatDefault',{id:''},provider).then(v=>{
   label.textContent=v.defaultMode==='yolo'?'YOLO · 免审批':provider==='claude'?'按需审批':'原生权限'
  }).catch(()=>{label.textContent='权限未知'})
 }
 newDialog.showModal()
}
async function createChat(provider,configured=false){
 if(pending||!newDialog.open)return
 const projectId=newDialog.dataset.project
 lockChat(true)
 $('cancelNew').disabled=$('newCodex').disabled=$('newClaude').disabled=true
 $('newNotice').textContent='正在新建…'
 let created=false
 try{
  if(provider==='claude'&&!configured){
   const cfg=await api('ccConfig',{id:''},provider)
   if(!cfg.configured){
    $('newNotice').textContent=''
    return configureClaude(cfg)
   }
  }
  if(!id&&(msg.value||images.length)&&!confirm('当前草稿没有所属对话，丢弃并新建？')){
   $('newNotice').textContent=''
   return
  }
  const {threadId}=await api('new',{id:'',projectId},provider)
  if(!threadId)throw Error('未收到新对话编号')
  created=true
  await readChat(provider,threadId)
  newDialog.close()
 }catch(e){
  if(created){
   newDialog.close()
   const error='对话已创建，请从侧边栏打开。'+e.message
   if($('drawer').open){$('feedback').textContent=error;refreshStatuses()}
   else warn(error)
  }else $('newNotice').textContent=e.message
 }finally{
  $('cancelNew').disabled=$('newCodex').disabled=$('newClaude').disabled=false
  lockChat(false)
 }
}
newDialog.oncancel=e=>{if(pending)e.preventDefault()}
$('cancelNew').onclick=()=>newDialog.close()
for(const provider of providers){
 const button=provider==='codex'?$('newCodex'):$('newClaude')
 button.prepend($(provider+'Icon').content.cloneNode(true))
 button.onclick=()=>createChat(provider)
}
engineUI()
