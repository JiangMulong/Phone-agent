// Google Antigravity CLI headless adapter. Never send credentials or CLI stderr to the browser.
const fs=require('node:fs'),path=require('node:path')
const {fork,execFile}=require('node:child_process')
const {createInterface}=require('node:readline')
const home=fs.realpathSync(process.env.HOME)
const {create:session,read,write,failure,efforts,agyIssue}=require('./cli-session.cjs')
const bundled=path.join(__dirname,'install/agy-1.6.4/agy')
function binary(){
 for(const file of [bundled,home+'/.local/bin/agy',...process.env.PATH.split(':').filter(path.isAbsolute).map(dir=>path.join(dir,'agy'))]){
  try{fs.accessSync(file,fs.constants.X_OK);if(fs.statSync(file).isFile())return file}catch{}
 }
 throw Error('未安装 Antigravity CLI，请在 Termux 安装 agy 并登录')
}
const modelOK=name=>typeof name==='string'&&/^[A-Za-z0-9][\w.\/:+-]{0,127}$/.test(name)
function modelDiscovery(executable){
 let cached=[],expires=0,pending
 async function discover(){
  try{
   const out=await require('node:util').promisify(execFile)(executable(),['models'],{cwd:home,timeout:10000,maxBuffer:256000,env:{...process.env,NO_COLOR:'1'}})
   const names=new Set()
   for(const line of out.stdout.split('\n')){
    const id=line.match(/(?:^|\s|\()((?:gemini|claude|gpt|g3|agy)-[a-z0-9.\-:]+)(?=\s|\)|$)/i)?.[1]
    if(modelOK(id))names.add(id)
   }
   if(!names.size)throw Error()
   cached=[...names];expires=Date.now()+300000
   return ''
  }catch{
   expires=Date.now()+15000
   return cached.length?'模型刷新失败，保留上次列表。':'暂时无法读取 agy models，请检查登录和网络或手填模型 ID。'
  }
 }
 let warning=''
 return async(current,refresh)=>{
  if(refresh||pending||Date.now()>=expires){
   pending??=discover().finally(()=>{pending=null})
   warning=await pending
  }
  const names=new Set(['default',...cached])
  if(current)names.add(current)
  const levels=['default','low','medium','high','xhigh','max'].map(reasoningEffort=>({reasoningEffort,description:'支持的强度取决于模型。默认沿用 CLI 设置。'}))
  return {warning,models:[...names].map(model=>({model,label:model==='default'?'CLI 默认':model,levels,default:'default'}))}
 }
}
function hint(text){
 if(/auth|login|sign in|log in|credential|oauth/i.test(text))return '请在 Termux 启动 agy，完成 Google 登录后重试。'
 if(/model|effort/i.test(text))return '请检查 Antigravity 模型和推理强度。'
 if(/permission|approval|denied|WAITING/i.test(text))return 'Antigravity 无法在非交互模式获得审批，请检查 CLI 权限。'
 if(/quota|credit|limit/i.test(text))return '请检查 Antigravity 账户额度。'
 return 'Antigravity 未成功完成，请在 Termux 检查 agy 版本、登录和网络。'
}
function launch({command=binary(),cwd,session,resume,config,effort,profile,text,onEvent,rules}){
 const args=['--input-format','stream-json','--output-format','stream-json','--mode','default']
 if(resume)args.push('--conversation',session)
 if(config.model!=='default')args.push('--model',config.model)
 if(effort!=='default')args.push('--effort',effort)
 if(profile==='yolo')args.push('--dangerously-skip-permissions')
 const child=fork(require.resolve('./claude-supervisor.cjs'),[],{cwd,detached:true,silent:true,execArgv:[]})
 let result,diagnostic='',conversation=resume?session:null
 const steps=new Set(),checkpoints=new Map()
 child.stderr.on('data',buf=>{diagnostic=(diagnostic+buf.toString()).slice(-4096)})
 child.stdin.on('error',()=>{})
 function stop(){if(child.connected)child.send({stop:true},()=>{})}
 const lines=createInterface({input:child.stdout})
 lines.on('line',line=>{
  let e
  try{e=JSON.parse(line)}catch{return}
  if(!e||result)return
  const id=e.conversation_id||e.result?.conversation_id||e.step_update?.conversation_id
  if(id){
   if(typeof id!=='string'||!/^[\w-]{1,128}$/.test(id)||(conversation&&conversation!==id)){result={status:'INVALID'};stop();return}
   if(!conversation){conversation=id;onEvent({type:'session',id})}
  }
  if(e.event==='result'){result=e.result;return}
  const s=e.step_update
  if(e.event!=='step_update'||!s)return
  // agy stream-json exposes context compaction as a checkpoint step.
  if(s.step_type==='checkpoint'){
   const status=s.state==='ACTIVE'?'inProgress':s.state==='DONE'?'completed':
    s.state==='ERROR'||s.state==='FAILED'?'failed':null
   const key=String(s.step_index??0),previous=checkpoints.get(key)
   if(!status||previous===status||previous&&previous!=='inProgress')return
   checkpoints.set(key,status)
   onEvent({type:'compaction',status})
   return
  }
  if(s.step_type==='agent_response'&&typeof s.text_delta==='string')onEvent({type:'stream_event',event:{delta:{type:'text_delta',text:s.text_delta}}})
  if(s.step_type==='tool'||s.subagent_info){
   const key=String(s.step_index)
   if(!s.subagent_info){
    const {name,...fields}=s.tool_info||{}
    for(const field of ['command','parameters','input','output','result','error','error_message','stdout','stderr','exit_code']){
     if(s[field]!==undefined)fields[field in fields?'step.'+field:field]=s[field]
    }
    onEvent({type:'tool_detail',id:key,name:s.tool_name||name,fields,
     status:s.state==='DONE'?'completed':['ERROR','FAILED'].includes(s.state)?'failed':undefined})
    return
   }
   if(!steps.has(key)){
    steps.add(key)
    onEvent({type:'assistant',message:{content:[{type:'tool_use',name:'Agent',id:key,input:{description:s.subagent_info.name||'Antigravity'}}]}})
   }
   if(['DONE','ERROR','FAILED'].includes(s.state))onEvent({type:'user',message:{content:[{type:'tool_result',tool_use_id:key,is_error:s.state!=='DONE',content:''}]}})
  }
 })
 const done=new Promise(resolve=>{
  child.on('error',()=>resolve(1))
  child.on('close',code=>{
   const ok=code===0&&result?.status==='SUCCESS'&&!!conversation
   const detail=JSON.stringify([result?.error,result?.status])
   const reason=!ok&&(failure(detail,true)||failure(diagnostic,true))
   onEvent({type:'result',is_error:!ok,result:ok&&typeof result.response==='string'?result.response:'',
    issue:ok?undefined:agyIssue(result?.error,reason?.kind),failureKind:reason?.kind,hint:ok?'':reason?.hint||hint(detail+' '+diagnostic)})
   resolve(code)
  })
 })
 child.send({command,args},err=>{if(err)stop()})
 child.stdin.end(JSON.stringify({event:'user',message:{content:rules?rules.prompt(text):text}})+'\n',rules?.written)
 return {stop,done}
}
const toolLabels=new Map(Object.entries({
 title:'标题',locations:'位置',command:'命令',parameters:'参数',rawInput:'参数',input:'输入',
 output:'输出',rawOutput:'输出',result:'结果',content:'内容',error:'错误',error_message:'错误信息',
 stdout:'标准输出',stderr:'标准错误',exit_code:'退出码'
}))
function event(c,job,e){
  if(e.type==='tool_detail'){
   let step=job.steps.get(e.id)
   if(!step){
    step=['step','工具','','inProgress']
    job.steps.set(e.id,step);c.items.push(step)
   }
   if(typeof e.name==='string'&&e.name.trim())step[1]=e.name
   // Updates can repeat earlier fields or supply additional output for the same call.
   job.toolFields??=new Map()
   if(!job.toolFields.has(e.id))job.toolFields.set(e.id,new Map())
   const previous=job.toolFields.get(e.id)
   for(const [field,value] of Object.entries(e.fields)){
    if(value==null||value==='')continue
    const text=typeof value==='string'?value:JSON.stringify(value,null,2)
    if(previous.get(field)===text)continue
    previous.set(field,text)
    step[2]+=(step[2]?'\n\n':'')+(toolLabels.get(field)||field)+'\n'+text
   }
   if(e.status)step[3]=e.status
   return true
  }
  if(e.type==='result'){
   if(e.is_error&&e.issue)c.turn.modelIssue=e.issue
   if(e.hint)job.failure={hint:e.hint,kind:e.failureKind}
   // A text result can repeat the entire turn or only its last segment.
   // Keep completed segments in place, even when a tool was the last event.
   if(job.partial&&e.result){
    const tail=job.partial===c.items.at(-1)
    let rest=e.result
    for(const segment of job.segments){
     if(tail&&segment===job.partial)break
     const prefix=segment[1].trim()
     if(!prefix)continue
     if(!rest.trimStart().startsWith(prefix)){rest=e.result;break}
     rest=rest.trimStart().slice(prefix.length).replace(/^([ \t]*\r?\n)+/,'')
    }
    if(tail&&rest.trim())job.partial[1]=rest
    e.result=tail||!rest.trim()?'':rest
   }
  }
}
function settings(c,{model,effort,tiered=false,backend}){
 if(!modelOK(model)||!['default',...efforts].includes(effort)||tiered||backend&&backend!=='antigravity')throw Error('Antigravity 模型或强度无效')
 return {model,effort}
}
function create({start:customStart,audio=require('./agy-media.cjs').supports,root=home+'/.local/share/antigravity-mobile',scratch=home+'/Antigravity',projects,command,prepare=command?null:require('./agent-rules.cjs').prepare}={}){
 const executable=()=>command||binary()
 const discover=modelDiscovery(executable),file=root+'/.config'
 function start(opts){
  const snapshot=prepare?.(opts.cwd,'antigravity')
  // Apply only to the outbound message, never the mobile transcript or queue.
  const rules=(snapshot||opts.previousChat)&&{
   prompt(text,previous=opts.previousChat){
    const background=[snapshot?.text,previous].filter(Boolean).join('\n\n')
    return background?background+'\n\n当前用户消息：\n'+text:text
   },
   written(err){
    if(err||!snapshot)return
    try{snapshot.record()}catch{console.error('Antigravity 规则状态记录失败')}
   }
  }
  const hasMedia=opts.audio||opts.images?.length||opts.branchMedia?.images.length||opts.branchMedia?.audios.length
  const run=hasMedia?require('./agy-media.cjs').launch:launch
  return run({...opts,command:executable(),rules})
 }
 return session({root,scratch,projects,start:customStart||start},{
  configure(){throw Error('请在 Termux 中使用 agy 登录')},
  name:'Antigravity',skillEngine:'Antigravity',profiles:['ask','yolo'],steer:false,
  remoteSession:true,segmented:true,branchMedia:true,audio,settings,event,
  config:()=>({defaultMode:read(file,{}).defaultMode||'native',backend:'antigravity',model:'default'}),
  setDefault:defaultMode=>write(file,{defaultMode}),
  initial:()=>({backend:'antigravity',model:'default',tiered:false,effort:'default'}),
  models:(current,refresh)=>discover(current?.model,refresh),
  executable,check:executable,failure:error=>failure(error,true),failed:'Antigravity 未正常结束，请检查 agy 安装及登录。'
 })
}
module.exports={create,launch,modelOK}
