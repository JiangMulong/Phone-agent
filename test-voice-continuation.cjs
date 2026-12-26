const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {once}=require('node:events'),{spawn}=require('node:child_process')
const sleep=require('node:timers/promises').setTimeout
const {continueChat,digest}=require('./voice-continuation.cjs')
async function test(){
 const requests=[]
 const records=Array.from({length:10},(_,i)=>({type:'userMessage',content:[{type:'text',text:'question-'+i}]}))
 const summary=digest([...records,{type:'commandExecution',command:'not-in-summary'}]).value
 assert(!summary.includes('question-1')&&summary.includes('question-2')&&!summary.includes('not-in-summary'))
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/continuation-')
 let backend
 const model=http.createServer(async(req,res)=>{
  let body=''
  for await(const chunk of req)body+=chunk
  requests.push(JSON.stringify(JSON.parse(body).input))
  res.writeHead(200,{'content-type':'text/event-stream'})
  const response={id:'mock',object:'response',status:'completed',output:[],usage:{input_tokens:100,output_tokens:1,total_tokens:101}}
  const emit=m=>res.write('data: '+JSON.stringify(m)+'\n\n')
  emit({type:'response.created',response:{...response,status:'in_progress'}})
  emit({type:'response.output_item.done',output_index:0,item:{type:'message',role:'assistant',id:'mock-message',content:[{type:'output_text',text:'summary'}]}})
  emit({type:'response.completed',response})
  res.end()
 })
 try{
  model.listen(0,'127.0.0.1');await once(model,'listening')
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${model.address().port}/v1"
wire_api="responses"
`)
  const env={HOME:dir,CODEX_HOME:dir,TMPDIR:dir,PATH:process.env.PATH,PREFIX:process.env.PREFIX}
  backend=spawn('codex',['app-server'],{cwd:dir,env,stdio:['pipe','pipe','ignore']})
  const pending=new Map(),turns=[]
  let id=0
  const send=m=>backend.stdin.write(JSON.stringify(m)+'\n')
  const call=(method,params)=>new Promise((resolve,reject)=>{
   pending.set(++id,{resolve,reject})
   send({method,id,params})
  })
  require('node:readline').createInterface({input:backend.stdout}).on('line',s=>{
   const m=JSON.parse(s),p=pending.get(m.id)
   if(p){pending.delete(m.id);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result)}
   if(m.method==='turn/completed')turns.push(m.params.turn)
  })
  await call('initialize',{clientInfo:{name:'test',version:'1'},capabilities:{experimentalApi:true}})
  send({method:'initialized'})
  const {project}=await call('project/create',{name:'sample',roots:[{path:dir}],idempotencyKey:crypto.randomUUID()})
  const {thread}=await call('thread/start',{cwd:dir,projectId:project.id,modelProvider:'localtest',sandbox:'read-only'})
  const threadId=thread.id
  const b=Buffer.alloc(48*48000+44)
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40)
  const audio={type:'audio',url:'data:audio/wav;base64,'+b.toString('base64')}
  const text=text=>({type:'text',text,text_elements:[]})
  const {turn}=await call('turn/start',{threadId,input:[text('previous question'),audio,audio]})
  for(let i=0;i<100&&!turns.length;i++)await sleep(50)
  assert.equal(turns[0]?.status,'completed')
  const history=new (require('node:sqlite').DatabaseSync)(dir+'/thread_history_1.sqlite',{readOnly:true})
  const latest=history.prepare('select turn_id from thread_turns where thread_id=? order by rollout_ordinal desc limit 1')
  const args={threadId,history,latest,turnId:turn.id,input:[text('current request')],title:'sample'}
  await assert.rejects(continueChat(call,{...args,turnId:'stale'}),/变化/)
  let bound
  const request=continueChat(call,{...args,bindFiles:id=>{bound=id}})
  await assert.rejects(continueChat(call,args),/准备续聊/)
  const result=await request
  for(let i=0;i<100&&turns.length<2;i++)await sleep(50)
  assert.equal(turns[1]?.status,'completed')
  assert(result.continuedThreadId!==threadId)
  assert.equal(bound,result.continuedThreadId)
  const next=await call('thread/read',{threadId:result.continuedThreadId,includeTurns:false})
  assert.equal(next.thread.projectId,project.id)
  assert.equal(latest.get(threadId).turn_id,turn.id)
  assert(requests[0].includes('input_audio'))
  assert(!requests[1].includes('data:audio'))
  assert(requests[1].includes('previous question'))
  assert(requests[1].includes('summary'))
  assert(requests[1].includes('current request'))
  const media=require('./codex-media.cjs').create(history)
  const view=media.list(threadId,[])
  const clip=view.records.find(r=>r.type==='userMessage').values.find(p=>p.audio)
  assert.equal(clip.bytes,audio.url.length)
  assert.equal((await media.read(threadId,clip.audio.slice(6))).url,audio.url)
  assert(!JSON.stringify(view).includes('data:audio'))
  media.drop(threadId)
  const probe=await call('thread/start',{cwd:dir,modelProvider:'localtest',sandbox:'read-only'})
  await call('turn/start',{threadId:probe.thread.id,input:[text('reference test'),{type:'image',fileId:'file-testimage'},{type:'audio',fileId:'file-testaudio'}]})
  for(let i=0;i<100&&turns.length<3;i++)await sleep(50)
  assert.equal(turns[2]?.status,'completed')
  assert(requests[2].includes('file-testimage')&&requests[2].includes('file-testaudio'))
  console.log('原对话保留，续聊请求收到文字背景和新问题，未带入旧录音')
  history.close()
 }finally{
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const done=once(backend,'close');backend.kill();await done}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
