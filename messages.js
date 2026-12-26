// 页面内的发送记录只保留到同步、超时或切换对话。临时 ID 不发给引擎。
const chatMessages=(()=>{
 const waiting=new Map()
 let serial=0,group
 function counts(view,record){
  const {text,kind}=record
  const matches=parts=>parts.some(x=>text?typeof x==='string'&&
   (x.trim()===text||x.trim().startsWith(text+'\n')):
   kind==='file'?typeof x==='string'&&x.includes('📎'):x?.[kind])
  const history=view.items.reduce((n,[type,parts])=>n+Number(type==='user'&&matches(parts)),0)
  return {history,total:history+view.queue.filter(([,parts])=>matches(parts)).length}
 }
 function synced(view,record){
  if(record.queueId&&view.queue.some(([qid])=>qid===record.queueId))return true
  const {history,total}=counts(view,record)
  // 已知队列 ID 时，另一条同文排队消息不能作为确认。也可能已被取出进入历史。
  return total>=record.expected&&(!record.queueId||history>record.history)
 }
 function remove(record){
  clearTimeout(record.timer)
  waiting.delete(record.key)
  record.row.remove()
  if(!waiting.size){group.remove();group=null}
 }
 function reconcile(view){
  // 临时组不参与增量渲染和分支索引。
  const previous=group
  previous?.remove()
  for(const record of waiting.values()){
   if(record.owner!==engine||record.target!==id||synced(view,record))remove(record)
  }
  return previous
 }
 function show(record,body){
  const row=record.row=el('div',body.text,'user')
  row.setAttribute('role','status')
  for(const src of body.images||[])row.append(picture(src))
  if(body.audio)row.append('🎙 语音')
  for(const f of body.documents||[])row.append(el('div','📎 '+f.name))
  row.append(el('small','已提交 · 等待同步'))
  waiting.set(record.key,record)
  group??=el('div',null,'submitted')
  group.append(row)
  if(!group.isConnected)log.append(group)
  record.timer=setTimeout(()=>{
   remove(record)
   if(record.owner===engine&&record.target===id)warn('消息已提交，暂未同步，请核对历史或队列，勿重复发送')
  },30000)
 }
 function uncertain(e){
  return ['TypeError','TimeoutError','AbortError','SyntaxError','NetworkError'].includes(e.name)||
   e.httpStatus>=500||/未确认续聊|共享服务已断开|响应超时|引擎响应中断|ECONNRESET|socket hang up/.test(e.message)
 }
 async function send(op,body,accepted){
  const record={key:++serial,owner:engine,target:id,text:body.text?.trim()||'',
   kind:body.audio?'audio':body.images?.length?'src':'file'}
  const generation=epoch
  const current=()=>record.owner===engine&&record.target===id&&generation===epoch
  const before=counts(data,record)
  record.history=before.history
  record.expected=before.total+1
  for(const other of waiting.values()){
   if(other.owner===engine&&other.target===id&&record.text===other.text&&(record.text||record.kind===other.kind))record.expected++
  }
  let result
  try{result=await api(body.documents?op+'Files':op,body,record.owner)}
  catch(e){
   if(!current())return false
   if(uncertain(e)){
    pollAfterSend()
    const hint=body.continueFrom?'请先从侧栏核对「续聊」对话':'请先核对历史或队列'
    throw Object.assign(Error('未收到发送确认，消息可能已送达。'+hint+'，勿重复发送'),{unconfirmed:true})
   }
   throw e
  }
  if(!current())return false
  try{
   accepted()
   if(result?.continuedThreadId){await followContinuation(result);return true}
   record.queueId=result?.queueId
   if(!synced(data,record))show(record,body)
   log.scrollTop=log.scrollHeight
  }catch{warn('消息已提交，页面更新失败，请核对历史或队列，勿重复发送')}
  finally{pollAfterSend()}
  return true
 }
 function messageActions(node,text,question){
  const row=el('div',null,'messageActions'+(question?' question':''))
  if(text.trim())row.append(copyButton(question?'复制提问':'复制回答',text,question?'copyQuestion':'copyAnswer'))
  const button=el('button',null,'branchBtn')
  button.title='在新聊天中创建分支'
  button.setAttribute('aria-label',button.title)
  button.setAttribute('aria-haspopup','dialog')
  button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M6 7.5v9M18 7.5c0 7-12 2-12 9"/></svg>'
  button.onclick=()=>{
   const meta=logRows.get(node),source=data?.threads.find(t=>t.id===id)
   if(pending||!source||meta?.id!==id||meta.engine!==engine||data.threadId!==id||!data.items[meta.index]||!sameMessage(meta.item,data.items[meta.index]))return warn('对话已变化，请重新选择消息')
   try{
    if(typeof branchSnapshot!=='function')throw Error('请重启桥接并刷新页面后创建分支')
    const snapshot=branchSnapshot(data.items,meta.index,source.title)
    snapshot.source={provider:engine,id,index:meta.index}
    chooseEngine(source.projectId||'',snapshot)
   }catch(e){warn(e)}
  }
  row.append(button)
  return row
 }
 return {send,reconcile,actions:messageActions,uncertain}
})()
