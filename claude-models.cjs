const {createHash}=require('node:crypto')
const official='https://api.openai.com/v1'
const fallback=['gpt-6.3-astra','gpt-6.2-sol','gpt-6-luna','gpt-5.5','gpt-5.4-mini','gpt-4.1']
function candidates(data){
 if(!Array.isArray(data))return []
 const names=data.map(x=>x?.id).filter(id=>typeof id==='string'&&/^gpt-\d[\w.-]{0,110}$/.test(id)
  &&!/(?:healthcare|audio|transcri|tts|realtime|search|image|preview|chat-latest|\d{4}-\d\d-\d\d)/.test(id))
 return [...new Set(names)].sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))
}
function discovery(request=fetch){
 let cache
 return async function list(source,refresh=false){
  const {url,key,model}=source
  if(url!==official)return {names:[model]}
  if(!key)return {names:[...new Set([...fallback,model])]}
  const tag=createHash('sha256').update(key).digest('hex')
  if(!refresh&&cache?.tag===tag&&cache.expires>Date.now())return cache.pending
  const pending=(async()=>{
   let warning='读取 OpenAI 模型失败，暂时显示备用列表。'
   try{
    const res=await request(official+'/models',{headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(5000)})
    if(res.ok){
     const names=candidates((await res.json()).data)
     if(names.length)return {names}
    }else if([401,403].includes(res.status))warning='读取模型时认证失败，请检查 OpenAI 密钥和权限。'
   }catch{}
   return {warning,names:fallback}
  })()
  cache={tag,pending,expires:Date.now()+300000}
  const result=await pending
  if(result.warning&&cache?.pending===pending)cache.expires=Date.now()+15000
  return result
 }
}
module.exports={discovery,official}
