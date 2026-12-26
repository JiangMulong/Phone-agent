// Fold only native events from this conversation, never infer agents from message text.
function codexAgents(items,readChild){
 const children=new Set()
 const rows=new Map()
 function get(id){
  if(!rows.has(id))rows.set(id,{id,name:'子 Agent '+(rows.size+1),status:'unknown'})
  return rows.get(id)
 }
 for(const i of items){
  if(i.type==='subAgentActivity'&&i.agentThreadId){
   children.add(i.agentThreadId)
   const a=get(i.agentThreadId)
   if(i.agentPath)a.name=i.agentPath
   if(i.model)a.model=i.model
   if(i.kind!=='interacted')a.status=i.kind==='started'?'running':i.kind
  }
  if(i.type!=='collabAgentToolCall')continue
  for(const id of new Set([...(i.receiverThreadIds||[]),...Object.keys(i.agentsStates||{})])){
   if(!id||id===i.senderThreadId)continue
   const a=get(id),state=i.agentsStates?.[id]
   if(i.tool==='spawnAgent'){
    a.task=i.prompt
    if(i.model)a.model=i.model
    a.status=i.status==='failed'?'errored':i.status==='interrupted'?'interrupted':'pendingInit'
   }
   if(i.status==='completed'){
    if(i.tool==='closeAgent')a.status='shutdown'
    if(i.tool==='interruptAgent')a.status='interrupted'
    if(['followupTask','resumeAgent'].includes(i.tool))a.status='running'
   }
   if(state?.status)a.status=state.status
   if(state?.message)a.result=state.message.slice(-12000)
  }
 }
 // Only activity events identify children. Collaboration recipients can be peers.
 if(readChild)for(const id of children){
  const child=readChild(id)
  if(!child)continue
  const a=rows.get(id)
  if(!['shutdown','notFound'].includes(a.status)){
   a.status=({inProgress:'running',completed:'completed',interrupted:'interrupted',failed:'errored'})[child.status]||a.status
  }
  if(child.text){
   const field=child.phase==='final_answer'||child.status==='completed'?'result':'progress'
   a[field]=child.text.slice(-12000)
  }
 }
 return [...rows.values()]
}
function codexStep(i){
 const names={spawnAgent:'派发子任务',sendInput:'追加指令',sendMessage:'发送消息',followupTask:'追加任务',resumeAgent:'恢复子 Agent',wait:'等待子 Agent',listAgents:'查看子 Agent',closeAgent:'关闭子 Agent',interruptAgent:'打断子 Agent'}
 if(i.type==='subAgentActivity')return ['step','子 Agent · '+({started:'启动',interacted:'交互',completed:'完成',interrupted:'打断'}[i.kind]||i.kind),i.agentPath]
 return ['step',names[i.tool]||'子 Agent',i.prompt||Object.values(i.agentsStates||{}).map(s=>s?.message).filter(Boolean).join('\n'),i.status]
}
function resultText(content){
 return (Array.isArray(content)?content.map(x=>x?.text).filter(Boolean).join('\n'):typeof content==='string'?content:'').slice(-12000)
}
function claudeEvent(job,e){
 const parent=e.parent_tool_use_id
 if(parent){
  const agent=job.steps.get(parent)?.[6]
  if(agent&&e.type==='assistant'){
   for(const block of e.message?.content||[]){
    if(block.type==='text')agent.progress=block.text.slice(-3000)
    if(block.type==='tool_use')agent.progress='使用工具 · '+block.name
   }
  }
  return true
 }
 if(e.type==='system'&&e.tool_use_id){
  const agent=job.steps.get(e.tool_use_id)?.[6]
  if(agent){
   if(e.task_id)agent.taskId=e.task_id
   if(e.description)agent.progress=e.description
   if(e.subtype==='task_notification'){
    agent.status=e.status==='stopped'?'interrupted':e.status
    if(e.summary)agent.result=e.summary
   }
  }
 }
 return false
}
function attach(step,block){
 if(!['Agent','Task'].includes(block.name))return
 const input=block.input||{}
 step[6]={id:block.id,name:input.description||input.subagent_type||'子 Agent',model:input.model,task:input.prompt,background:!!input.run_in_background}
}
function claudeAgents(items){
 const rows=[]
 for(const [i,item] of items.entries()){
  if(item[0]!=='step'||!['Agent','Task'].includes(item[1]))continue
  const [,,,status,,,meta]=item
  const a=meta||{id:'legacy-'+i,name:'子 Agent '+(rows.length+1),task:item[2]}
  rows.push({...a,status:a.status||({inProgress:'running',completed:a.background?'unknown':'completed',failed:'errored',interrupted:'interrupted'}[status]||'unknown')})
 }
 return rows
}
module.exports={codexAgents,codexStep,claudeEvent,attach,claudeAgents,resultText}
