// Loaded only when a request needs the native Codex database.
const fs=require('node:fs'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {maxCount,countError}=require('./attachment-policy.js')
const db=n=>new DatabaseSync(process.env.HOME+'/.codex/'+n+'.sqlite',{readOnly:true,timeout:1200})
function open(){
 const current=fs.readFileSync(__dirname+'/current','utf8').trim()
 const state=db('state_5')
 let history
 try{
  history=db('thread_history_1')
  return createAdapter(state,history,current,require('./rpc.cjs'))
 }catch(e){
  history?.close()
  state.close()
  throw e
 }
}
function createAdapter(state,history,current,rpc){
const fileService=require('./codex-files.cjs'),files=fileService.create()
const {image,create}=require('./codex-media.cjs'),media=create(history,files)
const voice=require("./voice.cjs"),continuation=require("./voice-continuation.cjs")
const agents=require('./agents.cjs')
const branches=require('./branches.cjs'),branchStore=branches.store()
function project(i,threadId){
 switch(i.type){
 case 'collabAgentToolCall':case 'subAgentActivity':return agents.codexStep(i)
 case 'userMessage':return i.missingMedia?['user',i.values,'missingMedia']:['user',i.values??media.inline(threadId,i.content)]
 case 'agentMessage':return ['agent',i.text,i.phase]
 case 'contextCompaction':return ['compact','上下文已压缩',i.compactionMs]
 case 'reasoning':return ['step','思考',i.summary?.join('\n')||'']
 case 'commandExecution':return ['step','运行命令',i.command+'\n\n'+(i.aggregatedOutput||''),i.status,i.durationMs]
 case 'fileChange':return ['step','编辑文件',i.changes.map(c=>c.path+'\n'+c.diff).join('\n'),i.status,null,i.changes.map(c=>c.path)]
 case 'mcpToolCall':return ['step',i.server+' / '+i.tool,'',i.status]
 case 'webSearch':return ['step','搜索',i.query]
 case 'plan':return ['agent',i.text,'plan']
 default:return ['step',i.type,'',i.status]
 }
}
const {models,settings}=require("./settings.cjs")
const {connected,interrupt}=require('./status.cjs')
const latest=history.prepare('select turn_id,status,started_at,completed_at,duration_ms from thread_turns where thread_id=? order by rollout_ordinal desc limit 1')
const errorForTurn=history.prepare('select error_json from thread_turns where thread_id=? and turn_id=?')
const hasOutput=history.prepare("select 1 from thread_items where thread_id=? and turn_id=? and item_type not in ('userMessage','contextCompaction') limit 1")
const childMessage=history.prepare("select item_json from thread_items where thread_id=? and turn_id=? and item_type='agentMessage' order by rollout_ordinal desc limit 1")
function readChild(childId){
 const turn=latest.get(childId)
 if(!turn)return
 const row=childMessage.get(childId,turn.turn_id)
 const item=row&&JSON.parse(row.item_json)
 return {status:turn.status,text:item?.text,phase:item?.phase}
}
const projectsAPI=require('./projects.cjs')
const questions=require('./async-questions.cjs')(history,latest,rpc)
const titles=require('./titles.cjs'),naming=titles.naming(state,rpc)
async function audioAvailable(model){
 try{await voice.check(rpc,model);return true}catch{return false}
}
let attachmentRevision=0
const uploadRoot=process.env.HOME+'/.local/share/phone-agent/codex-documents'
async function api({id,op,includeBranchMedia,lazyMedia,ref,turnId,model,effort,text,images=[],audio,documents,voiceInsert,continueFrom,qid,rev,confirmId,projectId,name,dir,subfolder,file,token,action,answers,profile}){
 let store
 if(op==='sendFiles'||op==='steerFiles'){
  store=require('./chat-files.cjs').prepare({id,text,images,audio,documents,continueFrom})
  op=op==='sendFiles'?'send':'steer'
 }
 if(op==='rulesStatus'||op==='rulesTrust'){
  const cwd=id?state.prepare('select cwd from threads where id=? and archived=0').get(id)?.cwd:process.env.HOME
  if(!cwd)throw Error('对话不存在或已归档')
  return require('./agent-rules.cjs').manage(cwd,{op,action,confirmId})
 }
 if(op==='setChatDefault')return require('./permissions.cjs').setDefault(profile,confirmId)
 if(op==='chatDefault')return {defaultMode:require('./permissions.cjs').defaultMode()}
 if(op==="reply"){
 if(!id||typeof token!=='string')throw Error('请求无效')
 if(token.startsWith('async:')&&action==='answer')return questions.answer(id,token,answers)
 return rpc.reply(id,token,action,answers)
 }
 if((op==="new"&&projectId)||["folders","projectCreate","projectRename","projectRemove","projectMove"].includes(op))return projectsAPI.manage({op,id,projectId,name,dir,subfolder,confirmId},state,latest)
 if(projectsAPI.locks.has(id)&&op!=="read")throw Error("正在移动对话")
 if(op==='permissionRead'||op==='permissionSet'){
 const row=state.prepare('select archived from threads where id=?').get(id||'')
 if(row?.archived)throw Error('请先恢复归档对话')
 return require('./permissions.cjs').manage(rpc,{id,op,profile,confirmId},!!row)
 }
 if(['archives','archive','unarchive','delete'].includes(op)){
  const result=await require('./lifecycle.cjs')(state,latest,{op,id,confirmId})
  if(op==='delete'||op==='archive')media.drop(id)
  if(op==='delete'){
   require('./chat-files.cjs').remove(uploadRoot,id)
   files.remove(id);branchStore.remove(id)
  }
  return result
 }
 if(op==='media'){
  if(typeof id!=='string'||!state.prepare('select 1 from threads where id=? and archived=0').get(id))throw Error('会话不存在或已归档')
  const saved=branchStore.read(id,ref)
  if(saved)return {url:saved}
  return media.read(id,ref,async()=>(await rpc('thread/queue/list',{threadId:id})).data)
 }
 if(op==='fileList'||op==='filePreview'||op==='fileManage'){
  if(typeof id!=='string'||!id)throw Error('请先选择对话')
  const row=state.prepare('select cwd,archived,project_id projectId from threads where id=?').get(id)
  if(row?.archived)throw Error('会话不存在或已归档')
  let cwd=row?.cwd
  // Newly loaded threads may not have a persisted row yet.
  if(!row&&(await rpc('thread/loaded/list')).data.includes(id)){
   const {thread}=await rpc('thread/read',{threadId:id,includeTurns:false})
   if(thread.id===id&&!thread.parentThreadId)cwd=thread.cwd
  }
  if(!cwd||projectsAPI.locks.has(id))throw Error('会话不存在或已归档，或正在移动')
  // Only a persisted, non-archived thread can authorize a project write.
  if(op==='fileManage')return require('./preview/manage.cjs').manage(cwd,row?.projectId,file)
  return require('./preview/index.cjs').preview(cwd,file,op==='fileList',row?.projectId)
 }
 if(op==='new')return rpc.open()
 const threads=state.prepare("select id,project_id projectId,name,title,model,reasoning_effort effort,cwd,updated_at stamp,created_at created from threads where archived=0 order by updated_at desc").all()
 const loaded=new Set((await rpc('thread/loaded/list')).data)
 for(const key of loaded){
 if(threads.some(x=>x.id===key))continue
 const {thread:t}=await rpc('thread/read',{threadId:key,includeTurns:false})
 if(!t.parentThreadId)threads.push({id:key,projectId:t.projectId,name:t.name,title:t.preview||'新对话',model:t.model,effort:t.reasoningEffort,cwd:t.cwd,stamp:t.updatedAt,created:t.createdAt||t.updatedAt})
 }
 titles.format(threads)
 threads.sort((a,b)=>b.stamp-a.stamp)
 for(const t of threads)t.shared=loaded.has(t.id)
 if(op==='sidebar')return require('./sidebar.cjs').sidebar(threads,latest)
 const {projects,projectsStale}=op==='read'?await projectsAPI.display(rev===''&&!!id):{}
 const threadId=id||threads.find(t=>t.shared)?.id
 if(!threadId&&op==='read')return {projects,projectsStale,threads,current,threadId:'',items:[],queue:[],rev:''}
 if(!threads.some(t=>t.id===threadId))throw Error('会话不存在或已归档')
 if(op==='skills'){
  const skills=require('./skills.cjs')
  return skills.list(rpc,threads.find(t=>t.id===threadId).cwd)
 }
 if(op==='resume'){
 if(!id)throw Error('请先选择历史对话')
 if(loaded.has(id))return {threadId:id}
 if(connected(id))throw Error('请先退出占用此对话的旧版独立 CLI')
 return rpc.open(id)
 }
 if(op==='interrupt')return interrupt(threadId,turnId,latest.get(threadId))
 if(op==='models')return {models:await models()}
 if(op==='settings')return settings(threadId,{model,effort})
 if(op==='queueSteer'){
  if(!id||!turnId||typeof qid!=='string'||!qid||!loaded.has(id))throw Error('请先连接原对话')
  await rpc.prompts(threadId)
  const {live,next}=await settings(threadId)
  const turn=latest.get(threadId)
  if(next||live?.health?.type!=='active'||turn?.turn_id!==turnId||turn.status!=='inProgress')throw Error('当前任务或设置已变化，请刷新后重试')
  if(await rpc.compacting(threadId,turnId))throw Error('正在压缩上下文，消息仍在排队')
  if(await rpc.retrying(threadId,turnId))throw Error('Codex 正在重试，消息仍在排队')
  return require('./queue-steer.cjs')(rpc,{threadId,turnId,qid})
 }
 if(op==='send'||op==='steer'||op==='voiceCheck'){
 if(loaded.has(threadId))await rpc.prompts(threadId)
 const {live,next}=await settings(threadId)
 if(live?live.health?.type==='systemError':!connected(threadId))throw Error('对话已掉线，请先重启')
 if(next)throw Error('设置尚未生效，请先连接共享 CLI 或取消待应用设置')
 const input=[]
 const before=latest.get(threadId)?.turn_id
 const seed=!before&&op==='send'?branchStore.get(threadId):null
 if(seed&&live?.health?.type!=='idle')throw Error('分支首条消息需要空闲的共享对话，请先连接后再发送')
 if(op==='voiceCheck'||audio!==undefined){
  if(!id||!live)throw Error('语音需要在线的共享 Codex 对话')
  await voice.check(rpc,live.model)
  if(op==='voiceCheck')return {model:live.model,codec:voice.codec}
  if(model!==live.model)throw Error('模型已变更，语音未发送')
  if(text||!Array.isArray(images)||images.length||!voice.validWav(audio))throw Error('语音格式或长度无效')
  const url=await voice.compress(audio)
  const check=await settings(threadId)
  if(!check.live||check.next||check.live.model!==model||check.live.health?.type!==live.health?.type)
   throw Error('压缩期间对话状态或模型已变化，语音未发送')
  input.push({type:'audio',url})
 }else{
 if(Array.isArray(images)&&images.length>maxCount)throw Error(countError)
 if(typeof text!=='string'||text.length>100000||!Array.isArray(images)||!images.every(image)||(!store&&!images.length&&!text.trim()))throw Error('请检查文字或图片')
 input.push(...images.map(url=>({type:'image',url})))
 if(text.trim())input.push({type:'text',text,text_elements:[]})
 await require('./skills.cjs').attach(rpc,threads.find(t=>t.id===threadId).cwd,text,input)
 }
 const carried=[],sentRefs=[],included={images:[],audios:[]}
 if(seed&&!seed.native&&includeBranchMedia!==false&&branches.parts(seed).length){
  const selected=branches.selection(seed,{count:maxCount-input.filter(p=>p.url).length,
   bytes:continuation.threshold-input.reduce((n,p)=>n+(p.url?.length||0),0),
   audio:!!audio||await audioAvailable(live.model)})
  for(const key of [...selected.images,...selected.audios]){
   let url=branchStore.read(threadId,key.slice(6))
   if(!url)throw Error('分支附件缺失，未发送')
   if(url.startsWith('data:audio/wav;'))url=await voice.compress(url)
   if(url.startsWith('data:audio/mpeg;'))continue
   const image=url.startsWith('data:image/')
   included[image?'images':'audios'].push(key)
   carried.push({type:image?'image':'audio',url})
  }
  for(const p of carried)sentRefs.push('media:'+crypto.createHash('sha256').update(p.url).digest('hex'))
  input.unshift(...carried)
 }
 let bindFiles
 if(input.some(p=>p.url)){
  if(!id||!live)throw Error('附件需要在线的共享 Codex 对话，未发送')
  if(op==='steer'&&(!turnId||turnId!==before||live.health?.type!=='active'))throw Error('当前任务已结束或已切换，未插入')
  if(continueFrom!==undefined&&(op!=='send'||!continueFrom||before!==continueFrom||live.health?.type!=='idle'))throw Error('对话状态已变化，未自动续聊，请刷新')
  try{
   bindFiles=await files.prepare(rpc,threadId,input)
   const check=await settings(threadId)
   if(!check.live||check.next||check.live.model!==live.model||check.live.health?.type!==live.health?.type||
      latest.get(threadId)?.turn_id!==before||projectsAPI.locks.has(threadId))throw Error('附件上传期间对话状态已变化，未发送，请刷新')
  }catch(e){
   if(e.message.includes('附件')||e.message.includes('ChatGPT 登录账号'))throw e
   throw Error('附件准备失败，未发送，请检查登录状态后重试')
  }
 }
 if(continueFrom!==undefined){
  if(op!=='send'||id!==threadId||live?.health?.type!=='idle'||!continueFrom||continueFrom!==latest.get(id)?.turn_id)
   throw Error('对话状态已变化，未自动续聊，请刷新')
  return continuation.continueChat(rpc,{threadId,turnId:continueFrom,input,bindFiles,latest,history,title:threads.find(t=>t.id===id).title,model:live.model})
 }
 // Write only after validation, immediately before submission. Keep the
 // copy if RPC delivery is uncertain: the agent may already be reading it.
 let batch
 function attachDocuments(){
  if(!store)return
  if(projectsAPI.locks.has(threadId))throw Error('正在移动对话')
  const part=input.find(p=>p.type==='text')
  batch=store(uploadRoot)
  if(part)part.text=batch.text
  else input.push({type:'text',text:batch.text,text_elements:[]})
 }
 async function submit(method,params){
  attachDocuments()
  try{return await fileService.submit(rpc,method,params,bindFiles)}
  catch(e){if(e.rpcCode!=null)batch?.discard();throw e}
 }
 if(op==='steer'){
 const turn=latest.get(threadId)
 if(!id||!turnId||turn?.turn_id!==turnId||turn.status!=='inProgress'||live?.health?.type!=='active')
 throw Error('当前任务已结束或已切换，未插入，请检查后重新发送')
 if(await rpc.compacting(threadId,turnId))throw Error('正在压缩上下文，未插入')
 if((audio||voiceInsert===true)&&await rpc.retrying(threadId,turnId))throw Error('Codex 正在重试模型请求，未插入')
 await submit('turn/steer',{threadId,expectedTurnId:turnId,input,clientUserMessageId:crypto.randomUUID()})
 return {ok:true}
 }
 if(live?.health?.type==='idle'){
 if(seed&&!seed.native)branchStore.sent(threadId,sentRefs)
 await submit('turn/start',{threadId,input,...branches.initialContext(seed,before,included)})
 void naming.afterStart(threadId,audio?'语音对话':text,images.length>0)
 }
 else{
  const result=await submit('thread/queue/add',{threadId,input,clientUserMessageId:crypto.randomUUID()})
  if(result?.queuedSubmission?.id)return {ok:true,queueId:result.queuedSubmission.id}
 }
 return {ok:true}
 }
 if(op==='discard'){
 if(/^[0-9a-f-]{36}$/.test(threadId))fs.rmSync(__dirname+'/.next-'+threadId,{force:true})
 return {ok:true}
 }
 if(op==='rename'&&typeof text==='string'&&text.trim()&&text.length<=100)return naming.rename(threadId,text.trim())
 if(op==='cancel'&&typeof qid==='string'){
  const queued=(await rpc('thread/queue/list',{threadId})).data.find(q=>q.id===qid)
  const result=await rpc('thread/queue/delete',{threadId,queuedSubmissionId:qid})
  media.drop(threadId)
  if(result.deleted&&queued?.input.some(p=>p.fileId))files.remove(threadId,queued.input)
  return result
 }
 if(op!=='read')throw Error('无效操作')
 const t=threads.find(t=>t.id===threadId)
 const {live,next}=await settings(threadId)
 Object.assign(t,live,{shared:!!live,next})
 const turn=latest.get(threadId)
 t.online=live?live.health?.type!=='systemError':!!connected(threadId)
 const queued=(await rpc('thread/queue/list',{threadId})).data
 const prompts=live?await rpc.prompts(threadId):[]
 if(live&&turn?.status==='inProgress'){
  turn.awaitingOutput=!hasOutput.get(threadId,turn.turn_id)
  const retry=await rpc.retryInfo(threadId,turn.turn_id)
  turn.retrying=!!retry
  if(retry){turn.retryCount=retry.count;turn.streamError=retry.stream}
  turn.compactingSince=await rpc.compacting(threadId,turn.turn_id)
 }
 if(turn){
  const notice=live&&await rpc.notice(threadId,turn.turn_id)
  if(notice?.issue)turn.modelIssue=notice.issue
  if(turn.status==='failed'||turn.status==='interrupted'){
   const saved=require('./prompts.cjs').savedIssue(errorForTurn.get(threadId,turn.turn_id)?.error_json,notice)
   if(saved)turn.modelIssue=saved
   turn.failureKind=saved?.kind||(notice?.final?notice.kind:undefined)
   if(notice?.count&&!notice.resumedAt){turn.retryCount=notice.count;turn.retryKind=notice.kind}
  }else if(turn.status==='completed'&&notice?.resumedAt){
   turn.resumedAt=notice.resumedAt;turn.retryCount=notice.count
  }else if(turn.status==='inProgress'&&notice){
   turn.retryKind=notice.kind
   if(notice.attempt){turn.attempt=notice.attempt;turn.retryLimit=notice.limit}
   if(notice.resumedAt)turn.resumedAt=notice.resumedAt
  }
 }
 const question=live&&questions.current(threadId,turn)
 if(question)prompts.push(question)
 const version=crypto.createHash('sha256').update(JSON.stringify([threadId,attachmentRevision,lazyMedia===true,prompts.map(x=>x.token),history.prepare('pragma data_version').get(),turn,queued.map(q=>q.id),projects,projectsStale,threads])).digest('hex')
 if(rev===version)return {same:true}
 const view=lazyMedia===true?media.list(threadId,queued):null
 const records=view?.records??history.prepare('select item_json,started_at_ms,completed_at_ms from thread_items where thread_id=? order by rollout_ordinal').all(threadId).map(row=>{
  const item=JSON.parse(row.item_json)
  if(item.type==='contextCompaction')item.compactionMs=row.completed_at_ms!=null&&row.started_at_ms!=null?row.completed_at_ms-row.started_at_ms:null
  return item
 })
 const snapshot=branchStore.get(threadId)
 const inherited=snapshot?.items||[],fresh=records.map(i=>project(i,threadId))
 if(snapshot&&!snapshot.native){
  const sent=branchStore.sent(threadId),first=fresh.find(i=>i[0]==='user')
  if(first&&sent?.length&&sent.every((key,i)=>{
   const src=first[1][i]?.src||first[1][i]?.audio
   return src&&(lazyMedia?src:'media:'+crypto.createHash('sha256').update(src).digest('hex'))===key
  }))first[1]=first[1].slice(sent.length)
 }
 const items=inherited.concat(fresh)
 const streamIds={}
 records.forEach((item,i)=>{
  if(item.type==='agentMessage'&&item.id)streamIds[inherited.length+i]=item.id
 })
 const branchAudioSupported=snapshot&&!snapshot.native&&!turn&&branches.parts(snapshot).some(x=>x.audio)?await audioAvailable(live?.model):false
 return {branchNative:!!snapshot?.native,branchAudioSupported,branchCount:inherited.length,hostedMedia:true,mediaLimit:continuation.threshold,voiceLimit:continuation.threshold,agents:agents.codexAgents(records,readChild),prompts,projects,projectsStale,threads,current,threadId,turn,items,streamIds,rev:version,queue:view?.queue??queued.map(q=>[q.id,media.inline(threadId,q.input)])}
}

async function branch({projectId,branch:snapshot,branchStage},source){
  let forked
  if(source&&!branchStore.get(source.id))forked=await require('./codex-branch.cjs').fork({
   rpc,history,files,threadId:source.id,index:source.index,branch:snapshot,projectId
  })
  const {threadId}=forked||await api({op:'new',projectId})
  try{
   branchStore.save(threadId,snapshot,branchStage,!!forked)
   await naming.rename(threadId,snapshot.name)
  }catch{throw Error('已创建对话，但分支保存或命名失败，请从侧栏核对')}
  return {threadId}
}
const cleanAttachments=require('./attachment-clean.cjs')({state,history,files,latest,rpc,locks:projectsAPI.locks,
 drop(id){media.drop(id);attachmentRevision++}})
return {api,branch,cleanAttachments}
}
module.exports={createAdapter,open}
