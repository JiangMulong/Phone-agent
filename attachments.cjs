const {Worker}=require('node:worker_threads')
const {randomUUID,createHash}=require('node:crypto')
const fs=require('node:fs')
const unavailable='附件索引不可用，请检查存储空间或重建索引'
function refresh(options){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(require.resolve('./attachment-index.cjs'),{workerData:{...options,attachmentIndex:true}})
  const fail=()=>reject(Error(unavailable))
  worker.once('message',result=>result.error?fail():resolve(result))
  worker.once('error',fail)
  worker.once('exit',fail)
 })
}
// One reader per bridge serializes large responses, then exits after a burst.
function reader(home){
 let worker,idle,seq=0
 const pending=new Map()
 function open(){
  const w=new Worker(require.resolve('./attachment-index.cjs'),{workerData:{attachmentReader:true,home}})
  const fail=()=>{
   if(w!==worker)return
   worker=null
   for(const p of pending.values())p.reject()
   pending.clear()
  }
  w.once('error',fail)
  w.once('exit',fail)
  w.on('message',({seq,value})=>{
   const p=pending.get(seq)
   if(!p||worker!==w)return
   pending.delete(seq)
   if(value)p.resolve(value)
   else p.reject()
   if(!pending.size)idle=setTimeout(()=>{if(worker===w){worker=null;w.terminate()}},1800)
  })
  return w
 }
 return row=>new Promise((resolve,reject)=>{
  if(pending.size>=12)return reject()
  clearTimeout(idle)
  worker??=open()
  pending.set(++seq,{resolve,reject})
  worker.postMessage({seq,row})
 })
}
// Never silently rebind an older tab's selection after another tab refreshes.
function handle(row){
 return createHash('sha256').update(JSON.stringify([row.key,row.version,row.type,row.name,row.status])).digest('hex')
}
function visible({key,engine,thread,title,projectId,archived,name,type,size,time,physical,status,removable,source,messageIndex,digest,estimated}){
 return {key,engine,thread,title,projectId,archived,name,type,size,time,physical,status,removable,source,messageIndex,digest,estimated}
}
function create(native,home=fs.realpathSync(process.env.HOME),run=refresh){
 let snapshot,byKey=new Map(),busy=false,plan,generation=0
 const read=reader(home)
 let tail=Promise.resolve()
 function schedule(options){
  const result=tail.then(()=>run({home,...options}))
  tail=result.catch(()=>{})
  return result
 }
 function row(key){
  const item=byKey.get(key)
  if(!item||item.status!=='ok')throw Error('附件不可用，请刷新')
  return item
 }
 async function check(rows,commit){
  try{await native().cleanAttachments(rows,commit)}
  catch{throw Error('无法清理。请核对副本未共享，且所属 Codex 对话在线、空闲、无排队并有已完成的历史消息。')}
 }
 async function manage({action,key,keys,token,autoClear}){
  const stamp=generation
  if(action==='read'){
   try{
    const result=await read(row(key))
    if(stamp!==generation)throw Error()
    return result
   }
   catch{throw Error('附件已变化或不可读取，请刷新')}
  }
  if(busy)throw Error('附件管理正在处理其他请求，请稍后刷新')
  busy=true
  try{
   if(action==='list'&&snapshot)return snapshot
   if(['refresh','list','rebuild','duplicates','clearCache'].includes(action)){
    let result
    try{result=await schedule({action,autoClear:autoClear===true})}
    catch{throw Error(unavailable)}
    if(stamp!==generation)throw Error('对话已变化，请刷新')
    if(action==='clearCache'){
     if(snapshot)snapshot.cacheBytes=result.cacheBytes
     return result
    }
    byKey=new Map(result.rows.map(r=>[handle(r),r]))
    snapshot={...result,rows:Array.from(byKey,([key,r])=>({...visible(r),key}))}
    return snapshot
   }
   if(action==='plan'){
    if(!Array.isArray(keys)||!keys.length||keys.length>50||new Set(keys).size!==keys.length)
     throw Error('每次请选择 1 至 50 个不同附件')
    const rows=keys.map(row)
    if(rows.some(r=>!r.removable||r.archived||r.engine!=='codex'||r.source!=='history'||!r.file||!r.ref))
     throw Error('包含受保护的副本，无法清理')
    if(new Set(rows.map(r=>r.thread)).size>10)throw Error('每次最多选择 10 个对话')
    await check(rows,false)
    if(stamp!==generation)throw Error('对话已变化，请刷新')
    plan={token:randomUUID(),until:Date.now()+90000,rows}
    return {token:plan.token,count:rows.length,bytes:rows.reduce((sum,r)=>sum+r.size,0)}
   }
   if(action==='remove'){
    if(!plan||plan.token!==token||Date.now()>plan.until)throw Error('清理确认已失效，请重新选择')
    const {rows}=plan
    plan=null
    await check(rows,true)
    generation++;snapshot=null
    byKey.clear()
    return {count:rows.length}
   }
   throw Error('附件操作无效')
  }finally{busy=false}
 }
 manage.update=(engine,thread)=>{
  snapshot=null
  return schedule({action:'update',engine,thread}).finally(()=>{snapshot=null})
 }
 manage.forget=(engine,thread)=>{
  generation++;snapshot=null;plan=null
  for(const [key,r] of byKey)if(r.thread===thread&&r.engine===engine)byKey.delete(key)
  return schedule({action:'forget',engine,thread})
 }
 return manage
}
module.exports={create,refresh}
