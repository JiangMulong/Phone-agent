const fs=require('fs'),assert=require('assert/strict'),origin='http://127.0.0.1:8787'
async function api(op,v={}){
 const r=await fetch(origin,{method:'POST',headers:{origin,authorization:fs.readFileSync('.url','utf8').trim().split('#')[1]},body:JSON.stringify({op,...v})})
 const x=await r.json()
 if(x.error)throw Error(x.error)
 return x
}
module.exports=api
if(require.main===module)(async()=>{
 const subfolder='tmp-project-'+Date.now()
 await assert.rejects(api('folders',{dir:'..'}))
 const {projectId}=await api('projectCreate',{name:'项目测试',dir:'chrome-chat',subfolder})
 const ids=[]
 try{
 await api('projectRename',{name:'改名测试',projectId})
 for(let i=0;i<2;i++){
 const {threadId:id}=await api('new',{projectId});ids.push(id)
 const v=await api('read',{id}),t=v.threads.find(t=>t.id===id)
 assert.equal(t.cwd,__dirname+'/'+subfolder)
 assert.equal(t.projectId,projectId)
 assert.equal(v.projects.find(x=>x.id===projectId).name,'改名测试')
 }
 await assert.rejects(api('projectRemove',{projectId,confirmId:projectId}))
 const id=ids[0]
 for(const target of ['',projectId]){
 await api('projectMove',{id,projectId:target})
 const v=await api('read',{id}),t=v.threads.find(x=>x.id===id)
 console.log(t.cwd,t.projectId)
 assert.equal(t.projectId||'',target)
 assert.equal(t.cwd,target?__dirname+'/'+subfolder:process.env.HOME)
 }
 console.log('OK')
 }finally{
 for(const id of ids)await api('delete',{id,confirmId:id})
 await api('projectRemove',{projectId,confirmId:projectId})
 fs.rmdirSync(subfolder)
 }
})()
