// Exercise a real isolated app-server against a loopback-only Responses endpoint.
// A successful turn/steer acknowledgement alone does not prove model delivery.
const fs=require('node:fs'),http=require('node:http'),os=require('node:os')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const {valid,compress}=require('./voice.cjs')

function tone(){
 const b=Buffer.alloc(48044)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28)
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40)
 for(let i=0;i<24000;i++)b.writeInt16LE(Math.round(Math.sin(i*.1)*4096),44+i*2)
 return 'data:audio/wav;base64,'+b.toString('base64')
}

async function verify(retry,opus=false,direct=false){
 const url=opus?await compress(tone()):tone()
 const queued=opus&&retry
 assert(valid(url))
 const dir=fs.mkdtempSync(os.tmpdir()+'/voice-steer-')
 let release,started,completed,rejectFailure,child,done,timer
 const first=new Promise(r=>started=r),hold=new Promise(r=>release=r)
 const finished=new Promise(r=>completed=r)
 const failure=new Promise((_,reject)=>rejectFailure=reject)
 const requests=[],turns=[],replies=new Map()
 const server=http.createServer(async(req,res)=>{
  try{
   let body=''
   for await(const chunk of req)body+=chunk
   const input=JSON.parse(body).input
   const clips=input.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(x=>x.type==='input_audio')
   requests.push(clips.length===0?'text':clips.length===1&&clips[0].audio_url===url?'audio':'unexpected')
   if(requests.length===1){
    started()
    await hold
    if(retry){
     res.writeHead(503,{'content-type':'application/json'})
     res.end(JSON.stringify({error:{message:'simulated outage'}}))
     return
    }
   }
   res.writeHead(200,{'content-type':'text/event-stream'})
   const response={id:'mock-'+requests.length,status:'completed',object:'response',output:[]}
   const emit=obj=>res.write('data: '+JSON.stringify(obj)+'\n\n')
   emit({type:'response.created',response:{...response,status:'in_progress'}})
   emit({type:'response.completed',response})
   res.end()
  }catch(e){res.destroy();rejectFailure(e)}
 })
 try{
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${server.address().port}/v1"
wire_api="responses"
request_max_retries=${retry?1:0}
stream_max_retries=0
`)
  child=spawn('codex',['app-server'],{cwd:dir,env:{PATH:process.env.PATH,PREFIX:process.env.PREFIX,HOME:dir,CODEX_HOME:dir,TMPDIR:dir},stdio:['pipe','pipe','ignore']})
  done=new Promise(resolve=>child.once('close',resolve))
  child.once('error',rejectFailure)
  child.stdin.on('error',rejectFailure)
  done.then(()=>rejectFailure(Error('测试后台提前退出')))
  let seq=0
  const send=m=>child.stdin.write(JSON.stringify(m)+'\n')
  function call(method,params){
   return new Promise(resolve=>{
    replies.set(++seq,{method,resolve})
    send({id:seq,method,params})
   })
  }
  createInterface({input:child.stdout}).on('line',line=>{
   let m
   try{m=JSON.parse(line)}catch{return rejectFailure(Error('后台响应格式无效'))}
   const p=replies.get(m.id)
   if(p){
    replies.delete(m.id)
    if(m.error)return rejectFailure(Error(p.method+' failed '+m.error.code))
    p.resolve(m.result)
   }
   if(m.method==='turn/started')turns.push(m.params.turn.id)
   if(m.method==='turn/completed')completed(m.params.turn)
  })
  timer=setTimeout(()=>rejectFailure(Error('语音插入回环测试超时')),20000)
  await Promise.race([failure,(async()=>{
   await call('initialize',{clientInfo:{name:'voice_steer_test',version:'1'},capabilities:{experimentalApi:true}})
   send({method:'initialized'})
   const {thread,modelProvider}=await call('thread/start',{cwd:dir,ephemeral:!queued,modelProvider:'localtest',model:'gpt-6.3-astra',sandbox:'read-only'})
   assert.equal(modelProvider,'localtest')
   const input=[{type:'audio',url}],clientUserMessageId=randomUUID()
   const {turn}=await call('turn/start',{threadId:thread.id,input:direct?input:[{type:'text',text:'sample',text_elements:[]}]})
   await first
   if(queued){
    const {queuedSubmission}=await call('thread/queue/add',{threadId:thread.id,input,clientUserMessageId})
    await require('./queue-steer.cjs')(call,{threadId:thread.id,turnId:turn.id,qid:queuedSubmission.id})
   }else if(!direct){
    const ack=await call('turn/steer',{threadId:thread.id,expectedTurnId:turn.id,input,clientUserMessageId})
    assert(ack.turnId===turn.id)
   }
   release()
   const result=await finished
   assert(turns.length===1&&turns[0]===turn.id&&result.id===turn.id)
   assert.equal(result.status,'completed')
   assert.deepEqual(requests,direct?['audio']:retry?['text','text','audio']:['text','audio'])
   console.log('Codex '+(opus?'Opus':'WAV')+' '+(direct?'原音发送':queued?'排队后插入':'原音插入')+(retry?'（首个请求 503 后重试）':'')+'通过，同一轮模型收到完整音频并正常结束')
  })()])
 }finally{
  clearTimeout(timer)
  release()
  if(child){child.kill();await done}
  server.close();server.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
async function run(){
 await verify(false,true,true)
 for(const opus of [false,true])for(const retry of [false,true])await verify(retry,opus)
}
run().catch(e=>{console.error(e.message.slice(0,240));process.exitCode=1})
