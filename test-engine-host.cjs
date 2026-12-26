const fs=require('node:fs'),assert=require('node:assert/strict'),http=require('node:http')
const delay=require('node:timers/promises').setTimeout
const client=require('./engine-client.cjs')
const mode=process.argv[2]
if(mode?.endsWith('/engine.sock')){
 const root=require('node:path').dirname(mode)
 const projects=async()=>[],scratch=root+'/work'
 const claude=require('./claude.cjs').create({root:root+'/cc',projects,scratch,start:({onEvent,text})=>{
  let finish
  const done=new Promise(resolve=>finish=()=>{
   onEvent({type:'result',result:'ok '+text})
   resolve(0)
  })
  if(text==='one')onEvent({type:'control_request',request_id:'mock',request:{subtype:'can_use_tool',tool_name:'Bash',input:{command:'pwd'}}})
  else setImmediate(finish)
  return {done,write:finish}
 }})
 const agy=require('./antigravity.cjs').create({root:root+'/agy',projects,scratch,command:root+'/mock'})
 const server=require('./engine-host.cjs')(mode,claude,agy)
 server.once('listening',()=>fs.appendFileSync(root+'/pid',process.pid+'\n'))
 setTimeout(()=>process.exit(1),30000).unref()
}else if(mode==='--fixture'||mode==='--take-listener'){
 const call=client(process.env.TEST_ENGINE_DIR,__filename)
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Connection','close')
  try{
   let body=''
   for await(const chunk of req)body+=chunk
   const {op,data}=JSON.parse(body)
   if(op==='stop'){server.close();return res.end('{}')}
   if(op==='engineRestart')return res.end(JSON.stringify(await call('restart',data)))
   if(op==='restart')return res.end(JSON.stringify(await restart.replace(data,res)))
   if(op==='instance')return res.end(JSON.stringify(restart.status()))
   res.end(JSON.stringify(await call(op,data)))
  }catch(e){res.end(JSON.stringify({error:e.message}))}
 })
 const restart=require('./bridge-restart.cjs')(server,__filename)
 restart.listen(0,'127.0.0.1',()=>{if(mode==='--fixture')process.send(server.address().port)})
 setTimeout(()=>process.exit(1),30000).unref()
}else test().catch(e=>{console.error(e);process.exitCode=1})
async function test(){
 const root=fs.mkdtempSync(process.env.HOME+'/engine-test-')
 fs.writeFileSync(root+'/mock',`#!${process.execPath}
const fs=require('node:fs')
process.stdin.resume()
fs.writeFileSync('../started','')
const t=setInterval(()=>{
 if(!fs.existsSync('../release'))return
 clearInterval(t)
 console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:'done',conversation_id:'mock'}}))
},50)`,{mode:0o700})
 const p=require('node:child_process').fork(__filename,['--fixture'],{env:{...process.env,TEST_ENGINE_DIR:root}})
 const [port]=await require('node:events').once(p,'message')
 const call=async(op,data)=>{
  const result=await (await fetch('http://127.0.0.1:'+port,{method:'POST',body:JSON.stringify({op,data}),signal:AbortSignal.timeout(8000)})).json()
  if(result.error)throw Error(result.error)
  return result
 }
 async function waitFor(check){
  for(let i=0;i<100;i++){if(await check())return;await delay(50)}
  throw Error('等待测试状态超时')
 }
 try{
  await Promise.all([call('status'),client(root,__filename)('status')])
  await call('claude',{op:'ccSave',url:'https://example.org',model:'test',key:'test-only'})
  const cc=(await call('claude',{op:'new'})).threadId
  const ag=(await call('antigravity',{op:'new'})).threadId
  const run=(id,op,data)=>call(id===cc?'claude':'antigravity',{op,id,...data})
  for(const id of [cc,ag])await run(id,'send',{text:'one'})
  await run(cc,'send',{text:'two'})
  await waitFor(()=>fs.existsSync(root+'/started'))
  const before=await run(cc,'read'),turn=(await run(ag,'read')).turn
  assert.equal((await call('status')).active,2)
  const busy=await call('status')
  assert.equal(busy.engineAttachments,require('./attachment-policy.js').revision)
  assert.equal(busy.claudeActive,1);assert.equal(busy.agyActive,1)
  await assert.rejects(call('engineRestart',{confirmId:busy.engineInstance}),/任务/)
  const {instance}=await call('instance')
  assert((await call('restart',{confirmId:instance})).restarting)
  assert.notEqual((await call('instance')).instance,instance)
  if(p.exitCode===null)await require('node:events').once(p,'exit')
  assert.equal((await call('status')).active,2)
  assert.deepEqual((await run(ag,'read')).turn,turn)
  const after=await run(cc,'read')
  assert.equal(after.queue.length,1)
  assert.deepEqual(after.prompts,before.prompts)
  await run(cc,'reply',{token:after.prompts[0].token,action:'accept'})
  fs.writeFileSync(root+'/release','')
  await waitFor(async()=>!(await call('status')).active)
  for(const id of [cc,ag])assert.equal((await run(id,'read')).turn.status,'completed')
  assert.equal((await run(cc,'read')).items.at(-1)[1],'ok two')
  assert.equal(fs.readFileSync(root+'/pid','utf8').trim().split('\n').length,1)
  const liveBridge=await call('instance')
  const confirmId=busy.engineInstance
  await assert.rejects(call('engineRestart',{confirmId:'stale'}),/变化/)
  const updated=await call('engineRestart',{confirmId})
  assert(updated.engineInstance&&updated.engineInstance!==confirmId)
  await assert.rejects(call('engineRestart',{confirmId}),/变化/)
  assert.equal((await call('instance')).instance,liveBridge.instance)
  assert.equal((await run(cc,'read')).items.at(-1)[1],'ok two')
  assert.equal((await run(ag,'read')).turn.status,'completed')
  assert.equal(fs.readFileSync(root+'/pid','utf8').trim().split('\n').length,2)
  console.log('引擎后台忙碌保护、独立重启、过期确认拒绝和历史恢复通过')
  console.log('双引擎并发启动、桥接进程交接、审批、排队及 supervisor 任务完成通过')
 }finally{
  await call('stop').catch(()=>{})
  if(fs.existsSync(root+'/pid'))for(const pid of fs.readFileSync(root+'/pid','utf8').trim().split('\n')){
   if(/^\d+$/.test(pid))try{process.kill(Number(pid))}catch{}
  }
  fs.rmSync(root,{recursive:true,force:true})
 }
}
