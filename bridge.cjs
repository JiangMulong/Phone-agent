process.chdir(__dirname)
const fs=require('fs'),rpc=require('./rpc.cjs'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite')
const db=n=>new DatabaseSync(process.env.HOME+'/.codex/'+n+'.sqlite',{readOnly:true,timeout:1200})
const state=db('state_5'),history=db('thread_history_1'),current=fs.readFileSync('current','utf8').trim()
const host='127.0.0.1:8787',origin='http://'+host,key=(fs.existsSync('.url')&&fs.readFileSync('.url','utf8').trim().match(/#([a-f0-9]{64})$/)?.[1])||crypto.randomBytes(32).toString('hex')
const fileService=require('./codex-files.cjs'),files=fileService.create()
const {image,create}=require('./codex-media.cjs'),media=create(history,files)
const voice=require("./voice.cjs"),continuation=require("./voice-continuation.cjs")
const agents=require('./agents.cjs')
function project(i,threadId){
 switch(i.type){
 case 'collabAgentToolCall':case 'subAgentActivity':return agents.codexStep(i)
 case 'userMessage':return ['user',i.values??media.inline(threadId,i.content)]
 case 'agentMessage':return ['agent',i.text,i.phase]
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
const engines=require('./engine-client.cjs')()
let pairing
async function api({id,op,lazyMedia,ref,claude,antigravity,turnId,model,effort,text,images=[],audio,voiceInsert,continueFrom,qid,rev,confirmId,projectId,name,dir,subfolder,file,token,action,answers,profile}){
 if(op==='voiceText')return voice.transcribe(audio)
 if(op==='antigravity')return engines(op,antigravity)
 if(op==='claude')return engines(op,claude)
 if(op==='projectRemove')await engines('checkProject',projectId)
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
  if(op==='delete')files.remove(id)
  return result
 }
 if(op==='media'){
  if(typeof id!=='string'||!state.prepare('select 1 from threads where id=? and archived=0').get(id))throw Error('会话不存在或已归档')
  return media.read(id,ref,async()=>(await rpc('thread/queue/list',{threadId:id})).data)
 }
 if(op==='pairCode'){
 pairing={code:String(crypto.randomInt(10000000,100000000)),expires:Date.now()+300000,tries:5}
 return {code:pairing.code}
 }
 if(op==='new')return rpc.open()
 const threads=state.prepare("select id,project_id projectId,name,title,model,reasoning_effort effort,cwd,updated_at stamp from threads where archived=0 order by updated_at desc").all()
 const loaded=new Set((await rpc('thread/loaded/list')).data)
 for(const key of loaded){
 if(threads.some(x=>x.id===key))continue
 const {thread:t}=await rpc('thread/read',{threadId:key,includeTurns:false})
 if(!t.parentThreadId)threads.push({id:key,projectId:t.projectId,name:t.name,title:t.preview||'新对话',model:t.model,effort:t.reasoningEffort,cwd:t.cwd,stamp:t.updatedAt})
 }
 titles.format(threads)
 threads.sort((a,b)=>b.stamp-a.stamp)
 for(const t of threads)t.shared=loaded.has(t.id)
 if(op==='sidebar')return require('./sidebar.cjs').sidebar(threads,latest)
 const projects=op==="read"?await projectsAPI.list():[]
 const threadId=id||threads.find(t=>t.shared)?.id
 if(!threadId&&op==='read')return {projects,threads,current,threadId:'',items:[],queue:[],rev:''}
 if(!threads.some(t=>t.id===threadId))throw Error('会话不存在或已归档')
 if(op==='skills'){
  const skills=require('./skills.cjs')
  return skills.list(rpc,threads.find(t=>t.id===threadId).cwd)
 }
 if(op==='fileList'||op==='filePreview'){
 if(!id)throw Error('请先选择对话')
 const cwd=threads.find(t=>t.id===id).cwd
 return require('./preview/index.cjs').preview(cwd,file,op==='fileList')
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
 if(typeof text!=='string'||text.length>100000||!Array.isArray(images)||images.length>5||!images.every(image)||(!images.length&&!text.trim()))throw Error('请检查文字或图片')
 input.push(...images.map(url=>({type:'image',url})))
 if(text.trim())input.push({type:'text',text,text_elements:[]})
 await require('./skills.cjs').attach(rpc,threads.find(t=>t.id===threadId).cwd,text,input)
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
 if(op==='steer'){
 const turn=latest.get(threadId)
 if(!id||!turnId||turn?.turn_id!==turnId||turn.status!=='inProgress'||live?.health?.type!=='active')
 throw Error('当前任务已结束或已切换，未插入，请检查后重新发送')
 if((audio||voiceInsert===true)&&await rpc.retrying(threadId,turnId))throw Error('Codex 正在重试模型请求，未插入')
 await fileService.submit(rpc,'turn/steer',{threadId,expectedTurnId:turnId,input,clientUserMessageId:crypto.randomUUID()},bindFiles)
 return {ok:true}
 }
 if(live?.health?.type==='idle'){
 await fileService.submit(rpc,'turn/start',{threadId,input},bindFiles)
 void naming.afterStart(threadId,audio?'语音对话':text,images.length>0)
 }
 else await fileService.submit(rpc,'thread/queue/add',{threadId,input,clientUserMessageId:crypto.randomUUID()},bindFiles)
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
 if(live&&turn?.status==='inProgress')turn.retrying=await rpc.retrying(threadId,turn.turn_id)
 const question=live&&questions.current(threadId,turn)
 if(question)prompts.push(question)
 const version=JSON.stringify([threadId,lazyMedia===true,prompts.map(x=>x.token),history.prepare('pragma data_version').get(),turn,queued.map(q=>q.id),projects,threads])
 if(rev===version)return {same:true}
 const view=lazyMedia===true?media.list(threadId,queued):null
 const records=view?.records??history.prepare('select item_json,started_at_ms,completed_at_ms from thread_items where thread_id=? order by rollout_ordinal').all(threadId).map(row=>{
  const item=JSON.parse(row.item_json)
  if(item.type==='contextCompaction')item.compactionMs=row.completed_at_ms!=null&&row.started_at_ms!=null?row.completed_at_ms-row.started_at_ms:null
  return item
 })
 const items=records.map(i=>project(i,threadId))
 return {hostedMedia:true,mediaLimit:continuation.threshold,voiceLimit:continuation.threshold,agents:agents.codexAgents(records,readChild),prompts,projects,threads,current,threadId,turn,items,rev:version,queue:view?.queue??queued.map(q=>[q.id,media.inline(threadId,q.input)])}
}
const server=require('http').createServer(async(req,res)=>{
 const send=(code,body,type='application/json')=>{res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; frame-src 'self'; manifest-src 'self'; img-src data:; media-src data:; frame-ancestors 'none'; base-uri 'none'"});res.end(body)}
 if(req.headers.host!==host)return send(403,'{}')
 if(req.method==='GET'){
 const routes={'/voice.js':'application/javascript','/voice-worklet.js':'application/javascript','/skills.js':'application/javascript','/agents.js':'application/javascript','/agents.css':'text/css','/claude.js':'application/javascript','/claude.css':'text/css','/prompts.js':'application/javascript','/prompts.css':'text/css','/preview/viewer.js':'application/javascript','/preview/viewer.css':'text/css','/sw.js':'application/javascript','/manifest.webmanifest':'application/manifest+json','/icon192.png':'image/png','/icon512.png':'image/png','/mask512.png':'image/png'}
 if(Object.hasOwn(routes,req.url))return send(200,fs.readFileSync(req.url.slice(1)),routes[req.url])
 if(req.url==='/Codex.apk'){
 res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Disposition':'attachment; filename="'+req.url.slice(1)+'"','Cache-Control':'no-store'})
 return fs.createReadStream('install'+req.url).on('error',()=>res.destroy()).pipe(res)
 }
 }
 if(req.method==='GET'&&req.url==='/')return send(200,fs.readFileSync('mobile.html'),'text/html')
 if(req.method==='POST'&&req.url==='/pair'&&req.headers.origin===origin){
 if(!pairing||Date.now()>=pairing.expires||pairing.tries--<=0||pairing.code!==req.headers['x-pair-code'])return send(403,JSON.stringify({error:'配对码无效或已过期，请重新生成'}))
 pairing=null
 return send(200,JSON.stringify({token:key}))
 }
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers.authorization!==key)return send(403,JSON.stringify({error:'请通过 Termux 重新打开页面'}))
 try{
 if(req.headers['x-mobile']==='1'&&!fs.existsSync('.paired'))fs.writeFileSync('.paired','')
 let data='';req.setEncoding('utf8')
 for await(const chunk of req){data+=chunk;if(data.length>20000000)throw Error('附件过大')}
 const body=JSON.parse(data)
 if(body.op==='bridgeStatus')return send(200,JSON.stringify({...restart.status(),...await engines('status'),persistent:true}))
 if(body.op==='bridgeRestart')return send(200,JSON.stringify(await restart.replace(body,res)))
 const leave=restart.enter()
 try{send(200,JSON.stringify(await api(body)||{}))}finally{leave()}
 }catch(e){send(400,JSON.stringify({error:e.message}))}
})
const restart=require('./bridge-restart.cjs')(server,__filename)
restart.listen(8787,'127.0.0.1',()=>{
 const link=origin+'/#'+key
 if(process.argv[2]!=='--take-listener')fs.writeFileSync('.url',link+'\n',{mode:0o600})
 console.log(origin)
 if(process.argv.includes('--open'))require('child_process').spawn('termux-open-url',[link]).on('error',()=>{})
})
