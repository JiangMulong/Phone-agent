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
// Only fixed v2/CodexErrorInfo variants can leave the bridge. Never forward
// arbitrary keys, error messages or additionalDetails from the provider.
const httpCodes=new Set(['httpConnectionFailed','responseStreamConnectionFailed','responseStreamDisconnected','responseTooManyFailedAttempts'])
const errorCodes=new Set([...httpCodes,'contextWindowExceeded','sessionBudgetExceeded','usageLimitExceeded',
 'apiKeySpendLimitExceeded','projectSpendLimitExceeded','organizationSpendLimitExceeded','gatewaySpendLimitExceeded',
 'rateLimitExceeded','flexUnavailable','serverOverloaded','modelNotFound','policyCapacityUnavailable',
 'inferenceHookDenied','cyberPolicy','bioPolicy','misalignmentPolicyViolation','tooManyDenials',
 'internalServerError','unauthorized','badRequest','threadRollbackFailed','sandboxError','activeTurnNotSteerable','other'])
function failureKind(error,key,status){
 const text=typeof error==='string'?error:String(error?.message||'')
 if(key==='contextWindowExceeded')return 'context'
 if(/^(sessionBudgetExceeded|usageLimitExceeded|\w+SpendLimitExceeded)$/.test(key))return 'quota'
 if(key==='unauthorized'||status===401||status===403)return 'auth'
 if(key==='rateLimitExceeded'||status===429)return 'limit'
 if(key==='modelNotFound')return 'model'
 if(status===408||status===504||/timed out|timeout|ETIMEDOUT/i.test(text))return 'timeout'
 if(key==='serverOverloaded'||key==='internalServerError'||status>=500)return 'server'
 if(key==='badRequest'||status===400)return 'request'
 if(/ENOTFOUND|EAI_AGAIN|dns (?:error|lookup)|failed to lookup address/i.test(text))return 'dns'
 if(/network is unreachable|network is down|ENETUNREACH|ENETDOWN|ERR_INTERNET_DISCONNECTED/i.test(text))return 'network'
 if(key==='responseStreamDisconnected'||/stream disconnected|stream ended before/i.test(text))return 'stream'
 if(['httpConnectionFailed','responseStreamConnectionFailed'].includes(key)||/connection (?:reset|refused|closed)|ECONN|error sending request|failed to connect/i.test(text))return 'connection'
 if(/^Reconnecting\b/i.test(text))return 'reconnect'
 if(key==='responseTooManyFailedAttempts'||/exceeded retry limit/i.test(text))return 'exhausted'
}
function modelIssue(error,at){
 const info=error?.codexErrorInfo??error?.codex_error_info
 const key=typeof info==='string'?info:Object.keys(info||{})[0]
 const code=errorCodes.has(key)?key:undefined
 const details=httpCodes.has(code)?info[code]:null
 const status=details?.httpStatusCode??details?.http_status_code
 const httpStatus=Number.isInteger(status)&&status>=100&&status<=599?status:undefined
 const kind=failureKind(error,code,httpStatus)
 if(kind||code)return {kind,code,httpStatus,at}
}
// A terminal notification and the stored turn may contain different levels
// of detail. Never promote a retry to the final cause.
function finalIssue(issue,prev){
 const observed=prev?.final&&prev.issue
 if(!issue||!observed||issue.kind!==observed.kind||
    (issue.code&&observed.code&&issue.code!==observed.code)||
    (issue.httpStatus&&observed.httpStatus&&issue.httpStatus!==observed.httpStatus))return issue
 return {...issue,code:issue.code??observed.code,httpStatus:issue.httpStatus??observed.httpStatus,at:observed.at}
}
function savedIssue(json,prev){
 try{return finalIssue(modelIssue(JSON.parse(json)),prev)}catch{return undefined}
}
function savedFailure(json){return savedIssue(json)?.kind}
function inbox(send){
 const active=new Map(),patches=new Map(),retries=new Map(),compactions=new Map()
 const notices=new Map()
 function notice(threadId,turnId){
  const entry=notices.get(threadId)
  return turnId&&entry?.turnId===turnId?entry:null
 }
 function retryInfo(threadId,turnId){
  const retry=retries.get(threadId)
  return turnId&&retry?.turnId===turnId?retry:null
 }
 function retrying(threadId,turnId){return !!retryInfo(threadId,turnId)}
 function compacting(threadId,turnId){
 const current=compactions.get(threadId)
 return current&&current.turnId===turnId?current.startedAtMs:null
 }
 function receive({method,id,params:p}){
 if(!p?.threadId)return
 // History records contextCompaction only after completion.
 const compact=compactions.get(p.threadId)
 const start=method==='item/started'&&p.item?.type==='contextCompaction'
 const end=method==='item/completed'&&p.item?.type==='contextCompaction'
 if(start&&p.turnId){
  compactions.set(p.threadId,{turnId:p.turnId,itemId:p.item.id,startedAtMs:p.startedAtMs??Date.now()})
 }else if(compact){
  const changed=method==='thread/closed'||(method==='turn/started'&&p.turn?.id!==compact.turnId)
  const finished=method==='turn/completed'&&p.turn?.id===compact.turnId
  const done=p.turnId===compact.turnId&&(method==='thread/compacted'||(method==='error'&&!p.willRetry)||
   (end&&p.item.id===compact.itemId))
  if(changed||finished||done)compactions.delete(p.threadId)
 }
 // Preserve the latest observation for a terminal poll, even if it missed the retry.
 const turnId=p.turn?.id||p.turnId
 const prev=notice(p.threadId,turnId)
 if(method==='thread/closed'||method==='turn/started'){
  retries.delete(p.threadId)
  notices.delete(p.threadId)
 }else if(method==='error'&&turnId){
  const issue=modelIssue(p.error,Date.now()),kind=issue?.kind
  const count=(retryInfo(p.threadId,turnId)?.count||0)+(p.willRetry?1:0)
  if(p.willRetry){
   retries.set(p.threadId,{turnId,count,stream:kind==='stream'||kind==='connection'})
  }else retries.delete(p.threadId)
  const attempt=p.willRetry&&/^Reconnecting\W+(\d{1,3})\s*\/\s*(\d{1,3})\b/i.exec(p.error?.message||'')
  notices.set(p.threadId,{turnId,count,issue,kind:kind||(p.willRetry&&!prev?.resumedAt?prev?.kind:undefined),final:!p.willRetry,
   ...(attempt&&+attempt[1]<=+attempt[2]&&+attempt[1]>0?{attempt:+attempt[1],limit:+attempt[2]}:{})})
 }else if(method==='turn/completed'&&turnId){
  if(retrying(p.threadId,turnId))retries.delete(p.threadId)
  const issue=finalIssue(modelIssue(p.turn.error,Date.now()),prev)
  if(issue)notices.set(p.threadId,{turnId,kind:issue.kind,issue,count:prev?.resumedAt?0:prev?.count||0,final:true})
  else if(prev&&p.turn.status==='completed'&&!prev.resumedAt)
   notices.set(p.threadId,{turnId,resumedAt:Date.now(),count:prev.count,kind:prev.kind,issue:prev.issue})
 }else if(retrying(p.threadId,p.turnId)&&(end||method==='thread/compacted'||method==='item/agentMessage/delta'||
   method==='item/reasoning/textDelta'||method==='item/reasoning/summaryTextDelta'||
   (method==='item/started'&&['agentMessage','reasoning','commandExecution','fileChange','contextCompaction'].includes(p.item?.type)))){
  retries.delete(p.threadId)
  notices.set(p.threadId,{turnId,resumedAt:Date.now(),count:prev.count,kind:prev.kind,issue:prev.issue})
 }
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
 return {receive,list,reply,retrying,retryInfo,notice,compacting}
}
module.exports={inbox,savedFailure,savedIssue}
