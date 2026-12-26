const agents=require('./agents.cjs')
const fs=require('node:fs')
const {randomUUID,createHash}=require('node:crypto')
const {launch}=require('./claude-run.cjs')
const home=fs.realpathSync(process.env.HOME)
const {base}=require('./claude-run.cjs')
const titles=require('./titles.cjs')
const voice=require('./voice.cjs'),continuation=require('./voice-continuation.cjs')
const openai=require('./claude-openai.cjs')
const {preset,deepseek:official}=require('./claude-tiers.cjs')
function endpoint(value){
 let url
 try{url=new URL(value)}catch{}
 if(typeof value!=='string'||!url||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||value.length>512)
  throw Error('请填写 HTTPS API 基础地址，不能含账号、密钥或查询参数')
 return url.href.replace(/\/+$/,'').replace(/\/v1(?:\/messages)?$/,'')
}
function write(file,obj){
 const tmp=file+'.'+randomUUID()
 fs.writeFileSync(tmp,JSON.stringify(obj),{mode:0o600,flag:'wx'})
 fs.renameSync(tmp,file)
}
function read(file,fallback){
 return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):fallback
}
const profiles=[':read-only','ask',':workspace','yolo']
const efforts=['low','medium','high','xhigh','max']
const modelOK=s=>typeof s==='string'&&/^\w[\w./:\[\]-]{0,127}$/.test(s)
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s)
function message(text,images=[]){
 if(typeof text!=='string'||text.length>100000||!Array.isArray(images)||images.length>5||
  images.some(s=>typeof s!=='string'||!/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(s))||
  (!text.trim()&&!images.length))throw Error('消息或图片无效')
 return {text,images}
}
// Never persist raw provider diagnostics or process stderr.
function failure(detail){
 const text=String(detail)
 for(const [pattern,hint] of [
  [/401|403|authentication|invalid.api.key|unauthorized/i,'认证失败，请检查密钥及访问权限'],
  [/402|balance|credit/i,'余额或额度不足，请检查账户'],
  [/429|rate.limit/i,'请求受到限流，请稍后重试'],
  [/^400$/,'模型服务拒绝了请求，请检查接口协议、模型、工具与图片支持'],
  [/404|model.not.found|unknown model/i,'请检查接口地址和模型名称'],
  [/timeout|timed out|ETIMEDOUT/i,'连接超时，请稍后重试'],
  [/ENOTFOUND|ECONN|network|connection error|fetch failed/i,'无法连接模型服务，请检查网络和地址'],
  [/no conversation found|cannot resume/i,'无法恢复 CLI 历史，请检查本机会话文件'],
  [/ENOENT|command not found/i,'无法启动，请检查 Claude Code 和 PRoot 安装']
 ])if(pattern.test(text))return hint+'。'
}
function transcript(dir,session){
 if(!validId(session))return false
 try{return fs.statSync(dir+'/projects/-work/'+session+'.jsonl').size>0}catch{return false}
}
const parts=m=>m.audio?[{audio:m.audio}]:[m.text,...m.images.map(src=>({src}))]
function create({driver,root=base+'/mobile',start=launch,projects=()=>require('./projects.cjs').list(),scratch=home+'/Claude'}={}){
 const skillEngine=driver?'Antigravity':'Claude'
 const skills=require('./skills.cjs')
 const allowedProfiles=driver?['ask','yolo']:profiles
 const discover=require('./claude-models.cjs').discovery()
 const folder=root+'/sessions',file=root+'/.config'
 const active=new Map(),cache=new Map(),index=new Map()
 function remember(c){
  cache.delete(c.id);cache.set(c.id,c)
  for(const id of cache.keys()){
   if(cache.size<=active.size+4)break
   if(!active.has(id))cache.delete(id)
  }
  const {items,queue,...meta}=c
  index.set(c.id,{...meta,queued:queue.length})
 }
 // Images and recordings share this store. Plain text can never name a local file.
 const mediaHash=url=>createHash('sha256').update(url).digest('hex')
 const validRef=ref=>typeof ref==='string'&&/^[a-f0-9]{64}$/.test(ref)
 function storeImage(id,src){
  if(typeof src!=='string')return src
  const dir=root+'/images/'+id
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const image=mediaHash(src)
  if(!fs.existsSync(dir+'/'+image))write(dir+'/'+image,src)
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
   if(typeof v==='string')return v
   const key=v.audio?'audio':'src'
   if(!lazy)return {[key]:loadImage(id,v[key])}
   const {image,bytes}=mediaInfo(id,v[key])
   return {[key]:'media:'+image,bytes}
  })
 }
 function* mediaSources(c){
  for(const [kind,values] of c.items)if(kind==='user'){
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
 // Map the mobile transcript to the same text-only digest used by Codex.
 function* mediaRecords(c){
  for(const [kind,parts,phase] of c.items){
   if(kind==='agent')yield {type:'agentMessage',text:parts,phase}
   if(kind==='user')yield {type:'userMessage',content:parts.map(v=>
    typeof v==='string'?{type:'text',text:v}:{type:v.audio?'audio':'image',bytes:mediaInfo(c.id,v.audio||v.src).bytes})}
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
 function config(backend='anthropic'){
  if(driver)return {defaultMode:read(file,{}).defaultMode||'native',backend:'antigravity',model:'default'}
  if(backend==='openai')return {...read(file+'.openai',{url:'https://api.openai.com/v1',model:'gpt-5.4-mini',key:''}),backend}
  if(backend!=='anthropic')throw Error('不支持的 API 类型')
  const initial={url:official,model:'deepseek-flash[1m]',key:''}
  if(root===base+'/mobile'&&fs.existsSync(base+'/key'))initial.key=fs.readFileSync(base+'/key','utf8').trim()
  return {defaultMode:'yolo',...read(file,initial),backend}
 }
 function save(c){
  for(const [type,values] of c.items)if(type==='user'){
   for(const v of values){
    if(v?.src)v.src=storeImage(c.id,v.src)
    if(v?.audio)v.audio=storeImage(c.id,v.audio)
   }
  }
  for(const m of c.queue){
   m.images=m.images.map(src=>storeImage(c.id,src))
   if(m.audio)m.audio=storeImage(c.id,m.audio)
  }
  c.version=randomUUID()
  write(folder+'/'+c.id,c)
  remember(c)
 }
 function get(id){
  if(!validId(id))throw Error('会话不存在')
  if(cache.has(id)){const c=cache.get(id);remember(c);return c}
  const c=read(folder+'/'+id,null)
  if(!c)throw Error('会话不存在')
  if(c.turn?.status==='inProgress'){
   c.turn.status='interrupted'
   for(const item of c.items)if(item[0]==='step'&&item[3]==='inProgress')item[3]='failed'
   c.items.push(['agent','服务重启，上次任务已中断。','commentary'])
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
  const waiting=active.get(c.id)?.prompts.values().next().value
  return {backend:c.backend||'anthropic',tiered:!!c.tiered,id:c.id,title:c.title,cwd:c.cwd,projectId:c.projectId,stamp:c.time/1000,model:c.model,effort:c.effort,
   shared:true,online:true,health:{type:active.has(c.id)?'active':'idle',activeFlags:waiting?[waiting.card.type==='question'?'waitingOnUserInput':'waitingOnApproval']:[]}}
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
  if(driver&&e.type==='session'){
   c.session=e.id;c.resume=true;save(c);return
  }
  if(driver&&e.type==='result'){
   if(e.hint)job.hint=e.hint
   if(job.partial&&e.result){job.partial[1]=e.result;e.result=''}
  }
  if(e.type==='diagnostic'||e.error||e.is_error){
   job.hint ||= failure(e.detail||JSON.stringify([e.error,e.errors,e.result,e.message?.content]))
  }
  if(e.type==='control_request'){
   const r=e.request,token=randomUUID()
   if(r?.subtype!=='can_use_tool')return
   const question=r.tool_name==='AskUserQuestion'
   const card={token,type:question?'question':r.tool_name==='Bash'?'command':'files',
    reason:r.tool_name,details:question?undefined:r.input,actions:question?['answer','cancel']:['accept','decline','cancel']}
   if(question)card.questions=(r.input.questions||[]).map((x,i)=>({...x,id:String(i),required:true}))
   job.prompts.set(token,{card,request:e})
  }
  if(e.type==='control_cancel_request'){
   for(const [k,v] of job.prompts)if(v.request.request_id===e.request_id)job.prompts.delete(k)
  }
  if(agents.claudeEvent(job,e))return
  if(e.type==='stream_event'&&e.event?.delta?.type==='text_delta'){
   if(!job.partial){job.partial=['agent',''];c.items.push(job.partial)}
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
    if(e.result&&c.items.at(-1)?.[1]!==e.result)c.items.push(['agent',e.result])
   }
  }
 }
 function route(c){
  return {backend:c.backend||'anthropic',url:c.url,model:c.model,tiered:!!c.tiered,effort:c.effort}
 }
 function begin(c,m){
  const target=m.route||route(c),cfg=config(target.backend)
  if(start===launch&&(!fs.existsSync(base+'/package/claude')||(!target.tiered&&target.backend==='anthropic'&&!fs.existsSync(base+'/start.cjs'))))throw Error('请先安装 Claude Code 及本机网关')
  if(driver)driver.executable()
  if(!driver&&!cfg.key)throw Error('请在模型菜单中填写 Claude API Key')
  if(cfg.url!==target.url)throw Error('API 地址已变更，请新建对话或恢复原地址')
  if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
  const stateDir=root+'/state/'+c.id
  fs.mkdirSync(stateDir,{recursive:true,mode:0o700})
  const job={prompts:new Map(),steps:new Map(),temporary:[]}
  function cleanup(){
   for(const dir of job.temporary)try{fs.rmSync(dir,{recursive:true,force:true})}catch{}
  }
  let prompt
  try{prompt=skills.instructions(c.cwd,stateDir,m.text,!!driver,m.selectedSkills,job.temporary)}catch(e){cleanup();throw e}
  // Resolve skills only from the new prompt, never from quoted history.
  if(!driver&&m.previousChat)prompt=m.previousChat+'\n\n本轮请求：\n'+prompt
  const images=m.images.map(src=>loadImage(c.id,src))
  const audio=m.audio?loadImage(c.id,m.audio):undefined
  if(!driver)c.session ||= randomUUID()
  if(!c.resume&&transcript(stateDir,c.session))c.resume=true
  if(!c.resume&&c.turn)c.items.push(['agent','上轮未生成可恢复的 CLI 记录，本轮没有此前上下文。','commentary'])
  c.time=Date.now()
  c.turn={turn_id:randomUUID(),status:'inProgress',started_at:c.time/1000}
  if(!c.items.length&&!c.renamed)c.title=m.text.trim()?titles.display({title:m.text}):m.audio?'语音对话':'图片对话'
  c.items.push(['user',parts(m)])
  save(c);active.set(c.id,job)
  function finish(error){
   cleanup()
   if(active.get(c.id)!==job)return
   if(!c.resume&&transcript(stateDir,c.session))c.resume=true
   c.turn.status=job.stopped?'interrupted':job.ok?'completed':'failed'
   c.turn.duration_ms=Date.now()-c.time
   if(c.turn.status==='failed')c.items.push(['agent',job.hint||(driver?'Antigravity 启动失败，请检查 agy 安装及登录。':failure(error))||'请求失败，未收到有效结果，请检查接口配置和本机 Claude Code。','commentary'])
   for(const step of job.steps.values())if(step[3]==='inProgress')step[3]=step[6]&&job.stopped?'interrupted':'failed'
   active.delete(c.id)
   try{
    save(c)
    if(c.queue.length&&job.ok&&!job.stopped)next(c)
   }catch{console.error('Claude 保存或启动队列失败')}
  }
  let launched
  try{launched=start({...m,text:prompt,images,audio,cwd:c.cwd,stateDir,config:{...cfg,model:target.model,tiered:!!target.tiered},session:c.session,resume:c.resume,effort:target.effort,profile:c.profile,
   onEvent:e=>{if(!job.stopped)event(c,job,e)}
  })}catch(e){finish(e);return}
  Promise.resolve(launched).then(p=>{
   job.process=p
   if(job.stopped)p.stop()
   return p.done
  }).then(finish,finish)
 }
 function next(c){
  const m=c.queue.shift()
  try{begin(c,m)}catch(e){
   c.queue.unshift(m)
   c.items.push(['agent','队列启动失败，已暂停。请检查配置、图片和工作目录。','commentary'])
   save(c);throw e
  }
 }
 async function api({op,id,turnId,text,images,audio,continueFrom,qid,model,effort,profile,confirmId,projectId='',rev,lazyMedia,ref,file:target,token,action,answers,url,key,backend,refresh,tiered=false}){
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  if(driver&&['ccConfig','ccSave','ccModels'].includes(op))throw Error('请在 Termux 中使用 agy 登录')
  const cfg=config(op==='ccConfig'||op==='ccSave'?backend:undefined)
  if(op==='ccSave'){
   url=cfg.backend==='openai'?openai.endpoint(url):endpoint(url)
   if(!modelOK(model))throw Error('模型名称无效')
   if(key===''&&url===cfg.url)key=cfg.key
   if(typeof key!=='string'||!/^[!-~]{6,1024}$/.test(key))throw Error('请填写 API Key，更换地址需重新填写')
   Object.assign(cfg,{url,model,key})
   write(cfg.backend==='openai'?file+'.openai':file,cfg)
  }
  if(op==='ccModels')return discover(config('openai'),refresh===true)
  if(op==='ccSave'||op==='ccConfig')return {backend:cfg.backend,url:cfg.url,model:cfg.model,configured:!!cfg.key}
  if(op==='setChatDefault'){
   if(confirmId!==profile||!['yolo','native'].includes(profile))throw Error('请确认默认权限')
   cfg.defaultMode=profile;write(file,driver?{defaultMode:profile}:cfg)
  }
  if(op==='setChatDefault'||op==='chatDefault')return {defaultMode:cfg.defaultMode}
  if(op==='new'){
   if(driver)driver.executable()
   const cwd=await directory(projectId)
   const c={id:randomUUID(),projectId,cwd,backend:cfg.backend,url:cfg.url,model:cfg.model,effort:driver?'default':'medium',time:Date.now(),title:titles.draftName(),items:[],queue:[],profile:cfg.defaultMode==='yolo'?'yolo':'ask'}
   save(c);return {threadId:c.id}
  }
  if(op==='models'){
   const current=id?get(id):null
   if(driver)return driver.models(current?.model)
   const levels=efforts.map(reasoningEffort=>({reasoningEffort,description:'实际推理强度取决于模型和接口支持'}))
   const models=[]
   const oa=config('openai')
   const {names:available,warning}=await discover(oa,refresh===true)
   for(const source of [cfg,oa]){
    const {backend,url,key}=source
    const group=backend==='openai'?'OpenAI':url===official?'DeepSeek':'Anthropic 兼容'
    const p=preset(source)
    if(p)models.push({model:p.main,tiered:true,backend,group,configured:!!key,host:new URL(url).host,label:p.label,default:'medium',levels,
     detail:(backend==='openai'?'Opus：':'主模型 / Opus：')+p.opus+'；Sonnet：'+p.sonnet+'；Haiku：'+p.haiku+'；子代理：'+p.agent+'（只读模式不开启）。'})
    const choices=backend==='openai'?available:url===official?['deepseek-flash[1m]','deepseek-v4-pro']:[]
    const names=new Set(backend==='openai'?[...choices,source.model]:[source.model,...choices])
    if(current&&(current.backend||'anthropic')===backend)names.add(current.model)
    for(const model of names)models.push({model,backend,group,configured:!!key,host:new URL(url).host,label:model,default:'medium',levels})
   }
   return {models,warning}
  }
  if(op==='archives')return {threads:all().filter(c=>c.archived).map(row)}
  if(op==='sidebar'){
   const chats=all().filter(c=>!c.archived)
   const threads=chats.map(({id,title,time,cwd,projectId})=>({id,title,stamp:time/1000,cwd,projectId}))
   const states=Object.fromEntries(chats.map(c=>{
    const flag=row(c).health.activeFlags[0]
    return [c.id,{state:flag?(flag==='waitingOnApproval'?'approval':'input'):({completed:'done',failed:'failed',inProgress:'running',interrupted:'stopped'}[c.turn?.status]||'idle'),queued:c.queued}]
   }))
   return {threads,states}
  }
  if(op==='read'){
   const groups=await projects(),chats=all().filter(c=>!c.archived),threads=chats.map(row)
   const selected=id?chats.find(c=>c.id===id):chats[0]
   const c=selected&&get(selected.id)
   if(!c&&id)throw Error('会话不存在或已归档')
   const selectedCfg=config(c?.backend)
   const version=createHash('sha256').update(JSON.stringify([lazyMedia===true,groups,threads,c?.version,selectedCfg.url,!!selectedCfg.key])).digest('hex')
   if(rev===version)return {same:true,threadId:c?.id||''}
   return {mediaLimit:continuation.threshold,voiceLimit:continuation.threshold,threads,projects:groups,threadId:c?.id||'',rev:version,items:c?.items.map(item=>item[0]==='user'?['user',visible(c.id,item[1],lazyMedia===true)]:item)||[],turn:c?.turn,
    agents:c?agents.claudeAgents(c.items):[],agentReadOnly:c?.profile===':read-only',
    backend:selectedCfg.backend,configured:!!driver||!!selectedCfg.key,endpointChanged:!!c&&c.url!==selectedCfg.url,
    prompts:[...(active.get(c?.id)?.prompts.values()||[])].map(x=>x.card),queuePaused:!!c?.queue.length&&!active.has(c.id),queue:c?.queue.map(m=>[m.id,visible(c.id,parts(m),lazyMedia===true)])||[]}
  }
  const c=get(id),job=active.get(id)
  if(op==='delete'){
   if(confirmId!==id||job||c.queue.length)throw Error('请确认目标并先结束任务、清空队列')
   fs.rmSync(root+'/state/'+id,{recursive:true,force:true})
   fs.rmSync(root+'/images/'+id,{recursive:true,force:true})
   fs.unlinkSync(folder+'/'+id);cache.delete(id);index.delete(id);return {}
  }
  if(op==='unarchive'){c.archived=false;save(c);return {}}
  if(c.archived)throw Error('请先恢复对话')
  if(op==='media')return retrieve(c,ref)
  if(op==='voiceCheck'){
   if(!driver?.audio(c.model))throw Error('当前模型未确认支持原音')
   driver.executable()
   return {model:c.model,codec:voice.codec}
  }
  if(op==='skills'){
   return skills.list(null,c.cwd,driver?null:root+'/state/'+id,skillEngine)
  }
  if(op==='archive'||op==='projectMove'){
   const cwd=op==='projectMove'?await directory(projectId):null
   if(active.has(id)||c.queue.length||cache.get(id)!==c||c.archived)throw Error('请先结束任务、清空队列并检查对话')
   if(cwd)Object.assign(c,{cwd,projectId})
   else c.archived=true
  }else if(op==='rename'){
   if(typeof text!=='string'||!text.trim()||text.length>120)throw Error('名称应为 1 到 120 个字符')
   c.title=text.trim();c.renamed=true
  }else if(op==='permissionRead'||op==='permissionSet'){
   if(op==='permissionSet'){
    if(confirmId!==id||!allowedProfiles.includes(profile))throw Error('请确认权限')
    c.profile=profile;save(c)
   }
   return {profile:c.profile,allowed:allowedProfiles,cwd:c.cwd,reviewer:'user',approval:c.profile==='yolo'?'never':'on-request'}
  }else if(driver&&op==='settings'){
   if(!require('./antigravity.cjs').modelOK(model)||!['default',...efforts].includes(effort)||tiered||backend&&backend!=='antigravity')throw Error('Antigravity 模型或强度无效')
   Object.assign(c,{model,effort})
  }else if(op==='settings'){
   if(!modelOK(model)||!efforts.includes(effort))throw Error('模型或推理强度无效')
   const source=config(backend??c.backend)
   if(!source.key)throw Error('请先在 API 设置中填写该接口的密钥')
   if(typeof tiered!=='boolean'||(tiered&&preset({...source,tiered,model})?.main!==model))throw Error('分级预设与接口或模型不匹配，请刷新模型')
   for(const m of c.queue)m.route ||= route(c)
   if(source.backend!==(c.backend||'anthropic')){
    c.backend=source.backend
    c.url=source.url
   }
   Object.assign(c,{model,effort,tiered})
  }else if(op==='filePreview'||op==='fileList'){
   if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
   return require('./preview/index.cjs').preview(c.cwd,target?.replace(/^\/work\//,''),op==='fileList')
  }else if(op==='send'||op==='steer'){
   let m
   if(audio!==undefined){
    if(op!=='send'||!driver?.audio(c.model)||model!==c.model||text||images?.length||!voice.validWav(audio))throw Error('原音格式或当前模型无效，未发送')
    const sourceTurn=c.turn?.turn_id,cwd=c.cwd
    const encoded=await voice.compress(audio)
    if(cache.get(id)!==c||c.archived||c.cwd!==cwd||c.model!==model||active.get(id)!==job||c.turn?.turn_id!==sourceTurn)
     throw Error('压缩期间对话状态或模型已变化，语音未发送')
    m={audio:encoded,text:'',images:[]}
   }else m=message(text,images)
   if(driver&&op==='steer')throw Error('Antigravity 不支持轮内插入，请使用排队')
   if(skills.mentions(m.text).length){
    const cwd=c.cwd
    m.selectedSkills=await skills.resolve(null,cwd,driver?null:root+'/state/'+id,skillEngine,m.text)
    if(cache.get(id)!==c||c.archived||c.cwd!==cwd||active.get(id)!==job)throw Error('对话状态已变化，请重新发送')
   }
   if(continueFrom!==undefined){
    if(op!=='send'||!continueFrom||job||c.queue.length||c.turn?.turn_id!==continueFrom||c.turn.status==='inProgress')
     throw Error('原对话已变化或有排队消息，未自动续聊')
    const {name,value}=continuation.prepare(mediaRecords(c),c.title)
    const nextChat={id:randomUUID(),cwd:c.cwd,projectId:c.projectId,profile:c.profile,...route(c),
     title:name,renamed:true,items:[],queue:[]}
    begin(nextChat,{...m,previousChat:value})
    return {ok:true,continuedThreadId:nextChat.id}
   }
   if(op==='steer'){
    if(!job?.process||job.stopped||job.result||c.turn.turn_id!==turnId)throw Error('该轮尚未启动或已结束')
    job.process.insert(skills.instructions(c.cwd,root+'/state/'+id,m.text,false,m.selectedSkills,job.temporary),m.images)
    c.items.push(['user',parts(m)])
   }else if(job){
    if(c.queue.length>=20)throw Error('队列已满')
    c.queue.push({...m,id:randomUUID(),route:route(c)})
   }else{
    if(c.queue.length)throw Error('队列已暂停，请先继续或清空队列')
    begin(c,m);return {}
   }
  }else if(op==='queueSteer'){
   const i=c.queue.findIndex(m=>m.id===qid)
   if(i<0||!job?.process||job.stopped||job.result||c.turn?.turn_id!==turnId)throw Error('当前任务或排队消息已变化，请刷新后重试')
   const m=c.queue[i]
   if(driver){
    c.queue.splice(i,1)
    c.queue.unshift(m)
   }else{
    const images=m.images.map(src=>loadImage(id,src))
    const prompt=skills.instructions(c.cwd,root+'/state/'+id,m.text,false,m.selectedSkills,job.temporary)
    job.process.insert(prompt,images)
    c.queue.splice(i,1)
    c.items.push(['user',parts(m)])
   }
  }else if(op==='queueResume'||op==='queueClear'){
   if(job||!c.queue.length||c.queue[0].id!==qid)throw Error('队列已变化，请刷新后重试')
   if(op==='queueResume'){next(c);return {}}
   c.queue=[]
  }else if(op==='interrupt'){
   if(!job||job.result||c.turn.turn_id!==turnId)throw Error('本轮已结束')
   job.stopped=true;job.process?.stop()
  }else if(op==='cancel'){
   const i=c.queue.findIndex(m=>m.id===qid)
   if(i<0)throw Error('排队消息已取出')
   c.queue.splice(i,1)
  }else if(op==='reply'){
   const pending=job?.prompts.get(token)
   if(!pending||job.stopped||!pending.card.actions.includes(action))throw Error('请求已失效')
   const {card,request}=pending
   let updatedInput=request.request.input
   if(action==='answer'){
    const choices=Object.fromEntries(card.questions.map(q=>{
     if(typeof answers?.[q.id]!=='string'||answers[q.id].length>32000||!answers[q.id].trim())throw Error('请回答所有问题')
     return [q.question,answers[q.id]]
    }))
    updatedInput={...updatedInput,answers:choices}
   }
   const response=['accept','answer'].includes(action)?{behavior:'allow',updatedInput}:{behavior:'deny',message:'用户拒绝',interrupt:action==='cancel'}
   job.process.write({type:'control_response',response:{subtype:'success',request_id:request.request_id,response}})
   job.prompts.delete(token)
  }else if(op==='resume')return {threadId:id}
  else throw Error((driver?'Antigravity':'Claude Code')+' 不支持此操作')
  save(c)
  if(op==='cancel'||op==='queueClear')pruneImages(c)
  return {}
 }
 api.activeCount=()=>active.size
 api.hasProject=id=>all().some(c=>c.projectId===id)
 return api
}
module.exports={create,launch,endpoint}
