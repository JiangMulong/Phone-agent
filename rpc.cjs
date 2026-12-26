const WS=require('ws')
const stream=require('./codex-stream.cjs')
const run=require('util').promisify(require('child_process').execFile)
const initial=new Map(),{snapshot}=require('./permissions.cjs')
let connection,seq=0
function connect(){
 return new Promise((resolve,reject)=>{
 const socket=new WS('ws+unix://'+__dirname+'/mobile.sock:/',{handshakeTimeout:3000})
 const pending=new Map(),joined=new Map()
 const inbox=require('./prompts.cjs').inbox(message=>new Promise((ok,fail)=>{
 if(socket.readyState!==WS.OPEN)return fail(Error('共享服务已断开，请刷新'))
 socket.send(JSON.stringify(message),err=>err?fail(err):ok())
 }))
 call.inbox=inbox
 call.watch=async threadId=>{
 if(!joined.has(threadId)){
 const join=call('thread/resume',{threadId,excludeTurns:true}).then(()=>true).catch(()=>{joined.delete(threadId);return false})
 joined.set(threadId,join)
 }
 return joined.get(threadId)
 }
 function call(method,params={}){
 return new Promise((ok,fail)=>{
 if(socket.readyState!==WS.OPEN)return fail(Error('共享服务已断开'))
 const id=++seq
 const timer=setTimeout(()=>{pending.delete(id);fail(Error('共享服务响应超时，请检查对话状态'))},30000)
 pending.set(id,m=>{clearTimeout(timer);pending.delete(id);if(m.error)return fail(Object.assign(Error(m.error.message),{rpcCode:m.error.code}))
 if(method==='thread/start'&&m.result?.thread)initial.set(m.result.thread.id,snapshot(m.result))
 ok(m.result)})
 socket.send(JSON.stringify({method,params,id}))
 })
 }
 socket.on('message',buf=>{
 const m=JSON.parse(buf)
 if(!m.method){
 if(m.result?.thread?.id&&m.result?.model)joined.set(m.result.thread.id,true)
 pending.get(m.id)?.(m)
 }else{
 if(m.method==='thread/closed'){joined.delete(m.params.threadId);initial.delete(m.params.threadId)}
 if(m.method==='thread/settings/updated'&&initial.has(m.params.threadId))initial.set(m.params.threadId,snapshot(m.params.threadSettings))
 inbox.receive(m)
 stream.receive(m)
 }
 })
 socket.on('error',reject)
 socket.on('close',()=>{
 if(connection===session){connection=null;initial.clear();stream.reset()}
 reject(Error('共享服务已断开'))
 for(const finish of pending.values())finish({error:{message:'共享服务已断开'}})
 })
 socket.on('open',async()=>{
 try{
 await call('initialize',{clientInfo:{name:'termux_mobile',version:'2.0'},capabilities:{experimentalApi:true,requiredHumanApproval:true}})
 socket.send(JSON.stringify({method:'initialized'}))
 resolve(call)
 }catch(e){socket.close();reject(e)}
 })
 const session=connection
 })
}
// During listener transfer, never start a replacement app-server on probe failure.
async function prepareHandoff(){
 if(!connection)connection=Promise.resolve().then(connect)
 const call=await connection
 await call('thread/loaded/list')
}
async function rpc(method,params){
 if(!connection){
 const p=connection=run('sh',[__dirname+'/daemon.sh'],{timeout:20000}).then(connect)
 p.catch(()=>{if(connection===p)connection=null})
 }
 return (await connection)(method,params)
}
rpc.prompts=async threadId=>{
 const call=await connection
 if(!call)return []
 await call.watch(threadId)
 return call.inbox.list(threadId)
}
rpc.reply=async(...args)=>{
 const call=await connection
 if(!call)throw Error('原连接已断开，请刷新')
 return call.inbox.reply(...args)
}
rpc.compacting=async(threadId,turnId)=>(await connection)?.inbox.compacting(threadId,turnId)??null
rpc.notice=async(threadId,turnId)=>(await connection)?.inbox.notice(threadId,turnId)??null
rpc.retryInfo=async(threadId,turnId)=>(await connection)?.inbox.retryInfo(threadId,turnId)??null
rpc.retrying=async(threadId,turnId)=>(await connection)?.inbox.retrying(threadId,turnId)??false
rpc.prepareHandoff=prepareHandoff
rpc.initial=initial
rpc.open=async threadId=>{
 const {thread}=threadId?await rpc('thread/resume',{threadId,excludeTurns:true}):await require('./permissions.cjs').start(rpc,{cwd:process.env.HOME})
 return {threadId:thread.id}
}
module.exports=rpc
