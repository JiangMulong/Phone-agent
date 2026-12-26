const assert=require('node:assert/strict')
const http=require('node:http')
const {discovery,official}=require('./claude-models.cjs')
const {gateway,useResponses}=require('./claude-openai.cjs')
async function test(){
 const source={url:official,model:'gpt-6.3-astra',key:'mock-only'}
 let reads=0
 const list=discovery(async(url,opts)=>{
  assert.equal(url,official+'/models')
  assert.equal(opts.redirect,'error')
  reads++
  return {ok:true,json:async()=>({data:['gpt-4.1','gpt-6.3-astra','gpt-6.3-astra-healthcare','gpt-6.3-astra','gpt-image-1','gpt-5.4-mini'].map(id=>({id}))})}
 })
 const expected=['gpt-6.3-astra','gpt-5.4-mini','gpt-4.1']
 assert.deepEqual((await list(source)).names,expected)
 await list(source)
 assert.equal(reads,1)
 await list(source,true)
 await list({...source,key:'another-test'})
 assert.equal(reads,3)
 assert((await discovery(async()=>{throw Error('private')})(source)).warning)
 assert(!useResponses({...source,url:'https://example.org/v1'}))
 assert(!useResponses({...source,model:'gpt-4.1'}))
 let count=0
 const mock=http.createServer(async(req,res)=>{
  assert.equal(req.url,'/v1/responses')
  let raw=''
  for await(const chunk of req)raw+=chunk
  const data=JSON.parse(raw)
  assert.equal(data.store,false)
  assert.equal(data.reasoning.effort,'medium')
  assert.equal(data.tools[0].name,'Read')
  assert.equal(data.input.at(-1).type,'function_call_output')
  res.writeHead(200,{'content-type':'text/event-stream'})
  if(++count===1){
   res.write('data: {"type":"response.created"}\n\n')
   return setTimeout(()=>res.destroy(),30)
  }
  res.write('data: {"type":"response.output_text.delta","delta":"好"}\r\n\r\n')
  const response={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'好'}]},{type:'function_call',name:'Read',call_id:'example',arguments:'{}'}]}
  res.end('data: '+JSON.stringify({type:'response.completed',response})+'\n\n')
 })
 const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',r))
 await listen(mock)
 const server=gateway(source,'test',(options,cb)=>http.request({...options,hostname:'127.0.0.1',port:mock.address().port},cb),()=>{},'medium')
 await listen(server)
 try{
  const body={stream:true,tools:[{name:'Read',input_schema:{type:'object'}}],messages:[
   {role:'assistant',content:[{type:'tool_use',id:'prior',name:'Read',input:{}}]},
   {role:'user',content:[{type:'tool_result',tool_use_id:'prior',content:'sample'}]}
  ]}
  const call=()=>fetch('http://127.0.0.1:'+server.address().port+'/v1/messages',{method:'POST',headers:{authorization:'Bearer test'},body:JSON.stringify(body)})
  const first=await call()
  assert.equal(first.status,502)
  await first.text()
  const second=await (await call()).text()
  assert.equal(second.match(/好/g)?.length,1)
  assert(second.includes('"stop_reason":"tool_use"'))
  assert(second.includes('event: message_stop'))
  console.log('模型发现与刷新、Responses 工具转换、断流后继续请求通过')
 }finally{server.close();mock.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
