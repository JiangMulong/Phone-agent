// Only emit fixed categories and the HTTP status. Never forward the URL,
// error message, response payload or provider headers to the session.
const transportCodes=new Set([
 'ETIMEDOUT','ESOCKETTIMEDOUT','ERR_TLS_HANDSHAKE_TIMEOUT','EAI_AGAIN','ENOTFOUND','EAI_FAIL',
 'ENETDOWN','ENETUNREACH','EHOSTUNREACH','EHOSTDOWN','ECONNRESET','ECONNREFUSED','ECONNABORTED',
 'EPIPE','ERR_STREAM_PREMATURE_CLOSE','ERR_TLS_CERT_ALTNAME_INVALID','ERR_SSL_WRONG_VERSION_NUMBER',
 'CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','CERT_REVOKED','UNABLE_TO_VERIFY_LEAF_SIGNATURE',
 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN',
 'HPE_INVALID_HEADER_TOKEN','HPE_INVALID_STATUS','HPE_INVALID_CONSTANT','HPE_HEADER_OVERFLOW'
])
const protocolCodes=new Set(['REQUEST_TIMEOUT','INVALID_JSON','INCOMPLETE_RESPONSE','INCOMPLETE_TOOL_CALL',
 'UNEXPECTED_HTTP_STATUS','INVALID_RESPONSE','response.failed'])
const providerCodes=new Set(['rate_limit_exceeded','insufficient_quota','context_length_exceeded',
 'invalid_api_key','model_not_found','invalid_request_error','server_error','content_filter','api_error',
 'authentication_error','permission_error','not_found_error','rate_limit_error','overloaded_error',
 'invalid_request','billing_error','billing_hard_limit_reached','invalid_value','unsupported_parameter'])
function isLimit(status,code){
 return code==='rate_limit_exceeded'||code==='rate_limit_error'||
  (status===429&&!['insufficient_quota','billing_error','billing_hard_limit_reached'].includes(code))
}
// Messages replies are piped through unchanged. Inspect only bounded error
// envelopes, never model text or tool arguments.
function observeMessages(reply,report){
 if(reply.statusCode!==200)return
 const stream=reply.headers?.['content-type']?.includes('text/event-stream')
 let pending='',overflow=false
 function inspect(line){
  if(!line.includes('rate_limit_')||(stream&&!line.startsWith('data:')))return
  let data
  try{data=JSON.parse(stream?line.slice(5):line)}catch{return}
  const code=providerCode(data?.error)
  if(isLimit(null,code))report(200,'limit',code)
 }
 reply.on('data',chunk=>{
  const parts=stream?chunk.toString().split('\n'):[chunk.toString()]
  for(let i=0;i<parts.length;i++){
   if(i){
    if(!overflow)inspect(pending)
    pending=''
    overflow=false
   }
   if(pending.length+parts[i].length>8192)overflow=true
   if(!overflow)pending+=parts[i]
  }
 })
 reply.once('end',()=>{if(!overflow)inspect(pending)})
}
function safeCode(value){
 if(transportCodes.has(value)||protocolCodes.has(value)||providerCodes.has(value))return value
}
function providerCode(error){
 if(providerCodes.has(error?.code))return error.code
 if(providerCodes.has(error?.type))return error.type
}
function transport(error,receiving=false){
 const code=error?.code||''
 if(['ETIMEDOUT','ESOCKETTIMEDOUT','ERR_TLS_HANDSHAKE_TIMEOUT'].includes(code))return 'timeout'
 if(['EAI_AGAIN','ENOTFOUND','EAI_FAIL'].includes(code))return 'dns'
 if(['ENETDOWN','ENETUNREACH','EHOSTUNREACH','EHOSTDOWN'].includes(code))return 'network'
 if(/^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN)/.test(code))return 'tls'
 if(/^HPE_/.test(code))return 'protocol'
 return receiving?'stream':'connection'
}
function diagnostic(onEvent,status,kind,context={},res){
 const event={type:'diagnostic',detail:String(status)}
 if(kind)event.diagnostic=kind
 if(safeCode(context.code))event.code=context.code
 if(Number.isInteger(context.upstreamStatus)&&context.upstreamStatus>=100&&context.upstreamStatus<=599)
  event.upstreamStatus=context.upstreamStatus
 if(res&&!res.headersSent&&event.upstreamStatus!==status)event.localStatus=status
 onEvent(event)
}
// Parse only small JSON error envelopes. Don't let a stalled error body delay retries.
function httpError(reply,done){
 reply.once('error',()=>done())
 if(!reply.headers?.['content-type']?.includes('application/json')||Number(reply.headers['content-length'])>8192){
  done()
  return reply.destroy()
 }
 let raw='',finished=false
 const deadline=setTimeout(()=>finish(false),200)
 function finish(complete){
  if(finished)return
  finished=true
  clearTimeout(deadline)
  let code
  if(complete)try{code=providerCode(JSON.parse(raw).error)}catch{}
  done(code)
  if(!complete)reply.destroy()
 }
 reply.setEncoding('utf8')
 reply.on('data',part=>{
  if(finished)return
  if(raw.length+part.length>8192)return finish(false)
  raw+=part
 })
 reply.once('end',()=>finish(true))
}
// A single timeout can trigger a request error and a response abort. Keep
// the first observation and ignore shutdown initiated by the local client.
function upstream(send,opts,accept,fail,res){
 let reported=false,upstreamStatus
 function report(code,kind,reason){
  if(reported||res?.destroyed||res?.writableEnded)return
  reported=true
  fail(code,kind,{upstreamStatus,code:safeCode(reason)})
 }
 const request=send(opts,reply=>{
  upstreamStatus=reply.statusCode
  const httpFailure=upstreamStatus>=400&&upstreamStatus<=599
  if(httpFailure&&res)return httpError(reply,code=>report(upstreamStatus,'http:'+upstreamStatus,code))
  reply.on('error',e=>{
   if(e.code!=='ABORT_ERR')report(502,transport(e,true),e.code)
  })
  if(httpFailure)report(upstreamStatus,'http:'+upstreamStatus)
  else if(res&&upstreamStatus!==200)report(502,'protocol','UNEXPECTED_HTTP_STATUS')
  // The external Messages gateway still owns its HTTP error responses.
  if(res&&(reported||res.destroyed||res.writableEnded))return reply.resume()
  accept(reply,report)
 })
 request.on('error',e=>{
  if(e.code!=='ABORT_ERR')report(502,transport(e,!!upstreamStatus),e.code)
 })
 request.once('timeout',()=>{
  report(502,'timeout','REQUEST_TIMEOUT')
  if(res)request.destroy()
 })
 if(res){
  res.on('close',()=>{if(!res.writableFinished)request.destroy()})
  request.setTimeout(300000)
 }
 return request
}
module.exports={upstream,diagnostic,safeCode,providerCode,isLimit,observeMessages}
