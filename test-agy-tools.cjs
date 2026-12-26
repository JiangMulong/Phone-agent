const fs=require('node:fs'),assert=require('node:assert/strict')
const root=fs.mkdtempSync(process.env.HOME+'/agy-tools-'),command=root+'/mock'
async function test(){
 fs.writeFileSync(command,`#!${process.execPath}
 const emit=x=>console.log(JSON.stringify(x))
 if(process.argv[2]==='acp'){
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const {id,method}=JSON.parse(line)
   const reply=result=>emit({jsonrpc:'2.0',id,result})
   const update=update=>emit({jsonrpc:'2.0',method:'session/update',params:{sessionId:'demo',update}})
   if(method==='initialize')return reply({agentCapabilities:{promptCapabilities:{image:true}}})
   if(method==='session/new')return reply({sessionId:'demo'})
   if(method==='session/prompt'){
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'before'}})
    update({sessionUpdate:'tool_call',toolCallId:'one',kind:'read',title:'Read example',rawInput:{key:'fixture-value'}})
    update({sessionUpdate:'tool_call_update',toolCallId:'one',locations:[{path:'example.txt'},{path:'second.txt'}],rawOutput:'长'.repeat(20000)+'END',content:[{type:'text',text:'failure details'}],error:'demo error',status:'failed'})
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'done'}})
    reply({stopReason:'end_turn'})
   }
  })
 }else{
  process.stdin.resume()
  emit({event:'init',conversation_id:'demo'})
  const tool=(step_index,state,tool_info)=>emit({event:'step_update',step_update:{step_type:'tool',tool_name:'read',step_index,state,tool_info}})
  const say=text_delta=>emit({event:'step_update',step_update:{step_type:'agent_response',text_delta}})
  say('before')
  tool(1,'ACTIVE',{command:'echo demo'})
  say('mid')
  say('dle')
  tool(1,'DONE',{parameters:JSON.stringify({file_path:'demo.txt',token:'fixture-value'}),command:'echo demo',output:'长'.repeat(20000)+'END',exit_code:0})
  tool(2,'DONE')
  const mode=process.argv[process.argv.indexOf('--model')+1]
  if(mode!=='final-only')say('do')
  const finish=()=>emit({event:'result',result:{status:'SUCCESS',response:mode==='aggregate'?'before\\n\\nmiddle\\ndone':'done'}})
  if(mode==='aggregate'){
   const wait=setInterval(()=>{
    if(require('fs').existsSync('../release')){clearInterval(wait);finish()}
   },20)
   setTimeout(()=>process.exit(1),8000).unref()
  }else finish()
 }`,{mode:0o700})
 const create=()=>require('./antigravity.cjs').create({root,scratch:root+'/project',command,projects:async()=>[]})
 const api=create()
 for(const mode of ['aggregate','final-only','last','media']){
  const images=mode==='media'?['data:image/png;base64,YWJj']:[]
  const {threadId:id}=await api({op:'new'})
  if(!images.length)await api({op:'settings',id,model:mode,effort:'default'})
  await api({op:'send',id,text:'test',images})
  for(let i=0;i<=100;i++){
   const v=await api({op:'read',id})
   if(v.turn.status==='inProgress'){
    if(mode==='aggregate'&&v.items.length===6){
     assert.deepEqual(v.items.slice(1).map(x=>x[1]),['before','read','middle','read','do'])
     fs.writeFileSync(root+'/release','')
    }
    assert(i<100)
    await new Promise(r=>setTimeout(r,60));continue
   }
   assert.equal(v.turn.status,'completed')
   const expected=images.length?['before','read','done']:['before','read','middle','read','done']
   assert.deepEqual(v.items.slice(1).map(x=>x[1]),expected)
   assert.deepEqual((await create()({op:'read',id})).items,v.items)
   const steps=v.items.filter(x=>x[0]==='step')
   const detail=steps[0][2]
   assert(detail.includes('fixture-value')&&detail.includes('长'.repeat(20000)+'END'))
   if(images.length){
    assert.equal(steps.length,1)
    assert.equal(steps[0][3],'failed')
    for(const text of ['Read example','example.txt','second.txt','failure details','demo error'])assert(detail.includes(text))
   }else{
    assert.equal(steps[0][3],'completed')
    assert.equal(detail.split('echo demo').length,2)
    assert(detail.includes('demo.txt')&&detail.endsWith('退出码\n0'))
    assert.deepEqual(steps[1],['step','read','','completed'])
   }
   break
  }
 }
 console.log('Antigravity 流式、完成和重读顺序、文字与 ACP 工具详情、后续补充、空详情和完整长输出通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}))
