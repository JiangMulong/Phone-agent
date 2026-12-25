const assert=require('node:assert/strict'),origin='http://127.0.0.1:8787'
async function api(op,id,confirmId){
 const res=await fetch(origin,{method:'POST',headers:{origin,authorization:require('fs').readFileSync(__dirname+'/.url','utf8').trim().split('#')[1]},body:JSON.stringify({op,id,confirmId})})
 const v=await res.json()
 if(v.error)throw Error(v.error)
 return v
}
;(async()=>{
 const {threadId:id}=await api('new')
 assert(id)
 console.log('test',id)
 const saved=async()=> (await api('archives')).threads.some(t=>t.id===id)
 await assert.rejects(api('delete',id),/确认/)
 await api('archive',id)
 assert(await saved())
 await api('unarchive',id)
 assert(!await saved())
 assert.equal((await api('read',id)).threadId,id)
 await api('archive',id)
 await api('delete',id,id)
 assert(!await saved())
 await assert.rejects(api('read',id),/不存在/)
 console.log('OK')
})()
