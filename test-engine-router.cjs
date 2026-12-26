const assert=require('node:assert/strict'),fs=require('node:fs')
const {DatabaseSync}=require('node:sqlite')
const router=require('./engine-router.cjs')
const root=fs.mkdtempSync(process.env.HOME+'/router-test-')
const oldHome=process.env.HOME
process.env.HOME=root
const projects=require('./projects.cjs')
async function test(){
 const scratch=root+'/work'
 fs.mkdirSync(scratch)
 fs.writeFileSync(scratch+'/example.txt','demo')
 let load=()=>{throw Error('mock offline')},calls=0
 const list=()=>{calls++;return load()}
 // Both local engines must remain usable even when Codex cannot open.
 const local={}
 for(const provider of ['antigravity','claude']){
  local[provider]=require('./'+provider+'.cjs').create({root:root+'/'+provider,command:'mock',scratch,projects:list})
  if(provider==='antigravity')assert(!require.cache[require.resolve('./claude.cjs')])
 }
 let opens=0
 const route=router((name,data)=>local[name](data),()=>{opens++;throw Error('offline')})
 for(const provider of Object.keys(local)){
  const call=(op,body={})=>route({op:provider,[provider]:{op,...body}})
  const {threadId:id}=await call('new')
  const before=await call('read',{id})
  assert.equal(before.threadId,id)
  assert(before.projectsStale)
  assert.equal((await call('read',{id,rev:before.rev})).same,true)
  assert.equal((await call('filePreview',{id,file:'/work/example.txt'})).source,'demo')
  await assert.rejects(call('new',{projectId:'p'}),/offline/)
  load=()=>[{id:'p',path:scratch,name:'demo'}]
  const recovered=await call('read',{id,rev:''})
  assert(!recovered.projectsStale)
  assert.equal(recovered.projects.length,1)
  load=()=>{throw Error('mock offline')}
  const cached=await call('read',{id,rev:''})
  assert(cached.projectsStale)
  assert.deepEqual(cached.projects,recovered.projects)
  assert.notEqual(cached.rev,recovered.rev)
  await assert.rejects(call('projectMove',{id,projectId:'p'}),/offline/)
  assert.equal((await call('sidebar')).threads[0].projectId,'')
  load=()=>[{id:'p',path:scratch,name:'demo'}]
  await call('projectMove',{id,projectId:'p'})
  await projectFiles((op,file)=>call(op,{id,file}),provider)
  load=()=>{throw Error('mock offline')}
 }
 assert.equal(opens,0)
 await assert.rejects(route({op:'read'}),/offline/)
 await assert.rejects(route({op:'claude'}),/无效/)
 assert.equal(opens,1)
 let release
 load=()=>new Promise(resolve=>release=resolve)
 const display=projects.projectDisplay(list,10)
 const count=calls
 assert((await display()).projectsStale)
 assert((await display()).projectsStale)
 assert.equal(calls,count+1)
 release([{id:'p'}])
 await new Promise(setImmediate)
 assert.deepEqual(await display(),{projects:[{id:'p'}],projectsStale:false})
 const order=[]
 const check=router(name=>order.push(name),()=>({api:req=>order.push(req.op)}))
 await check({op:'projectRemove'})
 await check({op:'codex',codex:{op:'projectRemove'}})
 assert.deepEqual(order,['checkProject','projectRemove','checkProject','projectRemove'])
 await native(scratch)
 console.log('三引擎路由、项目失联与恢复、写入校验、延迟初始化和文件读取通过')
}
async function projectFiles(call,name){
 const root=await call('fileList','')
 assert.equal(root.manage.projectId,'p')
 await call('fileManage',{...root.manage,dir:'',action:'mkdir',name})
 const {manage}=await call('fileList','./'+name)
 const base={...manage,dir:name,name:'doc.txt'}
 const {sha256}=await call('fileManage',{...base,action:'import',base64:'YWJj'})
 assert.equal((await call('filePreview','./'+name+'/doc.txt')).source,'abc')
 // Android may use ctime as birthtime. Import can invalidate the directory key.
 const after=await call('fileList','./'+name)
 Object.assign(base,after.manage)
 const {key}=after.entries[0]
 const verify={...base,action:'verifyImport',key,sha256}
 assert.equal((await call('fileManage',verify)).sha256,sha256)
 await assert.rejects(call('fileManage',{...verify,sha256:'bad'}))
 const source=name+'/doc.txt'
 await call('fileManage',{...base,key,action:'delete',source,confirm:source})
 assert.equal((await call('fileList','./'+name)).entries.length,0)
}
async function native(cwd){
 const state=new DatabaseSync(':memory:'),history=new DatabaseSync(':memory:')
 try{
  state.exec('create table threads(id,cwd,archived,name,title,project_id,model,reasoning_effort,updated_at,created_at)')
  state.prepare("insert into threads(id,cwd,archived) values('a',?,0),('b',?,1)").run(cwd,cwd)
  history.exec(`create table thread_turns(thread_id,turn_id,status,started_at,completed_at,duration_ms,rollout_ordinal,error_json);
   create table thread_items(thread_id,turn_id,item_id,item_type,created_at_ms,updated_at_ordinal,rollout_ordinal,item_json,started_at_ms,completed_at_ms)`)
  const calls=[]
  const id=require('node:crypto').randomUUID()
  const rpc=async op=>{calls.push(op);return {data:[]}}
  require.cache[require.resolve('./rpc.cjs')].exports=rpc
  const route=router(()=>assert.fail(),()=>require('./codex.cjs').createAdapter(state,history,'',rpc))
  assert.equal((await route({op:'filePreview',id:'a',file:'example.txt'})).source,'demo')
  await assert.rejects(route({op:'fileList',id:'b',file:''}),/归档/)
  projects.locks.add('a')
  await assert.rejects(route({op:'fileList',id:'a',file:''}),/移动/)
  projects.locks.delete('a')
  await assert.rejects(route({op:'fileManage',id:'a',file:{action:'mkdir',name:'no'}}))
  state.exec("update threads set project_id='p' where id='a'")
  await projectFiles((op,file)=>route({op,file,id:'a'}),'codex')
  assert.deepEqual(calls,[])
  projects.display=projects.projectDisplay(()=>{throw Error('mock offline')})
  const result=await route({op:'read'})
  assert(result.projectsStale)
  assert.equal(result.threads.length,1)
  assert.deepEqual(calls,['thread/loaded/list'])
  state.prepare("update threads set id=? where id='a'").run(id)
  const chat=await route({op:'read',id})
  assert.equal(chat.threadId,id)
  assert.equal(chat.rev.length,64)
  assert.deepEqual(await route({op:'read',id,rev:chat.rev}),{same:true})
  projects.display=async()=>({projects:[],projectsStale:false})
  const recovered=await route({op:'read',id,rev:chat.rev})
  assert.notEqual(recovered.rev,chat.rev)
  assert.equal(recovered.projectsStale,false)
 }finally{state.close();history.close()}
}
test().finally(()=>{process.env.HOME=oldHome;fs.rmSync(root,{recursive:true,force:true})})
