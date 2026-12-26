const fs=require('node:fs'),http=require('node:http'),{spawn}=require('node:child_process')
const delay=require('node:timers/promises').setTimeout
function client(dir=process.env.HOME+'/.local/share/phone-agent',entry=require.resolve('./engine-host.cjs')){
 const socketPath=dir+'/engine.sock'
 let starting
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
 async function start(){
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  if(!fs.lstatSync(dir).isDirectory())throw Error('引擎目录无效')
  fs.chmodSync(dir,0o700)
  const child=spawn('flock',['-n','-F',dir+'/engine.lock',process.execPath,entry,socketPath],
   {cwd:__dirname,detached:true,stdio:'ignore'})
  child.on('error',()=>{})
  child.unref()
  for(let i=0;i<60;i++){
   await delay(80)
   try{return await request('{"op":"status"}')}catch(e){if(!offline(e))throw e}
  }
  throw Error('无法启动独立引擎后台，请检查 flock 和 Node 环境')
 }
 return async function call(op,data){
  const body=JSON.stringify({op,data})
  try{return await request(body)}catch(e){
   // Only retry if connect failed before any bytes could be sent.
   if(!offline(e))throw e
   starting??=start().finally(()=>{starting=null})
   await starting
   return request(body)
  }
 }
}
module.exports=client
