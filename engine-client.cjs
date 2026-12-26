const fs=require('node:fs'),http=require('node:http'),{spawn}=require('node:child_process')
const delay=require('node:timers/promises').setTimeout
function client(dir=process.env.HOME+'/.local/share/phone-agent',entry=require.resolve('./engine-host.cjs')){
 const socketPath=dir+'/engine.sock'
 let starting,restarting
 function request(body){
  return new Promise((resolve,reject)=>{
   const req=http.request({socketPath,method:'POST',agent:false},async res=>{
    try{
     let text=''
     res.setEncoding('utf8')
     for await(const chunk of res)text+=chunk
     const reply=JSON.parse(text)
     if(reply.error!==undefined)reject(Error(reply.error))
     else resolve(reply.result)
    }catch{reject(Error('引擎响应中断，请刷新并核对任务状态'))}
   })
   req.on('error',reject)
   req.setTimeout(90000,()=>req.destroy(Error('引擎响应超时，请刷新并核对任务状态')))
   req.end(body)
  })
 }
 const offline=e=>e.syscall==='connect'&&['ENOENT','ECONNREFUSED'].includes(e.code)
 async function start(waitForExit=false){
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  if(!fs.lstatSync(dir).isDirectory())throw Error('引擎目录无效')
  fs.chmodSync(dir,0o700)
  const child=spawn('flock',[...(waitForExit?['-w','3']:['-n']),'-F',dir+'/engine.lock',process.execPath,entry,socketPath],
   {cwd:__dirname,detached:true,stdio:'ignore'})
  child.on('error',()=>{})
  child.unref()
  for(let i=0;i<60;i++){
   await delay(80)
   try{return await request('{"op":"status"}')}catch(e){if(!offline(e))throw e}
  }
  throw Error('无法启动独立引擎后台，请检查 flock 和 Node 环境')
 }
 async function call(op,data){
  if(op==='restart'){
   if(restarting)throw Error('引擎后台正在重启')
   restarting=(async()=>{
    if(!data?.confirmId)throw Error('请先确认引擎后台实例')
    const ack=await request(JSON.stringify({op,data:{confirmId:data.confirmId}}))
    if(!ack?.stopping)throw Error('未确认引擎后台停止')
    // Only a confirmed stop may wait for the lock; concurrent starters never queue.
    const next=await start(true)
    if(!next.engineInstance||next.engineInstance===data.confirmId)throw Error('未确认新版引擎后台启动')
    return next
   })()
   try{return await restarting}finally{restarting=null}
  }
  if(restarting)await restarting
  const body=JSON.stringify({op,data})
  try{return await request(body)}catch(e){
   // Only retry if connect failed before any bytes could be sent.
   if(!offline(e))throw e
   starting??=start().finally(()=>{starting=null})
   await starting
   return request(body)
  }
 }
 // The normal read starts the host. A stream alone never launches a process
 // or resends a request while the user is replacing the host.
 call.subscribe=(provider,id,onEvent,onDisconnect)=>{
  let closed=false
  const req=http.request({socketPath,method:'POST',agent:false},async res=>{
   try{
    if(res.headers['content-type']!=='application/x-ndjson')return
    res.setEncoding('utf8')
    let pending=''
    for await(const chunk of res){
     const lines=(pending+chunk).split('\n')
     pending=lines.pop()
     for(const line of lines){
      if(closed)return
      onEvent(JSON.parse(line))
     }
    }
   }catch{}finally{close(true)}
  })
  function close(notify){
   if(closed)return
   closed=true
   req.destroy()
   if(notify)onDisconnect?.()
  }
  req.on('error',()=>close(true))
  req.end(JSON.stringify({op:'subscribe',data:{provider,id}}))
  return ()=>close(false)
 }
 return call
}
module.exports=client
