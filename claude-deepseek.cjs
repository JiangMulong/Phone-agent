// Tiered requests use the official Messages endpoint directly so an external
// single-model adapter cannot rewrite the selected tier.
const {upstream,diagnostic,observeMessages}=require('./claude-diagnostic.cjs')
const http=require('node:http')
const {resolveModel,deepseek}=require('./claude-tiers.cjs')
function gateway(config,token,send,onEvent){
 const url=new URL(deepseek)
 return http.createServer(async(req,res)=>{
  if(req.headers.authorization!=='Bearer '+token)return res.writeHead(401).end()
  const path=req.url.split('?')[0]
  if(req.method!=='POST'||!['/v1/messages','/v1/messages/count_tokens'].includes(path))return res.writeHead(404).end()
  function fail(code,kind,context){
   if(res.destroyed||res.writableEnded)return
   diagnostic(onEvent,code,kind,context,res)
   if(code===200)return // The upstream error event is already being piped to the CLI.
   if(res.headersSent)return res.destroy()
   res.writeHead(code,{'content-type':'application/json'}).end(JSON.stringify({type:'error',error:{type:'api_error',message:'DeepSeek HTTP '+code}}))
  }
  try{
   let raw=''
   req.setEncoding('utf8')
   for await(const part of req){
    raw+=part
    if(raw.length>64000000)return fail(413)
   }
   const body=JSON.parse(raw)
   if(path.endsWith('/count_tokens'))return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({input_tokens:Math.ceil(Buffer.byteLength(raw)/3)}))
   body.model=resolveModel(config,body.model)
   const payload=JSON.stringify(body)
   const request=upstream(send,{hostname:url.hostname,path:url.pathname+path,method:'POST',headers:{'x-api-key':config.key,'anthropic-version':'2023-06-01','content-type':'application/json','content-length':Buffer.byteLength(payload)}},(reply,report)=>{
    observeMessages(reply,report)
    res.writeHead(200,{'content-type':body.stream?'text/event-stream':'application/json'})
    reply.pipe(res)
   },fail,res)
   request.end(payload)
  }catch{fail(400)}
 })
}
module.exports={gateway}
