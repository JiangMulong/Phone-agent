const fs=require('node:fs'),assert=require('node:assert/strict')
const {once}=require('node:events'),delay=require('node:timers/promises').setTimeout
const serve=require('./engine-host.cjs'),client=require('./engine-client.cjs')

async function until(check){
 for(let n=0;n<200;n++){
  if(check())return
  await delay(10)
 }
 assert.fail('等待推送超时')
}
async function test(){
 const root=fs.mkdtempSync(process.env.HOME+'/cli-push-')
 const jobs={}
 function create(provider){
  return require('./'+provider+'.cjs').create({
   root:root+'/'+provider,command:'mock',scratch:root+'/work',projects:()=>[],
   start:opts=>{
    jobs[provider]=opts
    return {done:new Promise(resolve=>opts.finish=resolve),stop:()=>opts.finish()}
   }
  })
 }
 const server=serve(root+'/engine.sock',create('claude'),create('antigravity'))
 const call=client(root)
 const cancel=[]
 try{
  await once(server,'listening')
  await call('claude',{op:'ccSave',url:'https://example.org',key:'test-only',model:'test'})
  for(const provider of ['claude','antigravity']){
   const {threadId:id}=await call(provider,{op:'new'})
   const {threadId:other}=await call(provider,{op:'new'})
   const frames=[],unrelated=[]
   let drops=0
   const watch=()=>call.subscribe(provider,id,event=>frames.push(event),()=>drops++)
   const stop=watch()
   cancel.push(stop,call.subscribe(provider,other,event=>unrelated.push(event)))
   await until(()=>frames.length&&unrelated.length)
   await call(provider,{op:'send',id,text:'test'})
   const {onEvent,finish}=jobs[provider]
   const delta=(text,parent_tool_use_id)=>onEvent({type:'stream_event',parent_tool_use_id,event:{delta:{type:'text_delta',text}}})
   delta('hidden','child')
   delta('第一')
   await until(()=>frames.some(f=>f.text==='第一'))
   delta('行\n')
   delta('🙂')
   const first='第一行\n🙂'
   await until(()=>frames.some(f=>f.text===first))
   const snapshot=await call(provider,{op:'read',id})
   const row=frames.at(-1)
   assert.equal(row.turnId,snapshot.turn.turn_id)
   assert.equal(row.itemId,snapshot.streamIds[1])
   assert.equal(row.text,snapshot.items[1][1])
   stop()
   delta('。')
   frames.length=0
   cancel.push(watch())
   await until(()=>frames.some(f=>f.text===first+'。'))
   if(provider==='claude'){
    onEvent({type:'assistant',message:{content:[{type:'text',text:first+'。'},{type:'tool_use',id:'cmd',name:'test',input:{}}]}})
   }else onEvent({type:'tool_detail',id:'cmd',fields:{output:'ok'}})
   delta('末')
   await until(()=>frames.some(f=>f.itemId==='3'&&f.text==='末'))
   assert(frames.some(f=>f.itemId==='1'&&f.done&&f.text===first+'。'))
   delta('尾')
   if(provider==='claude')onEvent({type:'assistant',message:{content:[{type:'text',text:'末尾。'}]}})
   onEvent({type:'result',result:'末尾。'})
   finish()
   await until(()=>frames.some(f=>f.itemId==='3'&&f.done&&f.text==='末尾。'))
   const final=await call(provider,{op:'read',id})
   assert.equal(final.items.length,4)
   assert.equal(final.items[3][1],'末尾。')
   assert.equal(final.turn.status,'completed')
   await call(provider,{op:'send',id,text:'stop'})
   const second=jobs[provider]
   const partial='连续输出🙂'.repeat(5000)
   const chunk={type:'stream_event',event:{delta:{type:'text_delta',text:partial}}}
   second.onEvent(chunk)
   await until(()=>frames.some(f=>f.text===partial))
   const {turnId}=frames.at(-1)
   assert.notEqual(turnId,row.turnId)
   await call(provider,{op:'interrupt',id,turnId})
   second.onEvent(chunk)
   await until(()=>frames.some(f=>f.turnId===turnId&&f.done&&f.text===partial))
   const interrupted=await call(provider,{op:'read',id})
   assert.equal(interrupted.turn.status,'interrupted')
   assert.equal(interrupted.items.at(-1)[1],partial)
   assert.deepEqual(unrelated,[{type:'sync'}])
   assert(!frames.some(f=>f.text?.includes('hidden')))
   assert.equal(drops,0)
  }
  let disconnected=false
  cancel.push(call.subscribe('bad','bad',()=>assert.fail(),()=>disconnected=true))
  await until(()=>disconnected)
 }finally{
  for(const stop of cancel)stop()
  await new Promise(resolve=>server.close(resolve))
  fs.rmSync(root,{recursive:true,force:true})
 }
 console.log('CLI stream OK')
}
test().catch(e=>{console.error(e);process.exitCode=1})
