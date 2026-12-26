const assert=require('node:assert/strict'),fs=require('node:fs')
const {launch,create}=require('./antigravity.cjs')
async function test(){
 const root=fs.mkdtempSync(process.env.HOME+'/test-agy-compact-'),command=root+'/mock-agy'
 try{
  fs.writeFileSync(command,`#!${process.execPath}
process.stdin.resume()
const emit=m=>console.log(JSON.stringify(m))
emit({event:'init',conversation_id:'demo'})
const step=(state,step_index=0,step_type='checkpoint')=>emit({
 event:'step_update',step_update:{state,step_index,step_type,text_delta:'Compacting conversation'}
})
step('ACTIVE',0,'agent_response')
step('ACTIVE',0,'system_message')
step('WAITING')
step('ACTIVE')
step('ACTIVE')
const finish=()=>{
step('DONE')
step('DONE')
step('ACTIVE')
step('ACTIVE',1)
step('ERROR',1)
step('DONE',2)
emit({event:'result',result:{status:'SUCCESS'}})
}
if(process.argv.includes('hold')){
 const timer=setInterval(()=>{
  if(require('node:fs').existsSync('../release')){clearInterval(timer);finish()}
 },20)
 setTimeout(()=>process.exit(1),8000).unref()
}else finish()
`,{mode:0o700})
  const events=[]
  const child=launch({command,cwd:root,text:'sample',config:{model:'default'},effort:'default',onEvent:e=>events.push(e)})
  assert.equal(await child.done,0)
  assert.deepEqual(events.filter(e=>e.type==='compaction'),
   ['inProgress','completed','inProgress','failed','completed'].map(status=>({type:'compaction',status})))
  assert.equal(events.at(-1).is_error,false)
  const open=()=>create({root,scratch:root+'/work',command,projects:async()=>[]})
  const api=open(),{threadId:id}=await api({op:'new'})
  await api({op:'settings',id,model:'hold',effort:'default'})
  await api({op:'send',id,text:'test'})
  let active=false
  for(let i=0;i<100;i++){
   const v=await api({op:'read',id})
   if(v.turn.status!=='inProgress')break
   if(!active&&v.turn.compactingSince){
    active=true
    assert.equal((await api({op:'sidebar'})).states[id].state,'compacting')
    fs.writeFileSync(root+'/release','')
   }
   await new Promise(r=>setTimeout(r,50))
  }
  assert(active)
  assert.equal((await api({op:'sidebar'})).states[id].state,'done')
  const v=await open()({op:'read',id})
  assert(!v.turn.compactingSince)
  const marks=v.items.filter(x=>x[0]==='compact')
  assert.equal(marks.length,2)
  assert(Number.isFinite(marks[0][2]))
  assert.equal(marks[1][2],null)
  console.log('Antigravity 文字压缩事件、去重、失败和仅完成通知通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
test().catch(e=>{console.error(e);process.exitCode=1})
