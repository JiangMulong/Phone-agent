const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {once}=require('node:events'),{spawn}=require('node:child_process')
const sleep=require('node:timers/promises').setTimeout
async function test(auto){
 const inbox=require('./prompts.cjs').inbox(()=>{})
 const seen=[]
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/compact-')
 let backend,hold=false,release
 const model=http.createServer(async(req,res)=>{
  req.resume()
  if(hold&&!release)await new Promise(ok=>release=ok)
  res.writeHead(200,{'content-type':'text/event-stream'})
  const response={id:'mock',object:'response',status:'completed',output:[],usage:{input_tokens:hold?10:20000,output_tokens:1,total_tokens:hold?11:20001}}
  const emit=m=>res.write('data: '+JSON.stringify(m)+'\n\n')
  emit({type:'response.created',response:{...response,status:'in_progress'}})
  emit({type:'response.output_item.done',output_index:0,item:{type:'message',role:'assistant',id:'mock-message',content:[{type:'output_text',text:'summary'}]}})
  emit({type:'response.completed',response})
  res.end()
 })
 try{
  model.listen(0,'127.0.0.1');await once(model,'listening')
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
${auto?"model_auto_compact_token_limit=15000":""}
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
   inbox.receive(m)
   if(m.params?.item?.type==='contextCompaction')seen.push(m)
  })
  await call('initialize',{clientInfo:{name:'test',version:'1'},capabilities:{experimentalApi:true}})
  send({method:'initialized'})
  const {thread}=await call('thread/start',{cwd:dir,modelProvider:'localtest',sandbox:'read-only'})
  const threadId=thread.id
  await call('turn/start',{threadId,input:[{type:'text',text:'sample',text_elements:[]}]})
  for(let i=0;i<100&&!turns.length;i++)await sleep(50)
  assert.equal(turns[0]?.status,'completed')
  hold=true
  if(auto)await call('turn/start',{threadId,input:[{type:'text',text:'next',text_elements:[]}]})
  else await call('thread/compact/start',{threadId})
  for(let i=0;i<100&&!release;i++)await sleep(50)
  assert(release)
  await sleep(350)
  const db=new (require('node:sqlite').DatabaseSync)(dir+'/thread_history_1.sqlite',{readOnly:true})
  const rows=db.prepare("select item_type,started_at_ms,completed_at_ms from thread_items where item_type='contextCompaction'")
  assert.deepEqual(rows.all(),[])
  assert.equal(seen[0]?.method,'item/started')
  const {turnId,startedAtMs}=seen[0].params
  assert(startedAtMs&&inbox.compacting(threadId,turnId)===startedAtMs)
  release()
  for(let i=0;i<100&&turns.length<2;i++)await sleep(50)
  assert.equal(turns[1]?.status,'completed')
  assert.equal(seen[1]?.method,'item/completed')
  assert.equal(inbox.compacting(threadId,turnId),null)
  assert(rows.get()?.completed_at_ms>=startedAtMs)
  console.log((auto?'自动':'手动')+'压缩开始、完成通知和历史时间通过')
  db.close()
 }finally{
  release?.()
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const done=once(backend,'close');backend.kill();await done}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
test(false).then(()=>test(true)).catch(e=>{console.error(e);process.exitCode=1})
