const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const {createHash}=require('node:crypto')
const {create}=require('./codex-media.cjs')
const {digest}=require('./voice-continuation.cjs')
const hash=url=>createHash('sha256').update(url).digest('hex')
async function test(){
 const db=new DatabaseSync(':memory:')
 db.exec('create table thread_items(thread_id,turn_id,item_id,created_at_ms,updated_at_ordinal,rollout_ordinal,item_type,item_json,started_at_ms,completed_at_ms)')
 const add=db.prepare("insert into thread_items values(?,1,?,1,0,?,'userMessage',?,null,null)")
 const photo='data:image/webp;base64,QUJD',audio='data:audio/ogg;base64,YWFh'
 const queued='data:image/png;base64,QUJD'
 const local=new Map([['photo',photo],['voice',audio],['queue',queued]])
 let reads=0,lookups=0
 const media=create(db,{
  lookup(id,fileId){
   lookups++
   const url=id==='thread'&&local.get(fileId)
   return url?{ref:hash(url),bytes:url.length}:null
  },
  read(id,ref){
   reads++
   assert.equal(id,'thread')
   return [...local.values()].find(url=>hash(url)===ref)
  }
 })
 const image={type:'image',fileId:'photo'},clip={type:'audio',fileId:'voice'}
 const msg={type:'userMessage',content:[image,clip,clip,{type:'image',url:photo}]}
 const pending=[{id:'queue',input:[{type:'image',fileId:'queue'},clip]}]
 add.run('thread',1,1,JSON.stringify(msg))
 add.run('thread',2,2,JSON.stringify({type:'userMessage',content:[clip]}))
 add.run('other',1,1,JSON.stringify({type:'userMessage',content:[image,clip]}))
 const first=media.list('thread',pending)
 assert.equal(lookups,3)
 assert.equal(reads,0)
 const [hosted,recording,duplicate,inline]=first.records[0].values
 assert.deepEqual(hosted,{src:'media:'+hash(photo),bytes:photo.length,hosted:true})
 assert.deepEqual(recording,{audio:'media:'+hash(audio),bytes:audio.length,hosted:true})
 assert.deepEqual(duplicate,recording)
 assert.deepEqual(inline,{src:hosted.src,bytes:photo.length})
 assert.equal(digest([msg]).bytes,photo.length)
 assert.deepEqual(first.queue[0][1][0],{src:'media:'+hash(queued),bytes:queued.length,hosted:true})
 assert(!JSON.stringify(first).includes('base64'))
 assert.deepEqual(media.list('thread',pending),first)
 assert.equal(reads,0)
 assert.equal((await media.read('thread',hash(photo))).url,photo)
 assert.equal(reads,0)
 assert.equal((await media.read('thread',hash(audio))).url,audio)
 assert.equal((await media.read('thread',hash(queued))).url,queued)
 assert.equal(reads,2)
 assert.deepEqual(media.inline('thread',msg.content),[{src:photo},{audio},{audio},{src:photo}])
 assert.equal(reads,4)
 assert.deepEqual(media.inline('other',[image,clip]),['[图片暂不可用]','[语音暂不可用]'])
 assert.deepEqual(media.list('other').records[0].values,media.inline('other',[image,clip]))
 await assert.rejects(media.read('other',hash(photo)),/失效/)
 media.list('thread')
 await assert.rejects(media.read('thread',hash(queued)),/失效/)
 db.exec("delete from thread_items where thread_id='thread' and item_id=1")
 media.list('thread')
 await assert.rejects(media.read('thread',hash(photo)),/失效/)
 assert.equal((await media.read('thread',hash(audio))).url,audio)
 media.drop('thread')
 assert.equal((await media.read('thread',hash(audio),async()=>[])).url,audio)
 media.drop('thread')
 media.drop('other')
 const broken=create(db,{lookup(){throw Error('offline')},wasRemoved(){throw Error('offline')}})
 assert(JSON.stringify(broken.list('thread',pending)).includes('暂不可用'))
 assert.match(broken.inline('thread',[clip])[0],/暂不可用/)
 broken.drop('thread')
 const removed=create(db,{lookup(){},wasRemoved(){return true}})
 assert.match(removed.inline('thread',[image])[0],/已清理/)
 assert.match(JSON.stringify(removed.list('thread',pending)),/已清理/)
 removed.drop('thread')
 db.close()
 console.log('Codex fileId 历史、队列、去重、旧版显示、跨会话隔离及阈值通过')
}
test().catch(e=>{console.error(e);process.exitCode=1})
