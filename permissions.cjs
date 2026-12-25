// Only built-in profiles explicitly allowed for this working directory.
const profiles=new Map([[':read-only','readOnly'],[':workspace','workspaceWrite'],[':danger-full-access','dangerFullAccess']])
const busy=new Set()
const fs=require('node:fs')
const defaultFile=__dirname+'/.chat-default'
const full=':danger-full-access'
function defaultMode(){
 try{return fs.readFileSync(defaultFile,'utf8').trim()==='yolo'?'yolo':'native'}
 catch(e){if(e.code==='ENOENT')return 'native';throw e}
}
function setDefault(profile,confirmId){
 if(!['native','yolo'].includes(profile)||confirmId!==profile)throw Error('请确认新对话默认模式')
 fs.writeFileSync(defaultFile+'.tmp',profile+'\n',{mode:0o600})
 fs.renameSync(defaultFile+'.tmp',defaultFile)
 return {defaultMode:defaultMode()}
}
async function allowedProfiles(rpc,cwd){
 const allowed=(await rpc('permissionProfile/list',{cwd})).data.filter(p=>p.allowed===true&&profiles.has(p.id)).map(p=>p.id)
 if(allowed.includes(full))allowed.push('yolo')
 return allowed
}
async function start(rpc,params,mode=defaultMode()){
 if(mode!=='yolo')return rpc('thread/start',params)
 const allowed=await allowedProfiles(rpc,params.cwd)
 if(!allowed.includes('yolo'))throw Error('该目录不允许 YOLO，请在侧边栏关闭新对话默认 YOLO')
 const v=await rpc('thread/start',{...params,permissions:full,approvalPolicy:'never'})
 if(snapshot(v).profile!=='yolo')throw Error('后台未启用 YOLO，请检查权限策略')
 return v
}
function snapshot(v){
 const policy=v.sandbox||v.sandboxPolicy
 const yolo=policy?.type==='dangerFullAccess'&&v.approvalPolicy==='never'
 return {profile:yolo?'yolo':v.activePermissionProfile?.id||null,mode:policy?.type,network:policy?.type==='dangerFullAccess'?true:policy?.networkAccess,
 roots:policy?.writableRoots||[],approval:v.approvalPolicy,reviewer:v.approvalsReviewer}
}
async function manage(rpc,{id,op,profile,confirmId},persisted){
 if(!id||!(await rpc('thread/loaded/list')).data.includes(id))throw Error('请先连接共享对话')
 const {thread:t}=await rpc('thread/read',{threadId:id,includeTurns:false})
 const allowed=await allowedProfiles(rpc,t.cwd)
 const read=async()=>snapshot(await rpc('thread/resume',{threadId:id,excludeTurns:true}))
 if(op==='permissionRead'){
 const current=persisted?await read():rpc.initial?.get(id)
 if(!current)throw Error('暂时无法读取空对话的权限，请先发送第一条消息')
 return {...current,allowed,cwd:t.cwd}
 }
 if(!allowed.includes(profile)||confirmId!==id)throw Error('请选择可用权限并确认目标对话')
 if(busy.has(id))throw Error('权限正在更新')
 busy.add(id)
 try{
 if(!persisted&&!t.name)await rpc('thread/name/set',{threadId:id,name:require('./titles.cjs').draftName()})
 const previous=await read()
 const change={threadId:id,permissions:profile==='yolo'?full:profile}
 if(profile==='yolo')change.approvalPolicy='never'
 else if(previous.profile==='yolo')change.approvalPolicy='on-request'
 await rpc('thread/settings/update',change)
 const updated=await read()
 if(updated.profile!==profile||updated.mode!==profiles.get(change.permissions)||(change.approvalPolicy&&updated.approval!==change.approvalPolicy))throw Error('尚未确认权限生效，请重新打开查看')
 return {...updated,allowed,cwd:t.cwd}
 }finally{busy.delete(id)}
}
module.exports={manage,snapshot,start,defaultMode,setDefault}
