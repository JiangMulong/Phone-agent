// ACP is used for images and raw audio. Keep the CLI conversation ID across transports.
const {fork}=require('node:child_process')
const {createInterface}=require('node:readline')
const voice=require('./voice.cjs')
const supports=model=>model==='default'||/^gemini-/i.test(model)
function launch({command,cwd,session,resume,config,effort,profile,audio,images=[],text,onEvent,rules}){
 const media=audio?'原音':'图片'
 if(!audio&&!images.length)throw Error('附件为空')
 if(audio&&(!voice.valid(audio)||!supports(config.model)))throw Error('原音或模型无效')
 const child=fork(require.resolve('./claude-supervisor.cjs'),[],{cwd,detached:true,silent:true,execArgv:[]})
 const args=['acp']
 if(profile==='yolo')args.push('--dangerously-skip-permissions')
 const lines=createInterface({input:child.stdout})
 let seq=0,pending,finished=false,sid,streaming=false,received=false
 const seen=new Set()
 let timeout
 function watch(ms){
  clearTimeout(timeout)
  timeout=setTimeout(()=>finish('Antigravity '+media+'请求长时间没有响应，请先检查对话。'),ms)
 }
 watch(30000)
 function stop(){
  clearTimeout(timeout)
  if(child.connected)child.send({stop:true},()=>{})
 }
 function finish(hint){
  if(finished)return
  finished=true
  clearTimeout(timeout)
  onEvent({type:'result',is_error:!!hint,hint})
  if(!child.stdin.destroyed)child.stdin.end()
  if(hint)stop()
  else setTimeout(()=>{if(child.connected)stop()},1500).unref()
 }
 const failed=()=>{
  const reason={'session/load':'恢复原对话失败','session/set_config_option':'模型或推理强度设置失败','session/prompt':media+'请求未正常完成'}[pending?.method]
  finish('Antigravity '+(reason||media+'请求失败')+'，请检查登录状态和模型设置。')
 }
 const done=new Promise(resolve=>{
  child.once('error',failed)
  child.once('close',code=>{if(!finished)failed();resolve(code)})
 })
 child.stderr.resume()
 child.stdin.on('error',failed)
 function write(value,written){child.stdin.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n',written)}
 function call(method,params,next){
  pending={id:++seq,method,next}
  write({id:seq,method,params},method==='session/prompt'?rules?.written:undefined)
 }
 function prompt(){
  if(!resume)onEvent({type:'session',id:sid})
  streaming=true
  watch(180000)
  const prompt=audio?[
   {type:'text',text:'请先用文字复述这条语音的内容，再回答或执行。听不清的关键信息请先确认，不要猜测。'},
   {type:'audio',mimeType:audio.slice(5,audio.indexOf(';')),data:audio.slice(audio.indexOf(',')+1)}
  ]:[
   {type:'text',text:text?.trim()?text:'请描述所附图片。'},
   ...images.map(src=>({type:'image',mimeType:src.slice(5,src.indexOf(';')),data:src.slice(src.indexOf(',')+1)}))
  ]
  if(rules)prompt[0].text=rules.prompt(prompt[0].text)
  call('session/prompt',{sessionId:sid,prompt},result=>result.stopReason==='end_turn'&&received?finish():failed())
 }
 function configure(result){
  if(resume&&result.sessionId&&result.sessionId!==session)return failed()
  sid=resume?session:result.sessionId
  if(typeof sid!=='string'||!/^[\w-]{1,128}$/.test(sid))return failed()
  const current=(r,id)=>r.configOptions?.find(o=>o.id===id)?.currentValue
  const model=current(result,'model')||result.models?.currentModelId
  if(audio&&config.model==='default'&&model&&!supports(model))return finish('当前默认模型未确认支持原音，请选择 Gemini 或转文字发送。')
  // agy models lists combined IDs. ACP can return the base ID and level separately.
  const pair=config.model.match(/^(.+)-(low|medium|high|xhigh|max)$/)
  function setEffort(r){
   const level=effort!=='default'?effort:pair&&current(r,'model')===pair[1]?pair[2]:'default'
   if(level==='default'||current(r,'thought_level')===level)return prompt()
   call('session/set_config_option',{sessionId:sid,configId:'thought_level',value:level},updated=>{
    if(current(updated,'thought_level')!==level)return finish('Antigravity 无法应用所选推理强度，'+media+'未发送。')
    prompt()
   })
  }
  if(config.model==='default'||config.model===model||pair&&pair[1]===model)return setEffort(result)
  call('session/set_config_option',{sessionId:sid,configId:'model',value:config.model},updated=>{
   const actual=current(updated,'model')
   if(actual!==config.model&&!(pair&&actual===pair[1]))return finish('Antigravity 无法应用所选模型，'+media+'未发送。')
   setEffort(updated)
  })
 }
 function update({sessionId,update:u}){
  if(!streaming||sessionId!==sid||!u)return
  watch(180000)
  if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text'&&u.content.text){
   received=true
   onEvent({type:'stream_event',event:{delta:{type:'text_delta',text:u.content.text}}})
  }
  if(['tool_call','tool_call_update'].includes(u.sessionUpdate)&&u.toolCallId){
   const id=u.toolCallId
   if(!seen.has(id)){
    seen.add(id)
    onEvent({type:'assistant',message:{content:[{type:'tool_use',id,name:u.kind||'工具',input:{}}]}})
   }
   if(['completed','failed'].includes(u.status))onEvent({type:'user',message:{content:[{type:'tool_result',tool_use_id:id,is_error:u.status==='failed',content:''}]}})
  }
 }
 lines.on('line',line=>{
  if(finished)return
  let m
  try{m=JSON.parse(line)}catch{return}
  if(m?.method==='session/update')return update(m.params||{})
  if(m?.method&&m.id!=null){
   // Preserve non-interactive policy. Never approve a tool from the bridge.
   if(m.method==='session/request_permission')write({id:m.id,result:{outcome:{outcome:'cancelled'}}})
   else write({id:m.id,error:{code:-32601,message:'Unsupported'}})
   return
  }
  if(!pending||m?.id!==pending.id)return
  const next=pending.next
  if(m.error||!m.result)return failed()
  pending=null
  try{next(m.result)}catch{failed()}
 })
 child.send({command,args},err=>{if(err)failed()})
 call('initialize',{protocolVersion:1,clientCapabilities:{}},r=>{
  const caps=r.agentCapabilities
  if(!audio&&!caps?.promptCapabilities?.image)return finish('当前 agy 不支持图片，请更新后重试。')
  if(audio&&!caps?.promptCapabilities?.audio)return finish('当前 agy 不支持原音，请更新或使用转文字发送。')
  if(resume&&!caps.loadSession)return finish('当前 agy 无法恢复原对话，附件未发送。')
  call(resume?'session/load':'session/new',{cwd,mcpServers:[],...(resume?{sessionId:session}:{})},configure)
 })
 return {done,stop}
}
module.exports={launch,supports}
