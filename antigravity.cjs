// Google Antigravity CLI headless adapter. Never send credentials or CLI stderr to the browser.
const fs=require('node:fs'),path=require('node:path')
const {fork,execFile}=require('node:child_process')
const {createInterface}=require('node:readline')
const home=fs.realpathSync(process.env.HOME)
const bundled=path.join(__dirname,'install/agy-1.6.4/agy')
function binary(){
 for(const file of [bundled,home+'/.local/bin/agy',...process.env.PATH.split(':').filter(path.isAbsolute).map(dir=>path.join(dir,'agy'))]){
  try{fs.accessSync(file,fs.constants.X_OK);if(fs.statSync(file).isFile())return file}catch{}
 }
 throw Error('未安装 Antigravity CLI，请在 Termux 安装 agy 并登录')
}
const modelOK=name=>typeof name==='string'&&/^[A-Za-z0-9][\w.\/:+-]{0,127}$/.test(name)
async function models(command,current){
 const names=new Set(['default'])
 if(current)names.add(current)
 let warning=''
 try{
  const out=await require('node:util').promisify(execFile)(command,['models'],{cwd:home,timeout:10000,maxBuffer:256000,env:{...process.env,NO_COLOR:'1'}})
  for(const line of out.stdout.split('\n')){
   const id=line.match(/(?:^|\s|\()((?:gemini|claude|gpt|g3|agy)-[a-z0-9.\-:]+)(?=\s|\)|$)/i)?.[1]
   if(modelOK(id))names.add(id)
  }
  if(names.size===1)warning='未识别到模型 ID，可沿用 CLI 默认或手填 agy models 中的 ID。'
 }catch{warning='无法读取 agy models，请在 Termux 检查登录和网络。'}
 const levels=['default','low','medium','high','xhigh','max'].map(reasoningEffort=>({reasoningEffort,description:'支持的强度取决于模型。default 沿用 CLI 设置。'}))
 return {warning,models:[...names].map(model=>({model,label:model==='default'?'Antigravity · CLI 默认':model,levels,default:'default'}))}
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
 const steps=new Set()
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
  if(s.step_type==='agent_response'&&typeof s.text_delta==='string')onEvent({type:'stream_event',event:{delta:{type:'text_delta',text:s.text_delta}}})
  if(s.step_type==='tool'||s.subagent_info){
   const key=String(s.step_index)
   if(!steps.has(key)){
    steps.add(key)
    const name=s.subagent_info?'Agent':String(s.tool_name||'工具')
    onEvent({type:'assistant',message:{content:[{type:'tool_use',name,id:key,input:s.subagent_info?{description:s.subagent_info.name||'Antigravity'}:{}}]}})
   }
   if(['DONE','ERROR','FAILED'].includes(s.state))onEvent({type:'user',message:{content:[{type:'tool_result',tool_use_id:key,is_error:s.state!=='DONE',content:''}]}})
  }
 })
 const done=new Promise(resolve=>{
  child.on('error',()=>resolve(1))
  child.on('close',code=>{
   const ok=code===0&&result?.status==='SUCCESS'&&!!conversation
   onEvent({type:'result',is_error:!ok,result:ok&&typeof result.response==='string'?result.response:'',hint:ok?'':hint([result?.error,result?.status,diagnostic].join(' '))})
   resolve(code)
  })
 })
 child.send({command,args},err=>{if(err)stop()})
 child.stdin.end(JSON.stringify({event:'user',message:{content:rules?rules.prompt(text):text}})+'\n',rules?.written)
 return {stop,done}
}
function create({root=home+'/.local/share/antigravity-mobile',scratch=home+'/Antigravity',projects,command}={}){
 const executable=()=>command||binary()
 const driver={executable,audio:require('./agy-media.cjs').supports,models:current=>models(executable(),current)}
 function start(opts){
  const background=opts.previousChat
  const rules=background?{prompt:text=>background+'\n\n当前用户消息：\n'+text}:undefined
  const run=opts.audio||opts.images?.length?require('./agy-media.cjs').launch:launch
  return run({...opts,command:executable(),rules})
 }
 return require('./claude.cjs').create({root,scratch,projects,driver,start})
}
module.exports={create,launch,modelOK}
