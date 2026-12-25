const origin='http://127.0.0.1:8787'
async function api(op,id){
 const res=await fetch(origin,{method:'POST',headers:{origin,authorization:require('fs').readFileSync(__dirname+'/.url','utf8').trim().split('#')[1]},body:JSON.stringify({op,id})})
 const v=await res.json()
 if(v.error)throw Error(v.error)
 const t=v.threads?.find(t=>t.id===v.threadId)
 console.log(op,v.threadId,t?.shared,t?.online)
 return v.threadId
}
module.exports=api
if(require.main===module)api('read')
