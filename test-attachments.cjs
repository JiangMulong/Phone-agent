const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os')
const {DatabaseSync}=require('node:sqlite'),{randomUUID,createHash}=require('node:crypto')
const home=fs.realpathSync(fs.mkdtempSync(os.tmpdir()+'/attachment-manager-')),before=process.env.HOME
process.env.HOME=home
const root=home+'/.local/share/phone-agent',id=randomUUID()
const files=require('./codex-files.cjs').create()
const url='data:image/png;base64,YWJj',ref=createHash('sha256').update(url).digest('hex')
const file='file-demo',other=randomUUID()
let state,db,history
async function test(){
 fs.mkdirSync(home+'/.codex')
 state=new DatabaseSync(home+'/.codex/state_5.sqlite')
 state.exec('CREATE TABLE threads(id,name,title,archived,updated_at,project_id)')
 state.prepare("INSERT INTO threads VALUES(?,'样例','',0,100,'')").run(id)
 files.lookup(id,file)
 db=new DatabaseSync(root+'/codex-files/files.sqlite')
 db.prepare('INSERT INTO media VALUES(?,?)').run(ref,url)
 db.prepare('INSERT INTO links VALUES(?,?,?,?,?)').run(id,file,ref,url.length,12345)
 history=new DatabaseSync(':memory:')
 history.exec("CREATE TABLE thread_turns(thread_id,turn_id,status);CREATE TABLE thread_items(thread_id,turn_id,item_json,item_type)")
 history.prepare("INSERT INTO thread_turns VALUES(?,'t','completed')").run(id)
 const item={type:'userMessage',content:[{type:'image',fileId:file}]}
 const latest=history.prepare('SELECT * FROM thread_turns WHERE thread_id=?')
 let active=false,queue=[],dropped=0
 const rpc=async op=>{
  if(op==='thread/loaded/list')return {data:[id]}
  if(op==='thread/read')return {thread:{id,status:{type:active?'active':'idle'}}}
  assert.equal(op,'thread/queue/list')
  return {data:queue}
 }
 const cleanAttachments=require('./attachment-clean.cjs')({files,state,history,latest,rpc,locks:new Set(),drop:()=>dropped++})
 const dispatch=require('./engine-router.cjs')(()=>assert.fail(),()=>({cleanAttachments,api:async request=>{
  if(request.op==='delete')return require('./chat-files.cjs').remove(root+'/codex-documents',request.id)
  if(request.op==='sendFiles')return {ok:true}
  assert.fail()
 }}))
 const call=(action,params={})=>dispatch({op:'attachments',action,...params})
 const doc=require('./chat-files.cjs').prepare({id,text:'',documents:[{name:'重复.txt',base64:'YWJj'}]})
 const first=doc(root+'/codex-documents'),second=doc(root+'/codex-documents')
 const paths=[first,second].map(o=>o.text.split(' → ')[1])
 assert.notEqual(fs.statSync(paths[0]).ino,fs.statSync(paths[1]).ino)
 const result=await call('refresh')
 assert.equal(result.rows.length,3)
 assert.deepEqual(result.warnings,[])
 const photo=result.rows.find(r=>r.type==='image'),keys=[photo.key]
 assert.equal(photo.time,12345)
 assert(!('file' in photo)&&!('version' in photo))
 assert.equal((await call('read',{key:photo.key})).base64,'YWJj')
 await assert.rejects(call('read',{key:'../../file'}),/附件/)
 const duplicates=(await call('duplicates')).rows.filter(r=>r.type==='file')
 assert(duplicates[0].digest&&duplicates[0].digest===duplicates[1].digest)
 await assert.rejects(call('plan',{keys:[duplicates[0].key]}),/受保护/)
 await assert.rejects(call('plan',{keys}),/无法清理/)
 history.prepare("INSERT INTO thread_items VALUES(?,'t',?,'userMessage')").run(id,JSON.stringify(item))
 active=true
 await assert.rejects(call('plan',{keys}),/无法清理/)
 active=false
 const firstPlan=await call('plan',{keys})
 queue=[{}]
 await assert.rejects(call('remove',firstPlan),/无法清理/)
 queue=[]
 await assert.rejects(call('remove',firstPlan),/失效/)
 const shared=await call('plan',{keys})
 files.linkFork(id,other,[file])
 await assert.rejects(call('remove',shared),/无法清理/)
 files.remove(other)
 assert.equal(files.read(id,ref),url)
 const stale=await call('plan',{keys})
 db.exec('UPDATE links SET stamp=stamp+1')
 await assert.rejects(call('remove',stale),/无法清理/)
 db.exec('UPDATE links SET stamp=stamp-1')
 const confirmed=await call('plan',{keys})
 assert.equal(confirmed.bytes,url.length)
 await assert.rejects(call('remove',{token:'invalid'}),/失效/)
 assert.deepEqual(await call('remove',confirmed),{count:1})
 assert.equal(dropped,1)
 assert(files.wasRemoved(id,file))
 assert(!files.read(id,ref))
 await assert.rejects(call('remove',confirmed),/失效/)
 assert.equal((await call('refresh')).rows.find(r=>r.type==='image').status,'removed')
 const index=root+'/attachments/index.sqlite'
 assert.equal(fs.statSync(index).mode&0o777,0o600)
 fs.writeFileSync(index,'damaged database')
 await assert.rejects(call('refresh'),/重建/)
 assert.equal((await call('rebuild')).rows.length,3)
 assert.equal((await call('clearCache')).cacheBytes,0)
 files.remove(id)
 first.discard()
 assert.equal((await call('refresh')).rows.length,1)
 const oldKey=(await call('list')).rows[0].key
 fs.writeFileSync(paths[1],'edited')
 await assert.rejects(call('read',{key:(await call('list')).rows[0].key}),/变化/)
 const updated=await call('refresh')
 assert.notEqual(updated.rows[0].key,oldKey)
 await assert.rejects(call('read',{key:oldKey}),/变化/)
 // A partial update cannot evict another conversation. No raw titles or filenames in the index.
 const secondId=randomUUID()
 state.prepare("INSERT INTO threads VALUES(?,'其他','',0,100,'')").run(secondId)
 require('./chat-files.cjs').prepare({id:secondId,text:'',documents:[{name:'不落索引.txt',base64:'YQ=='}]})(root+'/codex-documents')
 await dispatch({op:'sendFiles',id:secondId})
 await call('clearCache')
 function refs(){
  const check=new DatabaseSync(index,{readOnly:true})
  try{return check.prepare('SELECT * FROM refs').all()}finally{check.close()}
 }
 assert.equal(refs().length,2)
 assert(!JSON.stringify(refs()).includes('不落索引'))
 assert.equal((await call('list')).rows.length,2)
 await dispatch({op:'delete',id:secondId})
 assert.equal(refs().length,1)
 assert.equal((await call('list')).rows.length,1)
 fs.unlinkSync(index)
 fs.symlinkSync(paths[1],index)
 await assert.rejects(call('rebuild'),/重建/)
 assert.equal(fs.readFileSync(paths[1],'utf8'),'edited')
 console.log('附件管理模拟通过：后台索引、重复检查、确认、防重放、任务/队列/共享保护、占位、损坏重建与路径保护')
}
test().finally(()=>{
 files.close();db?.close();state?.close();history?.close()
 process.env.HOME=before
 fs.rmSync(home,{recursive:true,force:true})
})
