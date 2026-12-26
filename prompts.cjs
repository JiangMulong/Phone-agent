// One inbox per app-server connection. Never persist prompts, answers or grant decisions.
const {randomUUID}=require('node:crypto')
const types=new Map([
 ['item/tool/requestUserInput','question'],
 ['item/commandExecution/requestApproval','command'],
 ['item/fileChange/requestApproval','files'],
 ['item/permissions/requestApproval','permissions'],
 ['mcpServer/elicitation/request','mcp']
])
function fields(schema){
 if(schema?.type!=='object'||!schema.properties)return null
 const list=[]
 for(const [id,s] of Object.entries(schema.properties)){
 if(!['boolean','string','integer','number'].includes(s.type)||s.format||s.pattern)return null
 const values=s.enum||s.oneOf?.map(o=>o.const)
 if(values&&(!Array.isArray(values)||values.some(x=>typeof x!=='string')))return null
 list.push({id,header:s.title||id,question:s.description||'',required:!!schema.required?.includes(id),
 type:s.type,options:s.type==='boolean'?[{label:'是'},{label:'否'}]:values?.map((label,i)=>({label,description:s.oneOf?.[i]?.title||s.enumNames?.[i]}))})
 }
 return list
}
function describe(type,p,changes){
 const view={type,turnId:p.turnId,reason:p.reason,actions:['accept','decline']}
 if(type==='question'){
 view.questions=p.questions.map(q=>({...q,required:true}))
 view.actions=['answer']
 }else if(type==='mcp'){
 view.server=p.serverName
 view.reason=p.message||p.title||'请前往原客户端完成验证'
 view.questions=p.mode==='form'?fields(p.requestedSchema):null
 if(!view.questions)view.actions=['decline','cancel']
 }else if(type==='command'){
 view.details={kind:p.kind,command:p.command,cwd:p.cwd,environmentId:p.environmentId,network:p.networkApprovalContext,additionalPermissions:p.additionalPermissions,actions:p.commandActions}
 view.actions=(p.availableDecisions??['accept','decline','cancel']).filter(x=>['accept','decline','cancel'].includes(x))
 if(!p.command&&!p.networkApprovalContext&&!p.commandActions?.length)view.actions=view.actions.filter(x=>x!=='accept')
 }else if(type==='files'){
 view.details={grantRoot:p.grantRoot,changes}
 if(!changes?.length)view.actions=['decline','cancel']
 }else if(type==='permissions'){
 view.details={cwd:p.cwd,environmentId:p.environmentId,permissions:p.permissions}
 }
 return view
}
function result(entry,action,answers){
 const {view:v,params:p}=entry
 if(!v.actions.includes(action))throw Error('该请求不支持此操作')
 if(v.type==='permissions'){
 const granted={}
 if(action==='accept')for(const key of ['network','fileSystem'])if(p.permissions[key])granted[key]=p.permissions[key]
 return {permissions:granted,scope:'turn'}
 }
 if(v.type==='mcp'&&action!=='accept')return {action,content:null,_meta:null}
 if(!v.questions)return {decision:action}
 const values=Object.create(null)
 for(const q of v.questions){
 const a=answers&&Object.hasOwn(answers,q.id)?answers[q.id]:''
 if(typeof a!=='string'||a.length>32000)throw Error('回答格式错误或过长')
 if(!a.trim()){
 if(q.required)throw Error('请填写所有必答问题')
 continue
 }
 if(v.type==='question'){values[q.id]={answers:[a]};continue}
 if(q.options&&!q.options.some(o=>o.label===a))throw Error('请选择有效选项')
 const s=p.requestedSchema.properties[q.id]
 if(q.type==='boolean')values[q.id]=a==='是'
 else if(q.type==='string'){
 if(a.length<s.minLength||a.length>s.maxLength)throw Error('文本长度不符合要求')
 values[q.id]=a
 }else{
 const n=Number(a)
 if(!Number.isFinite(n)||(q.type==='integer'&&!Number.isSafeInteger(n))||n<s.minimum||n>s.maximum)throw Error('请检查数值范围')
 values[q.id]=n
 }
 }
 return v.type==='question'?{answers:values}:{action,content:values,_meta:null}
}
function inbox(send){
 const active=new Map(),patches=new Map(),retries=new Map()
 function retrying(threadId,turnId){return !!turnId&&retries.get(threadId)===turnId}
 function receive({method,id,params:p}){
 if(!p?.threadId)return
 // Only model progress clears a retry; a userMessage can arrive while offline.
 if(method==='error'&&p.willRetry&&p.turnId)retries.set(p.threadId,p.turnId)
 else if(method==='thread/closed'||method==='turn/started'||
  (method==='turn/completed'&&retrying(p.threadId,p.turn?.id))||
  (retrying(p.threadId,p.turnId)&&(method==='error'||method==='item/agentMessage/delta'||
   method==='item/reasoning/textDelta'||method==='item/reasoning/summaryTextDelta'||
   (method==='item/started'&&['agentMessage','reasoning','commandExecution','fileChange'].includes(p.item?.type)))))retries.delete(p.threadId)
 const key=JSON.stringify([p.threadId,p.turnId,p.itemId??p.item?.id])
 if(method==='item/fileChange/patchUpdated'||(method==='item/started'&&p.item?.type==='fileChange')){
 const changes=p.changes||p.item?.changes
 patches.set(key,{threadId:p.threadId,turnId:p.turnId,changes})
 for(const e of active.values())if(e.key===key&&e.view.type==='files'){
 e.view=describe('files',e.params,changes);e.token=randomUUID()
 }
 }else if(method==='serverRequest/resolved'){
 if(active.get(p.requestId)?.params.threadId===p.threadId)active.delete(p.requestId)
 }else if(method==='thread/closed'||method==='turn/completed'||method==='turn/started'){
 const expired=x=>x.threadId===p.threadId&&(method==='thread/closed'||(p.turn?.id&&x.turnId&&(method==='turn/completed'?x.turnId===p.turn.id:x.turnId!==p.turn.id)))
 for(const [i,e] of active)if(expired(e.params))active.delete(i)
 for(const [k,e] of patches)if(expired(e))patches.delete(k)
 }else if(id!=null&&types.has(method)){
 const view=describe(types.get(method),p,patches.get(key)?.changes)
 active.set(id,{id,key,params:p,view,token:randomUUID()})
 }
 }
 function list(threadId){
 return [...active.values()].filter(e=>e.params.threadId===threadId).map(e=>({...e.view,token:e.token}))
 }
 async function reply(threadId,token,action,answers){
 const entry=[...active.values()].find(e=>e.params.threadId===threadId&&e.token===token)
 if(!entry)throw Error('请求已处理或失效，请刷新状态')
 const response=result(entry,action,answers)
 active.delete(entry.id)
 await send({id:entry.id,result:response})
 return {ok:true}
 }
 return {receive,list,reply,retrying}
}
module.exports={inbox}
