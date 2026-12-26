const fs=require('node:fs'),assert=require('node:assert/strict')
const {create}=require('./antigravity.cjs')
const {randomUUID,createHash}=require('node:crypto')
const root=fs.mkdtempSync(process.env.HOME+'/agy-continue-'),command=root+'/mock',scratch=root+'/work'
function wav(seconds){
 const b=Buffer.alloc(44+seconds*48000)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28)
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40)
 return 'data:audio/wav;base64,'+b.toString('base64')
}
async function test(){
 fs.mkdirSync(scratch)
 fs.writeFileSync(command,`#!${process.execPath}
 const emit=m=>console.log(JSON.stringify(m))
 const check=text=>{if(!text.includes('earlier reply')||text.includes('data:audio')||text.includes('old tool'))process.exit(1)}
 require('node:readline').createInterface({input:process.stdin}).on('line',s=>{
  const {event,message,id,method,params}=JSON.parse(s)
  if(event==='user'){
   check(message.content)
   if(process.argv.includes('--conversation')||!message.content.endsWith('new question'))process.exit(1)
   return emit({event:'result',result:{status:'SUCCESS',response:'ok',conversation_id:'test-new'}})
  }
  const reply=result=>emit({jsonrpc:'2.0',id,result})
  if(method==='initialize')return reply({agentCapabilities:{promptCapabilities:{audio:true}}})
  if(method==='session/new')return reply({sessionId:'test-new'})
  if(method==='session/prompt'){
   check(params.prompt[0].text)
   if(params.prompt.length!==2||params.prompt[1].mimeType!=='audio/ogg')process.exit(1)
   emit({method:'session/update',params:{sessionId:'test-new',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}})
   return reply({stopReason:'end_turn'})
  }
  process.exit(1)
 })
 `,{mode:0o700})
 const open=()=>create({root,scratch,command,projects:async()=>[{id:'p',path:scratch}]})
 const {threadId:id}=await open()({op:'new',projectId:'p'})
 const file=root+'/sessions/'+id,src=JSON.parse(fs.readFileSync(file))
 const clip=wav(50),image=createHash('sha256').update(clip).digest('hex')
 fs.mkdirSync(root+'/images/'+id,{recursive:true})
 fs.writeFileSync(root+'/images/'+id+'/'+image,JSON.stringify(clip))
 const turn_id=randomUUID()
 Object.assign(src,{session:'old',resume:true,title:'source',profile:'yolo',turn:{turn_id,status:'completed'},
  items:[['user',[{audio:{image}}]],['agent','earlier reply'],['step','old tool'],['user',[{audio:{image}}]]]})
 const original=JSON.stringify(src)
 fs.writeFileSync(file,original)
 const api=open()
 const read=target=>api({op:'read',id:target})
 assert.equal((await read(id)).voiceLimit,require('./voice-continuation.cjs').threshold)
 await assert.rejects(api({op:'send',id,continueFrom:'stale',text:'sample'}),/变化/)
 for(const input of [{text:'new question'},{audio:wav(1),model:'default'}]){
  const {continuedThreadId:next}=await api({op:'send',id,continueFrom:turn_id,...input})
  assert(next&&next!==id)
  for(let i=0;i<100&&(await read(next)).turn.status==='inProgress';i++)await new Promise(r=>setTimeout(r,50))
  const v=await read(next),row=v.threads.find(t=>t.id===next)
  assert.equal(row.projectId,'p');assert.equal(row.cwd,scratch)
  assert.equal(row.title,'source（续聊）')
  assert.equal((await api({op:'permissionRead',id:next})).profile,'yolo')
  assert.equal(v.turn.status,'completed')
  assert.equal(v.items.length,2);assert.equal(v.items[1][1],'ok')
  assert(!JSON.stringify(v.items).includes('earlier reply'))
  assert.equal(fs.readFileSync(file,'utf8'),original)
  await assert.rejects(api({op:'send',id:next,continueFrom:v.turn.turn_id,text:'under limit'}),/未达到/)
 }
 console.log('Antigravity 自动续聊保留源记录、项目与权限，文本和原音均收到摘录，不重传旧录音')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}))
