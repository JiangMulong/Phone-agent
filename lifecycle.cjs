const fs=require('fs'),rpc=require('./rpc.cjs'),{connected}=require('./status.cjs')
const changing=new Set()
module.exports=async function manage(state,latest,{op,id,confirmId}){
 if(op==='archives'){
 const threads=state.prepare("select id,name,title,updated_at stamp,created_at created from threads where archived=1 order by updated_at desc").all()
 return {threads:require('./titles.cjs').format(threads)}
 }
 if(typeof id!=='string'||!serviceId(id))throw Error('请选择对话')
 if(op==='delete'&&confirmId!==id)throw Error('请确认永久删除')
 if(changing.has(id))throw Error('正在处理该对话')
 changing.add(id)
 try{
 const loaded=(await rpc('thread/loaded/list')).data.includes(id)
 const row=state.prepare('select archived from threads where id=?').get(id)
 if(!row&&!loaded)throw Error('对话已不存在')
 if(op==='unarchive'&&!row?.archived)throw Error('此对话未归档')
 if(op==='archive'&&row?.archived)throw Error('此对话已归档')
 const params={threadId:id}
 if(op!=='unarchive'){
 if(loaded){
 const {thread}=await rpc('thread/read',params)
 if(thread.status.type==='active'||latest.get(id)?.status==='inProgress')throw Error('任务正在执行，请先打断或等待结束')
 }else if(connected(id)!==false)throw Error('对话正被其他进程占用，请先退出对应终端会话')
 if(!row?.archived&&(await rpc('thread/queue/list',params)).data.length)throw Error('还有排队消息，请先处理或撤回')
 }
 await rpc('thread/'+op,params)
 if(op==='delete')fs.rmSync(__dirname+'/.next-'+id,{force:true})
 return {ok:true}
 }finally{changing.delete(id)}
}
function serviceId(id){return /^[0-9a-f-]{36}$/.test(id)}
