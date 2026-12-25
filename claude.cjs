const fs=require('node:fs')
const {randomUUID,createHash}=require('node:crypto')
const {launch}=require('./claude-run.cjs')
const home=fs.realpathSync(process.env.HOME)
const {base}=require('./claude-run.cjs')
const titles=require('./titles.cjs')
const official='https://api.deepseek.com/anthropic'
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
const parts=m=>[m.text,...m.images.map(src=>({src}))]
function create({root=base+'/mobile',start=launch,projects=()=>require('./projects.cjs').list(),scratch=home+'/Claude'}={}){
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
 // Only image fields are encoded. Plain text can never name a local file.
 function storeImage(id,src){
  if(typeof src!=='string')return src
  const dir=root+'/images/'+id
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const image=createHash('sha256').update(src).digest('hex')
  if(!fs.existsSync(dir+'/'+image))write(dir+'/'+image,src)
  return {image}
 }
 function loadImage(id,src){
  if(typeof src==='string')return src
  if(!/^[a-f0-9]{64}$/.test(src?.image))throw Error('图片引用无效')
  return JSON.parse(fs.readFileSync(root+'/images/'+id+'/'+src.image,'utf8'))
 }
 function visible(id,values){
  return values.map(v=>typeof v==='string'?v:{src:loadImage(id,v.src)})
 }
 function pruneImages(c){
  const dir=root+'/images/'+c.id
  if(!fs.existsSync(dir))return
  const keep=new Set(c.queue.flatMap(m=>m.images.map(src=>src.image)))
  for(const [type,values] of c.items)if(type==='user'){
   for(const v of values)if(v?.src)keep.add(v.src.image)
  }
  for(const name of fs.readdirSync(dir)){
   if(/^[a-f0-9]{64}$/.test(name)&&!keep.has(name))fs.unlinkSync(dir+'/'+name)
  }
 }
 function config(){
  const initial={url:official,model:'deepseek-flash[1m]',key:''}
  if(root===base+'/mobile'&&fs.existsSync(base+'/key'))initial.key=fs.readFileSync(base+'/key','utf8').trim()
  return {defaultMode:'yolo',...read(file,initial)}
 }
 function save(c){
  for(const [type,values] of c.items)if(type==='user'){
   for(const v of values)if(v?.src)v.src=storeImage(c.id,v.src)
  }
  for(const m of c.queue)m.images=m.images.map(src=>storeImage(c.id,src))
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
  return {id:c.id,title:c.title,cwd:c.cwd,projectId:c.projectId,stamp:c.time/1000,model:c.model,effort:c.effort,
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
     job.steps.set(block.id,step);c.items.push(step)
    }
   }
  }
  if(e.type==='user'&&Array.isArray(e.message?.content)){
   for(const block of e.message.content){
    const step=job.steps.get(block.tool_use_id)
    if(!step)continue
    step[3]=block.is_error?'failed':'completed'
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
 function begin(c,m,cfg){
  if(!fs.existsSync(base+'/package/claude')||!fs.existsSync(base+'/start.cjs'))throw Error('请先安装 Claude Code 及本机网关')
  if(!cfg.key)throw Error('请在模型菜单中填写 Claude API Key')
  if(cfg.url!==c.url)throw Error('API 地址已变更，请新建对话或恢复原地址')
  if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
  const stateDir=root+'/state/'+c.id
  fs.mkdirSync(stateDir,{recursive:true,mode:0o700})
  const job={prompts:new Map(),steps:new Map()}
  const images=m.images.map(src=>loadImage(c.id,src))
  c.session ||= randomUUID()
  if(!c.resume&&transcript(stateDir,c.session))c.resume=true
  if(!c.resume&&c.turn)c.items.push(['agent','上轮未生成可恢复的 CLI 记录，本轮没有此前上下文。','commentary'])
  c.time=Date.now()
  c.turn={turn_id:randomUUID(),status:'inProgress',started_at:c.time/1000}
  if(!c.items.length&&!c.renamed)c.title=m.text.trim()?titles.display({title:m.text}):'图片对话'
  c.items.push(['user',parts(m)])
  save(c);active.set(c.id,job)
  function finish(error){
   if(active.get(c.id)!==job)return
   if(!c.resume&&transcript(stateDir,c.session))c.resume=true
   c.turn.status=job.stopped?'interrupted':job.ok?'completed':'failed'
   c.turn.duration_ms=Date.now()-c.time
   if(c.turn.status==='failed')c.items.push(['agent',job.hint||failure(error)||'请求失败，未收到有效结果，请检查接口配置和本机 Claude Code。','commentary'])
   for(const step of job.steps.values())if(step[3]==='inProgress')step[3]='failed'
   active.delete(c.id)
   try{
    save(c)
    if(c.queue.length&&job.ok&&!job.stopped)next(c)
   }catch{console.error('Claude 保存或启动队列失败')}
  }
  let launched
  try{launched=start({...m,images,cwd:c.cwd,stateDir,config:{...cfg,model:c.model},session:c.session,resume:c.resume,effort:c.effort,profile:c.profile,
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
  try{begin(c,m,config())}catch(e){
   c.queue.unshift(m)
   c.items.push(['agent','队列启动失败，已暂停。请检查配置、图片和工作目录。','commentary'])
   save(c);throw e
  }
 }
 async function api({op,id,turnId,text,images,qid,model,effort,profile,confirmId,projectId='',rev,file:target,token,action,answers,url,key}){
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const cfg=config()
  if(op==='ccSave'){
   url=endpoint(url)
   if(!modelOK(model))throw Error('模型名称无效')
   if(key===''&&url===cfg.url)key=cfg.key
   if(typeof key!=='string'||!/^[!-~]{6,1024}$/.test(key))throw Error('请填写 API Key，更换地址需重新填写')
   Object.assign(cfg,{url,model,key})
   write(file,cfg)
  }
  if(op==='ccSave'||op==='ccConfig')return {url:cfg.url,model:cfg.model,configured:!!cfg.key}
  if(op==='setChatDefault'){
   if(confirmId!==profile||!['yolo','native'].includes(profile))throw Error('请确认默认权限')
   cfg.defaultMode=profile;write(file,cfg)
  }
  if(op==='setChatDefault'||op==='chatDefault')return {defaultMode:cfg.defaultMode}
  if(op==='new'){
   const cwd=await directory(projectId)
   const c={id:randomUUID(),projectId,cwd,url:cfg.url,model:cfg.model,effort:'medium',time:Date.now(),title:titles.draftName(),items:[],queue:[],profile:cfg.defaultMode==='yolo'?'yolo':'ask'}
   save(c);return {threadId:c.id}
  }
  if(op==='models')return {models:[...new Set([cfg.model,...(cfg.url===official?['deepseek-flash[1m]','deepseek-v4-pro']:[]),...(id?[get(id).model]:[])])].map(model=>({model,label:model,default:'medium',levels:efforts.map(reasoningEffort=>({reasoningEffort,description:'实际推理强度取决于模型和接口支持'}))}))}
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
   const version=createHash('sha256').update(JSON.stringify([groups,threads,c?.version,cfg.url,!!cfg.key])).digest('hex')
   if(rev===version)return {same:true,threadId:c?.id||''}
   return {threads,projects:groups,threadId:c?.id||'',rev:version,items:c?.items.map(item=>item[0]==='user'?['user',visible(c.id,item[1])]:item)||[],turn:c?.turn,
    configured:!!cfg.key,endpointChanged:!!c&&c.url!==cfg.url,
    prompts:[...(active.get(c?.id)?.prompts.values()||[])].map(x=>x.card),queuePaused:!!c?.queue.length&&!active.has(c.id),queue:c?.queue.map(m=>[m.id,visible(c.id,parts(m))])||[]}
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
    if(confirmId!==id||!profiles.includes(profile))throw Error('请确认权限')
    c.profile=profile;save(c)
   }
   return {profile:c.profile,allowed:profiles,cwd:c.cwd,reviewer:'user',approval:c.profile==='yolo'?'never':'on-request'}
  }else if(op==='settings'){
   if(!modelOK(model)||!efforts.includes(effort))throw Error('模型或推理强度无效')
   Object.assign(c,{model,effort})
  }else if(op==='filePreview'||op==='fileList'){
   if(fs.realpathSync(c.cwd)!==c.cwd)throw Error('工作目录已变化')
   return require('./preview/index.cjs').preview(c.cwd,target?.replace(/^\/work\//,''),op==='fileList')
  }else if(op==='send'||op==='steer'){
   const m=message(text,images)
   if(op==='steer'){
    if(!job?.process||job.stopped||job.result||c.turn.turn_id!==turnId)throw Error('该轮尚未启动或已结束')
    job.process.insert(m.text,m.images)
    c.items.push(['user',parts(m)])
   }else if(job){
    if(c.queue.length>=20)throw Error('队列已满')
    c.queue.push({...m,id:randomUUID()})
   }else{
    if(c.queue.length)throw Error('队列已暂停，请先继续或清空队列')
    begin(c,m,cfg);return {}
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
  else throw Error('Claude Code 不支持此操作')
  save(c)
  if(op==='cancel'||op==='queueClear')pruneImages(c)
  return {}
 }
 api.hasProject=id=>all().some(c=>c.projectId===id)
 return api
}
module.exports={create,launch,endpoint}
