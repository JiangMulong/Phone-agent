// Only this process owns the live sessions and supervisor IPC channels.
const fs=require('node:fs'),http=require('node:http')
function serve(socketPath,claude,antigravity){
 async function dispatch({op,data}){
  if(op==='claude')return claude(data)
  if(op==='antigravity')return antigravity(data)
  if(op==='status')return {active:claude.activeCount()+antigravity.activeCount()}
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
    if(body.length>20100000)throw Error('附件过大')
   }
   res.end(JSON.stringify({result:await dispatch(JSON.parse(body))}))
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
