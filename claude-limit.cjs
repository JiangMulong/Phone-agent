// One in-memory queue per Claude Code API base URL, shared across turns.
const pools=new Map()
function poolFor(key){
 if(pools.has(key))return pools.get(key)
 const waiting=new Set()
 let active=0,cap=Infinity,successes=0,delay=0,generation=0,wake,expiry
 function drain(){
  if(wake)return
  for(const item of waiting){
   if(active>=cap)break
   waiting.delete(item)
   if(item.res.destroyed)continue
   active++
   const start=generation
   item.res.once('close',()=>{
    active--
    if(start===generation&&cap!==Infinity&&item.res.writableFinished&&item.res.statusCode===200){
     if(++successes===3){cap++;successes=0;delay=0}
    }
    drain()
   })
   item.run()
  }
  if(!active&&!waiting.size&&cap===Infinity)pools.delete(key)
 }
 const pool={
  schedule(res,run){
   const item={res,run}
   waiting.add(item)
   res.once('close',()=>waiting.delete(item))
   drain()
  },
  limited(){
   // Treat errors from concurrent requests in the same cooldown as one burst.
   if(wake)return expiry.refresh()
   generation++
   successes=0
   cap=Math.max(1,Math.floor(Math.min(active,cap)/2))
   delay=Math.min(30000,delay?delay*2:2000)
   wake=setTimeout(()=>{wake=null;drain()},delay)
   clearTimeout(expiry)
   expiry=setTimeout(()=>{
    cap=Infinity
    delay=0
    drain()
   },60000)
   expiry.unref()
  }
 }
 pools.set(key,pool)
 return pool
}
function limitGateway(server,token,key){
 const [handle]=server.listeners('request')
 server.removeListener('request',handle)
 server.on('request',(req,res)=>{
  const run=()=>handle.call(server,req,res)
  if(req.headers.authorization!=='Bearer '+token||req.method!=='POST'||req.url.split('?')[0]!=='/v1/messages')return run()
  poolFor(key).schedule(res,run)
 })
 return server
}
module.exports={limitGateway,poolFor}
