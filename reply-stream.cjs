// Authenticated POST keeps credentials out of the URL. A stream holds no
// outstanding mutation and must not prevent a bridge listener handoff.
module.exports=function stream(res,{provider,id},engines,codex){
 if(!['codex','claude','antigravity'].includes(provider)||typeof id!=='string'||!id||id.length>256||/[\x00-\x1f]/.test(id))
  throw Error('无效的对话订阅')
 res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
 res.flushHeaders()
 let stopped=false,unsubscribe,previous
 const pulse=setInterval(()=>send(null),15000)
 function stop(){
  if(stopped)return
  stopped=true
  clearInterval(pulse)
  unsubscribe?.()
  res.end()
 }
 function send(event){
  if(stopped)return
  // A reconnect starts with the full current message. On a healthy
  // connection only transfer the appended suffix of consecutive frames.
  let wire=event
  if(event?.text!=null){
   if(previous&&event.itemId===previous.itemId&&event.turnId===previous.turnId&&event.text.startsWith(previous.text)){
    const {text,...rest}=event
    wire={...rest,delta:text.slice(previous.text.length)}
   }
   previous=event.done?null:event
  }
  if(res.writableLength>1024*1024)return res.destroy()
  res.write(JSON.stringify(wire)+'\n')
 }
 res.once('close',stop)
 try{
  unsubscribe=provider==='codex'?codex.subscribe(id,send):engines.subscribe(provider,id,send,stop)
  if(stopped)unsubscribe?.()
 }catch{stop()}
}
