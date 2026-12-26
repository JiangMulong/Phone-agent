// Only this process owns the live sessions and supervisor IPC channels.
const fs=require('node:fs'),http=require('node:http')
const policy=require('./attachment-policy.js')
function serve(socketPath,claude,antigravity){
 const engineInstance=require('node:crypto').randomUUID()
 let stopping=false,inFlight=0
 const streams=new Set()
 function subscribe({provider,id},res){
  const engine=provider==='claude'?claude:provider==='antigravity'?antigravity:null
  if(!engine)throw Error('引擎无效')
  res.setHeader('Content-Type','application/x-ndjson')
  const cancel=engine.subscribe(id,event=>{
   // A stalled reader can reconnect and recover the latest snapshot.
   if(res.destroyed||res.writableEnded)return
   if(res.writableLength>1024*1024)return res.destroy()
   res.write(JSON.stringify(event)+'\n')
  })
  streams.add(res)
  res.once('close',()=>{streams.delete(res);cancel()})
 }
 function status(){
  const claudeActive=claude.activeCount(),agyActive=antigravity.activeCount()
  return {engineInstance,engineAttachments:policy.revision,claudeActive,agyActive,active:claudeActive+agyActive}
 }
 async function dispatch({op,data}){
  if(op==='claude')return claude(data)
  if(op==='antigravity')return antigravity(data)
  if(op==='checkProject'){
   if(antigravity.hasProject(data))throw Error('请先移出项目的 Antigravity 对话，包括归档对话')
   if(claude.hasProject(data))throw Error('请先移出项目的 Claude 对话，包括归档对话')
   return {}
  }
  throw Error('未知引擎操作')
 }
 const server=http.createServer(async(req,res)=>{
  try{
   let body=''
   req.setEncoding('utf8')
   for await(const chunk of req){
    body+=chunk
    if(body.length>policy.maxBodyChars+100_000)throw Error(policy.requestError) // IPC envelope
   }
   const request=JSON.parse(body)
   if(stopping)throw Error('引擎后台正在重启，请稍后重试')
   if(request.op==='status')return res.end(JSON.stringify({result:status()}))
   if(request.op==='subscribe')return subscribe(request.data,res)
   if(request.op==='restart'){
    if(request.data?.confirmId!==engineInstance)throw Error('引擎后台已变化，请重新确认')
    if(status().active)throw Error('有运行或等待审批的任务，未重启')
    if(inFlight)throw Error('有请求正在处理，请稍后重试')
    stopping=true
    for(const stream of streams)stream.end()
    server.close(()=>process.exit(0))
    setTimeout(()=>process.exit(0),1500).unref()
    return res.end(JSON.stringify({result:{stopping:true}}))
   }
   inFlight++
   try{res.end(JSON.stringify({result:await dispatch(request)}))}finally{inFlight--}
  }catch(e){res.end(JSON.stringify({error:e.message}))}
 })
 // The launcher holds an exclusive flock for the lifetime of this process.
 try{
  if(!fs.lstatSync(socketPath).isSocket())throw Error('引擎套接字路径冲突')
  fs.unlinkSync(socketPath)
 }catch(e){if(e.code!=='ENOENT')throw e}
 server.listen(socketPath,()=>fs.chmodSync(socketPath,0o600))
 return server
}
if(require.main===module){
 serve(process.argv[2],require('./claude.cjs').create(),require('./antigravity.cjs').create())
}
module.exports=serve
