// Codex has no atomic "steer queued submission" operation. Only the client
// whose delete actually claimed this entry may submit it to the active turn.
const busy=new Set()
async function restore(rpc,submission,before,index){
 const {threadId}=submission
 let replacement
 try{
  const added=await rpc('thread/queue/add',submission)
  replacement=added.queuedSubmission.id
 }catch{
  throw Error('未插入，无法确认原消息是否恢复排队，请核对队列')
 }
 // Do not undo concurrent edits to the other entries. An unchanged prefix
 // allows restoring the original position even if new entries were appended.
 if(index<before.length-1){
  try{
   const {data}=await rpc('thread/queue/list',{threadId})
   const ids=data.map(q=>q.id)
   const rest=before.filter((_,i)=>i!==index).map(q=>q.id)
   const at=ids.indexOf(replacement)
   if(at<0)throw Error()
   ids.splice(at,1)
   if(rest.some((id,i)=>ids[i]!==id))throw Error()
   ids.splice(index,0,replacement)
   await rpc('thread/queue/reorder',{threadId,queuedSubmissionIds:ids})
  }catch{
   throw Error('未插入，消息已重新排队，请核对队列顺序')
  }
 }
 throw Error('未插入，消息已恢复排队')
}
module.exports=async function queueSteer(rpc,{threadId,turnId,qid}){
 if(![threadId,turnId,qid].every(id=>typeof id==='string'&&id))throw Error('请指定对话、轮次和排队消息')
 if(busy.has(threadId))throw Error('正在插入排队消息，请稍后再试')
 busy.add(threadId)
 try{
  const {data}=await rpc('thread/queue/list',{threadId})
  const index=data.findIndex(q=>q.id===qid)
  if(index<0)throw Error('排队消息已变化，请刷新')
  const {input,clientUserMessageId,responsesapiClientMetadata}=data[index]
  if(!Array.isArray(input)||!input.length||typeof clientUserMessageId!=='string'||!clientUserMessageId)throw Error('排队消息不完整，未插入')
  const submission={threadId,input,clientUserMessageId,responsesapiClientMetadata}
  const claim=await rpc('thread/queue/delete',{threadId,queuedSubmissionId:qid})
  if(claim?.deleted!==true)throw Error('排队消息已被取出或撤回，未插入')
  let ack
  try{
   ack=await rpc('turn/steer',{...submission,expectedTurnId:turnId})
  }catch(e){
   if(Number.isInteger(e.rpcCode))return await restore(rpc,submission,data,index)
   // A timeout or lost connection may occur after successful submission.
   throw Error('未收到插入确认，消息已离开队列，请先核对对话，避免重复发送')
  }
  if(ack?.turnId!==turnId)throw Error('未确认插入轮次，请先核对对话，避免重复发送')
  return {ok:true}
 }finally{busy.delete(threadId)}
}
