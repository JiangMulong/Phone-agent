// Pass the existing loopback listener via Node IPC. No shell, PID lookup or port race.
const {fork}=require('node:child_process')
const {randomUUID}=require('node:crypto')
function restart(server,entry,prepare){
 const instance=randomUUID()
 let switching=false,inFlight=0
 function status(){return {instance,switching}}
 function enter(){
  if(switching)throw Error('桥接正在重启，请稍后重试')
  inFlight++
  return ()=>{inFlight--}
 }
 async function replace(request,res){
  if(switching||request.confirmId!==instance)throw Error('桥接已变化或正在重启，请重新确认')
  if(inFlight)throw Error('还有请求正在处理，请稍后重试')
  switching=true
  try{
   await new Promise((resolve,reject)=>{
    const child=fork(entry,['--take-listener'],{cwd:__dirname,detached:true,stdio:['ignore','inherit','inherit','ipc'],execArgv:[]})
    let settled=false
    const timer=setTimeout(fail,10000)
    function fail(){
     if(settled)return
     settled=true;clearTimeout(timer);child.kill()
     reject(Error('新桥接启动失败，旧服务仍在运行，请检查 .runlog'))
    }
    child.on('error',fail);child.once('exit',fail)
    child.on('message',m=>{
     if(settled)return
     if(m==='loaded')child.send('listen',server,err=>{if(err)fail()})
     if(m==='listening'){
      settled=true;clearTimeout(timer)
      // Only retire after the replacement has successfully bound the listener.
      server.close()
      child.disconnect();child.unref()
      const exit=()=>setImmediate(()=>process.exit(0))
      res.once('finish',exit);res.once('close',exit)
      setTimeout(exit,1500).unref()
      resolve()
     }
    })
   })
   return {restarting:true,instance}
  }catch(e){switching=false;throw e}
 }
 function listen(port,host,ready){
  if(process.argv[2]!=='--take-listener'||!process.send)return server.listen(port,host,ready)
  let bound=false
  process.once('disconnect',()=>{if(!bound)process.exit(1)})
  process.once('message',(msg,handle)=>{
   if(msg!=='listen'||!handle)process.exit(1)
   server.listen(handle,()=>{ready();bound=true;process.send('listening')})
  })
  Promise.resolve().then(prepare).then(()=>process.send('loaded')).catch(()=>{
   console.error('桥接交接前检查失败，保留旧桥接')
   process.exit(1)
  })
 }
 return {status,enter,replace,listen}
}
module.exports=restart
