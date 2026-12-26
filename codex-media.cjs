// The app-server owns the original transcript. Keep a separate, disposable
// SQLite store for the mobile view, never modify or migrate Codex history.
const {DatabaseSync}=require('node:sqlite')
const {createHash}=require('node:crypto')
const image=s=>typeof s==='string'&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(s)
const unavailable=type=>type==='image'?'[图片暂不可用]':'[语音暂不可用]'
function parts(items,store,hosted){
 return items.map(i=>{
  if(i.type==='text')return require('./chat-files.cjs').display(i.text)
  if((i.type==='image'||i.type==='audio')&&typeof i.fileId==='string')
   return hosted?.(i.fileId,i.type==='image'?'src':'audio')??unavailable(i.type)
  const field=i.type==='image'&&image(i.url)?'src':
   i.type==='audio'&&typeof i.url==='string'&&/^data:audio\/(wav|mpeg|ogg);base64,[a-zA-Z0-9+/]+=*$/.test(i.url)?'audio':null
  if(!field)return '['+i.type+']'
  return store?{[field]:'media:'+store(i.url),bytes:i.url.length}:{[field]:i.url}
 })
}
function create(history,files){
 // Hit the large JSON column only on a new or changed user item.
 const rows=history.prepare(`select rowid,turn_id,item_id,created_at_ms,updated_at_ordinal,
  case when item_type='userMessage' or
   (item_type='' and json_extract(item_json,'$.type')='userMessage') then null else item_json end as body,
  started_at_ms,completed_at_ms from thread_items where thread_id=? order by rollout_ordinal`)
 const user=history.prepare('select item_json from thread_items where thread_id=? and rowid=?')
 const caches=new Map()
 function drop(id){
  caches.get(id)?.db.close()
  caches.delete(id)
 }
 function open(id){
  let cache=caches.get(id)
  if(cache)caches.delete(id)
  else{
   // SQLite manages the temporary file and deletes it when closed.
   const db=new DatabaseSync('')
   db.exec('create table media(ref text primary key,url text not null)')
   cache={db,save:db.prepare('insert or ignore into media values(?,?)'),messages:new Map(),refs:new Set()}
  }
  caches.set(id,cache)
  if(caches.size>4)drop(caches.keys().next().value)
  return cache
 }
 function placeholder(id,fileId){
  try{if(files?.wasRemoved?.(id,fileId))return '[本机附件已清理]'}catch{}
 }
 function inline(id,items){
  const data=new Map()
  return parts(items,null,(fileId,field)=>{
   if(!data.has(fileId)){
    let url
    try{
     const info=files?.lookup(id,fileId)
     if(info)url=files.read(id,info.ref)
    }catch{}
    data.set(fileId,url)
   }
   const url=data.get(fileId)
   if(url)return {[field]:url}
   return placeholder(id,fileId)
  })
 }
 function list(id,queue=[]){
  const cache=open(id),messages=new Map(),refs=new Set(),records=[]
  // Keep file references independent of the inline cache: identical content
  // may belong to both, but only inline occurrences count towards rollover.
  const hostedRefs=new Set(),metadata=new Map()
  let missing=false
  function hosted(fileId,field){
   if(!metadata.has(fileId)){
    try{metadata.set(fileId,files?.lookup(id,fileId))}catch{metadata.set(fileId,null)}
   }
   const info=metadata.get(fileId)
   if(!info){missing=true;return placeholder(id,fileId)}
   hostedRefs.add(info.ref)
   return {[field]:'media:'+info.ref,bytes:info.bytes,hosted:true}
  }
  function store(url){
   const ref=createHash('sha256').update(url).digest('hex')
   if(!cache.refs.has(ref)&&!refs.has(ref))cache.save.run(ref,url)
   refs.add(ref)
   return ref
  }
  for(const row of rows.iterate(id)){
   if(row.body===null){
    const key=JSON.stringify([row.rowid,row.turn_id,row.item_id,row.created_at_ms,row.updated_at_ordinal])
    let values=cache.messages.get(key)
    missing=false
    if(!values)values=parts(JSON.parse(user.get(id,row.rowid).item_json).content,store,hosted)
    else for(const v of values)if(v?.bytes)(v.hosted?hostedRefs:refs).add((v.src||v.audio).slice(6))
    if(!missing)messages.set(key,values)
    records.push({type:'userMessage',values,...(missing?{missingMedia:true}:{})})
   }else{
    const item=JSON.parse(row.body)
    if(item.type==='contextCompaction'&&row.completed_at_ms!=null&&row.started_at_ms!=null)item.compactionMs=row.completed_at_ms-row.started_at_ms
    records.push(item)
   }
  }
  const pending=queue.map(q=>[q.id,parts(q.input,store,hosted)])
  for(const ref of cache.refs)if(!refs.has(ref))cache.db.prepare('delete from media where ref=?').run(ref)
  Object.assign(cache,{messages,refs,hostedRefs})
  return {records,queue:pending}
 }
 async function read(id,ref,queued){
  if(typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref))throw Error('附件引用无效')
  if(!caches.has(id))list(id,await queued?.())
  const cache=caches.get(id)
  if(cache.refs.has(ref))return {url:cache.db.prepare('select url from media where ref=?').get(ref).url}
  if(cache.hostedRefs.has(ref)){
   try{
    const url=files.read(id,ref)
    if(url)return {url}
   }catch{throw Error('本机附件读取失败')}
  }
  throw Error('附件已失效，请刷新对话')
 }
 return {list,read,inline,drop}
}
module.exports={create,image,parts}
