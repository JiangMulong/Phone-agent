const rpc=require('./rpc.cjs')
const {connected}=require('./status.cjs')
function classify(health,turn,online){
 if(health?.type==='systemError')return 'error'
 if(health?.type==='notLoaded'||online===false)return 'offline'
 if(online==null)return 'unknown'
 if(health?.type==='active'){
 if(health.activeFlags?.includes('waitingOnApproval'))return 'approval'
 if(health.activeFlags?.includes('waitingOnUserInput'))return 'input'
 return 'running'
 }
 if(turn?.status==='inProgress')return health?.type==='idle'?'stopped':health?'idle':'running'
 return ({completed:'done',interrupted:'stopped',failed:'failed'})[turn?.status]||'idle'
}
async function sidebar(threads,latest){
 const states={}
 await Promise.all(threads.map(async t=>{
 try{
 const health=t.shared?(await rpc('thread/read',{threadId:t.id,includeTurns:false})).thread.status:null
 const online=t.shared||connected(t.id)
 const turn=latest.get(t.id)
 let state=classify(health,turn,online)
 if(state==='running'&&t.shared&&await rpc.compacting(t.id,turn?.turn_id))state='compacting'
 if(state==='running'&&t.shared&&await rpc.retrying(t.id,turn?.turn_id)){
  const kind=(await rpc.notice(t.id,turn.turn_id))?.kind
  state=['network','dns','connection','stream','timeout','reconnect'].includes(kind)?'reconnecting':'retrying'
 }
 states[t.id]={state}
 if(online&&state!=='offline'&&state!=='error'){
 const q=await rpc('thread/queue/list',{threadId:t.id})
 states[t.id].queued=q.data.length
 }
 }catch{states[t.id]??={state:'unknown'}}
 }))
 return {states,threads:threads.map(({id,title,stamp,created,cwd,projectId})=>({id,title,stamp,created:created||stamp,cwd,projectId}))}
}
module.exports={sidebar,classify}
