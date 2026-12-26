// Claude Code speaks Anthropic Messages locally. Only the adapter sees the upstream key.
const {upstream,diagnostic,providerCode,isLimit}=require('./claude-diagnostic.cjs')
const http=require('node:http')
const {randomUUID}=require('node:crypto')

function endpoint(value){
 let url
 try{url=new URL(value)}catch{}
 if(typeof value!=='string'||value.length>512||!url||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)
  throw Error('请输入 HTTPS 基础地址，不含账号、密钥或查询参数')
 const path=url.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
 if(path.endsWith('/responses'))throw Error('此处需要 Chat Completions 接口')
 return url.origin+(path||'/v1')
}
function blocks(content){
 return typeof content==='string'?[{type:'text',text:content}]:content||[]
}
function text(content){
 return blocks(content).filter(b=>b.type==='text').map(b=>b.text).join('\n')
}
function image(b){
 const s=b.source
 if(s.type!=='base64'||!/^image\/(png|jpeg|webp|gif)$/.test(s.media_type))throw Error('unsupported image')
 return {type:'image_url',image_url:{url:'data:'+s.media_type+';base64,'+s.data}}
}
function convert(body,model,effort){
 const messages=[]
 if(body.system)messages.push({role:'system',content:text(body.system)})
 for(const message of body.messages){
  const content=blocks(message.content)
  if(message.role==='assistant'){
   const calls=content.filter(b=>b.type==='tool_use').map(b=>({
    id:b.id,type:'function',function:{name:b.name,arguments:JSON.stringify(b.input||{})}
   }))
   const entry={role:'assistant',content:text(content)||null}
   if(calls.length)entry.tool_calls=calls
   const prev=messages.at(-1)
   if(prev?.role==='assistant'&&prev.tool_calls&&calls.length&&!entry.content)prev.tool_calls.push(...calls)
   else if(entry.content||calls.length)messages.push(entry)
   continue
  }
  const user=[]
  for(const b of content){
   if(b.type==='tool_result'){
    messages.push({role:'tool',tool_call_id:b.tool_use_id,content:(b.is_error?'Error: ':'')+text(b.content)})
    for(const part of blocks(b.content))if(part.type==='image')user.push(image(part))
   }else if(b.type==='text')user.push({type:'text',text:b.text})
   else if(b.type==='image')user.push(image(b))
   else if(b.type==='document')throw Error('unsupported document')
  }
  if(user.length)messages.push({role:'user',content:user.every(b=>b.type==='text')?text(user):user})
 }
 const out={model,messages,stream:!!body.stream}
 if(body.max_tokens)out.max_completion_tokens=Math.min(body.max_tokens,/^gpt-4o/.test(model)?16384:32768)
 if(out.stream)out.stream_options={include_usage:true}
 if(effort&&/^(gpt-5(?!.*(?:chat|pro))|o[134])/.test(model))out.reasoning_effort=['max','xhigh'].includes(effort)?'high':effort
 const tools=(body.tools||[]).filter(t=>t.input_schema).map(t=>({
  type:'function',function:{name:t.name,description:t.description||'',parameters:t.input_schema}
 }))
 if(tools.length){
  out.tools=tools
  const choice=body.tool_choice
  if(choice?.type==='tool')out.tool_choice={type:'function',function:{name:choice.name}}
  if(choice?.type==='any')out.tool_choice='required'
  if(choice?.type==='none')out.tool_choice='none'
  if(choice?.disable_parallel_tool_use)out.parallel_tool_calls=false
 }
 return out
}
// Official reasoning models use Responses. Compatible third-party hosts keep Chat Completions.
function useResponses(config){
 return config.url==='https://api.openai.com/v1'&&/^(?:gpt-(?:[5-9]|[1-9]\d+)(?:[.-]|$)|o[134])/.test(config.model)
}
function responsesRequest(body,effort){
 const input=[]
 for(const m of body.messages){
  if(m.role==='tool'){
   input.push({type:'function_call_output',call_id:m.tool_call_id,output:m.content})
   continue
  }
  if(m.content){
   const content=Array.isArray(m.content)?m.content.map(b=>b.type==='image_url'?
    {type:'input_image',image_url:b.image_url.url}:{type:'input_text',text:b.text}):m.content
   input.push({role:m.role,content})
  }
  for(const call of m.tool_calls||[])input.push({type:'function_call',call_id:call.id,...call.function})
 }
 const out={model:body.model,input,stream:body.stream,store:false}
 if(body.max_completion_tokens)out.max_output_tokens=body.max_completion_tokens
 if(body.tools)out.tools=body.tools.map(t=>({type:'function',...t.function,strict:false}))
 if(body.tool_choice)out.tool_choice=typeof body.tool_choice==='string'?body.tool_choice:{type:'function',name:body.tool_choice.function.name}
 if(body.parallel_tool_calls===false)out.parallel_tool_calls=false
 if(effort&&!body.model.includes('pro'))out.reasoning={effort:/^gpt-6/.test(body.model)?effort:body.reasoning_effort||effort}
 return out
}
function usage(u){
 return {input_tokens:u?.prompt_tokens||0,output_tokens:u?.completion_tokens||0}
}
function reason(value,tools){
 if(value==='length')return 'max_tokens'
 return tools?'tool_use':'end_turn'
}
class UpstreamError extends Error {
 constructor(error,fallback){
  super()
  this.code=providerCode(error)||fallback
 }
}
async function translate(upstream,res,body){
 const msg={id:'msg_'+randomUUID(),type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,stop_sequence:null,usage:usage()}
 const streaming=body.stream
 function emit(type,data){
  res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
 }
 let index=0,writing=false,started=false,finish
 const calls=new Map()
 function start(){
  if(started)return
  started=true
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
  emit('message_start',{message:msg})
 }
 function accept(chunk){
  if(chunk.error||chunk.type==='response.failed'||chunk.type==='error')throw new UpstreamError(chunk.error||chunk.response?.error||chunk,chunk.type==='response.failed'?'response.failed':undefined)
  if(chunk.type==='response.output_text.delta')return accept({choices:[{delta:{content:chunk.delta}}]})
  if(chunk.type==='response.completed'||chunk.type==='response.incomplete'||chunk.object==='response'){
   const result=chunk.response||chunk
   if(result.error||result.status==='failed')throw new UpstreamError(result.error,'response.failed')
   if(result.status!=='completed'&&result.status!=='incomplete')throw Error('response failed')
   const delta={tool_calls:[]},texts=[]
   for(const item of result.output||[]){
    if(item.type==='function_call')delta.tool_calls.push({id:item.call_id,function:{name:item.name,arguments:item.arguments}})
    if(item.type==='message')for(const part of item.content||[])if(part.type==='output_text')texts.push(part.text)
   }
   if(!writing)delta.content=texts.join('')
   return accept({choices:[{delta,finish_reason:result.status==='completed'?'stop':'length'}],
    usage:{prompt_tokens:result.usage?.input_tokens,completion_tokens:result.usage?.output_tokens}})
  }
  if(chunk.usage)msg.usage=usage(chunk.usage)
  const choice=chunk.choices?.[0]
  if(!choice)return
  const delta=choice.delta||choice.message||{}
  if(choice.finish_reason)finish=choice.finish_reason
  if(delta.content){
   if(streaming){
    start()
    if(!writing)emit('content_block_start',{index,content_block:{type:'text',text:''}})
    emit('content_block_delta',{index,delta:{type:'text_delta',text:delta.content}})
   }else msg.content.push({type:'text',text:delta.content})
   writing=true
  }
  for(const [i,part] of (delta.tool_calls||[]).entries()){
   const n=part.index??i,call=calls.get(n)||{id:'',name:'',args:''}
   call.id+=part.id||''
   call.name+=part.function?.name||''
   call.args+=part.function?.arguments||''
   calls.set(n,call)
  }
 }
 if(upstream.headers['content-type']?.includes('text/event-stream')){
  // Read directly so an aborted socket rejects this request without an unhandled readline error.
  upstream.setEncoding('utf8')
  let pending=''
  function line(value){
   if(!value.startsWith('data:'))return
   const payload=value.slice(5).trim()
   if(payload&&payload!=='[DONE]')accept(JSON.parse(payload))
  }
  for await(const chunk of upstream){
   pending+=chunk
   const lines=pending.split('\n')
   pending=lines.pop()
   for(const value of lines)line(value)
  }
  line(pending)
 }else{
  let raw=''
  upstream.setEncoding('utf8')
  for await(const part of upstream)raw+=part
  accept(JSON.parse(raw))
 }
 if(finish==='content_filter')throw new UpstreamError(null,'content_filter')
 if(!finish||(!writing&&!calls.size))throw Object.assign(Error(),{code:'INCOMPLETE_RESPONSE'})
 if(streaming){
  start()
  if(writing)emit('content_block_stop',{index:index++})
 }
 for(const call of calls.values()){
  if(!call.id||!call.name||finish==='length')throw Object.assign(Error(),{code:'INCOMPLETE_TOOL_CALL'})
  const input=JSON.parse(call.args||'{}')
  const block={type:'tool_use',id:call.id,name:call.name,input:{}}
  if(streaming){
   emit('content_block_start',{index,content_block:block})
   emit('content_block_delta',{index,delta:{type:'input_json_delta',partial_json:JSON.stringify(input)}})
   emit('content_block_stop',{index:index++})
  }else msg.content.push({...block,input})
 }
 msg.stop_reason=reason(finish,calls.size)
 if(streaming){
  emit('message_delta',{delta:{stop_reason:msg.stop_reason,stop_sequence:null},usage:msg.usage})
  emit('message_stop',{})
  res.end()
 }else res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(msg))
}
function gateway(config,token,send,onEvent,effort){
 const url=new URL(endpoint(config.url))
 return http.createServer(async(req,res)=>{
  if(req.headers.authorization!=='Bearer '+token)return res.writeHead(401).end()
  const path=req.url.split('?')[0]
  if(req.method!=='POST'||!['/v1/messages','/v1/messages/count_tokens'].includes(path))return res.writeHead(404).end()
  function fail(code,kind,context){
   if(res.destroyed||res.writableEnded)return
   diagnostic(onEvent,code,kind,context,res)
   const error={type:'error',error:{type:code===401?'authentication_error':code===429?'rate_limit_error':'api_error',message:'OpenAI HTTP '+code}}
   if(res.headersSent)res.end('event: error\ndata: '+JSON.stringify(error)+'\n\n')
   else res.writeHead(code,{'content-type':'application/json'}).end(JSON.stringify(error))
  }
  try{
   let raw=''
   req.setEncoding('utf8')
   for await(const part of req){
    raw+=part
    if(raw.length>64000000)return fail(413)
   }
   const input=JSON.parse(raw)
   const model=require('./claude-tiers.cjs').resolveModel(config,input.model)
   const body=convert(input,model,effort)
   if(path.endsWith('/count_tokens')){
    const input_tokens=Math.ceil(Buffer.byteLength(JSON.stringify([body.messages,body.tools]))/3)
    return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({input_tokens}))
   }
   const responses=useResponses({...config,model})
   const payload=JSON.stringify(responses?responsesRequest(body,effort):body)
   const request=upstream(send,{hostname:url.hostname,port:url.port||443,path:url.pathname+(responses?'/responses':'/chat/completions'),method:'POST',
    headers:{authorization:'Bearer '+config.key,'content-type':'application/json','content-length':Buffer.byteLength(payload)}},(reply,report)=>{
    translate(reply,res,body).catch(e=>{
     if(e instanceof UpstreamError)return isLimit(null,e.code)?report(429,'limit',e.code):report(502,'server',e.code)
     if(e.code==='ERR_STREAM_PREMATURE_CLOSE'||e.code==='ECONNRESET')return report(502,'stream',e.code)
     report(502,'protocol',e instanceof SyntaxError?'INVALID_JSON':e.code||'INVALID_RESPONSE')
    })
   },fail,res)
   request.end(payload)
  }catch{fail(400)}
 })
}
module.exports={endpoint,convert,gateway,useResponses,responsesRequest}
