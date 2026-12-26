// Verify the actual messages on both CLI transports using only local fixtures.
const fs=require('node:fs'),assert=require('node:assert/strict')
const root=fs.mkdtempSync(process.env.HOME+'/agy-rules-'),command=root+'/mock',scratch=root+'/project'
function audio(){
 const wav=Buffer.alloc(12044)
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
 wav.writeUInt32LE(24000,24);wav.writeUInt32LE(48000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
 wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
 return 'data:audio/wav;base64,'+wav.toString('base64')
}
async function test(){
 fs.writeFileSync(command,`#!${process.execPath}
 const fs=require('node:fs')
 const emit=m=>console.log(JSON.stringify(m))
 const capture=prompt=>fs.appendFileSync('../capture',JSON.stringify(prompt)+'\\n')
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {event,message,id,method,params}=JSON.parse(line)
  if(event==='user'){
   capture(message.content)
   return emit({event:'result',result:{status:'SUCCESS',response:'ok',conversation_id:'mock'}})
  }
  const reply=result=>emit({jsonrpc:'2.0',id,result})
  if(method==='initialize')return reply({agentCapabilities:{loadSession:true,promptCapabilities:{image:!fs.existsSync('../disable'),audio:true}}})
  if(method==='session/load'&&params.sessionId==='mock')return reply({sessionId:'mock'})
  if(method==='session/prompt'){
   capture(params.prompt)
   emit({jsonrpc:'2.0',method:'session/update',params:{sessionId:'mock',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}})
   reply({stopReason:'end_turn'})
  }
 })`,{mode:0o700})
 const writes=[]
 let revision=0
 function prepare(cwd,name){
  assert.equal(cwd,scratch);assert.equal(name,'antigravity')
  const n=++revision
  return {text:n===4?'':'RULE_TEST_'+n,record:()=>writes.push(n)}
 }
 const api=require('./antigravity.cjs').create({root,scratch,projects:async()=>[],command,prepare})
 const {threadId:id}=await api({op:'new'})
 const send=opts=>api({op:'send',id,...opts})
 async function wait(status){
  for(let i=0;i<200;i++){
   const v=await api({op:'read',id})
   assert(!JSON.stringify(v).includes('RULE_TEST_'))
   if(v.turn.status!=='inProgress'&&!v.queue.length){
    assert.equal(v.turn.status,status)
    return
   }
   await new Promise(r=>setTimeout(r,50))
  }
  throw Error('测试等待超时')
 }
 const image='data:image/png;base64,YWJj'
 await send({text:'first'})
 await send({images:[image],text:'second'})
 await send({audio:audio(),model:'default'})
 await send({text:'no rules'})
 await wait('completed')
 const sent=fs.readFileSync(root+'/capture','utf8').trim().split('\n').map(x=>JSON.parse(x))
 assert.equal(sent.length,4)
 assert.match(sent[0],/^RULE_TEST_1[\s\S]*first$/)
 assert.match(sent[1][0].text,/^RULE_TEST_2[\s\S]*second$/)
 assert.equal(sent[1][1].type,'image');assert.equal(sent[1][1].data,'YWJj')
 assert.match(sent[2][0].text,/^RULE_TEST_3[\s\S]*复述/)
 assert.equal(sent[2][1].type,'audio');assert.equal(sent[2][1].mimeType,'audio/ogg')
 assert(require('./voice-ogg.cjs').unpack('data:audio/ogg;base64,'+sent[2][1].data))
 assert.equal(sent[3],'no rules')
 fs.writeFileSync(root+'/disable','')
 await send({images:[image],text:'blocked'})
 await wait('failed')
 assert.equal(revision,5)
 assert.deepEqual(writes,[1,2,3,4])
 console.log('Antigravity 文字、图片、原音、排队更新、空规则和发送前失败状态通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}))
