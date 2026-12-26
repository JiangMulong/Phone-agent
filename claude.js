const configDialog=$('ccConfig')
const newDialog=$('newDialog')
function permissionText(key,provider){
 if(provider==='antigravity')return key==='yolo'?'自动允许全部工具和命令，仅限可信项目。':'使用 agy 默认模式和本地规则。需要交互确认的操作会被拒绝。'
 if(provider==='claude')return ({':read-only':'只提供读取、搜索和提问工具。',ask:'直接读取，编辑文件与命令按需审批。',':workspace':'允许编辑，执行命令仍需审批。',yolo:'允许编辑及执行命令，命令可能联网。仅在可信项目使用。'})[key]||''
 return permissionHints[key]||''
}
function engineUI(){
 const name=providerNames[engine]
 msg.placeholder='给 '+name+' 发消息'
}
let configGeneration=0
let configuringModel=null
async function loadConfig(backend,settings){
 const seq=++configGeneration
 const openai=backend==='openai'
 $('ccError').textContent='正在读取…'
 $('ccKey').value=$('ccUrl').value=$('ccModel').value=''
 $('ccKey').placeholder=''
 $('ccUrl').readOnly=$('ccModel').readOnly=!!configuringModel?.tiered
 $('ccSave').disabled=true
 $('ccProtocol').textContent=openai?'填写 OpenAI 兼容的 HTTPS 地址，通常以 /v1 结尾。':'填写兼容 Anthropic Messages 的 HTTPS 地址。'
 $('ccChoices').replaceChildren(...(openai?[]:['deepseek-flash[1m]','deepseek-v4-pro']).map(m=>new Option(m,m)))
 try{
  const cfg=settings||await api('ccConfig',{id:'',backend},'claude')
  if(seq!==configGeneration||!configDialog.open)return
  if(openai&&cfg.backend!=='openai')throw Error('桥接尚未支持 OpenAI，请更新服务')
  $('ccUrl').value=cfg.url
  $('ccModel').value=configuringModel?.tiered?cfg.model:configuringModel?.model||cfg.model
  if(configuringModel?.tiered)$('ccProtocol').textContent=configuringModel.label+'。下方模型为单模型默认值，不影响分级。'
  $('ccKey').placeholder=cfg.configured?'已配置，留空保留原密钥':'请输入 API Key'
  $('ccError').textContent=''
  $('ccSave').disabled=false
  if(openai){
   const result=await api('ccModels',{id:''},'claude')
   if(seq!==configGeneration||!configDialog.open)return
   $('ccChoices').replaceChildren(...(result.names||[]).map(m=>new Option(m,m)))
   $('ccError').textContent=result.warning||''
  }
 }catch(e){if(seq===configGeneration)$('ccError').textContent=e.message}
}
function configureClaude(settings,choice=null){
 if(configDialog.open)return
 configuringModel=choice
 $('ccSave').textContent=newDialog.open?'保存并新建':choice?'保存并应用':'保存设置'
 const backend=newDialog.open?'anthropic':choice?.backend||(engine==='claude'&&data?.backend)||'anthropic'
 $('ccBackendLabel').hidden=newDialog.open||!!choice
 $('ccConfigTitle').textContent=newDialog.open?'Claude Code · DeepSeek 设置':choice?choice.group+' · API 设置':'Claude Code · API 设置'
 $('ccBackend').value=backend
 configDialog.showModal()
 return loadConfig(backend,settings)
}
$('ccBackend').onchange=()=>loadConfig($('ccBackend').value)
$('ccCancel').onclick=()=>configDialog.close()
configDialog.oncancel=e=>{if($('ccCancel').disabled)e.preventDefault()}
configDialog.onclose=()=>{configGeneration++;$('ccKey').value=''}
$('ccSettings').onclick=$('ccSetup').onclick=()=>configureClaude()
$('ccSave').onclick=async()=>{
 $('ccSave').disabled=$('ccCancel').disabled=$('ccBackend').disabled=true
 try{
  const backend=$('ccBackend').value
  const cfg=await api('ccSave',{backend,url:$('ccUrl').value.trim(),model:$('ccModel').value.trim(),key:$('ccKey').value.trim()},'claude')
  if(configuringModel){
   const tiered=!!configuringModel.tiered
   await api('settings',{backend,tiered,model:tiered?configuringModel.model:cfg.model,effort:effortSelect.value})
  }
  configDialog.close()
  if(newDialog.open)return createChat('claude',true)
  if(!configuringModel&&engine==='claude'&&id&&(data?.backend||'anthropic')===backend&&!data?.endpointChanged){
   const current=data?.threads.find(t=>t.id===id)
   if(current&&!current.tiered&&current.model!==cfg.model)await api('settings',{model:cfg.model,effort:current.effort})
  }
  if(picker.open)picker.close()
  $($('appSettings').open?'settingsNotice':'feedback').textContent='Claude API 设置已保存'
  rev='';poll()
 }catch(e){$('ccError').textContent=e.message}
 finally{$('ccSave').disabled=$('ccCancel').disabled=$('ccBackend').disabled=false}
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
 $('cancelNew').disabled=$('newCodex').disabled=$('newAntigravity').disabled=$('newClaude').disabled=true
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
  $('cancelNew').disabled=$('newCodex').disabled=$('newAntigravity').disabled=$('newClaude').disabled=false
  lockChat(false)
 }
}
newDialog.oncancel=e=>{if(pending)e.preventDefault()}
$('cancelNew').onclick=()=>newDialog.close()
for(const provider of providers){
 const button=provider==='codex'?$('newCodex'):provider==='antigravity'?$('newAntigravity'):$('newClaude')
 button.prepend($(provider+'Icon').content.cloneNode(true))
 button.onclick=()=>createChat(provider)
}
engineUI()
