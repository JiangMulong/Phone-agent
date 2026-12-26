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
// Only fixed messages and validated HTTP status codes may reach the client.
class UploadError extends Error{}
function httpFailure(stage,status){
 if(!Number.isInteger(status)||status<100||status>599)return new UploadError(stage+'失败')
 let reason='请求被拒绝'
 if(status===401&&stage!=='传输文件')reason='登录验证失败，请检查 ChatGPT 登录状态'
 else if(status===401||status===403)reason='访问被拒绝'
 else if(status===408||status===504)reason='请求超时，请重试'
 else if(status===413)reason='附件过大，请减小文件后重试'
 else if(status===429)reason='请求过于频繁，请稍后重试'
 else if(status>=500)reason='服务暂时不可用，请稍后重试'
 return new UploadError(stage+'（上游 HTTP '+status+'）'+reason)
}
async function upload(auth,url,signal,request=fetch){
 const comma=url.indexOf(','),mime=url.slice(5,url.indexOf(';'))
 const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','audio/ogg':'ogg'})[mime]
 if(!ext||!url.startsWith('data:'+mime+';base64,'))throw new UploadError('附件格式不支持')
 const body=Buffer.from(url.slice(comma+1),'base64')
 if(!body.length||body.toString('base64')!==url.slice(comma+1))throw new UploadError('附件为空或损坏')
 async function transfer(stage,target,options){
  try{
   const response=await request(target,{...options,redirect:'error',signal})
   if(!response.ok){
    try{await response.body?.cancel()}catch{}
    throw httpFailure(stage,response.status)
   }
   if(options.method==='PUT')return await response.body?.cancel()
   const result=await response.json()
   if(!result||typeof result!=='object'||Array.isArray(result))throw new UploadError(stage+'时服务返回的数据无效')
   return result
  }catch(e){
   if(e instanceof UploadError)throw e
   if(signal.aborted||e?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(e?.cause?.code||e?.code))
    throw new UploadError(stage+'超时，请检查网络后重试')
   if(e instanceof SyntaxError)throw new UploadError(stage+'时服务返回的数据无效')
   throw new UploadError(stage+'时网络连接异常，请检查网络后重试')
  }
 }
 async function post(path,data){
  return transfer(path?'确认上传':'创建上传',base+path,{method:'POST',
   headers:{authorization:'Bearer '+auth.token,'chatgpt-account-id':auth.account,'content-type':'application/json'},
   body:JSON.stringify(data)})
 }
 const {file_id:id,upload_url,upload_headers}=await post('',{
  file_name:'attachment.'+ext,file_size:body.length,use_case:'codex'})
 const dest=URL.parse(upload_url)
 if(!validId(id)||!dest||dest.protocol!=='https:'||dest.port||dest.username||dest.password||
   !/(\.oaiusercontent\.com|\.blob\.core\.windows\.net)$/.test(dest.hostname))throw new UploadError('创建上传时返回的目标无效')
 const headers=new Headers({'x-ms-blob-type':'BlockBlob','x-ms-client-request-id':crypto.randomUUID()})
 for(const [key,value] of Object.entries(upload_headers||{})){
  if(!/^(x-ms-[\w-]+|content-type|content-md5)$/i.test(key))throw new UploadError('创建上传时返回的参数无效')
  try{headers.set(key,value)}catch{throw new UploadError('创建上传时返回的参数无效')}
 }
 await transfer('传输文件',dest,{method:'PUT',headers,body})
 for(let n=0;n<30;n++){
  const result=await post('/'+id+'/uploaded',{})
  if(result.status==='success'&&result.download_url&&
    (result.file_size_bytes==null||result.file_size_bytes===body.length))return id
  if(result.status!=='retry')break
  await delay(300,undefined,{signal})
 }
 throw new UploadError('未能确认上传结果，请重试')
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
   CREATE INDEX IF NOT EXISTS links_ref ON links(ref,thread);
   CREATE TABLE IF NOT EXISTS removed(thread TEXT,file TEXT,ref TEXT,bytes INTEGER,type TEXT,stamp INTEGER,PRIMARY KEY(thread,file))`)
  if(!conn.prepare('PRAGMA table_info(links)').all().some(c=>c.name==='stamp'))
   conn.exec('ALTER TABLE links ADD COLUMN stamp INTEGER')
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
    conn.prepare('INSERT INTO links(thread,file,ref,bytes,stamp) VALUES(?,?,?,?,?)').run(id,fileId,ref,url.length,Date.now())
   }
  })
 }
 function linkFork(sourceId,targetId,fileIds){
  if(!fileIds.length)return
  transaction(conn=>{
   const bind=conn.prepare('INSERT OR IGNORE INTO links(thread,file,ref,bytes,stamp) SELECT ?,file,ref,bytes,stamp FROM links WHERE thread=? AND file=?')
   for(const file of fileIds)if(validId(file))bind.run(targetId,sourceId,file)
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
   }else{
    conn.prepare('DELETE FROM links WHERE thread=?').run(id)
    conn.prepare('DELETE FROM removed WHERE thread=?').run(id)
   }
   conn.exec('DELETE FROM media WHERE NOT EXISTS(SELECT 1 FROM links WHERE links.ref=media.ref)')
  })
 }
 function wasRemoved(id,file){
  return validId(file)&&!!store().prepare('SELECT 1 FROM removed WHERE thread=? AND file=?').get(id,file)
 }
 function clean(rows,commit){
  transaction(conn=>{
   for(const {thread,file,ref,type,size,version} of rows){
    const entry=conn.prepare(`SELECT links.bytes,links.stamp,media.url FROM links JOIN media USING(ref)
     WHERE thread=? AND file=? AND ref=? AND (SELECT count(*) FROM links WHERE ref=?)=1`).get(thread,file,ref,ref)
    if(!entry||entry.bytes!==size||version!==ref+':'+size+':'+(entry.stamp||0)||hash(entry.url)!==ref||!entry.url.startsWith('data:'+type+'/'))
     throw Error('副本已变化或有共享引用，无法清理')
    if(!commit)continue
    conn.prepare('INSERT INTO removed VALUES(?,?,?,?,?,?)').run(thread,file,ref,size,type,entry.stamp||Date.now())
    conn.prepare('DELETE FROM links WHERE thread=? AND file=?').run(thread,file)
    conn.prepare('DELETE FROM media WHERE ref=?').run(ref)
   }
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
  }catch(e){
   const reason=e instanceof UploadError?e.message:abort.signal.aborted?'确认上传超时，请检查网络后重试':'附件处理异常，请重新选择后重试'
   abort.abort()
   throw Error('ChatGPT 附件上传未完成，消息未发送。'+reason)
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
 return {prepare,lookup,read,remove,linkFork,clean,wasRemoved,close:()=>{db?.close();db=null}}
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
