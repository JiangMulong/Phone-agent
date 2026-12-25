// Async questions are agent messages. Their replies are ordinary user input.
const {randomUUID}=require('node:crypto')
module.exports=function questions(history,latest,rpc){
 const query=history.prepare(`select item_json,item_id from thread_items
 where thread_id=? and turn_id=? and item_type in ('agentMessage','userMessage')
 order by rollout_ordinal desc`)
 const used=new Set(),submitting=new Set()
 function current(id,turn){
 if(!turn||!['inProgress','completed'].includes(turn.status))return
 for(const row of query.iterate(id,turn.turn_id)){
 const item=JSON.parse(row.item_json)
 if(item.type==='userMessage')return
 if(item.delivery!=='async'||!item.questions?.length)continue
 const token='async:'+turn.turn_id+':'+row.item_id
 if(used.has(token))return
 return {token,type:'question',turnId:turn.turn_id,actions:['answer'],asyncMessage:true,
 questions:item.questions.map((q,i)=>({id:String(i),header:'问题 '+(i+1),question:q.title,required:true,options:q.options?.map(label=>({label}))}))}
 }
 }
 async function answer(id,token,answers){
 const turn=latest.get(id),question=current(id,turn)
 if(!question||question.token!==token)throw Error('问题已处理或已切换，请刷新')
 const text=question.questions.map(q=>{
 const value=answers?.[q.id]
 if(typeof value!=='string'||!value.trim()||value.length>32000)throw Error('请检查所有回答')
 return question.questions.length===1?value:q.question+'\n'+value
 }).join('\n\n')
 if(text.length>100000)throw Error('回答过长')
 if(submitting.has(token))throw Error("正在提交，请稍候")
 submitting.add(token)
 try{
 const {thread}=await rpc('thread/read',{threadId:id,includeTurns:false})
 const input=[{type:'text',text,text_elements:[]}]
 if(turn.status==='inProgress'&&thread.status.type==='active'){
 await rpc('turn/steer',{threadId:id,expectedTurnId:turn.turn_id,input,clientUserMessageId:randomUUID()})
 }else if(turn.status==='completed'&&thread.status.type==='idle'&&latest.get(id)?.turn_id===turn.turn_id){
 await rpc('turn/start',{threadId:id,input})
 }else throw Error('任务状态已变化，请刷新后重试')
 used.add(token)
 if(used.size>300)used.delete(used.values().next().value)
 return {ok:true}
 }finally{submitting.delete(token)}
 }
 return {current,answer}
}
