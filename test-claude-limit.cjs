const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {mock}=require('node:test')
const http=require('node:http')
const {poolFor}=require('./claude-limit.cjs')
const {createGateway}=require('./claude-run.cjs')
const {isLimit}=require('./claude-diagnostic.cjs')
function schedule(){
 mock.timers.enable({apis:['setTimeout','Date'],now:100000})
 try{
  const pool=poolFor('mock'),started=[]
  function add(n){
   const res=new EventEmitter()
   pool.schedule(res,()=>started.push(n))
   return ()=>{res.destroyed=true;res.writableFinished=true;res.statusCode=200;res.emit('close')}
  }
  const finish=Array.from({length:8},(_,i)=>add(i))
  assert.equal(started.length,8)
  pool.limited()
  pool.limited()
  finish.forEach(done=>done())
  const cancel=add(99)
  cancel()
  for(let i=8;i<25;i++)finish.push(add(i))
  mock.timers.tick(1999)
  assert.equal(started.length,8)
  mock.timers.tick(1)
  assert.deepEqual(started.slice(8),[8,9,10,11])
  pool.limited()
  finish.slice(8,12).forEach(done=>done())
  mock.timers.tick(3999)
  assert.equal(started.length,12)
  mock.timers.tick(1)
  assert.equal(started.length,14)
  finish.slice(12,15).forEach(done=>done())
  assert.equal(started.length,18)
  mock.timers.tick(56000)
  assert.deepEqual(started,Array.from({length:25},(_,i)=>i))
  finish.slice(15).forEach(done=>done())
  assert(!isLimit(429,'insufficient_quota'))
  assert(!isLimit(502,'server_error'))
 }finally{mock.timers.reset()}
}
async function integration(){
 const events=[],servers=[]
 let count=0
 const mockServer=http.createServer(async(req,res)=>{
  for await(const part of req){}
  count++
  if(count===1)return res.end(JSON.stringify({error:{code:'rate_limit_exceeded'}}))
  res.end(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}]}))
 })
 async function listen(server){
  servers.push(server)
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  return 'http://127.0.0.1:'+server.address().port+'/v1/messages'
 }
 try{
  await listen(mockServer)
  const gateway=url=>listen(createGateway({url,model:'mock',key:'test',backend:'openai'},'test',
   (opts,cb)=>http.request({...opts,hostname:'127.0.0.1',port:mockServer.address().port},cb),e=>events.push(e)))
  const a=await gateway('https://example.org/v1'),b=await gateway('https://example.org/v1/'),c=await gateway('https://example.net/v1')
  const post=url=>fetch(url,{method:'POST',headers:{authorization:'Bearer test'},body:JSON.stringify({messages:[{role:'user',content:'test'}]})})
  const limited=await post(a)
  assert.equal(limited.status,429)
  assert.equal((await limited.json()).error.type,'rate_limit_error')
  assert.deepEqual(events,[{type:'diagnostic',diagnostic:'limit',detail:'429',upstreamStatus:200,localStatus:429,code:'rate_limit_exceeded'}])
  const start=Date.now(),queued=post(b)
  assert.equal((await post(c)).status,200)
  assert.equal(count,2)
  assert.equal((await queued).status,200)
  assert(Date.now()-start>1500)
  assert.equal(count,3)
 }finally{for(const s of servers){s.close();s.closeAllConnections()}}
}
async function streamError(backend){
 const {Readable}=require('node:stream')
 const events=[]
 const send=(opts,respond)=>{
  const req=new EventEmitter()
  req.setTimeout=()=>{}
  req.destroy=()=>{}
  req.end=()=>{
   const reply=Readable.from(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
    'data: {"type":"error","error":{"type":"rate_lim','it_error"}}\n\n'])
   reply.statusCode=200
   reply.headers={'content-type':'text/event-stream'}
   respond(reply)
  }
  return req
 }
 const config=backend==='openai'?{backend,url:'https://example.com/v1',model:'test'}:
  {backend,url:'https://api.deepseek.com/anthropic',model:'deepseek-v4-pro',tiered:true}
 const server=require(backend==='openai'?'./claude-openai.cjs':'./claude-deepseek.cjs').gateway(config,'test',send,e=>events.push(e))
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 try{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/messages',{method:'POST',headers:{authorization:'Bearer test'},body:JSON.stringify({stream:true,messages:[{role:'user',content:'test'}]})})
  assert.equal(res.status,200)
  assert.match(await res.text(),/rate_limit_error/)
  assert.equal(events.length,1)
  assert.equal(events[0].diagnostic,'limit')
  assert.equal(events[0].upstreamStatus,200)
  assert.equal(events[0].localStatus,undefined)
 }finally{server.close()}
}
schedule()
Promise.all([integration(),streamError('openai'),streamError('anthropic')]).then(()=>console.log('Claude Code 正常不限并发、限流退避、排队取消、逐步恢复、跨对话共享与接口隔离通过'))
