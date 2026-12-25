const fs=require('fs'),rpc=require('./rpc.cjs')
async function models(){
 const list=[]
 let cursor
 do{
 const r=await rpc('model/list',{cursor})
 for(const m of r.data)if(!m.hidden)list.push({model:m.model,label:m.displayName,default:m.defaultReasoningEffort,levels:m.supportedReasoningEfforts})
 cursor=r.nextCursor
 }while(cursor)
 return list
}
const running=new Map()
async function sync(threadId,choice){
 const file=__dirname+'/.next-'+threadId
 const saved=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null
 if(choice){
 const m=(await models()).find(x=>x.model===choice.model)
 if(!m?.levels.some(x=>x.reasoningEffort===choice.effort))throw Error('模型或推理强度不可用')
 fs.writeFileSync(file,JSON.stringify(choice),{mode:0o600})
 }
 let next=saved()
 if(!(await rpc('thread/loaded/list')).data.includes(threadId))return {next}
 const read=async()=>{const {thread:t}=await rpc('thread/read',{threadId,includeTurns:false});return {model:t.model,effort:t.reasoningEffort,health:t.status}}
 let live=await read()
 if(next){
 if(next.model!==live.model||next.effort!==live.effort){
 await rpc('thread/settings/update',{threadId,...next})
 live=await read()
 }
 if(live.model===next.model&&live.effort===next.effort){fs.unlinkSync(file);next=null}
 }
 return {live,next}
}
function settings(id,choice){
 if(!/^[0-9a-f-]{36}$/.test(id))throw Error('会话 ID 无效')
 const p=(running.get(id)||Promise.resolve()).catch(()=>{}).then(()=>sync(id,choice)).finally(()=>{if(running.get(id)===p)running.delete(id)})
 running.set(id,p);return p
}
module.exports={models,settings}
