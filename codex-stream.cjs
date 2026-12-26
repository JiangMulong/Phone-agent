// The existing RPC socket already joins loaded threads on read/send. Keep
// in-flight assistant text only, so a newly opened page can catch up.
const listeners=new Map(),active=new Map()
function subscribe(threadId,callback){
 const group=listeners.get(threadId)||new Set()
 listeners.set(threadId,group)
 group.add(callback)
 const current=active.get(threadId)
 if(current?.text)deliver(group,callback,current)
 return ()=>{
  group.delete(callback)
  if(!group.size&&listeners.get(threadId)===group)listeners.delete(threadId)
 }
}
function deliver(group,callback,event){
 // A failed HTTP stream must not break the app-server connection.
 try{callback(event)}catch{group.delete(callback)}
}
function receive({method,params:p}){
 if(!p?.threadId)return
 const {threadId,turnId,item}=p
 const prev=active.get(threadId)
 let event
 if(method==='item/agentMessage/delta'){
  if(!p.itemId||!turnId||!p.delta||typeof p.delta!=='string')return
  const same=prev?.itemId===p.itemId&&prev.turnId===turnId
  event={turnId,itemId:p.itemId,text:(same?prev.text:'')+p.delta,phase:same?prev.phase:null,done:false}
 }else if((method==='item/started'||method==='item/completed')&&item?.type==='agentMessage'){
  if(!item.id||!turnId)return
  event={turnId,itemId:item.id,text:item.text??'',phase:item.phase??null,done:method==='item/completed'}
 }else{
  if(prev&&(method==='thread/closed'||method==='turn/started'||
    (method==='turn/completed'&&p.turn?.id===prev.turnId)))active.delete(threadId)
  return
 }
 if(event.done){
  if(prev?.itemId===event.itemId&&prev.turnId===turnId)active.delete(threadId)
 }else active.set(threadId,event)
 const group=listeners.get(threadId)
 if(group&&(event.text||event.done)){
  for(const callback of group)deliver(group,callback,event)
  if(!group.size)listeners.delete(threadId)
 }
}
module.exports={subscribe,receive,reset:()=>active.clear()}
