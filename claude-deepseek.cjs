// Tiered requests use the official Messages endpoint directly so an external
// single-model adapter cannot rewrite the selected tier.
const http=require('node:http')
const {resolveModel,deepseek}=require('./claude-tiers.cjs')
function gateway(config,token,send,onEvent){
 const url=new URL(deepseek)
 return http.createServer(async(req,res)=>{
  if(req.headers.authorization!=='Bearer '+token)return res.writeHead(401).end()
  const path=req.url.split('?')[0]
  if(req.method!=='POST'||!['/v1/messages','/v1/messages/count_tokens'].includes(path))return res.writeHead(404).end()
  function fail(code){
   if(res.destroyed||res.writableEnded)return
   onEvent({type:'diagnostic',detail:String(code)})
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
   const request=send({hostname:url.hostname,path:url.pathname+path,method:'POST',headers:{'x-api-key':config.key,'anthropic-version':'2023-06-01','content-type':'application/json','content-length':Buffer.byteLength(payload)}},reply=>{
    if(reply.statusCode!==200){reply.resume();return fail(reply.statusCode>=400?reply.statusCode:502)}
    reply.on('error',()=>fail(502))
    res.writeHead(200,{'content-type':body.stream?'text/event-stream':'application/json'})
    reply.pipe(res)
   })
   res.on('close',()=>{if(!res.writableFinished)request.destroy()})
   request.on('error',()=>fail(502))
   request.setTimeout(300000,()=>request.destroy())
   request.end(payload)
  }catch{fail(400)}
 })
}
module.exports={gateway}
