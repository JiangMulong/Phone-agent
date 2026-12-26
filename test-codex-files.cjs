const assert=require('node:assert/strict')
const fs=require('node:fs')
const {create,submit}=require('./codex-files.cjs')
const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/hosted-test-')
const image={type:'image',url:'data:image/webp;base64,YWJj'}
const audio={type:'audio',url:'data:audio/ogg;base64,MTIz'}
async function test(){
 const store=create(dir)
 let who='test',mode='chatgpt',provider='openai',posts=0,puts=0,change=false,fail='',retry=true
 const token=()=>'.'+Buffer.from(JSON.stringify({sub:who,'https://api.openai.com/auth':{chatgpt_account_id:'account'}})).toString('base64url')+'.'
 const rpc=async(method,params)=>{
  if(method==='thread/read')return {thread:{id:params.threadId,modelProvider:provider}}
  assert.equal(method,'getAuthStatus')
  return {authMethod:mode,authToken:token()}
 }
 const request=async(dest,options)=>{
  assert.equal(options.redirect,'error')
  const url=new URL(dest)
  if(options.method==='PUT'){
   assert.equal(url.origin,'https://files.oaiusercontent.com')
   assert(!options.headers.has('authorization'))
   assert(!options.headers.has('chatgpt-account-id'))
   assert(['abc','123'].includes(options.body.toString()))
   puts++
   if(fail==='put')throw Error('private simulated error')
   if(fail==='storage')return {ok:false,status:403}
   if(fail==='timeout')throw Object.assign(Error('private simulated error'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}})
   return {ok:true}
  }
  assert.equal(url.origin,'https://chatgpt.com')
  assert.equal(options.headers.authorization,'Bearer '+token())
  const data=JSON.parse(options.body)
  if(url.pathname==='/backend-api/files'){
   if(fail==='login')return {ok:false,status:401}
   if(fail==='invalid')return {ok:true,json:async()=>{throw SyntaxError('private simulated error')}}
   if(fail==='status')return {ok:false,status:'private simulated error'}
   assert.deepEqual([data.file_size,data.use_case],[3,'codex'])
   const file_id='file-test'+(++posts)
   return {ok:true,json:async()=>({file_id,upload_url:fail==='host'?'https://fake.oaiusercontent.com.invalid/':'https://files.oaiusercontent.com/put'})}
  }
  assert.match(url.pathname,/^\/backend-api\/files\/file-test\d+\/uploaded$/)
  if(fail==='limit')return {ok:false,status:429}
  if(fail==='server')return {ok:false,status:503}
  if(retry){retry=false;return {ok:true,json:async()=>({status:'retry'})}}
  if(change)who='changed'
  return {ok:true,json:async()=>({status:'success',download_url:'unused',file_size_bytes:fail==='size'?5:3})}
 }
 const send=input=>store.prepare(rpc,'source',input,request)
 assert.equal(await send([{type:'text',text:'plain'}]),null)
 mode='apikey'
 await assert.rejects(send([{...audio}]),/ChatGPT/)
 mode='chatgpt';provider='custom'
 await assert.rejects(send([{...image}]),/仅支持/)
 provider='openai';assert.equal(posts,0)
 const input=[{...audio},{...image},{...image},{type:'text',text:'sample'}]
 const save=await send(input)
 assert.equal(posts,2);assert.equal(puts,2)
 assert.equal(input[1].fileId,input[2].fileId)
 assert(input[0].fileId&&!JSON.stringify(input).includes('base64'))
 save('destination')
 store.close()
 const {ref,bytes}=store.lookup('destination',input[1].fileId)
 assert.equal(bytes,image.url.length)
 assert.equal(store.read('destination',ref),image.url)
 assert(!store.lookup('source',input[1].fileId)&&!store.read('source',ref))
 assert.equal(store.read('destination',store.lookup('destination',input[0].fileId).ref),audio.url)
 const reject=async()=>{throw Object.assign(Error('declined'),{rpcCode:-1})}
 await assert.rejects(submit(reject,'turn/steer',{threadId:'reject'},save))
 assert(!store.read('reject',ref))
 await assert.rejects(submit(async()=>{throw Error('timeout')},'turn/start',{threadId:'unknown'},save))
 assert(store.read('unknown',ref))
 await submit(async()=>({}),'thread/queue/add',{threadId:'queued'},save)
 store.remove('queued',[input[1]])
 assert(!store.read('queued',ref)&&store.lookup('queued',input[0].fileId))
 store.remove('destination')
 assert(!store.read('destination',ref))
 const errors={
  put:/传输文件时网络连接异常/,host:/创建上传.*目标无效/,size:/确认上传结果/,
  login:/创建上传.*HTTP 401.*登录验证失败/,storage:/传输文件.*HTTP 403.*访问被拒绝/,
  timeout:/传输文件超时/,invalid:/创建上传.*数据无效/,status:/创建上传失败/,
  limit:/确认上传.*HTTP 429.*频繁/,server:/确认上传.*HTTP 503.*服务暂时不可用/
 }
 for(fail of Object.keys(errors)){
  const attempt=[{...image}]
  await assert.rejects(send(attempt),e=>{
   assert.match(e.message,/^ChatGPT 附件上传未完成，消息未发送/)
   assert.match(e.message,errors[fail])
   assert.doesNotMatch(e.message,/private|https?:|file-test|base64/)
   if(fail!=='login')assert.doesNotMatch(e.message,/登录/)
   return true
  })
  assert.deepEqual(attempt,[image])
 }
 fail='';change=true
 await assert.rejects(send([{...audio}]),/账号已变化/)
 store.close()
 console.log('ChatGPT 限定、上传隔离、重试、重复图片、续聊归属、重启回看及异常拒绝通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(dir,{force:true,recursive:true}))
