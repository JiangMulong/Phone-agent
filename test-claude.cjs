const fs=require('node:fs'),assert=require('node:assert/strict'),http=require('node:http')
const {create,launch,endpoint}=require('./claude.cjs')
async function test(){
 const root=fs.mkdtempSync(process.env.HOME+'/claude-test-')
 try{
  let done,reply,inserted,attached
  const api=create({root,scratch:root+'/work',projects:async()=>[],start:async({onEvent})=>{
   onEvent({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'hello'}}})
   onEvent({type:'control_request',request_id:'mock',request:{subtype:'can_use_tool',tool_name:'Bash',input:{command:'pwd'}}})
   return {done:new Promise(r=>done=r),stop:()=>done(1),write:r=>reply=r,insert:(text,images)=>{inserted=text;attached=images}}
  }})
  assert.throws(()=>endpoint('http://example.org'))
  const input={op:'ccSave',url:'https://example.org/v1',model:'test',key:'test-only'}
  assert.equal((await api({op:'chatDefault'})).defaultMode,'yolo')
  const settings=await api(input)
  assert.equal(settings.url,'https://example.org')
  assert(!JSON.stringify(settings).includes(input.key))
  assert.equal(fs.statSync(root+'/.config').mode&511,384)
  await assert.rejects(api({...input,url:'https://other.example',key:''}))
  const {threadId:id}=await api({op:'new'})
  const call=(op,args={})=>api({op,id,...args})
  assert.equal((await call('permissionRead')).profile,'yolo')
  await api({op:'setChatDefault',profile:'native',confirmId:'native'})
  const other=create({root,scratch:root+'/work',projects:async()=>[]})
  const {threadId:second}=await other({op:'new'})
  assert.equal((await other({op:'permissionRead',id:second})).profile,'ask')
  assert.equal((await call('permissionRead')).profile,'yolo')
  await other({op:'delete',id:second,confirmId:second})
  await api({op:'setChatDefault',profile:'yolo',confirmId:'yolo'})
  await call('send',{text:'hello'})
  const chat=await call('read'),turnId=chat.turn.turn_id
  assert.equal(chat.items[1][1],'hello')
  const sidebar=await call('sidebar')
  assert.equal(sidebar.threads[0].id,id)
  assert.equal(sidebar.states[id].state,'approval')
  assert.deepEqual(Object.keys(sidebar.threads[0]).sort(),['created','cwd','id','projectId','stamp','title'])
  assert(sidebar.threads[0].created>0&&sidebar.threads[0].created<=sidebar.threads[0].stamp)
  await call('reply',{token:chat.prompts[0].token,action:'accept'})
  assert.equal(reply.response.response.behavior,'allow')
  await assert.rejects(call('reply',{token:chat.prompts[0].token,action:'accept'}))
  await call('send',{text:'queued'})
  await assert.rejects(call('archive'))
  const queue=(await call('read')).queue
  assert.equal(queue.length,1)
  const images=['data:image/png;base64,YWJj']
  await call('send',{text:'priority',images})
  const qid=(await call('read')).queue[1][0]
  await assert.rejects(call('queueSteer',{qid,turnId:'old'}))
  await call('queueSteer',{qid,turnId})
  assert.equal(inserted,'priority')
  assert.deepEqual(attached,images)
  assert.deepEqual((await call('read')).queue,queue)
  await assert.rejects(call('queueSteer',{qid,turnId}))
  await call('cancel',{qid:queue[0][0]})
  await call('steer',{text:'insert',turnId})
  assert.equal(inserted,'insert')
  await assert.rejects(call('interrupt',{turnId:'old'}))
  await call('interrupt',{turnId})
  await new Promise(setImmediate)
  assert.equal((await call('read')).turn.status,'interrupted')
  await call('rename',{text:'test'})
  await call('archive')
  assert.equal((await call('sidebar')).threads.length,0)
  assert.equal((await call('archives')).threads[0].title,'test')
  await call('unarchive')
  await assert.rejects(call('delete'))
  await call('delete',{confirmId:id})
  assert.equal((await api({op:'read'})).threads.length,0)
  console.log('配置、审批、队列、插入、打断与归档检查通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
async function integration(){
 const cwd=fs.mkdtempSync(process.env.HOME+'/claude-mobile-')
 process.env.PHONE_AGENT_RULE_STATE=cwd+'/test-rules'
 process.env.CODEX_HOME=cwd+'/.codex'
 fs.mkdirSync(process.env.CODEX_HOME)
 const sharedRules='GLOBAL_RULES_TEST_ONLY'
 fs.writeFileSync(process.env.CODEX_HOME+'/AGENTS.md',sharedRules)
 const rules=require('./agent-rules.cjs')
 let expectedProject=true
 const projectRules='PROJECT_RULES_TEST_ONLY'
 let ruleChecks=0,missingRules=false
 let issued=false,approved=false,executed=false,recovered=false
 const mock=http.createServer(async(req,res)=>{
  let raw=''
  for await(const chunk of req)raw+=chunk
  const data=JSON.parse(raw)
  {
   const system=typeof data.system==='string'?data.system:(data.system||[]).map(x=>x.text).join('\n')
   if(system.includes(sharedRules)&&system.includes(projectRules)===expectedProject)ruleChecks++
   else missingRules=true
  }
  assert(data.messages.length)
  if(raw.includes('after-stop')&&raw.includes('before-stop'))recovered=true
  if(raw.includes('approval-ok')&&raw.includes('tool_result'))executed=true
  const tool=!issued
  issued=true
  const message={id:'msg_test',type:'message',role:'assistant',model:data.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:8,output_tokens:1}}
  res.writeHead(200,{'content-type':'text/event-stream'})
  function emit(type,data){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')}
  emit('message_start',{message})
  emit('content_block_start',{index:0,content_block:tool?{type:'tool_use',id:'toolu_check',name:'Bash',input:{}}:{type:'text',text:''}})
  emit('content_block_delta',{index:0,delta:tool?{type:'input_json_delta',partial_json:JSON.stringify({command:'printf approval-ok'})}:{type:'text_delta',text:'mock-ok'}})
  emit('content_block_stop',{index:0})
  emit('message_delta',{delta:{stop_reason:tool?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:10}})
  emit('message_stop',{})
  res.end()
 })
 await new Promise(r=>mock.listen(0,'127.0.0.1',r))
 try{
  fs.writeFileSync(cwd+'/AGENTS.md',projectRules)
  const revision=rules.status(cwd).revision
  assert(!rules.status(cwd).trusted)
  rules.trust(cwd,'trust',revision)
  const session=crypto.randomUUID()
  for(const resume of [false,true]){
   let answer,partial=false
   const p=await launch({cwd,stateDir:cwd,profile:'ask',effort:'medium',config:{url:'https://example.org/anthropic',key:'test-only',model:'deepseek-flash[1m]'},session,resume,text:'hello',
    send(opts,cb){
     assert.equal(opts.hostname,'example.org')
     return http.request({...opts,hostname:'127.0.0.1',port:mock.address().port},cb)
    },onEvent(e){
     if(e.type==='control_request'){
      const input=e.request.input
      if(e.request.tool_name!=='Bash'||input.command!=='printf approval-ok')return p.stop()
      approved=true
      p.write({type:'control_response',response:{subtype:'success',request_id:e.request_id,response:{behavior:'allow',updatedInput:input}}})
     }
     if(e.type==='result')answer=e.result
     if(e.event?.delta?.text)partial=true
    }})
   assert.equal(await p.done,0)
   assert(fs.statSync(cwd+'/projects/-work/'+session+'.jsonl').size>0)
   assert.equal(answer,'mock-ok')
   assert(partial)
  }
  issued=false
  assert(rules.status(cwd).engines.find(x=>x.name==='Claude Code').at)
  rules.trust(cwd,'revoke',revision)
  expectedProject=false
  const interrupted=crypto.randomUUID()
  for(const resume of [false,true]){
   let stopped=false,answer
   const p=await launch({cwd,stateDir:cwd,profile:'ask',config:{url:'https://example.org/anthropic',key:'test-only',model:'deepseek-flash[1m]'},session:interrupted,resume,text:resume?'after-stop':'before-stop',
    send:(opts,cb)=>http.request({...opts,hostname:'127.0.0.1',port:mock.address().port},cb),
    onEvent(e){
     if(e.type==='control_request'){stopped=true;p.stop()}
     if(e.type==='result')answer=e.result
    }})
   await p.done
   if(!resume){
    assert(stopped)
    assert(fs.statSync(cwd+'/projects/-work/'+interrupted+'.jsonl').size>0)
   }else assert.equal(answer,'mock-ok')
  }
  assert(ruleChecks>=3&&!missingRules,'未确认项目规则或全局规则加载')
  console.log('Claude CLI 新建和续聊加载共享指令与项目规则通过')
  assert(recovered,'首轮历史未恢复')
  console.log('Claude CLI 首轮审批时打断后恢复历史通过')
  assert(approved,'未收到命令审批')
  assert(executed,'没有工具结果')
  console.log('Claude CLI 命令审批、流式首轮与续聊通过')
  issued=executed=false
  let prompted=false
  const auto=await launch({cwd,stateDir:cwd,profile:'yolo',config:{url:'https://example.org/anthropic',key:'test-only',model:'deepseek-flash[1m]'},session:crypto.randomUUID(),text:'local test',
   send:(opts,cb)=>http.request({...opts,hostname:'127.0.0.1',port:mock.address().port},cb),
   onEvent(e){
    if(e.type==='control_request'){prompted=true;auto.stop()}
   }})
  assert.equal(await auto.done,0)
  assert(!prompted&&executed)
  assert(!missingRules,'未授权的项目规则不应注入，且应保留全局规则')
  console.log('Claude CLI YOLO 本地测试命令免审批通过')
 }finally{mock.close();fs.rmSync(cwd,{recursive:true,force:true})}
}
test().then(delayedExit).then(regression).then(watchdog).then(()=>process.argv.includes('--cli')&&integration()).catch(e=>{console.error(e);process.exitCode=1})

async function regression(){
 const root=fs.mkdtempSync(process.env.HOME+'/claude-regression-')
 try{
  const jobs=[],image='data:image/png;base64,YWJj'
  const make=()=>create({root,scratch:root+'/work',projects:async()=>[],start:async opts=>{
   const job={...opts}
   jobs.push(job)
   return {done:new Promise(r=>job.end=r),stop:()=>job.end(1)}
  }})
  let api=make()
  const cfg={op:'ccSave',url:'https://example.org',key:'dummy-key',model:'test'}
  await api(cfg)
  const {threadId:id}=await api({op:'new'})
  const call=(op,args={})=>api({op,id,...args})
  await call('send',{text:'A',images:[image]})
  const a=jobs[0],dir=a.stateDir+'/projects/-work'
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(dir+'/'+a.session+'.jsonl','{"type":"user"}\n')
  await call('send',{text:'B',images:[image]})
  for(let i=0;i<7;i++)await api({op:'new'})
  const chat=await call('read')
  assert.equal(chat.turn.status,'inProgress')
  const qid=chat.queue[0][0]
  await call('interrupt',{turnId:chat.turn.turn_id})
  await new Promise(setImmediate)
  assert(!fs.readFileSync(root+'/sessions/'+id,'utf8').includes(image))
  api=make()
  const paused=await call('read')
  assert.equal(paused.items[0][1][1].src,image)
  assert(paused.queuePaused)
  await assert.rejects(call('send',{text:'C'}),/暂停/)
  await assert.rejects(call('queueResume',{qid:'old'}))
  await api({...cfg,url:'https://other.example'})
  await assert.rejects(call('queueResume',{qid}))
  assert.equal((await call('read')).queue.length,1)
  await api(cfg)
  await call('queueResume',{qid})
  assert.equal(jobs[1].session,a.session)
  assert(jobs[1].resume)
  assert.equal(jobs[1].text,'B')
  assert.deepEqual(jobs[1].images,[image])
  await call('send',{text:'C',images:['data:image/png;base64,QUJD']})
  jobs[1].onEvent({type:'result',is_error:true,result:'401 dummy-key'})
  jobs[1].end(1)
  await new Promise(setImmediate)
  const failed=await call('read')
  assert.match(failed.items.at(-1)[1],/认证/)
  assert(!JSON.stringify(failed).includes(cfg.key))
  await call('queueClear',{qid:failed.queue[0][0]})
  assert.equal(jobs.length,2)
  assert.equal(fs.readdirSync(root+'/images/'+id).length,1)
  await call('delete',{confirmId:id})
  assert(!fs.existsSync(root+'/images/'+id))
  console.log('首轮打断恢复、暂停队列、图片、缓存与错误脱敏通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
async function watchdog(){
 const child=require('node:child_process').fork(require.resolve('./claude-supervisor.cjs'),[],{silent:true})
 const closed=new Promise(r=>child.once('exit',r))
 child.send({command:process.execPath,args:['-e',"process.on('SIGTERM',()=>{});console.log(process.pid);setInterval(()=>{},1000)"]})
 const [line]=await require('node:events').once(child.stdout,'data')
 const pid=Number(String(line).trim())
 assert(pid>1)
 child.disconnect()
 await closed
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
 console.log('引擎后台断连后清理忽略终止信号的测试进程通过')
}

async function delayedExit(){
 const root=fs.mkdtempSync(process.env.HOME+'/claude-exit-')
 try{
  const jobs=[]
  const api=create({root,scratch:root+'/work',projects:async()=>[],start:opts=>{
   jobs.push(opts)
   return {done:new Promise(r=>opts.end=r)}
  }})
  await api({op:'ccSave',url:'https://example.org',key:'test-only',model:'test'})
  const {threadId:id}=await api({op:'new'})
  const call=(op,args)=>api({op,id,...args})
  await call('send',{text:'first'})
  const a=jobs[0],{rev}=await call('read')
  a.onEvent({type:'result',result:'answer'})
  const v=await call('read',{rev})
  assert.equal(v.turn.status,'completed')
  assert.equal(v.threads[0].health.type,'idle')
  assert.equal((await call('sidebar')).states[id].state,'done')
  assert.equal(JSON.parse(fs.readFileSync(root+'/sessions/'+id)).turn.status,'completed')
  assert.equal(api.activeCount(),1)
  await call('send',{text:'second'})
  assert.equal((await call('read')).queue.length,1)
  assert.equal(jobs.length,1)
  a.onEvent({type:'result',is_error:true})
  a.end(0)
  await new Promise(setImmediate)
  assert.equal(jobs.length,2)
  assert.equal(jobs[1].text,'second')
  assert(jobs[1].resume)
  a.onEvent({type:'result',result:'late'})
  assert.equal((await call('read')).turn.status,'inProgress')
  jobs[1].onEvent({type:'result',is_error:true})
  assert.equal((await call('read')).turn.status,'failed')
  await call('send',{text:'retry'})
  jobs[1].end(1)
  await new Promise(setImmediate)
  assert.equal(jobs[2].text,'retry')
  jobs[2].onEvent({type:'result',result:'done'})
  jobs[2].end(0)
  await new Promise(setImmediate)
  assert.equal(api.activeCount(),0)
  assert.equal((await call('read')).turn.status,'completed')
  console.log('最终结果即时生效、延迟退出、串行续聊和失败后重试通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
