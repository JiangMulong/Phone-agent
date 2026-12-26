const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {once}=require('node:events'),{spawn}=require('node:child_process')
const sleep=require('node:timers/promises').setTimeout
const {fork}=require('./codex-branch.cjs')
const {DatabaseSync}=require('node:sqlite')
async function boundaries(){
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/fork-files-')
 const files=require('./codex-files.cjs').create(dir)
 const history=new DatabaseSync(':memory:')
 try{
  history.exec(`CREATE TABLE thread_items(thread_id,turn_id,item_id,rollout_ordinal,item_type,item_json);
   CREATE TABLE thread_turns(thread_id,turn_id,status,final_agent_item_id);
   INSERT INTO thread_turns VALUES('source','first','completed',3)`)
  const add=(n,turn,type,item)=>history.prepare("INSERT INTO thread_items VALUES('source',?,?,?,?,?)")
   .run(turn,n,n,type,JSON.stringify({type,...item}))
  const image={type:'image',fileId:'file-image'},audio={type:'audio',fileId:'file-audio'}
  add(1,'first','userMessage',{content:[image,image,audio,{type:'text',text:'hello'}]})
  add(2,'first','reasoning',{})
  add(3,'first','agentMessage',{text:'reply'})
  add(5,'later','userMessage',{content:[{type:'image',fileId:'file-later'}]})
  files.lookup('source','file-image')
  const media=new DatabaseSync(dir+'/files.sqlite')
  for(const name of ['image','audio','later']){
   media.prepare('INSERT INTO media VALUES(?,?)').run(name,'fixture-'+name)
   media.prepare("INSERT INTO links VALUES('source',?,?,10)").run('file-'+name,name)
  }
  media.close()
  let calls=0
  const settings={sandbox:{type:'readOnly'},approvalPolicy:'on-request',activePermissionProfile:{id:':read-only'}}
  const args={history,files,threadId:'source',index:2,branch:{items:[['agent','reply']]},
   async rpc(method,p){
    if(method==='thread/loaded/list')return {data:['source']}
    if(method==='thread/resume')return {...settings,thread:{id:'source',cwd:dir}}
    assert.equal(method,'thread/fork')
    calls++
    assert.equal(p.lastTurnId,'first')
    assert.equal(p.permissions,':read-only')
    assert.equal(p.approvalPolicy,'on-request')
    assert.equal(p.deferGoalContinuation,true)
    return {...settings,thread:{id:'destination',forkedFromId:'source',cwd:dir}}
   }}
  assert.equal(await fork({...args,index:1}),null)
  history.exec("UPDATE thread_turns SET status='inProgress'")
  assert.equal(await fork(args),null)
  history.exec("UPDATE thread_turns SET status='completed'")
  add(4,'first','commandExecution',{})
  assert.equal(await fork(args),null)
  history.exec("DELETE FROM thread_items WHERE item_id=4")
  assert.equal(calls,0)
  await assert.rejects(fork({...args,rpc:(op,p)=>op==='thread/fork'?Promise.reject(Error('timeout')):args.rpc(op,p)}),/timeout/)
  assert(!files.lookup('destination','file-image'))
  assert.deepEqual(await fork(args),{threadId:'destination'})
  assert.equal(calls,1)
  assert(!files.lookup('destination','file-later'))
  for(const id of ['source','destination'])for(const name of ['image','audio']){
   assert.equal(files.read(id,files.lookup(id,'file-'+name).ref),'fixture-'+name)
  }
  // Override the in-process default reader; never read or change real settings.
  const permissions=require('./permissions.cjs'),original=permissions.defaultMode
  try{
   for(const mode of ['native','yolo']){
    permissions.defaultMode=()=>mode
    const yolo=mode==='yolo'
    const profile=yolo?':danger-full-access':':workspace'
    const approval=yolo?'never':'on-request'
    const rpc=async(op,p)=>{
     if(op==='thread/resume')return {sandbox:{type:'dangerFullAccess'},approvalPolicy:'never',thread:{id:'source',cwd:dir}}
     if(op==='permissionProfile/list')return {data:[{id:profile,allowed:true}]}
     if(op!=='thread/fork')return args.rpc(op,p)
     assert.equal(p.permissions,profile)
     assert.equal(p.approvalPolicy,approval)
     return {sandbox:{type:yolo?'dangerFullAccess':'workspaceWrite'},approvalPolicy:approval,activePermissionProfile:{id:profile},
      thread:{id:mode,forkedFromId:'source',cwd:dir}}
    }
    assert.deepEqual(await fork({...args,rpc}),{threadId:mode})
   }
  }finally{permissions.defaultMode=original}
  files.remove('source')
  assert.equal(files.read('destination','image'),'fixture-image')
  console.log('分支附件按截点绑定、未完成或后续项拒绝、RPC 异常不重试通过')
 }finally{
  files.close();history.close()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
async function test(){
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/fork-')
 let backend,times=0
 const model=http.createServer(async(req,res)=>{
  req.resume()
  times++
  res.writeHead(200,{'content-type':'text/event-stream'})
  const response={id:'mock',object:'response',status:'completed',output:[],usage:{input_tokens:10,output_tokens:1,total_tokens:11}}
  const emit=m=>res.write('data: '+JSON.stringify(m)+'\n\n')
  emit({type:'response.created',response:{...response,status:'in_progress'}})
  emit({type:'response.output_item.done',output_index:0,item:{type:'message',role:'assistant',id:'mock-message',content:[{type:'output_text',text:'reply'+times}]}})
  emit({type:'response.completed',response})
  res.end()
 })
 try{
  model.listen(0,'127.0.0.1');await once(model,'listening')
  fs.writeFileSync(dir+'/config.toml',`model_provider="localtest"

model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="http://127.0.0.1:${model.address().port}/v1"
wire_api="responses"
`)
  const env={HOME:dir,CODEX_HOME:dir,TMPDIR:dir,PATH:process.env.PATH,PREFIX:process.env.PREFIX}
  backend=spawn('codex',['app-server'],{cwd:dir,env,stdio:['pipe','pipe','ignore']})
  const pending=new Map(),turns=[]
  let id=0
  const send=m=>backend.stdin.write(JSON.stringify(m)+'\n')
  const call=(method,params={})=>new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('timeout: '+method)),10000)
   pending.set(++id,{resolve,reject,timer})
   send({method,id,params})
  })
  require('node:readline').createInterface({input:backend.stdout}).on('line',s=>{
   const m=JSON.parse(s),p=pending.get(m.id)
   if(p){clearTimeout(p.timer);pending.delete(m.id);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result)}
   if(m.method==='turn/completed')turns.push(m.params.turn)
  })
  await call('initialize',{clientInfo:{name:'test',version:'1'},capabilities:{experimentalApi:true}})
  send({method:'initialized'})
  const {project}=await call('project/create',{name:'demo',roots:[{path:dir}],idempotencyKey:crypto.randomUUID()})
  const start=await call('thread/start',{cwd:dir,projectId:project.id,modelProvider:'localtest',permissions:':read-only',approvalPolicy:'on-request'})
  const threadId=start.thread.id
  for(let i=0;i<2;i++){
   await call('turn/start',{threadId,input:[{type:'text',text:'sample'+i,text_elements:[]}]})
   for(let j=0;j<100&&turns.length<=i;j++)await sleep(50)
   assert.equal(turns[i]?.status,'completed')
  }
  const history=new DatabaseSync(dir+'/thread_history_1.sqlite',{readOnly:true})
  const state=new DatabaseSync(dir+'/state_5.sqlite',{readOnly:true})
  const list=id=>history.prepare('select item_type,item_json from thread_items where thread_id=? order by rollout_ordinal').all(id).map(x=>JSON.parse(x.item_json))
  const items=list(threadId)
  const index=items.findIndex(x=>x.type==='agentMessage')
  assert(index>0)
  const args={rpc:call,history,threadId,index,projectId:project.id,branch:{items:[['user',['sample0']],['agent','reply1']]}}
  assert.equal(await fork({...args,index:index-1}),null)
  assert.equal(await fork({...args,projectId:''}),null)
  assert.equal(await fork({...args,branch:{items:[['agent','stale message']]}}),null)
  const {threadId:target}=await fork(args)
  await call('thread/name/set',{threadId:target,name:'branch'})
  const row=state.prepare('select archived,name,project_id,cwd from threads where id=?').get(target)
  assert.equal(row.archived,0)
  assert.equal(row.name,'branch')
  assert.equal(row.project_id,project.id)
  assert.equal(row.cwd,dir)
  const read=await call('thread/read',{threadId:target,includeTurns:true})
  assert.equal(read.thread.turns.length,1)
  assert.equal(read.thread.turns[0].items.at(-1).text,'reply1')
  assert.equal(read.thread.forkedFromId,threadId)
  assert.deepEqual(list(target),[])
  assert(!read.thread.parentThreadId)
  assert.equal(times,2)
  for(const id of [threadId,target]){
   const check=await call('thread/resume',{threadId:id,excludeTurns:true})
   assert.deepEqual(check.sandbox,start.sandbox)
   assert.equal(check.approvalPolicy,start.approvalPolicy)
  }
  await call('turn/start',{threadId:target,input:[{type:'text',text:'test'}]})
  for(let j=0;j<100&&turns.length<3;j++)await sleep(50)
  assert.equal(turns[2]?.status,'completed')
  assert.deepEqual(list(threadId),items)
  assert.deepEqual(list(target).map(x=>x.type),['userMessage','agentMessage'])
  assert.equal(list(target).at(-1).text,'reply3')
  const after=await call('thread/read',{threadId:target,includeTurns:true})
  assert.deepEqual(after.thread.turns.map(t=>t.items.at(-1).text),['reply1','reply3'])
  assert.equal(times,3)
  console.log('独立本机 Codex 原生分支按整轮截断、项目与侧栏、权限不变、独立续聊通过')
  history.close();state.close()
 }finally{
  if(backend&&backend.exitCode===null&&backend.signalCode===null){const done=once(backend,'close');backend.kill();await done}
  model.close();model.closeAllConnections()
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
boundaries().then(test).catch(e=>{console.error(e);process.exitCode=1})
