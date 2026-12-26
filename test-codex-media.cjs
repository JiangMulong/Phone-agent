const {DatabaseSync}=require('node:sqlite')
const assert=require('node:assert/strict')
const {create,parts}=require('./codex-media.cjs')
const {prepare,digest,threshold}=require('./voice-continuation.cjs')
async function test(){
 const db=new DatabaseSync(':memory:')
 db.exec('create table thread_items(thread_id,turn_id,item_id,created_at_ms,updated_at_ordinal,rollout_ordinal,item_type,item_json,started_at_ms,completed_at_ms)')
 const add=db.prepare('insert into thread_items values(?,1,?,1,0,?,?,?,null,null)')
 const image={type:'image',url:'data:image/webp;base64,'+'YWFh'.repeat(12500)}
 const audio={type:'audio',url:'data:audio/ogg;base64,'+'QUJD'.repeat(12500)}
 const record={type:'userMessage',content:[{type:'text',text:'question'},image,audio]}
 const json=JSON.stringify(record)
 for(let i=0;i<60;i++)add.run('source',i,i,i?record.type:'',json)
 const media=create(db)
 const queued={type:'image',url:'data:image/png;base64,QUJD'}
 const pending=[{id:'q',input:[queued]}]
 const first=media.list('source',pending)
 const size=JSON.stringify(first).length
 assert(size<20000&&!JSON.stringify(first).includes('base64'))
 const [,photo,clip]=first.records[0].values
 assert.equal(clip.bytes,audio.url.length)
 assert.equal(photo.bytes,image.url.length)
 assert.equal(parts([image])[0].src,image.url)
 const key=photo.src.slice(6)
 assert.equal((await media.read('source',key)).url,image.url)
 assert.equal((await media.read('source',clip.audio.slice(6))).url,audio.url)
 const q=first.queue[0][1][0].src.slice(6)
 assert.equal((await media.read('source',q)).url,queued.url)
 await assert.rejects(media.read('other',key,async()=>[]),/失效/)
 await assert.rejects(media.read('source','../'+key),/无效/)
 const again=media.list('source',[])
 assert.equal(first.records[0].values,again.records[0].values)
 await assert.rejects(media.read('source',q),/失效/)
 const items=Array(60).fill(record)
 assert.equal(digest(items).bytes,60*(image.url.length+audio.url.length))
 assert.throws(()=>prepare(items.slice(1)),/未达到/)
 assert(!prepare(items).value.includes('base64'))
 assert(prepare([{type:'userMessage',content:[{type:'image',bytes:threshold}]}]))
 assert.equal(db.prepare('select item_json from thread_items limit 1').get().item_json,json)
 for(let i=0;i<5;i++)media.list('other'+i,[])
 assert.equal((await media.read('source',key,async()=>[])).url,image.url)
 db.exec('delete from thread_items')
 media.list('source',[])
 await assert.rejects(media.read('source',key),/失效/)
 media.drop('source')
 db.close()
 console.log('Codex 混合附件历史',60*json.length,'字符，引用视图',size,'字符，队列、隔离、缓存重建、阈值及旧记录通过')
}
test().catch(e=>{console.error(e);process.exitCode=1})
