const branches=require('./branches.cjs')

// Only these adapters can be selected by a client. Host controls stay private.
function router(host,open=()=>require('./codex.cjs').open(),media=branches){
 let native,manager
 const codex=()=>native??=open()
 const cli=provider=>({api:request=>host(provider,request)})
 const adapters={
  codex:{
   api:request=>codex().api(request),
   moving:id=>require('./projects.cjs').locks.has(id),
   branch:(request,source)=>codex().branch(request,source)
  },
  claude:cli('claude'),
  antigravity:cli('antigravity')
 }
 async function makeBranch(target,{projectId='',source,branch}){
  const expected=media.normalize(branch)
  if(!source||typeof source.provider!=='string'||!Object.hasOwn(adapters,source.provider)||!Number.isInteger(source.index)||source.index<0||
     typeof source.id!=='string'||!source.id)throw Error('请重新选择分支起点')
  const origin=adapters[source.provider]
  const original=await origin.api({op:'read',id:source.id,lazyMedia:true})
  const row=original.threads.find(t=>t.id===source.id)
  if(!row||original.threadId!==source.id||(row.projectId||'')!==projectId||origin.moving?.(source.id))throw Error('原对话已变化，请刷新')
  const snapshot=media.normalize(require('./branch-snapshot.js')(original.items,source.index,row.title).branch)
  if(!require('node:util').isDeepStrictEqual(snapshot.items,expected.items))throw Error('分支起点或历史已变化，请刷新后重新选择')
  const inline=original.items.slice(0,source.index+1).some(([role,body])=>role==='user'&&body.some(x=>typeof x!=='string'&&!x.hosted))
  const staged=await media.stage(snapshot,ref=>origin.api({op:'media',id:source.id,ref}))
  try{
   const request={op:'branch',projectId,branch:snapshot,branchStage:staged.token}
   if(target.branch)return await target.branch(request,origin===target&&!inline?source:null)
   return await target.api(request)
  }finally{staged.cleanup()}
 }
 // Decode legacy wire formats only here. A bad target must never fall back
 // to another engine. Project deletion must always check both CLI stores.
 return async function dispatch(body){
  if(typeof body?.op!=='string')throw Error('引擎请求无效')
  if(body.op==='attachments'){
   manager??=require('./attachments.cjs').create(codex)
   return manager(body)
  }
  const nested=Object.hasOwn(adapters,body.op)
  const adapter=nested?adapters[body.op]:adapters.codex
  const request=nested?body[body.op]:body
  if(typeof request?.op!=='string')throw Error('引擎请求无效')
  if(request.op==='projectRemove'&&adapter===adapters.codex)await host('checkProject',request.projectId)
  const result=await (request.op==='branch'?makeBranch(adapter,request):adapter.api(request))
  // Catalog updates are optional and never turn a successful send into an error.
  const changes=['delete','branch','cancel','queueClear','sendFiles','steerFiles'].includes(request.op)||
   (['send','steer'].includes(request.op)&&(request.images?.length||request.audio))
  if(changes&&(manager||require('node:fs').existsSync(process.env.HOME+'/.local/share/phone-agent/attachments/index.sqlite'))){
   try{
    manager??=require('./attachments.cjs').create(codex)
    const engine=nested?body.op:'codex'
    if(request.op==='delete')await manager.forget(engine,request.id)
    else void manager.update(engine,result?.continuedThreadId||result?.threadId||request.id).catch(()=>{})
   }catch{}
  }
  return result
 }
}
module.exports=router
