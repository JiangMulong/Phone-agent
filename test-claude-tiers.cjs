const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs')
const {create}=require('./claude.cjs')
const {environment,preset,resolveModel,deepseek}=require('./claude-tiers.cjs')
const {official}=require('./claude-models.cjs')
const ds={backend:'anthropic',url:deepseek,model:'deepseek-v4-pro',tiered:true,key:'mock-only'}
const oa={...ds,backend:'openai',url:official,model:'gpt-6.3-astra'}
async function settings(root){
 const calls=[]
 const options={root,scratch:root+'/work',projects:async()=>[],start:async({config,onEvent})=>{
  calls.push([config.backend,config.tiered])
  onEvent({type:'result',result:'ok'})
  return {done:Promise.resolve(0)}
 }}
 const api=create(options)
 const list=(await api({op:'models'})).models.filter(m=>m.tiered)
 assert.deepEqual(list.map(m=>m.model),[ds.model,oa.model])
 for(const c of [ds,oa])await api({...c,op:'ccSave'})
 await api({...oa,model:'gpt-6-luna',op:'ccSave'})
 await api({op:'setChatDefault',profile:'native',confirmId:'native'})
 const {threadId:id}=await api({op:'new'})
 const initial=(await api({op:'read',id})).threads.find(t=>t.id===id)
 assert.deepEqual([initial.backend,initial.tiered,initial.model,initial.effort],['openai',true,'gpt-6.3-astra','medium'])
 assert.equal((await api({op:'permissionRead',id})).profile,'ask')
 assert.equal((await api({op:'ccConfig',backend:'openai'})).model,'gpt-6-luna')
 const set=c=>api({...c,id,op:'settings',effort:'medium'})
 await assert.rejects(set({...ds,model:oa.model}))
 const custom={...oa,model:'gpt-6-luna'}
 await set(custom)
 assert.equal(environment(custom).ANTHROPIC_MODEL,custom.model)
 assert.equal(resolveModel(custom,'opus'),'gpt-6.3-astra')
 assert.equal(resolveModel(custom,'sonnet'),'gpt-6.2-sol')
 assert.equal(resolveModel(custom,'haiku'),'gpt-6-luna')
 assert.equal(environment(custom).CLAUDE_CODE_SUBAGENT_MODEL,'gpt-6.2-sol')
 await assert.rejects(set({...oa,model:ds.model}))
 await set(ds)
 const send=()=>api({id,op:'send',text:'test'})
 await send();await send();await set(oa)
 await new Promise(setImmediate)
 const row=(await create(options)({id,op:'read'})).threads.find(t=>t.id===id)
 assert(row.tiered&&row.backend==='openai')
 await send();await send();await set({...oa,tiered:false})
 await new Promise(setImmediate)
 await send();await new Promise(setImmediate)
 assert.deepEqual(calls,[['anthropic',true],['anthropic',true],['openai',true],['openai',true],['openai',false]])
 await api({...ds,op:'ccSave',url:'https://example.org'})
 await assert.rejects(set(ds))
}
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r))
async function routing(c){
 const p=preset(c),env=environment(c),open=c.backend==='openai'
 assert.equal(env.ANTHROPIC_MODEL,p.main)
 assert.equal(env.CLAUDE_CODE_SUBAGENT_MODEL,p.agent)
 assert.equal(resolveModel({...c,tiered:false},'haiku'),p.main)
 const seen=[]
 const mock=http.createServer(async(req,res)=>{
  let raw='';for await(const buf of req)raw+=buf
  seen.push(JSON.parse(raw).model)
  assert.equal(req.url,open?'/v1/responses':'/anthropic/v1/messages')
  assert.equal(open?req.headers.authorization:req.headers['x-api-key'],open?'Bearer mock-only':'mock-only')
  res.writeHead(200,{'content-type':'application/json'})
  res.end(JSON.stringify(open?{object:'response',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ok'}]}]}:{type:'message',content:[{type:'text',text:'ok'}]}))
 })
 await listen(mock)
 const send=(opts,cb)=>http.request({...opts,hostname:'127.0.0.1',port:mock.address().port},cb)
 const server=require(open?'./claude-openai.cjs':'./claude-deepseek.cjs').gateway(c,'local',send,()=>{})
 await listen(server)
 try{
  for(const model of [env.ANTHROPIC_MODEL,'claude-opus-4-6','sonnet','claude-haiku-4-5',env.CLAUDE_CODE_SUBAGENT_MODEL,env.ANTHROPIC_DEFAULT_HAIKU_MODEL,'unlisted']){
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/v1/messages',{method:'POST',headers:{authorization:'Bearer local',connection:'close'},body:JSON.stringify({model,messages:[{role:'user',content:'test'}]})})
   assert.equal(r.status,200);await r.text()
  }
  assert.deepEqual(seen,[p.main,p.opus,p.sonnet,p.haiku,p.agent,p.haiku,p.main])
 }finally{mock.close();server.close()}
}
async function diagnostics(c){
 const {EventEmitter}=require('node:events'),{Readable}=require('node:stream')
 const open=c.backend==='openai',events=[]
 let scenario
 function send(opts,respond){
  const request=new EventEmitter()
  request.setTimeout=ms=>assert.equal(ms,300000)
  request.destroy=()=>request.emit('error',{code:'ECONNRESET'})
  request.end=()=>{
   if(scenario==='timeout')return request.emit('timeout')
   if(['http:502','protocol','stream','server','quota','malformed','unknown','sse'].includes(scenario)){
    const quota=scenario==='quota',unknown=scenario==='unknown',sse=scenario==='sse'
    const data=JSON.stringify({error:{code:quota?'insufficient_quota':'private error',message:'private error'}})
    const reply=Readable.from([sse?'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: invalid\n\n':quota||unknown||scenario==='server'?data:scenario==='malformed'?'{}':'private error'])
    reply.statusCode=scenario==='http:502'||quota||unknown?502:200
    reply.headers={'content-type':sse?'text/event-stream':'application/json'}
    respond(reply)
    if(scenario==='stream')reply.destroy(Object.assign(Error('private error'),{code:'ECONNRESET'}))
   }else request.emit('error',Object.assign(Error('private error'),{code:scenario}))
  }
  return request
 }
 const server=require(open?'./claude-openai.cjs':'./claude-deepseek.cjs').gateway(c,'local',send,e=>events.push(e))
 await listen(server)
 try{
  const cases={ENOTFOUND:'dns',ENETUNREACH:'network',ECONNRESET:'connection',CERT_HAS_EXPIRED:'tls',ETIMEDOUT:'timeout',timeout:'timeout','http:502':'http:502'}
  Object.assign(cases,{quota:'http:502',unknown:'http:502','private error':'connection'})
  if(open)Object.assign(cases,{protocol:'protocol',stream:'stream',server:'server',malformed:'protocol',sse:'protocol'})
  for(const [code,kind] of Object.entries(cases)){
   scenario=code
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/v1/messages',{method:'POST',headers:{authorization:'Bearer local'},body:JSON.stringify({stream:scenario==='sse',model:c.model,messages:[{role:'user',content:'test'}]})})
   const sse=code==='sse'
   assert.equal(r.status,sse?200:502)
   assert(!(await r.text()).includes('private error'))
   const details={type:'diagnostic',detail:'502',diagnostic:kind}
   if(kind==='http:502')details.upstreamStatus=502
   else if(!sse)details.localStatus=502
   if(['protocol','stream','server'].includes(kind))details.upstreamStatus=200
   const expected={timeout:'REQUEST_TIMEOUT',stream:'ECONNRESET',protocol:'INVALID_JSON',sse:'INVALID_JSON',malformed:'INCOMPLETE_RESPONSE',quota:'insufficient_quota'}[code]
   if(expected||/^[A-Z_]+$/.test(code))details.code=expected||code
   assert.deepEqual(events.splice(0),[details])
  }
 }finally{server.close()}
}
function directDiagnostics(){
 const {upstream}=require('./claude-diagnostic.cjs'),{EventEmitter}=require('node:events')
 const events=[],request=new EventEmitter(),reply=new EventEmitter()
 reply.statusCode=429
 let receive,forwarded
 upstream((opts,cb)=>{receive=cb;return request},{},r=>{forwarded=r},(...e)=>events.push(e))
 receive(reply)
 reply.emit('error',{code:'ECONNRESET'})
 assert.equal(forwarded,reply)
 assert.deepEqual(events,[[429,'http:429',{upstreamStatus:429,code:undefined}]])
 const cancelled=new EventEmitter(),res=new EventEmitter()
 cancelled.setTimeout=()=>{}
 cancelled.destroy=()=>cancelled.emit('error',{code:'ECONNRESET'})
 upstream(()=>cancelled,{},()=>{},()=>assert.fail('取消时不应报告网络错误'),res)
 res.destroyed=true
 res.emit('close')
}
async function run(){
 directDiagnostics()
 await diagnostics(oa);await diagnostics(ds)
 console.log('Claude 网关上游状态、网络分类、超时去重、断流、协议错误、取消与脱敏通过')
 const root=fs.mkdtempSync(process.env.HOME+'/tier-test-')
 try{await settings(root);await routing(ds);await routing(oa);await routing({...oa,model:'gpt-6.2-sol'})}finally{fs.rmSync(root,{recursive:true,force:true})}
 console.log('两套分级预设、会话持久化、队列隔离、单模型恢复和回环网关路由通过')
}
run().catch(e=>{console.error(e);process.exitCode=1})
