// Called only by the manager, never directly as an engine operation.
module.exports=function cleaner({state,history,files,latest,rpc,locks,drop}){
 return async function clean(rows,commit){
  const ids=[...new Set(rows.map(r=>r.thread))]
  const reject=()=>{throw Error('对话状态或附件引用已变化')}
  const loaded=new Set((await rpc('thread/loaded/list')).data)
  const turns=new Map()
  for(const id of ids){
   if(!loaded.has(id)||locks.has(id))reject()
   const turn=latest.get(id)
   if(turn?.status!=='completed')reject()
   turns.set(id,turn.turn_id)
  }
  await Promise.all(ids.map(async threadId=>{
   const {thread}=await rpc('thread/read',{threadId,includeTurns:false})
   const queue=await rpc('thread/queue/list',{threadId})
   if(thread?.id!==threadId||thread.status?.type!=='idle'||!Array.isArray(queue.data)||queue.data.length)reject()
  }))
  const match=history.prepare(`SELECT 1 FROM thread_items i
    JOIN thread_turns t ON i.thread_id=t.thread_id AND i.turn_id=t.turn_id,
    json_each(i.item_json,'$.content') part
    WHERE i.thread_id=? AND t.status='completed' AND i.item_type IN ('userMessage','')
    AND json_extract(i.item_json,'$.type')='userMessage' AND part.type='object'
    AND json_extract(part.value,'$.fileId')=? AND json_extract(part.value,'$.type')=? LIMIT 1`)
  for(const r of rows)if(!match.get(r.thread,r.file,r.type))reject()
  for(const id of ids){
   const turn=latest.get(id)
   if(locks.has(id)||state.prepare('SELECT archived FROM threads WHERE id=?').get(id)?.archived!==0||
      turn?.status!=='completed'||turn.turn_id!==turns.get(id))reject()
  }
  files.clean(rows,commit)
  if(commit)for(const id of ids)drop(id)
 }
}
