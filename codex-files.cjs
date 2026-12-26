// Mirror codex-rs/codex-api/src/files.rs (0.180.0). Only the app-server's
// ChatGPT session may create and finalize uploads. Never persist signed URLs.
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs'),crypto=require('node:crypto')
const {setTimeout:delay}=require('node:timers/promises')
const hash=s=>crypto.createHash('sha256').update(s).digest('hex')
const base='https://chatgpt.com/backend-api/files'
const validId=s=>typeof s==='string'&&/^file[-_a-z0-9]{1,160}$/i.test(s)
async function session(rpc){
 const {authMethod,authToken}=await rpc('getAuthStatus',{includeToken:true,refreshToken:false})
 if(['chatgpt','chatgptAuthTokens'].includes(authMethod)&&authToken){
  try{
   const claims=JSON.parse(Buffer.from(authToken.split('.')[1],'base64url'))
   const account=claims['https://api.openai.com/auth'].chatgpt_account_id
   if(typeof account==='string'&&account&&claims.sub)return {account,owner:hash(JSON.stringify([account,claims.sub])),token:authToken}
  }catch{}
 }
 throw Error('附件需要 Codex 的 ChatGPT 账号登录，请检查登录状态后重试')
}
async function upload(auth,url,signal,request=fetch){
 const comma=url.indexOf(','),mime=url.slice(5,url.indexOf(';'))
 const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','audio/ogg':'ogg'})[mime]
 if(!ext||!url.startsWith('data:'+mime+';base64,'))throw Error('格式不支持')
 const body=Buffer.from(url.slice(comma+1),'base64')
 if(!body.length||body.toString('base64')!==url.slice(comma+1))throw Error('附件为空或损坏')
 async function post(path,data){
  const response=await request(base+path,{method:'POST',redirect:'error',signal,
   headers:{authorization:'Bearer '+auth.token,'chatgpt-account-id':auth.account,'content-type':'application/json'},
   body:JSON.stringify(data)})
  if(!response.ok)throw Error('上传失败')
  return response.json()
 }
 const {file_id:id,upload_url,upload_headers}=await post('',{
  file_name:'attachment.'+ext,file_size:body.length,use_case:'codex'})
 const dest=new URL(upload_url)
 if(!validId(id)||dest.protocol!=='https:'||dest.port||dest.username||dest.password||
   !/(\.oaiusercontent\.com|\.blob\.core\.windows\.net)$/.test(dest.hostname))throw Error('上传目标无效')
 const headers=new Headers({'x-ms-blob-type':'BlockBlob','x-ms-client-request-id':crypto.randomUUID()})
 for(const [key,value] of Object.entries(upload_headers||{})){
  if(!/^(x-ms-[\w-]+|content-type|content-md5)$/i.test(key))throw Error('上传参数无效')
  headers.set(key,value)
 }
 const put=await request(dest,{method:'PUT',redirect:'error',signal,headers,body})
 if(!put.ok)throw Error('文件传输失败')
 await put.body?.cancel()
 for(let n=0;n<30;n++){
  const result=await post('/'+id+'/uploaded',{})
  if(result.status==='success'&&result.download_url&&
    (result.file_size_bytes==null||result.file_size_bytes===body.length))return id
  if(result.status!=='retry')break
  await delay(300,undefined,{signal})
 }
 throw Error('未确认上传完成')
}

function create(dir=process.env.HOME+'/.local/share/phone-agent/codex-files'){
 let db
 function store(){
  if(db)return db
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  if(!fs.lstatSync(dir).isDirectory())throw Error('附件目录无效')
  fs.chmodSync(dir,0o700)
  const conn=new DatabaseSync(dir+'/files.sqlite',{timeout:1500})
  conn.exec(`CREATE TABLE IF NOT EXISTS media(ref TEXT PRIMARY KEY,url TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS links(thread TEXT,file TEXT,ref TEXT,bytes INTEGER,PRIMARY KEY(thread,file));
   CREATE INDEX IF NOT EXISTS links_ref ON links(ref,thread)`)
  db=conn
  return db
 }
 function transaction(fn){
  const conn=store()
  conn.exec('BEGIN IMMEDIATE')
  try{fn(conn);conn.exec('COMMIT')}catch(e){conn.exec('ROLLBACK');throw e}
 }
 function save(id,items){
  transaction(conn=>{
   for(const {fileId,url,ref} of items){
    conn.prepare('INSERT OR IGNORE INTO media VALUES(?,?)').run(ref,url)
    conn.prepare('INSERT INTO links VALUES(?,?,?,?)').run(id,fileId,ref,url.length)
   }
  })
 }
 function lookup(id,file){
  if(!validId(file))return null
  return store().prepare('SELECT ref,bytes FROM links WHERE thread=? AND file=?').get(id,file)
 }
 function read(id,ref){
  return store().prepare('SELECT url FROM media JOIN links USING(ref) WHERE thread=? AND ref=? LIMIT 1').get(id,ref)?.url
 }
 function remove(id,input){
  if(!db&&!fs.existsSync(dir+'/files.sqlite'))return
  transaction(conn=>{
   if(input){
    const discard=conn.prepare('DELETE FROM links WHERE thread=? AND file=?')
    for(const p of input)if(validId(p.fileId))discard.run(id,p.fileId)
   }else conn.prepare('DELETE FROM links WHERE thread=?').run(id)
   conn.exec('DELETE FROM media WHERE NOT EXISTS(SELECT 1 FROM links WHERE links.ref=media.ref)')
  })
 }
 async function prepare(rpc,threadId,input,request){
  if(!input.some(p=>p.url&&(p.type==='image'||p.type==='audio')))return null
  async function verify(){
   const {thread}=await rpc('thread/read',{threadId,includeTurns:false})
   if(thread.id!==threadId||thread.modelProvider!=='openai')throw Error('仅支持 ChatGPT 登录的 Codex 对话，附件未发送')
   return session(rpc)
  }
  const auth=await verify()
  const unique=new Map(),abort=new AbortController()
  const timer=setTimeout(()=>abort.abort(),22000)
  try{
   for(const p of input){
    if(!p.url||!['image','audio'].includes(p.type))continue
    const ref=hash(p.url)
    if(!unique.has(ref))unique.set(ref,{ref,url:p.url})
   }
   await Promise.all([...unique.values()].map(async item=>{
    item.fileId=await upload(auth,item.url,abort.signal,request)
   }))
  }catch{
   abort.abort()
   throw Error('ChatGPT 附件上传未完成，消息未发送，请检查网络和登录状态后重试')
  }finally{clearTimeout(timer)}
  if((await verify()).owner!==auth.owner)throw Error('ChatGPT 登录账号已变化，未发送')
  for(const p of input)if(p.url&&['image','audio'].includes(p.type)){
   p.fileId=unique.get(hash(p.url)).fileId
   delete p.url
  }
  // Continuations must bind the new files to the destination thread.
  return id=>{
   try{save(id,unique.values());return ()=>remove(id,input)}catch{throw Error('本机附件保存失败，消息未发送，请检查可用空间')}
  }
 }
 return {prepare,lookup,read,remove,close:()=>{db?.close();db=null}}
}
// Only roll back a definite rejection. A timeout can mean the turn was accepted.
async function submit(rpc,method,params,bindFiles){
 const rollback=bindFiles?.(params.threadId)
 try{return await rpc(method,params)}
 catch(e){
  if(e.rpcCode!=null)rollback?.()
  throw e
 }
}
module.exports={create,submit}
