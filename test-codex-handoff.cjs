// A real isolated app-server holds one turn open across a listener transfer.
const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {fork,spawn}=require('node:child_process'),{once}=require('node:events')
const sleep=require('node:timers/promises').setTimeout
async function fixture(){
 assert(process.send&&process.env.CODEX_HOME===__dirname&&process.env.HOME===__dirname)
 const rpc=require('./rpc.cjs')
 let restart
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Connection','close')
  try{
   if(req.url==='/stop'){res.end('{}',()=>process.exit());return}
   if(req.url==='/start'){
    const {thread}=await rpc('thread/start',{cwd:__dirname,modelProvider:'localtest',sandbox:'read-only'})
    const {turn}=await rpc('turn/start',{threadId:thread.id,input:[{type:'text',text:'sample',text_elements:[]}]})
    return res.end(JSON.stringify({threadId:thread.id,turnId:turn.id}))
   }
   if(req.url==='/restart')return res.end(JSON.stringify(await restart.replace({confirmId:restart.status().instance},res)))
   const {thread}=await rpc('thread/read',{threadId:req.url.slice(1),includeTurns:true})
   const turn=thread.turns.at(-1)
   res.end(JSON.stringify({turnId:turn.id,status:turn.status,instance:restart.status().instance}))
  }catch(e){res.end(JSON.stringify({error:e.message}))}
 })
 restart=require('./bridge-restart.cjs')(server,__filename,rpc.prepareHandoff)
 setTimeout(()=>process.exit(1),25000).unref()
 if(process.argv[2]==='--fixture')await rpc.prepareHandoff()
 restart.listen(0,'127.0.0.1',()=>{if(process.argv[2]==='--fixture')process.send(server.address().port)})
}
async function test(){
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/handoff-')
 let pending,backend,call,first
 const model=http.createServer((req,res)=>{req.resume();pending=res})
 try{
  model.listen(0,'127.0.0.1');await once(model,'listening')
  for(const f of ['test-codex-handoff.cjs','bridge-restart.cjs','rpc.cjs','codex-stream.cjs','permissions.cjs','prompts.cjs'])fs.copyFileSync(__dirname+'/'+f,dir+'/'+f)
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${model.address().port}/v1"
wire_api="responses"
`)
  const env={HOME:dir,CODEX_HOME:dir,TMPDIR:dir,PATH:process.env.PATH,PREFIX:process.env.PREFIX,NODE_PATH:__dirname+'/node_modules'}
  backend=spawn('codex',['app-server','--listen','unix://'+dir+'/mobile.sock'],{cwd:dir,env,stdio:'ignore'})
  for(let i=0;i<100&&!fs.existsSync(dir+'/mobile.sock');i++)await sleep(50)
  first=fork(dir+'/test-codex-handoff.cjs',['--fixture'],{cwd:dir,env})
  const [port]=await Promise.race([once(first,'message'),once(first,'exit').then(()=>{throw Error('测试桥接提前退出')})])
  call=async path=>{
   const r=await fetch('http://127.0.0.1:'+port+'/'+path,{signal:AbortSignal.timeout(8000)})
   const v=await r.json();assert(!v.error,v.error);return v
  }
  const {threadId,turnId}=await call('start')
  for(let i=0;i<100&&!pending;i++)await sleep(50)
  assert(pending)
  const old=await call(threadId)
  const retired=once(first,'exit')
  assert.equal(old.status,'inProgress')
  assert((await call('restart')).restarting)
  const [code]=await retired
  assert.equal(code,0)
  const next=await call(threadId)
  assert.notEqual(old.instance,next.instance)
  assert.equal(next.turnId,turnId);assert.equal(next.status,'inProgress')
  pending.writeHead(200,{'content-type':'text/event-stream'})
  for(const status of ['in_progress','completed']){
   const type=status==='completed'?'response.completed':'response.created'
   pending.write('data: '+JSON.stringify({type,response:{id:'mock',object:'response',status,output:[]}})+'\n\n')
  }
  pending.end()
  let result
  for(let i=0;i<50;i++){
   result=await call(threadId)
   if(result.status!=='inProgress')break
   await sleep(100)
  }
  assert.equal(result.turnId,turnId);assert.equal(result.status,'completed')
  console.log('独立 Codex 后台在桥接交接后完成原轮次')
 }finally{
  if(call)await call('stop').catch(()=>{})
  if(first&&first.exitCode===null)first.kill()
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const done=once(backend,'close');backend.kill();await done}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
(process.argv[2]?fixture():test()).catch(e=>{console.error(e);process.exit(1)})
