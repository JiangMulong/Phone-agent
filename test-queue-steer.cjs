const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),http=require('node:http')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {randomUUID}=require('node:crypto')
const queueSteer=require('./queue-steer.cjs')

async function faults(){
 const args={threadId:'example',turnId:'active',qid:'queued'}
 const q={id:args.qid,input:[{type:'text',text:'demo',text_elements:[]}],clientUserMessageId:'message',responsesapiClientMetadata:{demo:'ok'}}
 let queue=[],failure,order=[],calls=[]
 async function rpc(method,p){
  calls.push(method)
  if(method==='thread/queue/list')return {data:queue.slice()}
  if(method==='thread/queue/delete'){
   if(failure==='race')return {deleted:false}
   queue=queue.filter(item=>item.id!==p.queuedSubmissionId)
   return {deleted:true}
  }
  if(method==='turn/steer'){
   assert.equal(p.expectedTurnId,args.turnId)
   assert.deepEqual(p.input,q.input)
   assert.equal(p.clientUserMessageId,q.clientUserMessageId)
   assert.deepEqual(p.responsesapiClientMetadata,q.responsesapiClientMetadata)
   if(failure==='disconnect')throw Error('connection closed')
   if(failure)throw Object.assign(Error('rejected'),{rpcCode:-32600})
   return {turnId:args.turnId}
  }
  if(method==='thread/queue/add'){
   if(failure==='restore')throw Error('disconnected')
   const added={...p,id:'replaced'}
   if(failure==='changed')queue.reverse()
   queue.push(added)
   return {queuedSubmission:added}
  }
  if(method==='thread/queue/reorder'){order=p.queuedSubmissionIds;return {}}
  throw Error('unexpected call')
 }
 const run=()=>queueSteer(rpc,args)
 await assert.rejects(run(),/已变化/)
 for(failure of ['race','disconnect','restore','changed','reject',null]){
  queue=[{id:'a'},q,{id:'b'}];calls=[];order=[]
  if(failure==='race')await assert.rejects(run(),/撤回/)
  if(failure==='disconnect')await assert.rejects(run(),/避免重复/)
  if(failure==='restore')await assert.rejects(run(),/无法确认/)
  if(failure==='changed')await assert.rejects(run(),/顺序/)
  if(failure==='reject')await assert.rejects(run(),/已恢复排队/)
  if(!failure){
   const first=run()
   await assert.rejects(run(),/正在插入/)
   assert((await first).ok)
  }
  assert.equal(calls.filter(m=>m==='turn/steer').length,failure==='race'?0:1)
  assert.equal(calls.filter(m=>m==='thread/queue/add').length,['restore','reject','changed'].includes(failure)?1:0)
  assert.deepEqual(order,failure==='reject'?['a','replaced','b']:[])
 }
 console.log('排队插入并发、撤回竞态、断连不重发、明确拒绝恢复顺序通过')
}

async function integration(){
 const dir=fs.mkdtempSync(os.tmpdir()+'/queue-steer-')
 const b=Buffer.alloc(48044)
 b.write('RIFF');b.writeUInt32LE(48036,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28)
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(48000,40)
 const url='data:audio/wav;base64,'+b.toString('base64')
 let release,started,completed,child,done,timer
 const first=new Promise(r=>started=r),hold=new Promise(r=>release=r)
 const finished=new Promise(r=>completed=r)
 const requests=[],replies=new Map(),turns=[]
 const server=http.createServer(async(req,res)=>{
  let body=''
  for await(const chunk of req)body+=chunk
  const clips=JSON.parse(body).input.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(x=>x.type==='input_audio')
  requests.push(clips.length===0?'text':clips.length===1&&clips[0].audio_url===url?'audio':'unexpected')
  if(requests.length===1){started();await hold}
  res.writeHead(200,{'content-type':'text/event-stream'})
  const response={id:'mock-'+requests.length,status:'completed',object:'response',output:[]}
  const emit=obj=>res.write('data: '+JSON.stringify(obj)+'\n\n')
  emit({type:'response.created',response:{...response,status:'in_progress'}})
  emit({type:'response.completed',response})
  res.end()
 })
 try{
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${server.address().port}/v1"
wire_api="responses"
request_max_retries=0
stream_max_retries=0
`)
  child=spawn('codex',['app-server'],{cwd:dir,env:{PATH:process.env.PATH,PREFIX:process.env.PREFIX,HOME:dir,CODEX_HOME:dir,TMPDIR:dir},stdio:['pipe','pipe','ignore']})
  done=new Promise(resolve=>child.once('close',resolve))
  const timeout=new Promise((_,reject)=>{
   child.once('error',reject)
   child.stdin.on('error',reject)
   done.then(()=>reject(Error('测试后台提前退出')))
   timer=setTimeout(()=>reject(Error('测试超时')),20000)
  })
  let seq=0
  const send=m=>child.stdin.write(JSON.stringify(m)+'\n')
  function rpc(method,params){
   return new Promise((resolve,reject)=>{
    replies.set(++seq,{resolve,reject})
    send({id:seq,method,params})
   })
  }
  createInterface({input:child.stdout}).on('line',line=>{
   const m=JSON.parse(line),p=replies.get(m.id)
   if(p){
    replies.delete(m.id)
    if(m.error)p.reject(Object.assign(Error('RPC failed'),{rpcCode:m.error.code}))
    else p.resolve(m.result)
   }
   if(m.method==='turn/started')turns.push(m.params.turn.id)
   if(m.method==='turn/completed')completed(m.params.turn)
  })
  await Promise.race([timeout,(async()=>{
   await rpc('initialize',{clientInfo:{name:'queue_steer_test',version:'1'},capabilities:{experimentalApi:true}})
   send({method:'initialized'})
   const {thread,modelProvider}=await rpc('thread/start',{cwd:dir,modelProvider:'localtest',model:'gpt-6.3-astra',sandbox:'read-only'})
   assert.equal(modelProvider,'localtest')
   const threadId=thread.id,input=[{type:'text',text:'sample',text_elements:[]}]
   const {turn}=await rpc('turn/start',{threadId,input})
   await first
   const add=async input=>(await rpc('thread/queue/add',{threadId,input,clientUserMessageId:randomUUID()})).queuedSubmission
   const list=async()=>(await rpc('thread/queue/list',{threadId})).data
   const clip=await add([{type:'audio',url}]),tail=await add(input)
   await assert.rejects(queueSteer(rpc,{threadId,qid:clip.id,turnId:'invalid'}),/已恢复排队/)
   const restored=await list()
   assert(restored.length===2&&restored[0].clientUserMessageId===clip.clientUserMessageId&&restored[1].id===tail.id)
   await queueSteer(rpc,{threadId,qid:restored[0].id,turnId:turn.id})
   const remaining=await list()
   assert(remaining.length===1&&remaining[0].id===tail.id)
   await rpc('thread/queue/delete',{threadId,queuedSubmissionId:tail.id})
   release()
   const result=await finished
   assert(turns.length===1&&turns[0]===turn.id&&result.id===turn.id&&result.status==='completed')
   assert.deepEqual(requests,['text','audio'])
   console.log('隔离 Codex 排队恢复、原音同轮插入、回环模型只收到一次原音通过')
  })()])
 }finally{
  clearTimeout(timer);release()
  if(child){child.kill();await done}
  server.close();server.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
faults().then(integration).catch(e=>{console.error(e.message.slice(0,160));process.exitCode=1})
