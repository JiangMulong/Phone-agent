const assert=require('node:assert/strict')
const fs=require('node:fs')
const {codexAgents}=require('./agents.cjs')
const spawn={type:'collabAgentToolCall',tool:'spawnAgent',receiverThreadIds:['one'],prompt:'check docs',agentsStates:{one:{status:'running'}}}
const begin={type:'subAgentActivity',agentThreadId:'one',agentPath:'/root/docs',kind:'started',model:'sample'}
const end={type:'collabAgentToolCall',tool:'wait',agentsStates:{one:{status:'completed',message:'done'}}}
assert.deepEqual(codexAgents([spawn,begin,end]),[{name:'/root/docs',id:'one',task:'check docs',status:'completed',result:'done',model:'sample'}])
assert.equal(codexAgents([{type:'userMessage',text:'Agent'}]).length,0)
assert.equal(codexAgents([begin],()=>({status:'completed',text:'child answer',phase:'final_answer'}))[0].result,'child answer')
assert.equal(codexAgents([spawn],()=>{throw Error('not a child')})[0].status,'running')
function counts(){
 const nodes=new Map()
 function $(id){
  if(!nodes.has(id))nodes.set(id,{setAttribute(k,v){this[k]=v}})
  return nodes.get(id)
 }
 const env={window:{},$,id:'sample',data:{threadId:'sample',agents:[]}}
 require('node:vm').runInNewContext(fs.readFileSync('agents.js','utf8'),env)
 const button=$('agentOpen')
 for(const [active,statuses] of [[0,[]],[2,['pendingInit','running','completed']],[0,['failed','interrupted','unknown','shutdown']]]){
  env.data.agents=statuses.map(status=>({status}))
  env.window.renderAgents()
  assert.equal(button['data-active'],String(active>0))
  assert.equal($('chatMore')['data-active'],String(active>0))
  assert.equal($('agentTally').textContent,statuses.length?active+'/'+statuses.length:'')
  assert.equal(button.textContent,undefined)
  assert.equal(button['aria-label'],'子 Agent，活跃 '+active+' 个，共 '+statuses.length+' 个')
  assert.equal(button.title,button['aria-label'])
 }
 env.id='other'
 env.window.renderAgents()
 assert.equal(button['data-active'],'false')
 console.log('子任务计数通过')
}
counts()
async function backend(){
 const root=fs.mkdtempSync(process.env.HOME+'/agent-test-')
 try{
  let emit,finish
  const api=require('./claude.cjs').create({root,scratch:root+'/work',projects:async()=>[],start:async opts=>{
   emit=opts.onEvent
   return {done:new Promise(r=>finish=r)}
  }})
  await api({op:'ccSave',url:'https://example.org',model:'fake',key:'test-only'})
  const {threadId:id}=await api({op:'new'})
  const read=()=>api({op:'read',id})
  await api({op:'send',id,text:'test'})
  emit({type:'assistant',message:{content:[{type:'tool_use',id:'sub',name:'Agent',input:{prompt:'test',description:'sample'}}]}})
  emit({type:'assistant',parent_tool_use_id:'sub',message:{content:[{type:'text',text:'progress'}]}})
  const v=await read()
  assert.equal(v.agents[0].status,'running')
  assert.equal(v.agents[0].progress,'progress')
  assert(!v.items.some(x=>x[0]==='agent'))
  emit({type:'user',message:{content:[{type:'tool_result',tool_use_id:'sub',content:[{type:'text',text:'finished'}]}]}})
  emit({type:'result',result:'ok'})
  finish(0);await new Promise(setImmediate)
  const a=(await read()).agents[0]
  assert.equal(a.status,'completed');assert.equal(a.result,'finished')
  const second=await api({op:'new'})
  assert.deepEqual((await api({op:'read',id:second.threadId})).agents,[])
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
async function ui(provider){
 const {JSDOM}=require('jsdom')
 const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
 const calls=[]
 const row={id:'sample',title:'example',online:true,shared:true,cwd:'/work',model:'test',health:{type:'active',activeFlags:[]}}
 const v={threads:[row],threadId:row.id,rev:'ok',projects:[],configured:true,queue:[],items:[],agents:codexAgents([spawn,begin])}
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
  w.localStorage.chatEngine=provider
  w.matchMedia=()=>({matches:false,addEventListener(){}})
  w.confirm=()=>true
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  w.fetch=async(_,opts)=>{
   const body=JSON.parse(opts.body)
   assert.equal(!!body.claude,provider==='claude')
   const r=body.claude||body
   if(['send','steer','interrupt'].includes(r.op))calls.push(r)
   return {ok:true,json:async()=>v}
  }
 }})
 try{
  const w=dom.window,$=id=>w.document.getElementById(id),settle=()=>new Promise(r=>setTimeout(r,30))
  await settle()
  $('msg').value='draft'
  assert.equal(w.document.querySelector('header').lastElementChild,$('chatMore'))
  $('chatMore').click()
  assert($('chatMenu').open&&$('chatMenu').contains($('agentOpen')))
  assert.equal($('agentTally').textContent,'1/1')
  assert(!$('rename')&&!$('agentShortcut')&&!$('drawer').contains($('agentOpen')))
  assert($('agentOpen').querySelector('svg'))
  assert.equal($('agentOpen').dataset.active,'true')
  $('agentOpen').click()
  assert(!$('chatMenu').open)
  assert.match($('agentCount').textContent,/活跃 1 个，共 1 个/)
  assert($('agentList').textContent.includes('check docs'))
  $('agentTask').value='subtask'
  $('agentSubmit').click();await settle()
  assert.equal(calls[0].op,'send');assert.equal(calls[0].id,row.id)
  assert.equal($('msg').value,'draft')
  v.turn={status:'inProgress',turn_id:'turn-test'}
  $('agentList').querySelector('button').click()
  $('agentTask').value='more'
  $('agentSubmit').click();await settle()
  assert.equal(calls[1].op,'steer');assert.match(calls[1].text,/more/)
  $('agentList').querySelectorAll('button')[1].click();await settle()
  assert.equal(calls[2].op,'steer');assert.match(calls[2].text,/只停止/)
  assert.equal(calls[2].turnId,'turn-test')
  assert.equal(v.agents[0].status,'running')
  v.agents=codexAgents([spawn,end]);w.renderAgents()
  assert($('agentList').textContent.includes('done'))
  $('agentClose').click()
  $('chatMore').click()
  assert.equal($('agentTally').textContent,'0/1')
  assert.equal($('agentOpen').dataset.active,'false')
  assert($('agentOpen').querySelector('svg'))
  $('agentOpen').click()
  assert($('agentPanel').open)
  assert($('agentList').textContent.includes('done'))
  $('agentActive').click()
  assert(!$('agentList').querySelector('details'))
  console.log(provider,'子任务面板通过')
 }finally{dom.window.close()}
}
async function cli(){
 const http=require('node:http'),{create,launch}=require('./claude.cjs')
 let issued=false,childSeen=false,returned=false,running=false
 const mock=http.createServer(async(req,res)=>{
  let raw=''
  for await(const chunk of req)raw+=chunk
  const data=JSON.parse(raw)
  assert(data.messages.length)
  const child=raw.includes('child-input')&&!raw.includes('tool_result')&&!raw.includes('toolu_check')
  if(child)childSeen=true
  const reply=child?'child-output':'parent-output'
  if(raw.includes('child-output')&&raw.includes('tool_result'))returned=true
  const tool=!issued
  issued=true
  const message={id:'msg_test',type:'message',role:'assistant',model:data.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:8,output_tokens:1}}
  res.writeHead(200,{'content-type':'text/event-stream'})
  function emit(type,data){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')}
  emit('message_start',{message})
  emit('content_block_start',{index:0,content_block:tool?{type:'tool_use',id:'toolu_check',name:'Agent',input:{}}:{type:'text',text:''}})
  emit('content_block_delta',{index:0,delta:tool?{type:'input_json_delta',partial_json:JSON.stringify({description:'check child',prompt:'child-input',subagent_type:'general-purpose'})}:{type:'text_delta',text:reply}})
  emit('content_block_stop',{index:0})
  emit('message_delta',{delta:{stop_reason:tool?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:10}})
  emit('message_stop',{})
  res.end()
 })
 await new Promise(r=>mock.listen(0,'127.0.0.1',r))
 const root=fs.mkdtempSync(process.env.HOME+'/agent-test-')
 let proc
 try{
  const api=create({root,scratch:root+'/work',projects:async()=>[],start:async opts=>{
   proc=await launch({...opts,send:(params,cb)=>http.request({...params,hostname:'127.0.0.1',port:mock.address().port},cb)})
   return proc
  }})
  await api({op:'ccSave',url:'https://example.org/anthropic',model:'deepseek-flash[1m]',key:'test-only'})
  const {threadId:id}=await api({op:'new'})
  await api({op:'send',id,text:'panel test'})
  for(let i=0;i<300;i++){
   await new Promise(r=>setTimeout(r,150))
   const v=await api({op:'read',id})
   if(v.agents.some(a=>a.status==='running'))running=true
   if(v.turn.status==='inProgress')continue
   console.log('Claude CLI', {childSeen,returned,running,status:v.agents[0]?.status,childResult:v.agents[0]?.result?.includes('child-output')})
   assert(childSeen&&returned&&v.agents[0]?.status==='completed'&&v.agents[0]?.result?.includes('child-output'))
   return
  }
  throw Error('CLI timeout')
 }finally{if(proc){proc.stop();await proc.done}mock.close();fs.rmSync(root,{recursive:true,force:true})}
}
if(!process.argv.includes('--counts-only'))backend().then(()=>process.argv.includes('--cli')&&cli()).then(()=>ui('codex')).then(()=>ui('claude')).catch(e=>{console.error(e);process.exitCode=1})
