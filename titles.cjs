// Naming an empty project chat makes its project assignment durable before turn one.
const placeholder=/^新对话 · \d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}$/
function draftName(){
 return '新对话 · '+new Date().toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
}
function fromText(value){
 const lines=(value||'').trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
 const text=lines.find(line=>!line.startsWith('```'))||''
 const plain=text.replace(/^#{1,6}\s+/,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
 .replace(/\*\*|`/g,'').replace(/\s+/g,' ').trim()
 const topic=plain.replace(/^(?:麻烦你?|请你?|能不能|可以)?(?:帮我|为我)(?=.{4})/u,'')
 const first=topic.split(/[。！？]/u)[0].trim()
 const chars=Array.from(first.length>=4?first:topic)
 return chars.length>32?chars.slice(0,32).join('').trimEnd()+'…':chars.join('')
}
function display(row){
 if(row.name&&!placeholder.test(row.name))return row.name
 return fromText(row.title)||row.name||'未命名对话'
}
function format(rows){
 for(const row of rows){
 row.title=display(row)
 delete row.name
 }
 return rows
}
function naming(db,rpc){
 const lookup=db.prepare('select name,title from threads where id=?')
 const writes=new Map()
 function serial(id,work){
 const job=(writes.get(id)||Promise.resolve()).catch(()=>{}).then(work)
 writes.set(id,job)
 return job.finally(()=>{if(writes.get(id)===job)writes.delete(id)})
 }
 function rename(threadId,name){
 return serial(threadId,()=>rpc('thread/name/set',{threadId,name}))
 }
 function afterStart(threadId,text,hasImages){
 return serial(threadId,async()=>{
 const row=lookup.get(threadId)
 if(row?.name&&!placeholder.test(row.name))return
 // An ordinary thread already has a native title. Keep its automatic naming enabled.
 if(!row?.name&&row?.title?.trim())return
 const name=fromText(row?.title||text)||(hasImages?'图片对话':'')
 if(name&&!placeholder.test(name))await rpc('thread/name/set',{threadId,name})
 }).catch(()=>{console.warn('自动命名未完成，保留原生标题')})
 }
 return {rename,afterStart}
}
module.exports={draftName,display,format,naming}
