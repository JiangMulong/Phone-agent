const fs=require('node:fs'),assert=require('node:assert/strict')
const image='data:image/png;base64,YWJj',other='data:image/png;base64,QUJD'
async function failWrite(root,target,run){
 const rename=fs.renameSync
 fs.renameSync=(from,to)=>{
  if(to.startsWith(root+'/'+target+'/'))throw Error('模拟写入失败')
  return rename(from,to)
 }
 try{await assert.rejects(run(),/模拟写入失败/)}finally{fs.renameSync=rename}
}
async function test(agy){
 const {create}=agy?require('./antigravity.cjs'):require('./claude.cjs')
 const root=fs.mkdtempSync(process.env.HOME+'/engine-save-')
 try{
  let inserts=0,refuse=false
  const jobs=[]
  const options={root,command:'mock',scratch:root+'/work',projects:()=>[],start:opts=>{
   jobs.push(opts)
   return {done:new Promise(r=>opts.end=r),insert(){
    if(refuse)throw Error('模拟拒绝')
    inserts++
   }}
  }}
  const api=create(options)
  if(!agy)await api({op:'ccSave',url:'https://example.org',key:'test-only',model:'test'})
  const {threadId:id}=await api({op:'new'})
  const call=(op,args)=>api({op,id,...args}),read=()=>call('read')
  const file=root+'/sessions/'+id,dir=root+'/images/'+id
  const initial=await read()
  await failWrite(root,'sessions',()=>call('archive'))
  await failWrite(root,'sessions',()=>call('rename',{text:'changed'}))
  assert.deepEqual(await read(),initial)
  for(const target of ['images','sessions']){
   await failWrite(root,target,()=>call('send',{text:'first',images:[image]}))
   assert.deepEqual(await read(),initial)
   assert.equal(api.activeCount(),0)
   assert.equal(jobs.length,0)
   assert.deepEqual(fs.readdirSync(root+'/sessions'),[id])
   assert.equal(fs.existsSync(dir)&&fs.readdirSync(dir).length>0,false)
  }
  await call('send',{text:'first',images:[image]})
  const active=await read(),turnId=active.turn.turn_id
  const photos=fs.readdirSync(dir)
  await failWrite(root,'sessions',()=>call('send',{text:'queue',images:[image,other]}))
  assert.deepEqual(await read(),active)
  assert.deepEqual(fs.readdirSync(dir),photos)
  jobs[0].onEvent({type:'stream_event',event:{delta:{type:'text_delta',text:'hello'}}})
  assert.equal((await read()).items.at(-1)[1],'hello')
  await call('send',{text:'queued',images:[other]})
  const queued=await read(),qid=queued.queue[0][0]
  await failWrite(root,'sessions',()=>call('cancel',{qid}))
  assert.deepEqual(await read(),queued)
  if(!agy){
   await failWrite(root,'sessions',()=>call('steer',{text:'insert',turnId}))
   await failWrite(root,'sessions',()=>call('queueSteer',{qid,turnId}))
   assert.equal(inserts,0)
   assert.deepEqual(await read(),queued)
   refuse=true
   await assert.rejects(call('queueSteer',{qid,turnId}),/模拟拒绝/)
   assert.deepEqual(await read(),queued)
   assert.equal(JSON.parse(fs.readFileSync(file)).queue.length,1)
   refuse=false
   await call('send',{text:'insert'})
   const insertedId=(await read()).queue[1][0]
   await call('queueSteer',{qid:insertedId,turnId})
   assert.equal(inserts,1)
   const restart=create(options)
   const afterCrash=await restart({op:'read',id})
   assert.match(afterCrash.items.at(-1)[1],/插入/)
   assert.deepEqual(afterCrash.queue,queued.queue)
   assert.equal(afterCrash.queuePaused,true)
   assert.equal(jobs.length,1)
  }
  jobs[0].end()
  await new Promise(setImmediate)
  const paused=await read()
  assert.equal(paused.queuePaused,true)
  await failWrite(root,'sessions',()=>call('queueResume',{qid}))
  assert.deepEqual(await read(),paused)
  assert.equal(jobs.length,1)
  await call('queueResume',{qid})
  assert.equal(jobs.length,2)
  assert.equal(jobs[1].text,'queued')
  assert.deepEqual(jobs[1].images,[other])
  jobs[1].end()
  await new Promise(setImmediate)
  assert.equal((await read()).items.filter(row=>row[0]==='user'&&row[1][0]==='queued').length,1)
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
test().then(()=>test(true)).then(()=>console.log('两种 CLI 的会话与附件写入失败、队列回退及插入恢复检查通过'))
