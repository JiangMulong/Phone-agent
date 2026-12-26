const assert=require('node:assert/strict'),http=require('node:http')
if(process.argv[2]==='--take-listener'||process.argv[2]==='--fixture'){
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const part of req)chunks.push(part)
   const body=JSON.parse(Buffer.concat(chunks))
   res.setHeader('Connection','close')
   if(body.op==='stop'){res.end('{}');server.close();return}
   if(body.op==='busy'){const leave=restart.enter();setTimeout(leave,200)}
   if(body.op==='restart')return res.end(JSON.stringify(await restart.replace(body,res)))
   if(body.op==='unavailable'){
    process.env.TEST_HANDOFF_FAIL='1'
    try{await restart.replace(body,res)}finally{delete process.env.TEST_HANDOFF_FAIL}
   }
   if(body.op==='fail'){
    const invalid=require('./bridge-restart.cjs')(server,require.resolve('./titles.cjs'))
    await invalid.replace({confirmId:invalid.status().instance},res)
   }
   res.end(JSON.stringify(restart.status()))
  }catch(e){res.end(JSON.stringify({error:e.message}))}
 })
 const restart=require('./bridge-restart.cjs')(server,__filename,async()=>{
  if(process.env.TEST_HANDOFF_FAIL)throw Error('模拟后台不可用')
 })
 restart.listen(0,'127.0.0.1',()=>{if(process.argv[2]==='--fixture')process.send(server.address().port)})
 setTimeout(()=>process.exit(1),20000).unref()
}else{
 async function test(){
  const {classify}=require('./sidebar.cjs'),turn={status:'inProgress'}
  assert.equal(classify({type:'idle'},turn,true),'stopped')
  assert.equal(classify({type:'active'},turn,true),'running')
  assert.equal(classify(null,turn,true),'running')
  const p=require('node:child_process').fork(__filename,['--fixture'],{stdio:['ignore','ignore','inherit','ipc']})
  const [port]=await require('node:events').once(p,'message')
  const call=async(op,params={})=>(await fetch('http://127.0.0.1:'+port,{method:'POST',body:JSON.stringify({op,...params}),signal:AbortSignal.timeout(4000)})).json()
  try{
   const a=await call('status'),approve={confirmId:a.instance}
   assert((await call('restart')).error)
   await call('busy');assert((await call('restart',approve)).error)
   await new Promise(r=>setTimeout(r,250))
   assert.match((await call('fail')).error,/旧服务/)
   assert.match((await call('unavailable',approve)).error,/旧服务/)
   assert.equal((await call('status')).instance,a.instance)
   for(let i=0;i<2;i++){
    assert((await call('restart',approve)).restarting)
    const b=await call('status');assert.notEqual(b.instance,approve.confirmId)
    assert((await call('restart',approve)).error)
    approve.confirmId=b.instance
   }
   console.log('回环临时端口：请求冲突、失败保留旧服务、连续两次监听交接及旧确认拒绝通过')
  }finally{await call('stop').catch(()=>{});if(p.exitCode===null)p.kill()}
 }
 test().catch(e=>{console.error(e);process.exitCode=1})
}
