const assert=require('node:assert/strict')
const {inbox,savedIssue}=require('./prompts.cjs')
const box=inbox(()=>{}),threadId='example',turnId='round'
const emit=(method,params)=>box.receive({method,params:{threadId,turnId,...params}})
const secret='hidden-test-value'
const upstream={message:secret,additionalDetails:secret,codexErrorInfo:{httpConnectionFailed:{httpStatusCode:503}}}
function check(issue){
 assert.equal(issue.httpStatus,503)
 assert.equal(issue.code,'httpConnectionFailed')
 assert.equal(issue.kind,'server')
 assert(!JSON.stringify(issue).includes(secret))
}
const saved=savedIssue(JSON.stringify(upstream))
check(saved)
assert.equal(saved.at,undefined)
for(const code of [secret,'constructor','__proto__']){
 assert.equal(savedIssue(JSON.stringify({codexErrorInfo:{[code]:{httpStatusCode:401}}})),undefined)
}
for(const value of ['503',1000,0,500.1,null]){
 const issue=savedIssue(JSON.stringify({codexErrorInfo:{responseStreamDisconnected:{httpStatusCode:value}}}))
 assert.equal(issue.httpStatus,undefined)
 assert.equal(issue.kind,'stream')
}
assert.equal(savedIssue(JSON.stringify({codexErrorInfo:'unauthorized'})).httpStatus,undefined)
assert.equal(savedIssue(JSON.stringify({message:'HTTP 502 '+secret})),undefined)
assert.equal(savedIssue('{'),undefined)

// Use a simulated latest turn and RPC connection. No user data or model traffic.
async function test(){
 const Module=require('node:module'),load=Module._load
 let status='inProgress',error_json
 const db={prepare:sql=>({
  get:()=>sql.startsWith('select error_json')?{error_json}:sql.startsWith('select turn_id,status')?{turn_id:turnId,status}:undefined,
  all:()=>sql.includes('from threads where')?[{id:threadId,title:'sample',stamp:0,cwd:'/work'}]:[],
  iterate:()=>[]
 })}
 const rpc=async op=>{
  if(op==='thread/loaded/list')return {data:[threadId]}
  assert.equal(op,'thread/queue/list')
  return {data:[]}
 }
 Object.assign(rpc,{prompts:()=>[],notice:box.notice,retryInfo:box.retryInfo,compacting:box.compacting})
 let api
 try{
  Module._load=function(name,...args){
   if(name==='node:sqlite')return {}
   if(name==='./rpc.cjs')return rpc
   if(name==='./settings.cjs')return {settings:()=>({live:{health:{type:'active'}}})}
   if(name==='./projects.cjs')return {locks:new Set(),display:()=>({projects:[]})}
   if(name==='./branches.cjs')return {store:()=>({get:()=>null})}
   return load.call(this,name,...args)
  }
  api=require('./codex.cjs').createAdapter(db,db,'',rpc).api
 }finally{Module._load=load}
 const read=async()=> (await api({op:'read',id:threadId})).turn
 emit('error',{error:upstream,willRetry:true})
 const active=await read()
 check(active.modelIssue)
 assert(Number.isSafeInteger(active.modelIssue.at))
 assert.equal(active.retryCount,1)
 emit('item/agentMessage/delta',{})
 status='completed'
 emit('turn/completed',{turn:{id:turnId,status}})
 const finished=await read()
 assert.deepEqual(finished.modelIssue,active.modelIssue)
 assert(finished.resumedAt)
 emit('thread/closed',{})
 assert.equal((await read()).modelIssue,undefined)
 status='failed'
 error_json=JSON.stringify(upstream)
 const historical=await read()
 check(historical.modelIssue)
 assert.equal(historical.failureKind,'server')
 assert.equal(historical.modelIssue.at,undefined)
 emit('error',{error:upstream,willRetry:false})
 assert((await read()).modelIssue.at)
 const dropped={codexErrorInfo:{httpConnectionFailed:{httpStatusCode:null}}}
 const limited={codexErrorInfo:{httpConnectionFailed:{httpStatusCode:429}}}
 emit('error',{error:limited,willRetry:false})
 assert.equal(box.notice(threadId,turnId).issue.httpStatus,429)
 emit('error',{error:{codexErrorInfo:{httpConnectionFailed:{httpStatusCode:200}}},willRetry:false})
 emit('turn/completed',{turn:{id:turnId,status,error:dropped}})
 error_json=JSON.stringify(dropped)
 assert.equal((await read()).modelIssue.httpStatus,200)
 error_json=JSON.stringify({codexErrorInfo:'unauthorized'})
 const latest=await read()
 assert.equal(latest.modelIssue.code,'unauthorized')
 assert.equal(latest.modelIssue.httpStatus,undefined)
 console.log('Codex 结构化错误码、重试恢复、历史回退、轮次隔离与脱敏通过')
}
test().catch(e=>{console.error(e);process.exitCode=1})
