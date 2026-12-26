const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs')
const {endpoint,convert,gateway}=require('./claude-openai.cjs')
const {create,launch}=require('./claude.cjs')
const cfg={backend:'openai',model:'gpt-4.1',url:'https://example.org/v1',key:'mock-only'}
async function settings(root){
 const calls=[],sessions=[]
 const api=create({root,scratch:root+'/work',projects:async()=>[],start:async({config,onEvent,session})=>{
  sessions.push(session)
  calls.push(config.backend)
  onEvent({type:'result',result:'ok'})
  return {done:Promise.resolve(0)}
 }})
 const original={op:'ccSave',url:'https://example.org/anthropic',model:'original',key:'original-test'}
 await api(original)
 const old=(await api({op:'new'})).threadId
 const open={...cfg,op:'ccSave'}
 assert.equal((await api({op:'ccConfig',backend:'openai'})).configured,false)
 await assert.rejects(api({...open,key:''}))
 const result=await api(open)
 assert(!('key' in result))
 assert.equal(fs.statSync(root+'/.config.openai').mode&511,384)
 await assert.rejects(api({...open,key:'',url:'https://other.example.org'}))
 const id=(await api({op:'new',backend:'openai'})).threadId
 assert.equal((await api({op:'read',id})).backend,'anthropic')
 assert.equal((await api({op:'ccConfig'})).model,'original')
 const models=(await api({op:'models',id})).models
 assert(models.some(m=>m.model==='original'&&m.backend==='anthropic'))
 assert(models.some(m=>m.model===cfg.model&&m.backend==='openai'))
 await api({op:'send',id:old,backend:'openai',text:'one'})
 await api({op:'send',id,text:'two'})
 await api({op:'send',id,text:'queued'})
 await api({op:'settings',id,backend:'openai',model:cfg.model,effort:'medium'})
 await new Promise(setImmediate)
 assert.deepEqual(calls,['anthropic','anthropic','anthropic'])
 assert.equal((await api({op:'read',id})).backend,'openai')
 await api({op:'send',id,backend:'anthropic',text:'three'})
 await new Promise(setImmediate)
 await api({op:'settings',id,backend:'anthropic',model:'original',effort:'medium'})
 await api({op:'send',id,text:'four'})
 await new Promise(setImmediate)
 assert.deepEqual(calls.slice(-2),['openai','anthropic'])
 assert.equal(new Set(sessions.slice(1)).size,1)
 assert.equal((await api({op:'read',id})).items.filter(i=>i[0]==='user').length,4)
 console.log('默认接口、同会话模型往返、历史和队列分流通过')
}
async function run(){
 assert.equal(endpoint('https://example.org/v1/chat/completions'),'https://example.org/v1')
 assert.throws(()=>endpoint('http://example.org'))
 const converted=convert({messages:[{role:'user',content:[{type:'image',source:{type:'base64',media_type:'image/png',data:'AA=='}}]}]},cfg.model)
 assert.equal(converted.messages[0].content[0].image_url.url,'data:image/png;base64,AA==')
 const root=fs.mkdtempSync(process.env.HOME+'/openai-test-')
 let requestCount=0,usedTool=false,history=false,returned=false
 const mock=http.createServer(async(req,res)=>{
  if(req.url.startsWith('/anthropic/v1/messages')){
   let input=''
   for await(const buf of req)input+=buf
   if(input.includes('test-back'))returned=input.includes('test-resume')&&input.includes('test-first')
   const message={id:'msg_ds',type:'message',role:'assistant',model:'deepseek-flash',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:8,output_tokens:1}}
   res.writeHead(200,{'content-type':'text/event-stream'})
   const emit=(type,body)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...body})+'\n\n')
   emit('message_start',{message})
   emit('content_block_start',{index:0,content_block:{type:'text',text:''}})
   emit('content_block_delta',{index:0,delta:{type:'text_delta',text:'模拟通过'}})
   emit('content_block_stop',{index:0})
   emit('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:4}})
   emit('message_stop',{})
   return res.end()
  }
  assert.equal(req.url,'/v1/chat/completions')
  assert.equal(req.headers.authorization,'Bearer mock-only')
  assert(!req.headers['x-api-key'])
  let raw=''
  for await(const chunk of req)raw+=chunk
  const body=JSON.parse(raw)
  assert.equal(body.model,cfg.model)
  if(!body.stream){
   if(body.messages[0].content==='error')return res.writeHead(401).end('untrusted diagnostics')
   if(body.messages[0].content==='limit')return res.writeHead(429,{'content-type':'application/json; charset=utf-8'}).end(JSON.stringify({error:{type:'rate_limit_error',message:'untrusted diagnostics'}}))
   if(body.messages[0].content==='slow'){
    res.writeHead(503,{'content-type':'application/json'})
    res.write('{"error":')
    return
   }
   return res.end(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}]}))
  }
  requestCount++
  res.writeHead(200,{'content-type':'text/event-stream'})
  const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n')
  if(requestCount===1){
   assert(body.tools.some(t=>t.function.name==='Read'))
   send({tool_calls:[{index:0,id:'call_test',type:'function',function:{name:'Read',arguments:'{"file_path":'}}]})
   send({tool_calls:[{index:0,function:{arguments:'"/work/sample.txt"}'}}]})
   send({},'tool_calls')
  }else{
   if(body.messages.some(m=>m.role==='tool'&&m.tool_call_id==='call_test'&&m.content.includes('read-test-ok')))usedTool=true
   if(raw.includes('test-first')&&raw.includes('test-resume'))history=true
   send({content:'模拟'})
   send({content:'通过'})
   send({},'stop')
  }
  res.end('data: [DONE]\n\n')
 })
 await new Promise(r=>mock.listen(0,'127.0.0.1',r))
 function send(opts,cb){return http.request({...opts,hostname:'127.0.0.1',port:mock.address().port},cb)}
 const events=[]
 const server=gateway(cfg,'private',send,e=>events.push(e))
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 try{
  await settings(root)
  const url='http://127.0.0.1:'+server.address().port+'/v1/messages'
  const post=(content,token='private')=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({messages:[{role:'user',content}]})})
  assert.equal((await post('test','wrong')).status,401)
  assert.equal((await (await post('test')).json()).content[0].text,'ok')
  const error=await post('error')
  assert.equal(error.status,401)
  assert(!(await error.text()).includes('untrusted diagnostics'))
  assert.deepEqual(events.pop(),{type:'diagnostic',detail:'401',diagnostic:'http:401',upstreamStatus:401})
  const limit=await post('limit')
  assert.equal(limit.status,429)
  assert(!(await limit.text()).includes('untrusted diagnostics'))
  assert.deepEqual(events.pop(),{type:'diagnostic',detail:'429',diagnostic:'http:429',upstreamStatus:429,code:'rate_limit_error'})
  const slow=await post('slow')
  assert.equal(slow.status,503)
  await slow.text()
  assert.deepEqual(events.pop(),{type:'diagnostic',detail:'503',diagnostic:'http:503',upstreamStatus:503})
  console.log('鉴权、图片转换、非流式回复、HTTP 返回码、错误读取超时和脱敏通过')
  if(!process.argv.includes('--cli'))return
  const session=crypto.randomUUID(),cwd=root+'/work',stateDir=root+'/cli'
  fs.mkdirSync(stateDir)
  fs.writeFileSync(cwd+'/sample.txt','read-test-ok')
  const ds={url:'https://example.org/anthropic',model:'deepseek-flash[1m]',key:'mock-ds'}
  for(const [text,config] of [['test-first',ds],['test-resume',cfg],['test-back',ds]]){
   let result='',partial=false
   const p=await launch({cwd,stateDir,config,session,resume:text!=='test-first',text,send,onEvent(e){
    if(e.type==='result')result=e.result
    if(e.event?.delta?.text)partial=true
   }})
   assert.equal(await p.done,0)
   assert.equal(result,'模拟通过')
   assert(partial)
  }
  assert(usedTool&&history&&returned)
  console.log('真实 Claude CLI 在两个模拟接口间往返，工具调用、文件读取、流式回复与跨模型续聊通过')
 }finally{
  server.close();mock.close();mock.closeAllConnections()
  fs.rmSync(root,{recursive:true,force:true})
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
