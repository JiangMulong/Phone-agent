const agents=require('./agents.cjs')
const fs=require('node:fs')
const {randomUUID,createHash}=require('node:crypto')
const home=fs.realpathSync(process.env.HOME)
const titles=require('./titles.cjs')
const voice=require('./voice.cjs'),continuation=require('./voice-continuation.cjs')
const {maxCount,countError}=require('./attachment-policy.js')
function write(file,obj){
 const tmp=file+'.'+randomUUID()
 try{
  fs.writeFileSync(tmp,JSON.stringify(obj),{mode:0o600,flag:'wx'})
  fs.renameSync(tmp,file)
 }catch(e){
  if(e.code!=='EEXIST')try{fs.unlinkSync(tmp)}catch{}
  throw e
 }
}
function read(file,fallback){
 return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):fallback
}
const efforts=['low','medium','high','xhigh','max']
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s)
function message(text,images=[]){
 if(Array.isArray(images)&&images.length>maxCount)throw Error(countError)
 if(typeof text!=='string'||text.length>100000||!Array.isArray(images)||
  images.some(s=>typeof s!=='string'||!/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(s))||
  (!text.trim()&&!images.length))throw Error('消息或图片无效')
 return {text,images:images.slice()}
}
// Never persist raw provider diagnostics or process stderr.
function failure(detail,agy=false){
 const text=String(detail)
 for(const [pattern,kind,hint] of [
  [/\b40[13]\b|authentication|invalid.api.key|unauthorized|not logged in|unauthenticated/i,'auth',agy?'认证失败，请在 Termux 启动 agy，检查 Google 登录及访问权限':'认证失败，请检查密钥及访问权限'],
  [/\b402\b|balance|credit|quota|billing_error/i,'quota','余额或额度不足，请检查账户'],
  [/\b429\b|rate.limit|too many requests/i,'limit','请求受到限流，请稍后重试'],
  [/context[_ ]window|context_length_exceeded|prompt is too long/i,'context','上下文过长，请新建对话并精简输入'],
  [/\b404\b|model.not.found|unknown model|invalid.model/i,'model','请检查接口地址和模型名称'],
  [/\b(408|504)\b|timeout|timed out|ETIMEDOUT|deadline.exceeded/i,'timeout','连接超时，请检查网络并稍后重试'],
  [/ENOTFOUND|EAI_AGAIN|no such host|name resolution|dns lookup/i,'dns','无法解析服务地址，请检查 DNS 和网络'],
  [/ENETUNREACH|ENETDOWN|network is (?:down|unreachable)|offline_error/i,'network','网络不可用，请检查网络连接'],
  [/ECONNRESET|stream (?:closed|disconnected|ended)|unexpected EOF|connection reset|broken pipe|socket hang up/i,'stream','响应连接中断，请检查网络并核对任务进度'],
  [/ECONN|network.error|connection.error|connection refused|failed to connect|fetch failed|unable to connect/i,'connection','无法连接模型服务，请检查网络和地址'],
  [/\b(50[023]|529)\b|overloaded|server_error|service unavailable/i,'server','模型服务暂不可用，请稍后重试'],
  [/retry limit|max retries|retries exhausted/i,'exhausted','已达到重试上限，请检查网络和模型服务'],
  [/\b400\b|invalid_request_error/i,'request','模型服务拒绝了请求，请检查接口协议、模型、工具与图片支持'],
  [/no conversation found|cannot resume/i,null,'无法恢复 CLI 历史，请检查本机会话文件'],
  [/ENOENT|command not found/i,null,agy?'无法启动，请检查 agy 安装':'无法启动，请检查 Claude Code 和 PRoot 安装']
 ])if(pattern.test(text))return {kind,hint:hint+'。'}
}
// Keep structured provider errors separate from JSON-RPC transport errors.
function agyIssue(error,kind,acp=false){
 const fields=error?.data??error
 const status=fields?.httpStatusCode??fields?.httpStatus??fields?.statusCode??(!acp?error?.code:undefined)
 const httpStatus=Number.isInteger(status)&&status>=400&&status<=599?status:undefined
 const rpcCode=acp&&Number.isInteger(error?.code)&&error.code<0&&error.code>=-32768?error.code:undefined
 const code=fields?.status??fields?.code
 const known=['RESOURCE_EXHAUSTED','UNAUTHENTICATED','PERMISSION_DENIED','UNAVAILABLE','DEADLINE_EXCEEDED','INVALID_ARGUMENT','NOT_FOUND','INTERNAL','ABORTED','CANCELLED','FAILED_PRECONDITION']
 const networkCode=/\b(?:ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ENETUNREACH|ENETDOWN|EPIPE)\b/.exec(typeof error==='string'?error:typeof error?.message==='string'?error.message:'')?.[0]
 return {kind,httpStatus,rpcCode,code:known.includes(code)?code:networkCode,at:Date.now()}
}
function endRetry(turn){
 for(const key of ['retrying','retryKind','retryHttpStatus','retryCount','attempt','retryLimit','retryAt'])delete turn[key]
}
function retryState(turn,e,job){
 if(e.type==='system'&&e.subtype==='api_retry'){
  const info=failure([e.error_status,e.error].join(' '))
  const count=turn.retrying?turn.retryCount+1:1
  endRetry(turn)
  delete turn.resumedAt
  Object.assign(turn,{retrying:true,retryCount:count,retryKind:info?.kind})
  if(Number.isSafeInteger(e.attempt)&&e.attempt>0)turn.attempt=turn.retryCount=e.attempt
  if(Number.isSafeInteger(e.max_retries)&&e.max_retries>0)turn.retryLimit=e.max_retries
  if(Number.isSafeInteger(e.retry_delay_ms)&&e.retry_delay_ms>=0&&e.retry_delay_ms<=86400000)turn.retryAt=Date.now()+e.retry_delay_ms
 }else if((e.type==='assistant'&&!e.error)||e.type==='tool_detail'||
   (e.type==='stream_event'&&(e.event?.type==='message_start'||e.event?.delta?.text||e.event?.delta?.thinking))){
  delete turn.awaitingOutput
  delete job.failure
  if(turn.retrying){
   const {retryKind,retryCount}=turn
   endRetry(turn)
   Object.assign(turn,{retryKind,retryCount})
   turn.resumedAt=Date.now()
  }
 }
}
const parts=m=>m.audio?[{audio:m.audio}]:[m.text,...m.images.map(src=>({src}))]
// Each CLI owns configuration, model routing and protocol details. Sessions,
// queues, checkpoints and local attachments are shared by both adapters.
function create({root,start,projects,scratch},adapter){
 const {config,skillEngine,profiles:allowedProfiles}=adapter
 const projectAPI=require('./projects.cjs')
 const display=projects?projectAPI.projectDisplay(projects):projectAPI.display
 projects??=projectAPI.list
 const skills=require('./skills.cjs')
 const folder=root+'/sessions'
 const active=new Map(),cache=new Map(),index=new Map()
 const listeners=new Map()
 function publish(c,event){
  for(const send of listeners.get(c.id)||[])send(event)
 }
 function frame(c,live,done=false){
  return {turnId:c.turn.turn_id,itemId:live.id,text:live.item[1],phase:live.item[2]||null,done}
 }
 // Keep the same row identity across stream updates, reads and reconnects.
 // Send the first and final versions immediately, coalesce bursts in between.
 function updateStream(c,job){
  const item=!job.settled&&!job.result&&(!adapter.segmented||job.partial===c.items.at(-1))?job.partial:null
  const live=job.live
  if(live&&live.item!==item){
   clearTimeout(live.timer)
   job.live=null
   publish(c,frame(c,live,true))
  }
  if(!item)return
  if(!job.live){
   const id=String((c.branch?.items.length||0)+c.items.lastIndexOf(item))
   job.live={id,item,length:item[1].length}
   publish(c,frame(c,job.live))
  }else if(!live.timer&&live.length!==item[1].length&&listeners.has(c.id)){
   live.timer=setTimeout(()=>{
    live.timer=null
    live.length=item[1].length
    publish(c,frame(c,live))
   },32)
  }
 }
 function remember(c){
  cache.delete(c.id);cache.set(c.id,c)
  for(const id of cache.keys()){
   if(cache.size<=active.size+4)break
   if(!active.has(id))cache.delete(id)
  }
  const {items,queue,branch,branchUsed,...meta}=c
  index.set(c.id,{...meta,queued:queue.length})
 }
 // Images and recordings share this store. Plain text can never name a local file.
 const mediaHash=url=>createHash('sha256').update(url).digest('hex')
 const validRef=ref=>typeof ref==='string'&&/^[a-f0-9]{64}$/.test(ref)
 function storeImage(id,src,created){
  if(typeof src!=='string')return src
  const dir=root+'/images/'+id
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const image=mediaHash(src)
  const path=dir+'/'+image
  if(!fs.existsSync(path)){write(path,src);created?.push(path)}
  return {image,bytes:src.length}
 }
 function mediaPath(id,ref){
  if(!validId(id)||!validRef(ref))throw Error('附件引用无效')
  const path=root+'/images/'+id+'/'+ref
  try{
   if(fs.realpathSync(path)===path&&fs.lstatSync(path).isFile())return path
  }catch{}
  throw Error('附件文件不可用')
 }
 function loadImage(id,src){
  if(typeof src==='string')return src
  try{
   const url=JSON.parse(fs.readFileSync(mediaPath(id,src?.image),'utf8'))
   if(typeof url==='string'&&mediaHash(url)===src.image)return url
  }catch{}
  throw Error('附件文件不可用')
 }
 function mediaInfo(id,src){
  if(typeof src==='string')return {image:mediaHash(src),bytes:src.length}
  if(!validRef(src?.image))throw Error('附件引用无效')
  // Legacy files contain a JSON-quoted ASCII data URL. Read only the size.
  if(!Number.isSafeInteger(src.bytes)||src.bytes<0){
   try{src.bytes=Math.max(0,fs.statSync(mediaPath(id,src.image)).size-2)}catch{return {image:src.image,bytes:0}}
  }
  return src
 }
 function visible(id,values,lazy){
  return values.map(v=>{
   if(typeof v==='string')return require('./chat-files.cjs').display(v)
   const key=v.audio?'audio':'src'
   if(!lazy)return {[key]:loadImage(id,v[key])}
   const {image,bytes}=mediaInfo(id,v[key])
   return {[key]:'media:'+image,bytes}
  })
 }
 function* mediaSources(c){
  for(const [kind,values] of conversationItems(c))if(kind==='user'){
   for(const v of values)if(v?.audio||v?.src)yield v.audio||v.src
  }
  for(const m of c.queue){
   if(m.audio)yield m.audio
   yield* m.images
  }
 }
 function retrieve(c,ref){
  if(!validRef(ref))throw Error('附件引用无效')
  for(const src of mediaSources(c)){
   if((typeof src==='string'?mediaHash(src):src.image)===ref)return {url:loadImage(c.id,src)}
  }
  throw Error('附件不在当前对话中')
 }
 function* conversationItems(c){
  if(c.branch)yield* c.branch.items
  yield* c.items
 }
 // Map the mobile transcript to the same text-only digest used by Codex.
 function* mediaRecords(c){
  // Replay-only attachments do not count toward the provider's context limit.
  const carried=c.branchUsed?.slice()||[]
  const inherited=c.branch?.items.length||0
  let i=0
  for(const [kind,parts,phase] of conversationItems(c)){
   const old=i++<inherited
   if(kind==='agent')yield {type:'agentMessage',text:parts,phase}
   if(kind==='user')yield {type:'userMessage',content:parts.map(v=>{
    if(typeof v==='string')return {type:'text',text:v}
    const {image,bytes}=mediaInfo(c.id,v.audio||v.src)
    const index=old?carried.findIndex(ref=>ref.image===image):-1
    if(index>=0)carried.splice(index,1)
    return {type:v.audio?'audio':'image',bytes:old&&index<0?0:bytes}
   })}
  }
 }
 function pruneImages(c){
  const dir=root+'/images/'+c.id
  if(!fs.existsSync(dir))return
  const keep=new Set(Array.from(mediaSources(c),src=>src.image))
  for(const name of fs.readdirSync(dir)){
   if(/^[a-f0-9]{64}$/.test(name)&&!keep.has(name))fs.unlinkSync(dir+'/'+name)
  }
 }
 // Publish changes only after rename. Running jobs retain the same session,
 // turn and step objects. Track only new or legacy inline media, not the log.
 function save(c,patch,insert){
  const createdTime=c.created??c.time
  const draft={...c,...(createdTime!=null?{created:createdTime}:{}),...patch,version:randomUUID()},path=folder+'/'+c.id
  const converted=[],created=[]
  let inserting=false
  function convert(obj,key){
   const src=obj?.[key]
   if(typeof src!=='string')return
   converted.push([obj,key,src])
   obj[key]=storeImage(c.id,src,created)
  }
  try{
   for(const [type,values] of conversationItems(draft))if(type==='user'){
    for(const v of values)if(typeof v!=='string')convert(v,v?.audio?'audio':'src')
   }
   for(const m of draft.queue){
    for(let i=0;i<m.images.length;i++)convert(m.images,i)
    convert(m,'audio')
   }
   // Persist removal from the queue before touching stdin. A crash leaves
   // an explicit uncertainty marker until the next successful checkpoint.
   write(path,insert?{...draft,insertPending:true}:draft)
   if(insert){inserting=true;insert()}
  }catch(e){
   for(const [obj,key,src] of converted)obj[key]=src
   if(inserting)try{write(path,c)}catch{
    // Keep the files referenced by the pending checkpoint on disk.
    throw Error('插入失败且未能恢复本地记录，请检查存储并核对历史和队列')
   }
   for(const file of created)try{fs.unlinkSync(file)}catch{}
   // Completion and other live process events cannot be rolled back.
   if(!patch&&cache.get(c.id)===c){c.version=draft.version;remember(c)}
   throw e
  }
  Object.assign(c,draft)
  remember(c)
 }
 function get(id){
  if(!validId(id))throw Error('会话不存在')
  if(cache.has(id)){const c=cache.get(id);remember(c);return c}
  const c=read(folder+'/'+id,null)
  if(!c)throw Error('会话不存在')
  if(c.turn?.status==='inProgress'){
   if(c.branch&&!c.branchDelivered)c.branchUsed=[]
   c.turn.status='interrupted'
   c.turn.failureKind='restart'
   delete c.turn.awaitingOutput
   endRetry(c.turn)
   delete c.turn.compactingSince
   for(const item of c.items)if(item[0]==='step'&&item[3]==='inProgress')item[3]='failed'
   const warning=c.insertPending?'上次插入是否送达未知，请核对后再决定是否重发。':''
   delete c.insertPending
   c.items.push(['agent','服务重启，上次任务已中断。'+warning,'commentary'])
   save(c)
  }
  remember(c)
  return c
 }
 function all(){
  if(!fs.existsSync(folder))return []
  return fs.readdirSync(folder).filter(validId).map(id=>{
   if(!index.has(id))get(id)
   return index.get(id)
  }).sort((a,b)=>b.time-a.time)
 }
 function row(c){
  const job=active.get(c.id),waiting=job?.prompts.values().next().value
  return {backend:c.backend||'anthropic',tiered:!!c.tiered,id:c.id,title:c.title,cwd:c.cwd,projectId:c.projectId,stamp:c.time/1000,created:(c.created||c.time)/1000,model:c.model,effort:c.effort,
   shared:true,online:true,health:{type:job&&!job.settled?'active':'idle',activeFlags:waiting?[waiting.card.type==='question'?'waitingOnUserInput':'waitingOnApproval']:[]}}
 }
 async function directory(projectId){
  if(!projectId)fs.mkdirSync(scratch,{recursive:true,mode:0o700})
  const dir=projectId?(await projects()).find(p=>p.id===projectId)?.path:scratch
  if(!dir)throw Error('项目不存在')
  const cwd=fs.realpathSync(dir)
  if(!cwd.startsWith(home+'/')||cwd.slice(home.length+1).split('/').some(x=>x.startsWith('.'))||cwd.includes(':')||!fs.statSync(cwd).isDirectory())throw Error('请选择主目录内的非隐藏项目')
  return cwd
 }
 function event(c,job,e){
  c.version=randomUUID()
  if(e.type==='branch_media'&&job.selection){
   c.branchUsed=[...job.selection.images.slice(0,e.images),...job.selection.audios.slice(0,e.audios)]
   return
  }
  if(!e.parent_tool_use_id)retryState(c.turn,e,job)
  if(e.type==='compaction'){
   if(e.status==='inProgress')c.turn.compactingSince??=Date.now()
   else{
    const since=c.turn.compactingSince
    if(e.status==='completed')c.items.push(['compact','上下文已压缩',since==null?null:Date.now()-since])
    delete c.turn.compactingSince
   }
   return
  }
  if(e.type==='session'){
   c.session=e.id;c.resume=true
   // Keep the live session if a checkpoint fails. Finish retries the save.
   try{save(c)}catch{console.error('本轮会话标识保存失败')}
   return
  }
  if(adapter.event(c,job,e))return
  if(agents.claudeEvent(job,e))return
  if(e.type==='stream_event'&&e.event?.delta?.type==='text_delta'){
   if(adapter.segmented&&!e.event.delta.text)return
   if(!job.partial||(adapter.segmented&&job.partial!==c.items.at(-1))){
    job.partial=['agent',''];c.items.push(job.partial)
    if(adapter.segmented)(job.segments??=[]).push(job.partial)
   }
   job.partial[1]+=e.event.delta.text
  }
  if(e.type==='assistant'&&!e.error){
   for(const block of e.message?.content||[]){
    if(block.type==='text'){
     if(job.partial)job.partial[1]=block.text
     else c.items.push(['agent',block.text])
     job.partial=null
    }
    if(block.type==='tool_use'){
     const step=['step',block.name,JSON.stringify(block.input,null,2),'inProgress',null,block.input?.file_path?[block.input.file_path]:null]
     agents.attach(step,block)
     job.steps.set(block.id,step);c.items.push(step)
    }
   }
  }
  if(e.type==='user'&&Array.isArray(e.message?.content)){
   for(const block of e.message.content){
    const step=job.steps.get(block.tool_use_id)
    if(!step)continue
    step[3]=block.is_error?'failed':'completed'
    if(step[6]){
     const result=agents.resultText(block.content)
     if(result&&!step[6].status)step[6].result=result
     const agentId=e.tool_use_result?.agentId||result.match(/agentId:\s*([a-zA-Z0-9_-]+)/)?.[1]
     if(agentId)step[6].taskId=agentId
    }
    if(typeof block.content==='string')step[2]+='\n'+block.content.slice(0,12000)
   }
  }
  if(e.type==='result'){
   job.result=true
   job.ok=!e.is_error&&!e.subtype?.startsWith('error')
   if(job.ok){
    c.resume=true
    if(e.result&&(c.items.at(-1)?.[0]!=='agent'||c.items.at(-1)[1]!==e.result))c.items.push(['agent',e.result])
   }
  }
 }
 function route(c){
  return {backend:c.backend||'anthropic',url:c.url,model:c.model,tiered:!!c.tiered,effort:c.effort}
 }
 function begin(c,m,queued=false){
  const target=m.route||route(c),cfg=config(target.backend)
  adapter.check(target,cfg)
  if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
  const stateDir=root+'/state/'+c.id
  fs.mkdirSync(stateDir,{recursive:true,mode:0o700})
  const job={prompts:new Map(),steps:new Map(),temporary:[]}
  function cleanup(){
   for(const dir of job.temporary)try{fs.rmSync(dir,{recursive:true,force:true})}catch{}
  }
  const images=m.images.map(src=>loadImage(c.id,src))
  const audio=m.audio?loadImage(c.id,m.audio):undefined
  const patch={items:c.items.slice()}
  if(queued)patch.queue=c.queue.slice(1)
  if(!adapter.remoteSession&&!c.session)patch.session=randomUUID()
  if(!c.resume&&adapter.transcript?.(stateDir,c.session))patch.resume=true
  const resume=c.resume||patch.resume
  // A provider may allocate a session before actually processing the prompt.
  // Resolve skills only from the new request, never from quoted branch history.
  let previousChat=m.previousChat,branchMedia,prompt
  if(c.branch&&(!resume||!c.branchDelivered)){
   const branches=require('./branches.cjs')
   const used=images.reduce((n,url)=>n+url.length,audio?.length||0)
   const selected=job.selection=branches.selection(c.branch,{
    count:m.includeBranchMedia===false?0:maxCount-images.length-(audio?1:0),bytes:Math.max(0,continuation.threshold-used),audio:!!adapter.audio?.(target.model)
   })
   previousChat=branches.context(c.branch,selected)
   const load=ref=>loadImage(c.id,ref)
   if(adapter.branchMedia)branchMedia={
    images:selected.images.map(load),audios:selected.audios.map(load),
    // ACP reports actual prompt support only after opening a session.
    context:(i,a)=>i===selected.images.length&&a===selected.audios.length?previousChat:
     branches.context(c.branch,{images:selected.images.slice(0,i),audios:selected.audios.slice(0,a)})
   }
   else if(selected.images.length){
    images.unshift(...selected.images.map(load))
    previousChat+='\n前 '+selected.images.length+' 张图片来自历史分支，仅作背景。'
   }
  }
  try{prompt=skills.instructions(c.cwd,stateDir,m.text,!!adapter.remoteSession,m.selectedSkills,job.temporary)}catch(e){cleanup();throw e}
  if(job.selection)patch.branchUsed=adapter.branchMedia?[]:job.selection.images
  if(!adapter.branchMedia&&previousChat)prompt=previousChat+'\n\n本轮请求：\n'+prompt
  if(!resume&&c.turn)patch.items.push(['agent',c.branch?'上轮未生成可恢复的 CLI 记录，本轮仅保留原分支背景。':'上轮未生成可恢复的 CLI 记录，本轮没有此前上下文。','commentary'])
  patch.time=Date.now()
  patch.turn={turn_id:randomUUID(),status:'inProgress',started_at:patch.time/1000,awaitingOutput:true}
  if(!patch.items.length&&!c.renamed)patch.title=m.text.trim()?titles.display({title:m.text}):m.audio?'语音对话':'图片对话'
  patch.items.push(['user',parts(m)])
  try{save(c,patch)}catch(e){cleanup();throw e}
  active.set(c.id,job)
  publish(c,{type:'sync'})
  function settle(error){
   job.settled=true
   job.prompts.clear()
   if(!c.resume&&adapter.transcript?.(stateDir,c.session))c.resume=true
   if(c.branch&&c.resume&&(job.ok||!c.turn.awaitingOutput))c.branchDelivered=true
   if(job.selection&&!c.branchDelivered)c.branchUsed=[]
   c.turn.status=job.stopped?'interrupted':job.ok?'completed':'failed'
   delete c.turn.compactingSince
   c.turn.duration_ms=Date.now()-c.time
   delete c.turn.awaitingOutput
   if(job.stopped)c.turn.failureKind='manual'
   if(c.turn.status==='failed'){
    const reason=job.failure||adapter.failure(error)
    c.turn.failureKind=reason?.kind
    if(reason?.httpStatus)c.turn.failureHttpStatus=reason.httpStatus
    c.items.push(['agent',reason?.hint||adapter.failed,'commentary'])
   }
   const {retryKind,retryCount}=c.turn
   endRetry(c.turn)
   if(c.turn.status==='failed'&&retryCount)Object.assign(c.turn,{retryKind,retryCount})
   delete c.turn.resumedAt
   for(const step of job.steps.values())if(step[3]==='inProgress')step[3]=step[6]&&job.stopped?'interrupted':'failed'
   updateStream(c,job)
   publish(c,{type:'sync'})
  }
  function finish(error){
   cleanup()
   if(active.get(c.id)!==job)return
   if(!job.settled)settle(error)
   active.delete(c.id)
   try{
    save(c)
    if(c.queue.length&&(job.ok||job.retryQueued)&&!job.stopped)next(c)
   }catch{console.error('会话保存或启动队列失败')}
  }
  let launched
  try{launched=start({...m,previousChat,branchMedia,text:prompt,images,audio,cwd:c.cwd,stateDir,config:{...cfg,model:target.model,tiered:!!target.tiered},session:c.session,resume:c.resume,effort:target.effort,profile:c.profile,
   onEvent:e=>{
    if(job.stopped||job.settled)return
    const count=c.items.length
    event(c,job,e)
    updateStream(c,job)
    if(c.items.length!==count&&c.items.at(-1)!==job.partial)publish(c,{type:'sync'})
    // Publish the terminal state now. Keep exclusive ownership until the
    // previous CLI exits so a queued resume cannot race its transcript writes.
    if(adapter.finalOnResult&&job.result){
     settle()
     try{save(c)}catch{console.error('本轮结果保存失败，进程退出时重试')}
    }
   }
  })}catch(e){finish(e);return}
  Promise.resolve(launched).then(p=>{
   job.process=p
   if(job.stopped)p.stop()
   return p.done
  }).then(finish,finish)
 }
 function next(c){
  try{begin(c,c.queue[0],true)}catch(e){
   save(c,{items:[...c.items,['agent','队列启动失败，已暂停。请检查配置、附件、存储和工作目录。','commentary']]})
   throw e
  }
 }
 function insertMessage(c,job,m){
  const images=m.images.map(src=>loadImage(c.id,src))
  const prompt=skills.instructions(c.cwd,root+'/state/'+c.id,m.text,false,m.selectedSkills,job.temporary)
  save(c,{queue:c.queue.filter(item=>item!==m),items:[...c.items,['user',parts(m)]]},
   ()=>job.process.insert(prompt,images))
  publish(c,{type:'sync'})
  return {}
 }
 async function api(request){
  const {op,id,turnId,text,images,audio,continueFrom,qid,model,profile,confirmId,projectId='',branch,branchStage,includeBranchMedia,rev,lazyMedia,ref,file:target,action,refresh}=request
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  if(op==='rulesStatus'||op==='rulesTrust'){
   const current=id?get(id):null
   if(current?.archived)throw Error('请先恢复归档对话')
   return require('./agent-rules.cjs').manage(current?.cwd||home,{op,action,confirmId})
  }
  if(['ccConfig','ccSave','ccModels'].includes(op))return adapter.configure(request)
  if(op==='setChatDefault'){
   if(confirmId!==profile||!['yolo','native'].includes(profile))throw Error('请确认默认权限')
   adapter.setDefault(profile)
  }
  if(op==='setChatDefault'||op==='chatDefault')return {defaultMode:config().defaultMode}
  if(op==='new'||op==='branch'){
   const branches=op==='branch'?require('./branches.cjs'):null
   const snapshot=branches?.normalize(branch)
   adapter.executable?.()
   const cwd=await directory(projectId)
   const now=Date.now()
   const c={id:randomUUID(),projectId,cwd,...adapter.initial(),time:now,created:now,title:titles.draftName(),items:[],queue:[],profile:config().defaultMode==='yolo'?'yolo':'ask'}
   try{
    if(snapshot){
     c.branch=branches.materialize(snapshot,branchStage,url=>storeImage(c.id,url))
     c.title=snapshot.name
     c.renamed=true
    }
    save(c)
   }catch(e){
    if(snapshot){
     fs.rmSync(root+'/images/'+c.id,{recursive:true,force:true})
     throw Error('无法完整保存分支，请检查原附件和本机存储')
    }
    throw e
   }
   return {threadId:c.id}
  }
  if(op==='models')return adapter.models(id?get(id):null,refresh===true)
  if(op==='archives')return {threads:all().filter(c=>c.archived).map(row)}
  if(op==='sidebar'){
   const chats=all().filter(c=>!c.archived)
   const threads=chats.map(({id,title,time,created,cwd,projectId})=>({id,title,stamp:time/1000,created:(created||time)/1000,cwd,projectId}))
   const states=Object.fromEntries(chats.map(c=>{
    const flag=row(c).health.activeFlags[0]
    const retry=c.turn?.retrying&&(['dns','connection','network','stream','timeout','tls'].includes(c.turn.retryKind)?'reconnecting':'retrying')
    return [c.id,{state:flag?(flag==='waitingOnApproval'?'approval':'input'):c.turn?.compactingSince?'compacting':retry||({completed:'done',failed:'failed',inProgress:'running',interrupted:'stopped'}[c.turn?.status]||'idle'),queued:c.queued}]
   }))
   return {threads,states}
  }
  if(op==='read'){
   const {projects:groups,projectsStale}=await display(rev===''),chats=all().filter(c=>!c.archived),threads=chats.map(row)
   const selected=id?chats.find(c=>c.id===id):chats[0]
   const c=selected&&get(selected.id)
   if(!c&&id)throw Error('会话不存在或已归档')
   const selectedCfg=config(c?.backend)
   const version=createHash('sha256').update(JSON.stringify([lazyMedia===true,groups,projectsStale,threads,c?.version,selectedCfg.url,!!selectedCfg.key])).digest('hex')
   if(rev===version)return {same:true,threadId:c?.id||''}
   const items=c?Array.from(conversationItems(c),item=>item[0]==='user'?['user',visible(c.id,item[1],lazyMedia===true)]:item):[]
   const streamIds={}
   items.forEach(([role],i)=>{if(role==='agent')streamIds[i]=String(i)})
   return {mediaLimit:continuation.threshold,voiceLimit:continuation.threshold,threads,projects:groups,projectsStale,threadId:c?.id||'',rev:version,items,streamIds,branchCount:c?.branch?.items.length||0,turn:c?.turn,
    branchPending:!!(c?.branch&&!c.branchDelivered&&c.turn?.status!=='inProgress'),branchMediaBytes:c?.branchUsed?.reduce((sum,ref)=>sum+ref.bytes,0)||0,branchAudioSupported:!!(c&&adapter.audio?.(c.model)),
    agents:c?agents.claudeAgents(c.items):[],agentReadOnly:c?.profile===':read-only',
    backend:selectedCfg.backend,configured:!adapter.requiresKey||!!selectedCfg.key,endpointChanged:!!c&&c.url!==selectedCfg.url,
    prompts:[...(active.get(c?.id)?.prompts.values()||[])].map(x=>x.card),queuePaused:!!c?.queue.length&&!active.has(c.id),queue:c?.queue.map(m=>[m.id,visible(c.id,parts(m),lazyMedia===true)])||[]}
  }
  const c=get(id),job=active.get(id)
  if(op==='delete'){
   if(confirmId!==id||job||c.queue.length)throw Error('请确认目标并先结束任务、清空队列')
   fs.rmSync(root+'/state/'+id,{recursive:true,force:true})
   fs.rmSync(root+'/images/'+id,{recursive:true,force:true})
   fs.unlinkSync(folder+'/'+id);cache.delete(id);index.delete(id);return {}
  }
  if(op==='unarchive'){save(c,{archived:false});return {}}
  if(c.archived)throw Error('请先恢复对话')
  if(op==='sendFiles'||op==='steerFiles'){
   const store=require('./chat-files.cjs').prepare(request)
   const batch=store(root+'/state',adapter.uploadPath)
   try{
    return await api({...request,op:op==='sendFiles'?'send':'steer',text:batch.text,documents:undefined})
   }catch(e){batch.discard();throw e}
  }
  if(op==='media')return retrieve(c,ref)
  if(op==='voiceCheck'){
   if(!adapter.audio?.(c.model))throw Error('当前模型未确认支持原音')
   adapter.executable()
   return {model:c.model,codec:voice.codec}
  }
  if(op==='skills'){
   return skills.list(null,c.cwd,adapter.remoteSession?null:root+'/state/'+id,skillEngine)
  }
  let patch
  if(op==='archive'||op==='projectMove'){
   const cwd=op==='projectMove'?await directory(projectId):null
   if(active.has(id)||c.queue.length||cache.get(id)!==c||c.archived)throw Error('请先结束任务、清空队列并检查对话')
   patch=cwd?{cwd,projectId}:{archived:true}
  }else if(op==='rename'){
   if(typeof text!=='string'||!text.trim()||text.length>120)throw Error('名称应为 1 到 120 个字符')
   patch={title:text.trim(),renamed:true}
  }else if(op==='permissionRead'||op==='permissionSet'){
   if(op==='permissionSet'){
    if(confirmId!==id||!allowedProfiles.includes(profile))throw Error('请确认权限')
    save(c,{profile})
   }
   return {profile:c.profile,allowed:allowedProfiles,cwd:c.cwd,reviewer:'user',approval:c.profile==='yolo'?'never':'on-request'}
  }else if(op==='settings'){
   patch=adapter.settings(c,request,route)
  }else if(op==='filePreview'||op==='fileList'||op==='fileManage'){
   if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
   if(op==='fileManage')return require('./preview/manage.cjs').manage(c.cwd,c.projectId,target)
   return require('./preview/index.cjs').preview(c.cwd,target?.replace(/^\/work\//,'./'),op==='fileList',c.projectId)
  }else if(op==='send'||op==='steer'){
   let m
   if(audio!==undefined){
    if(op!=='send'||!adapter.audio?.(c.model)||model!==c.model||text||images?.length||!voice.validWav(audio))throw Error('原音格式或当前模型无效，未发送')
    const sourceTurn=c.turn?.turn_id,cwd=c.cwd
    const encoded=await voice.compress(audio)
    if(cache.get(id)!==c||c.archived||c.cwd!==cwd||c.model!==model||active.get(id)!==job||c.turn?.turn_id!==sourceTurn)
     throw Error('压缩期间对话状态或模型已变化，语音未发送')
    m={audio:encoded,text:'',images:[]}
   }else m=message(text,images)
   if(includeBranchMedia===false)m.includeBranchMedia=false
   if(!adapter.steer&&op==='steer')throw Error(adapter.name+' 不支持轮内插入，请使用排队')
   if(skills.mentions(m.text).length){
    const cwd=c.cwd
    m.selectedSkills=await skills.resolve(null,cwd,adapter.remoteSession?null:root+'/state/'+id,skillEngine,m.text)
    if(cache.get(id)!==c||c.archived||c.cwd!==cwd||active.get(id)!==job)throw Error('对话状态已变化，请重新发送')
   }
   if(continueFrom!==undefined){
    if(op!=='send'||!continueFrom||(job&&!job.settled)||c.queue.length||c.turn?.turn_id!==continueFrom||c.turn.status==='inProgress')
     throw Error('原对话已变化或有排队消息，未自动续聊')
    const {name,value}=continuation.prepare(mediaRecords(c),c.title)
    const nextChat={id:randomUUID(),cwd:c.cwd,projectId:c.projectId,profile:c.profile,...route(c),
     title:name,renamed:true,items:[],queue:[]}
    begin(nextChat,{...m,previousChat:value})
    return {ok:true,continuedThreadId:nextChat.id}
   }
   if(op==='steer'){
    if(!job?.process||job.stopped||job.result||c.turn.turn_id!==turnId)throw Error('该轮尚未启动或已结束')
    return insertMessage(c,job,m)
   }else if(job){
    if(job.settled&&!job.ok&&!job.retryQueued&&c.queue.length)throw Error('队列已暂停，请先继续或清空队列')
    if(c.queue.length>=20)throw Error('队列已满')
    patch={queue:[...c.queue,{...m,id:randomUUID(),route:route(c)}]}
   }else{
    if(c.queue.length)throw Error('队列已暂停，请先继续或清空队列')
    begin(c,m);return {}
   }
  }else if(op==='queueSteer'){
   const i=c.queue.findIndex(m=>m.id===qid)
   if(i<0||!job?.process||job.stopped||job.result||c.turn?.turn_id!==turnId)throw Error('当前任务或排队消息已变化，请刷新后重试')
   const m=c.queue[i]
   if(adapter.steer)return insertMessage(c,job,m)
   patch={queue:[m,...c.queue.filter(item=>item!==m)]}
  }else if(op==='queueResume'||op==='queueClear'){
   if(job||!c.queue.length||c.queue[0].id!==qid)throw Error('队列已变化，请刷新后重试')
   if(op==='queueResume'){next(c);return {}}
   patch={queue:[]}
  }else if(op==='interrupt'){
   if(!job||job.result||c.turn.turn_id!==turnId)throw Error('本轮已结束')
   job.stopped=true;job.process?.stop()
  }else if(op==='cancel'){
   const i=c.queue.findIndex(m=>m.id===qid)
   if(i<0)throw Error('排队消息已取出')
   patch={queue:c.queue.filter((_,index)=>index!==i)}
  }else if(op==='reply'){
   if(!adapter.reply)throw Error('请求已失效')
   adapter.reply(job,request)
  }else if(op==='resume')return {threadId:id}
  else throw Error(adapter.name+' 不支持此操作')
  save(c,patch)
  if(op==='send'&&job?.settled&&!job.ok)job.retryQueued=true
  if(op==='send'&&patch?.queue)return {queueId:patch.queue.at(-1).id}
  if(op==='cancel'||op==='queueClear')pruneImages(c)
  return {}
 }
 api.activeCount=()=>active.size
 api.subscribe=(id,send)=>{
  const c=get(id)
  if(c.archived)throw Error('会话已归档')
  const live=active.get(id)?.live
  send({type:'sync'})
  if(live)send(frame(c,live))
  const targets=listeners.get(id)||new Set()
  listeners.set(id,targets)
  targets.add(send)
  return ()=>{
   targets.delete(send)
   if(!targets.size&&listeners.get(id)===targets)listeners.delete(id)
  }
 }
 api.hasProject=id=>all().some(c=>c.projectId===id)
 return api
}
module.exports={create,read,write,failure,efforts,validId,agyIssue}
