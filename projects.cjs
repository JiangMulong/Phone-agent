const fs=require('fs'),path=require('path'),rpc=require('./rpc.cjs'),{connected}=require('./status.cjs')
const home=fs.realpathSync(process.env.HOME)
function folder(value=''){
 if(typeof value!=='string')throw Error('目录无效')
 const dir=fs.realpathSync(path.resolve(home,value))
 if((dir!==home&&!dir.startsWith(home+'/'))||!fs.statSync(dir).isDirectory())throw Error('请选择 Termux 主目录中的文件夹')
 return dir
}
function label(s){
 if(typeof s!=='string'||!s.trim()||s.trim().length>80)throw Error('请输入 1 到 80 个字符的名称')
 return s.trim()
}
async function list(){
 const out=[]
 let cursor
 do{
 const v=await rpc('project/list',{cursor})
 for(const p of v.data)out.push({id:p.id,name:p.name,path:p.roots[0]?.path,roots:p.roots.length})
 cursor=v.nextCursor
 }while(cursor)
 return out
}
// A slow project/list must not hold up local conversations. Only reads
// may use this snapshot. Project mutations and directory lookup call list().
function projectDisplay(load,wait=200){
 let projects=[],projectsStale=true,expires=0,pending
 return async function display(force=false){
  if(!pending&&(force||Date.now()>=expires)){
   pending=Promise.resolve().then(load).then(rows=>{
    projects=rows
    projectsStale=false
   },()=>{projectsStale=true}).finally(()=>{
    expires=Date.now()+5000
    pending=null
   })
   let timeout
   await Promise.race([pending,new Promise(resolve=>{timeout=setTimeout(resolve,wait)})])
   clearTimeout(timeout)
  }
  return {projects,projectsStale:projectsStale||!!pending}
 }
}
let display=projectDisplay(list)
const locks=new Set()
async function manage({op,id,projectId,name,dir,subfolder,confirmId},db,latest){
 if(op==='folders'){
 const here=folder(dir)
 const children=fs.readdirSync(here,{withFileTypes:true}).filter(x=>x.isDirectory()&&!x.name.startsWith('.')).map(x=>x.name).sort()
 return {dir:path.relative(home,here),children}
 }
 const projects=await list()
 if(op==='projectCreate'){
 const title=label(name)
 let root=folder(dir)
 if(subfolder){
 const sub=label(subfolder)
 if(sub.includes('/')||sub.startsWith('.')||sub.includes('\0'))throw Error('请输入单个非隐藏文件夹名')
 root=path.join(root,sub)
 if(fs.existsSync(root))throw Error('目录已存在，请直接选择已有文件夹')
 fs.mkdirSync(root,{mode:0o700})
 }
 if(projects.some(x=>x.path===root))throw Error('该目录已添加到项目列表')
 const {project}=await rpc('project/create',{name:title,roots:[{path:root}],idempotencyKey:crypto.randomUUID()})
 display=projectDisplay(list)
 return {projectId:project.id}
 }
 const p=projects.find(x=>x.id===projectId)
 if(!p&&!(op==='projectMove'&&projectId===''))throw Error('项目不存在')
 if(op==='projectRename'){
 await rpc('project/update',{projectId,name:label(name)})
 display=projectDisplay(list)
 return {ok:true}
 }
 if(op==='projectRemove'){
 if(confirmId!==projectId||db.prepare('select 1 from threads where project_id=? limit 1').get(projectId))throw Error('请先移出该项目的所有对话，包括已归档对话')
 await rpc('project/delete',{projectId})
 display=projectDisplay(list)
 return {ok:true}
 }
 if(p&&p.roots!==1)throw Error('当前仅支持单目录项目')
 const cwd=p?folder(p.path):home
 if(op==='new'){
 const {thread}=await require('./permissions.cjs').start(rpc,{cwd,projectId})
 await rpc('thread/name/set',{threadId:thread.id,name:require('./titles.cjs').draftName()})
 return {threadId:thread.id}
 }
 if(op!=='projectMove'||typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))throw Error('对话无效')
 if(locks.has(id))throw Error('正在移动对话')
 locks.add(id)
 try{
 const row=db.prepare('select cwd,archived from threads where id=?').get(id)
 const loaded=(await rpc('thread/loaded/list')).data.includes(id)
 if(row?.archived||(!row&&!loaded))throw Error('请先恢复对话')
 if(!loaded&&connected(id)!==false)throw Error('请先退出该对话的独立终端')
 const args={threadId:id}
 if((await rpc('thread/queue/list',args)).data.length)throw Error('请先处理排队消息')
 if(!loaded)await rpc('thread/resume',{...args,excludeTurns:true})
 const {thread:t}=await rpc('thread/read',args)
 if(t.status.type!=='idle'||latest.get(id)?.status==='inProgress')throw Error('任务运行中，请结束后再移动')
 if(!row)await rpc('thread/name/set',{...args,name:t.name||require('./titles.cjs').draftName()})
 await rpc('thread/settings/update',{...args,cwd})
 try{await rpc('thread/metadata/update',{...args,projectId})}
 catch(e){await rpc('thread/settings/update',{...args,cwd:t.cwd});throw e}
 return {ok:true}
 }finally{locks.delete(id)}
}
module.exports={manage,list,locks,display:force=>display(force),projectDisplay}
