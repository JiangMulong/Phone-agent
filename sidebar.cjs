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
 if(turn?.status==='inProgress')return health?'idle':'running'
 return ({completed:'done',interrupted:'stopped',failed:'failed'})[turn?.status]||'idle'
}
async function sidebar(threads,latest){
 const states={}
 await Promise.all(threads.map(async t=>{
 try{
 const health=t.shared?(await rpc('thread/read',{threadId:t.id,includeTurns:false})).thread.status:null
 const online=t.shared||connected(t.id)
 const state=classify(health,latest.get(t.id),online)
 states[t.id]={state}
 if(online&&state!=='offline'&&state!=='error'){
 const q=await rpc('thread/queue/list',{threadId:t.id})
 states[t.id].queued=q.data.length
 }
 }catch{states[t.id]??={state:'unknown'}}
 }))
 return {states,threads:threads.map(({id,title,stamp,cwd,projectId})=>({id,title,stamp,cwd,projectId}))}
}
module.exports={sidebar,classify}
