const fs=require('node:fs'),assert=require('node:assert/strict')
const {create}=require('./antigravity.cjs')
async function test(){
 const root=fs.mkdtempSync(process.env.HOME+'/agy-test-'),command=root+'/mock-agy',scratch=root+'/project'
 try{
  fs.writeFileSync(command,`#!${process.execPath}
const args=process.argv.slice(2)
if(args[0]==='models'){
 const fs=require('node:fs'),root=require('node:path').dirname(__filename)
 fs.appendFileSync(root+'/discovery','x')
 if(fs.existsSync(root+'/offline'))process.exit(1)
 console.log('gemini-test-model');process.exit(0)}
if(args[0]==='acp'){
 const emit=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}))
 const sessionId='mock-conversation'
 const update=text=>emit({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}})
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,id,params:p}=JSON.parse(line)
  const reply=result=>emit({id,result})
  if(method==='initialize')return reply({agentCapabilities:{loadSession:true,promptCapabilities:{audio:true,image:true}}})
  if(method==='session/new')return reply({sessionId})
  if(method==='session/load'){
   if(p.sessionId!==sessionId)process.exit(1)
   update('old')
   return reply({})
  }
  if(method==='session/set_config_option'){
   if(p.value==='gemini-helium-medium')return reply({configOptions:[{id:'model',currentValue:'gemini-helium'},{id:'thought_level',currentValue:'medium'}]})
   if(!['gemini-test-model','high'].includes(p.value))process.exit(1)
   return reply({configOptions:[{id:p.configId,currentValue:p.value}]})
  }
  if(method==='session/prompt'){
   const [t,a]=p.prompt
   if(a.type==='image'){
    if(!t.text||a.mimeType!=='image/webp'||a.data!=='YWJj'||p.prompt.length!==3||p.prompt[2].mimeType!=='image/png')process.exit(1)
    update('图片成功')
    return reply({stopReason:'end_turn'})
   }
   if(p.sessionId!==sessionId||!t.text.includes('复述')||a.type!=='audio'||a.mimeType!=='audio/ogg'||Buffer.from(a.data,'base64').toString('ascii',0,4)!=='OggS')process.exit(1)
   update('原音成功')
   return reply({stopReason:'end_turn'})
  }
  process.exit(1)
 })
 return
}
let data=''
process.stdin.on('data',c=>data+=c).on('end',()=>{
 const text=JSON.parse(data).message.content
 require('fs').appendFileSync('../calls',JSON.stringify(args)+'\\n')
 const emit=x=>console.log(JSON.stringify(x))
 emit({event:'init',conversation_id:'mock-conversation'})
 if(text==='wait')return setTimeout(()=>process.exit(1),15000)
 if(text==='fail')return emit({event:'result',result:{status:'ERROR',error:'login secret-not-for-ui'}})
 for(const state of ['ACTIVE','DONE'])emit({event:'step_update',step_update:{step_type:'tool',tool_name:'read_file',state,step_index:2}})
 emit({event:'step_update',step_update:{step_type:'agent_response',text_delta:'答复'}})
 emit({event:'result',result:{status:'SUCCESS',response:'答复 '+text,conversation_id:'mock-conversation'}})
})`,{mode:0o700})
  const options={root,scratch,command,projects:async()=>[]},api=create(options)
  const {threadId:id}=await api({op:'new'})
  const call=(op,opts={})=>api({id,op,...opts})
  assert.equal((await call('permissionRead')).profile,'ask')
  await assert.rejects(call('permissionSet',{confirmId:id,profile:':read-only'}))
  await assert.rejects(call('ccSave'))
  assert((await call('models')).models.some(m=>m.model==='gemini-test-model'))
  const reads=()=>fs.readFileSync(root+'/discovery','utf8')
  await call('models')
  assert.equal(reads(),'x')
  await Promise.all([call('models',{refresh:true}),call('models',{refresh:true})])
  assert.equal(reads(),'xx')
  fs.writeFileSync(root+'/offline','')
  const fallback=await call('models',{refresh:true})
  assert(fallback.warning&&fallback.models.some(m=>m.model==='gemini-test-model'))
  fs.unlinkSync(root+'/offline')
  const send=text=>call('send',{text})
  async function wait(status){
   for(let n=0;n<200;n++){
    const v=await call('read');if(v.turn.status===status&&!v.queue.length)return v
    await new Promise(r=>setTimeout(r,40))
   }
   throw Error('未达到状态 '+status)
  }
  await send('first');await send('next')
  await call('settings',{model:'gemini-test-model',effort:'high'})
  const v=await wait('completed')
  assert.deepEqual(v.items.filter(i=>i[0]==='agent').map(i=>i[1]),['答复 first','答复 next'])
  assert.equal(v.items.filter(i=>i[0]==='step'&&i[3]==='completed').length,2)
  await call('permissionSet',{confirmId:id,profile:'yolo'})
  await send('fail');const failed=await wait('failed')
  assert(!JSON.stringify(failed).includes('secret-not-for-ui'))
  const calls=fs.readFileSync(root+'/calls','utf8').trim().split('\n').map(x=>JSON.parse(x))
  assert(!calls[0].includes('--conversation')&&!calls[0].includes('--dangerously-skip-permissions'))
  assert(calls[1].includes('mock-conversation')&&!calls[1].includes('--model'))
  assert(calls[2].includes('gemini-test-model')&&calls[2].includes('high')&&calls[2].includes('--dangerously-skip-permissions'))
  const wav=Buffer.alloc(48044)
  wav.write('RIFF');wav.writeUInt32LE(48036,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(24000,24);wav.writeUInt32LE(48000,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(48000,40)
  const audio='data:audio/wav;base64,'+wav.toString('base64')
  await call('settings',{model:'gemini-helium-medium',effort:'medium'})
  const {model,codec}=await call('voiceCheck')
  assert.equal(codec,'opus')
  await assert.rejects(call('send',{audio,model:'default'}))
  await assert.rejects(call('send',{audio:'bad',model}))
  await send('before')
  await call('send',{audio,model})
  const queued=await call('read')
  const compressed=queued.queue[0][1][0].audio
  assert(require('./voice-ogg.cjs').unpack(compressed))
  assert(compressed.length<audio.length/10)
  await call('settings',{model:'default',effort:'default'})
  const result=await wait('completed')
  assert.equal(result.items.at(-1)[1],'原音成功')
  assert((await create(options)({op:'read',id})).items.at(-2)[1][0].audio===compressed)
  const images=['data:image/webp;base64,YWJj','data:image/png;base64,YWJj']
  await call('settings',{model:'gemini-helium-medium',effort:'default'})
  await call('send',{images,text:'测试图片'})
  await call('send',{images,text:''})
  const pics=await wait('completed')
  assert.equal(pics.items.at(-1)[1],'图片成功')
  assert.deepEqual(pics.items.at(-2)[1].slice(1).map(v=>v.src),images)
  assert.equal(pics.items.at(-3)[1],'图片成功')
  await assert.rejects(call('send',{text:'',images:['data:text/html;base64,YWJj']}))
  console.log('Antigravity 组合模型与强度、原音、图文和多图排队通过')
  await send('after');await wait('completed')
  await send('wait')
  await send('queued')
  await call('send',{audio,model:'gemini-helium-medium'})
  const state=await call('read'),turnId=state.turn.turn_id,qid=state.queue[1][0]
  await assert.rejects(call('queueSteer',{turnId:'stale',qid}))
  await call('queueSteer',{turnId,qid})
  const moved=await call('read')
  assert.equal(moved.turn.turn_id,turnId)
  assert.equal(moved.turn.status,'inProgress')
  assert.deepEqual(moved.queue,[state.queue[1],state.queue[0]])
  await call('cancel',{qid})
  await call('cancel',{qid:state.queue[0][0]})
  await call('interrupt',{turnId});await wait('interrupted')
  await call('archive');assert.equal((await call('archives')).threads.length,1)
  await call('unarchive');assert.equal((await create(options)({op:'read',id})).threadId,id)
  console.log('Antigravity 模拟 CLI：启动、流式工具、续聊、排队、权限、模型、脱敏、打断及归档通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
test().catch(e=>{console.error(e);process.exitCode=1})
