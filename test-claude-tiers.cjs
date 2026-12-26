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
 const {threadId:id}=await api({op:'new'})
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
async function run(){
 const root=fs.mkdtempSync(process.env.HOME+'/tier-test-')
 try{await settings(root);await routing(ds);await routing(oa);await routing({...oa,model:'gpt-6.2-sol'})}finally{fs.rmSync(root,{recursive:true,force:true})}
 console.log('两套分级预设、会话持久化、队列隔离、单模型恢复和回环网关路由通过')
}
run().catch(e=>{console.error(e);process.exitCode=1})
