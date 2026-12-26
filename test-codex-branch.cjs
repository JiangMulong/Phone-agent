const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {once}=require('node:events'),{spawn}=require('node:child_process')
const sleep=require('node:timers/promises').setTimeout
async function test(){
 const branches=require('./branches.cjs'),requests=[]
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/branch-')
 let backend,failNext=false
 const model=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;requests.push(body)
  if(failNext){
   failNext=false
   res.writeHead(400,{'content-type':'application/json'})
   res.end(JSON.stringify({error:{type:'invalid_request_error',message:'simulated rejection'}}))
   return
  }
  res.writeHead(200,{'content-type':'text/event-stream'})
  const response={id:'mock',object:'response',status:'completed',output:[],usage:{input_tokens:10,output_tokens:1,total_tokens:11}}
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
  const turns=[]
  async function connect(){
   backend=spawn('codex',['app-server'],{cwd:dir,env,stdio:['pipe','pipe','ignore']})
   const pending=new Map()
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
   return call
  }
  let call=await connect()
  const {thread}=await call('thread/start',{cwd:dir,modelProvider:'localtest',sandbox:'read-only'})
  const threadId=thread.id
  const store=branches.store(dir+'/branches')
  const branch={name:'branch-test',items:[['user',['test-prefix-324']],['agent','test-answer-738']]}
  store.save(threadId,branch)
  await call('thread/name/set',{threadId,name:branch.name})
  for(const text of ['first','next']){
   const start=turns.length
   await call('turn/start',{threadId,input:[{type:'text',text,text_elements:[]}],...branches.initialContext(store.get(threadId),turns[0])})
   for(let i=0;i<120&&turns.length===start;i++)await sleep(50)
   assert.equal(turns[start]?.status,'completed')
   for(const marker of ['test-prefix-324','test-answer-738'])assert.equal(requests.at(-1).split(marker).length,2)
  }
  const db=new (require('node:sqlite').DatabaseSync)(dir+'/thread_history_1.sqlite',{readOnly:true})
  assert.deepEqual(db.prepare("select item_type from thread_items order by rollout_ordinal").all().map(r=>r.item_type),['userMessage','agentMessage','userMessage','agentMessage'])
  console.log('Codex 分支背景仅注入一次、两轮上下文及可见历史通过')
  for(const restart of [false,true]){
   const {thread:retry}=await call('thread/start',{cwd:dir,modelProvider:'localtest',sandbox:'read-only'})
   const markers=['test-prefix-324','test-answer-738','file-test-image-741','file-test-audio-542','failed-question-567']
   const first=[{type:'image',fileId:markers[2]},{type:'audio',fileId:markers[3]},{type:'text',text:markers[4],text_elements:[]}]
   const start=turns.length,base=requests.length
   failNext=true
   await call('turn/start',{threadId:retry.id,input:first,...branches.initialContext(branch)})
   for(let i=0;i<120&&turns.length===start;i++)await sleep(50)
   assert.equal(turns[start]?.status,'failed')
   const readItems=()=>db.prepare("select item_type from thread_items where thread_id=? order by rollout_ordinal").all(retry.id).map(r=>r.item_type)
   assert.deepEqual(readItems(),['userMessage'])
   assert.equal(requests.length,base+1)
   for(const m of markers)assert.equal(requests.at(-1).split(m).length,2,m)
   if(restart){
    const done=once(backend,'close')
    backend.kill();await done
    call=await connect()
    await call('thread/resume',{threadId:retry.id,excludeTurns:true})
   }
   await call('turn/start',{threadId:retry.id,input:[{type:'text',text:'second-attempt',text_elements:[]}]})
   for(let i=0;i<120&&turns.length===start+1;i++)await sleep(50)
   assert.equal(turns[start+1]?.status,'completed')
   assert.equal(requests.length,base+2)
   assert.deepEqual(readItems(),['userMessage','userMessage','agentMessage'])
   for(const m of [...markers,'second-attempt'])assert.equal(requests.at(-1).split(m).length,2,m)
   console.log('Codex 首轮 HTTP 400 无输出，'+(restart?'重启恢复后':'原会话内')+'续聊保留背景、图片和语音引用，无重复')
  }
  db.close()
  store.remove(threadId)
  assert.equal(store.get(threadId),undefined)
 }finally{
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const done=once(backend,'close');backend.kill();await done}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e.message);process.exitCode=1})
