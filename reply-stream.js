// Only the active conversation has a subscription. Live rows are temporary:
// history owns message actions, branch indices and the final Markdown.
const replyStream=(()=>{
 let owner,session,frame,retry,controller,failures=0
 const live=new Map(),rows=new Map()
 function current(s){
  return session===s&&s.provider===engine&&s.id===id&&canPoll()
 }
 function restore(entry){
  entry.node?.remove()
  for(const node of entry.hidden||[])node.style.display=''
  entry.hidden=null
 }
 function pause(){
  clearTimeout(retry)
  controller?.abort()
  session=null;failures=0
 }
 function reset(){
  pause()
  owner=null
  for(const entry of live.values())restore(entry)
  live.clear();rows.clear()
 }
 function sync(){
  if(!id){reset();return}
  if(owner?.provider!==engine||owner.id!==id){
   reset()
   owner={provider:engine,id}
  }
  if(!canPoll()){pause();return}
  if(session)return
  if(!window.ReadableStream||!window.TextDecoder||!localStorage.bridge)return
  session={...owner}
  connect(session)
 }
 async function connect(s){
  const request=controller=new AbortController()
  let timeout
  function watch(){
   clearTimeout(timeout)
   timeout=setTimeout(()=>request.abort(),40000)
  }
  try{
   watch()
   const response=await fetch('/',{method:'POST',signal:request.signal,
    headers:{Authorization:localStorage.bridge},body:JSON.stringify({op:'replyStream',...s})})
   if(!response.ok||!response.headers.get('content-type')?.startsWith('application/x-ndjson'))return
   const reader=response.body.getReader(),decoder=new TextDecoder()
   let buffer='',last
   while(current(s)){
    const {value,done}=await reader.read()
    if(done||!current(s))break
    watch();failures=0
    buffer+=decoder.decode(value,{stream:true})
    const lines=buffer.split('\n')
    buffer=lines.pop()
    for(const line of lines){
     const event=JSON.parse(line)
     if(event?.delta!=null){
      if(last?.itemId!==event.itemId||last.turnId!==event.turnId)throw Error('需要重新同步回复')
      event.text=last.text+event.delta
     }
     if(event?.text!=null)last=event.done?null:event
     receive(event)
    }
   }
  }catch{
   // Snapshot polling remains active while the bridge or engine reconnects.
  }finally{
   clearTimeout(timeout)
   request.abort()
   if(current(s))retry=setTimeout(()=>connect(s),Math.min(15000,500*2**Math.min(failures++,5)))
  }
 }
 function receive(event){
  if(!event)return
  if(event.type==='sync'){if(!loading)planPoll(0);return}
  const {itemId,turnId,phase,done}=event
  if(!itemId||!turnId||typeof event.text!=='string')return
  if(data?.turn?.turn_id===turnId&&data.turn.status!=='inProgress')return
  const old=live.get(itemId)
  const entry=old||{}
  Object.assign(entry,{turnId,text:event.text,phase,done})
  if(data?.turn?.turn_id===turnId)entry.observed=true
  live.set(itemId,entry)
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})
  if(done||!old){
   quickPolls=2
   if(!loading)planPoll(0)
  }
 }
 function paint(){
  if(!session||!current(session)||!live.size)return
  const pinned=$('down').hidden,pos=log.scrollTop
  for(const [key,entry] of live){
   const row=rows.get(key)
   if(row&&(row.text===entry.text||(!entry.done&&row.text.startsWith(entry.text)))){
    restore(entry)
    if(entry.done)live.delete(key)
    continue
   }
   if(!entry.text){restore(entry);continue}
   const node=entry.node??=el('div')
   if(entry.drawn!==entry.text){
    node.className=entry.phase==='commentary'?'note':'agent'
    node.replaceChildren();rich(node,entry.text)
    entry.drawn=entry.text
   }
   if(!node.isConnected){
    if(row){
     entry.hidden=[]
     for(let n=row.first;n;n=n.nextSibling){
      entry.hidden.push(n);n.style.display='none'
      if(n===row.last)break
     }
    }
    log.insertBefore(node,row?.first||log.querySelector('.submitted'))
   }
  }
  log.scrollTop=pinned?log.scrollHeight:pos
 }
 function before(view){
  sync()
  rows.clear()
  for(const [key,entry] of live){
   restore(entry)
   if(view.turn?.turn_id===entry.turnId){
    entry.observed=true
    if(view.turn.status!=='inProgress')live.delete(key)
   }else if(entry.observed)live.delete(key)
  }
 }
 function bind(key,first,last,text){
  if(key!=null)rows.set(String(key),{first,last,text})
 }
 return {before,bind,paint,sync,reset,pause}
})()
