// Real app-server and RPC socket, isolated home and local synthetic model.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http')
const {spawn}=require('node:child_process'),{once}=require('node:events')
const sleep=require('node:timers/promises').setTimeout
async function waitFor(predicate){
 for(let i=0;i<200;i++){
  if(predicate())return
  await sleep(30)
 }
 assert.fail('等待流式事件超时')
}
async function test(){
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/stream-')
 let backend,res,db
 const model=http.createServer((request,response)=>{request.resume();res=response})
 try{
  model.listen(0,'127.0.0.1');await once(model,'listening')
  for(const file of ['rpc.cjs','codex-stream.cjs','prompts.cjs','permissions.cjs'])fs.copyFileSync(__dirname+'/'+file,dir+'/'+file)
  fs.symlinkSync(__dirname+'/node_modules',dir+'/node_modules')
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${model.address().port}/v1"
wire_api="responses"
`)
  const env={HOME:dir,CODEX_HOME:dir,TMPDIR:dir,PATH:process.env.PATH,PREFIX:process.env.PREFIX}
  backend=spawn('codex',['app-server','--listen','unix://'+dir+'/mobile.sock'],{cwd:dir,env,stdio:'ignore'})
  await waitFor(()=>fs.existsSync(dir+'/mobile.sock'))
  const rpc=require(dir+'/rpc.cjs'),stream=require(dir+'/codex-stream.cjs')
  await rpc.prepareHandoff()
  const {thread}=await rpc('thread/start',{cwd:dir,modelProvider:'localtest',sandbox:'read-only'})
  const threadId=thread.id,seen=[],other=[],replay=[]
  stream.subscribe('unrelated',event=>other.push(event))
  stream.subscribe(threadId,()=>{throw Error('模拟客户端断开')})
  stream.subscribe(threadId,event=>seen.push(event))
  const {turn}=await rpc('turn/start',{threadId,input:[{type:'text',text:'sample',text_elements:[]}]})
  await waitFor(()=>res)
  res.writeHead(200,{'content-type':'text/event-stream'})
  const send=(type,data)=>res.write('data: '+JSON.stringify({type,...data})+'\n\n')
  const item={type:'message',role:'assistant',phase:'final_answer',id:'mock-message',content:[]}
  const response={id:'mock',object:'response',output:[]}
  send('response.created',{response:{...response,status:'in_progress'}})
  send('response.output_item.added',{item,output_index:0})
  const delta=text=>send('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:text})
  delta('第一段')
  await waitFor(()=>seen.some(e=>e.text==='第一段'&&!e.done))
  const stop=stream.subscribe(threadId,event=>replay.push(event))
  assert.equal(replay[0].text,'第一段')
  stop()
  delta('第二段')
  await waitFor(()=>seen.some(e=>e.text==='第一段第二段'&&!e.done))
  item.content=[{type:'output_text',text:'第一段第二段'}]
  send('response.output_item.done',{item,output_index:0})
  send('response.completed',{response:{...response,status:'completed',output:[item]}})
  res.end()
  await waitFor(()=>seen.at(-1)?.done)
  const last=seen.at(-1)
  assert.equal(last.text,'第一段第二段')
  assert(seen.every(event=>event.itemId===last.itemId&&event.turnId===last.turnId))
  assert.equal(last.turnId,turn.id)
  assert.equal(last.phase,'final_answer')
  assert.equal(replay.length,1)
  assert.equal(other.length,0)
  stream.subscribe(threadId,event=>replay.push(event))()
  assert.equal(replay.length,1)
  db=new (require('node:sqlite').DatabaseSync)(dir+'/thread_history_1.sqlite',{readOnly:true})
  const saved=db.prepare("select item_json from thread_items where item_type='agentMessage'")
  await waitFor(()=>saved.get())
  assert.equal(JSON.parse(saved.get().item_json).id,last.itemId)
  console.log('隔离 Codex 实例分段推送、重连、会话隔离与历史消息标识通过')
 }finally{
  db?.close()
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const closed=once(backend,'close');backend.kill();await closed}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
