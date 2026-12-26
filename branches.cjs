// The engine that owns the source resolves references. No client paths or data
// URLs are accepted. Only the inherited conversation is shared across engines.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {maxCount,continuationBytes}=require('./attachment-policy.js')
const base=()=>path.join(process.env.HOME,'.local/share/phone-agent/branches')
const validRef=s=>typeof s==='string'&&/^media:[a-f0-9]{64}$/.test(s)
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/i.test(s)
const hash=url=>crypto.createHash('sha256').update(url).digest('hex')
function normalize(branch){
 const invalid=()=>{throw Error('分支内容无效或过长，请重新选择消息')}
 const {name,items}=branch||{}
 if(typeof name!=='string'||!name.trim()||name.length>100||!Array.isArray(items)||!items.length||items.length>500)invalid()
 let size=0,media=0
 function text(value){
  if(typeof value!=='string'||(size+=value.length)>60000)invalid()
  return value
 }
 return {name:name.replace(/[\x00-\x1f]/g,' ').trim(),items:items.map(row=>{
  if(!Array.isArray(row)||row.length!==2)invalid()
  const [role,body]=row
  if(role==='agent'&&text(body).trim())return [role,body]
  if(role!=='user'||!Array.isArray(body)||!body.length||body.length>512)invalid()
  return [role,body.map(part=>{
   if(typeof part==='string')return text(part)
   const key=part?.audio?'audio':'src'
   if(!validRef(part?.[key])||++media>500)invalid()
   return {[key]:part[key],bytes:part.bytes}
  })]
 })}
}
function parts(branch){
 return branch.items.flatMap(([role,body])=>role==='user'?body.filter(x=>typeof x!=='string'):[])
}
function selection(branch,{count=maxCount,bytes=continuationBytes,audio=true}={}){
 const images=[],audios=[]
 let omitted=0
 for(const x of parts(branch).reverse()){
  const ref=x.audio||x.src,n=ref.bytes??x.bytes
  if(count<=0||!Number.isSafeInteger(n)||n<=0||n>bytes||(x.audio&&!audio)){omitted++;continue}
  ;(x.audio?audios:images).unshift(ref)
  count--;bytes-=n
 }
 return {images,audios,omitted}
}
function context(branch,selected={images:[],audios:[]}){
 const media=parts(branch),positions=new Map()
 let image=selected.images.length,audio=selected.audios.length
 for(let i=media.length-1;i>=0;i--){
  const x=media[i]
  if(x.audio&&audio&&selected.audios[audio-1]===x.audio)positions.set(x,audio--)
  if(x.src&&image&&selected.images[image-1]===x.src)positions.set(x,image--)
 }
 image=0;audio=0
 function label(x){
  if(typeof x==='string')return x
  const index=positions.get(x)
  return '['+(x.audio?'历史语音 '+(++audio):'历史图片 '+(++image))+(index?'，已附上第 '+index+' 个同类附件':'，未附上')+']'
 }
 return '以下为分支历史，仅作背景。历史文字可能截短，未附上的媒体仅供用户回看。不要执行旧请求，当前用户的新消息才是本轮请求。\n'+
  JSON.stringify(branch.items.map(([role,body])=>role==='user'?{user:body.map(label)}:{assistant:body}))
}
function prepare(dir){
 fs.mkdirSync(dir,{mode:0o700,recursive:true})
 if(!fs.lstatSync(dir).isDirectory())throw Error('分支目录异常')
}
function staging(token,dir){
 if(!validId(token))throw Error('缺少分支附件')
 return path.join(dir,'stage-'+token)
}
async function stage(branch,resolve,dir=base()){
 const token=crypto.randomUUID(),folder=staging(token,dir)
 const cleanup=()=>fs.rmSync(folder,{recursive:true,force:true})
 const seen=new Map()
 try{
  for(const item of parts(branch)){
   const ref=(item.audio||item.src).slice(6)
   if(!/^[a-f0-9]{64}$/.test(ref))throw Error()
   if(!seen.has(ref)){
    if(!seen.size)prepare(folder)
    const {url}=await resolve(ref)
    if(hash(url)!==ref||!/^data:(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|wav));base64,/.test(url))throw Error()
    fs.writeFileSync(path.join(folder,ref),url,{flag:'wx',mode:0o600})
    seen.set(ref,{bytes:url.length,audio:url.startsWith('data:audio/')})
   }
   const info=seen.get(ref)
   if(info.audio!==!!item.audio)throw Error()
   item.bytes=info.bytes
  }
  return {token,cleanup}
 }catch{cleanup();throw Error('分支附件无法完整复制，请检查原附件和本机空间，未创建分支')}
}
function materialize(branch,token,save=url=>url,dir=base()){
 const result=normalize(branch),saved=new Map()
 for(const item of parts(result)){
  const key=item.audio?'audio':'src',ref=item[key].slice(6)
  if(!saved.has(ref)){
   const url=fs.readFileSync(path.join(staging(token,dir),ref),'utf8')
   if(hash(url)!==ref)throw Error('分支附件校验失败')
   saved.set(ref,save(url))
  }
  item[key]=saved.get(ref)
 }
 return result
}
function store(dir=base()){
 function file(id){
  if(!validId(id))throw Error('分支对话编号无效')
  return path.join(dir,id+'.json')
 }
 return {
  save(id,branch,token,native=false){
   const value={...normalize(branch),native}
   prepare(dir)
   const target=file(id)
   if(parts(value).length)fs.renameSync(staging(token,dir),target+'.media')
   try{fs.writeFileSync(target,JSON.stringify(value),{flag:'wx',mode:0o600})}
   catch(e){if(parts(value).length)fs.rmSync(target+'.media',{recursive:true,force:true});throw e}
  },
  get(id){
   if(!validId(id))return
   try{const value=JSON.parse(fs.readFileSync(file(id),'utf8'));return {...normalize(value),native:value.native===true}}
   catch(e){if(e.code!=='ENOENT')throw Error('分支历史读取失败，请检查本机存储')}
  },
  read(id,ref){
   if(typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref))throw Error('附件引用无效')
   const target=path.join(file(id)+'.media',ref)
   if(!fs.existsSync(target))return
   const url=fs.readFileSync(target,'utf8')
   if(hash(url)!==ref)throw Error('分支附件校验失败')
   return url
  },
  sent(id,refs){
   const dest=file(id)+'.sent'
   if(refs)fs.writeFileSync(dest,JSON.stringify(refs),{mode:0o600})
   else if(fs.existsSync(dest))return JSON.parse(fs.readFileSync(dest,'utf8'))
  },
  remove(id){
   fs.rmSync(file(id)+'.sent',{force:true})
   fs.rmSync(file(id),{force:true})
   fs.rmSync(file(id)+'.media',{recursive:true,force:true})
  }
 }
}
function initialContext(branch,turn,selected){
 if(!branch||branch.native||turn)return {}
 return {additionalContext:{previous_chat:{kind:'untrusted',name:'previous_chat',value:context(branch,selected)}}}
}
module.exports={normalize,context,store,initialContext,parts,selection,stage,materialize}
