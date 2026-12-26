// A native fork boundary is an entire completed turn. Mobile item indexes
// include tool entries; apply OFFSET before filtering by role or turn state.
const permissions=require('./permissions.cjs')
const {isDeepStrictEqual}=require('node:util')
function boundary(history,threadId,index,branch){
 const last=branch?.items?.at(-1)
 if(!Number.isSafeInteger(index)||index<0||last?.[0]!=='agent'||typeof last[1]!=='string')return
 const row=history.prepare(`SELECT i.turn_id,i.rollout_ordinal,i.item_json
  FROM (SELECT thread_id,turn_id,item_id,item_type,item_json,rollout_ordinal FROM thread_items
   WHERE thread_id=? ORDER BY rollout_ordinal LIMIT 1 OFFSET ?) i
  JOIN thread_turns t USING(thread_id,turn_id)
  WHERE i.item_type='agentMessage' AND t.status='completed' AND i.item_id=t.final_agent_item_id
  AND NOT EXISTS (SELECT 1 FROM thread_items later WHERE later.thread_id=i.thread_id
   AND later.turn_id=i.turn_id AND later.rollout_ordinal>i.rollout_ordinal)`).get(threadId,index)
 if(!row)return
 const item=JSON.parse(row.item_json)
 if(item.type==='agentMessage'&&item.phase!=='commentary'&&item.text===last[1])return row
}
function attachments(history,threadId,through){
 return history.prepare(`SELECT DISTINCT json_extract(part.value,'$.fileId') AS fileId
  FROM thread_items i,json_each(i.item_json,'$.content') part
  WHERE i.thread_id=? AND i.rollout_ordinal<=? AND i.item_type IN ('userMessage','')
  AND json_extract(i.item_json,'$.type')='userMessage' AND part.type='object'
  AND json_extract(part.value,'$.type') IN ('image','audio')
  AND json_type(part.value,'$.fileId')='text'`).all(threadId,through).map(row=>row.fileId)
}
async function fork({rpc,history,files,threadId,index,branch,projectId}){
 if(!threadId)return null
 const end=boundary(history,threadId,index,branch)
 if(!end||!(await rpc('thread/loaded/list')).data.includes(threadId))return null
 // As with permissionRead, inspect the already loaded session without
 // supplying any overrides to the source.
 const source=await rpc('thread/resume',{threadId,excludeTurns:true})
 const {thread,model,modelProvider,approvalPolicy,approvalsReviewer,runtimeWorkspaceRoots}=source
 if(thread.id!==threadId||thread.ephemeral||thread.parentThreadId||
    (thread.projectId||'')!==(projectId||''))return null
 const current=permissions.snapshot(source)
 let profile=current.profile,approval=approvalPolicy
 if(current.mode==='dangerFullAccess'){
  // A privileged source alone never enables unrestricted access for a new chat.
  if(profile==='yolo'&&permissions.defaultMode()==='yolo')profile=':danger-full-access'
  else{profile=':workspace';approval='on-request'}
  const allowed=await rpc('permissionProfile/list',{cwd:thread.cwd})
  if(!allowed.data.some(p=>p.id===profile&&p.allowed===true))return null
 }else if(!(profile===':workspace'&&current.mode==='workspaceWrite'||
             profile===':read-only'&&current.mode==='readOnly'))return null
 const ids=attachments(history,threadId,end.rollout_ordinal)
 const result=await rpc('thread/fork',{threadId,lastTurnId:end.turn_id,cwd:thread.cwd,model,modelProvider,
  runtimeWorkspaceRoots,permissions:profile,approvalPolicy:approval,approvalsReviewer,
  excludeTurns:true,deferGoalContinuation:true})
 const target=result.thread
 if(!target?.id||target.id===threadId||target.forkedFromId!==threadId)
  throw Error('无法确认原生分支，请先检查侧栏')
 const actual=permissions.snapshot(result)
 const expected={':workspace':'workspaceWrite',':read-only':'readOnly',':danger-full-access':'dangerFullAccess'}
 if(actual.mode!==expected[profile]||!isDeepStrictEqual(actual.approval,approval)||
    actual.profile!==(profile===':danger-full-access'?'yolo':profile)||
    (current.network===false&&actual.network===true)||target.cwd!==thread.cwd)
  throw Error('已创建分支，但权限或目录与预期不符，请从侧栏检查')
 try{
  if((target.projectId||'')!==(projectId||''))
   await rpc('thread/metadata/update',{threadId:target.id,projectId:projectId||''})
  if(ids.length)files.linkFork(threadId,target.id,ids)
 }catch{throw Error('原生分支已创建，但项目或附件关联失败，请从侧栏检查')}
 return {threadId:target.id}
}
module.exports={fork}
