const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict')
const {once}=require('node:events'),wait=require('node:timers/promises').setTimeout
const {JSDOM}=require('jsdom'),stream=require('./reply-stream.cjs')
const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
async function until(check){
 for(let i=0;i<200;i++){
  if(check())return
  await wait(10)
 }
 assert.fail('等待页面更新超时')
}
async function test(){
 const clients=new Map()
 function subscribe(provider,id,send,close){
  const key=provider+id
  const client={send,close}
  clients.set(key,client)
  return ()=>{if(clients.get(key)===client)clients.delete(key)}
 }
 const server=http.createServer(async(req,res)=>{
  let body=''
  for await(const chunk of req)body+=chunk
  assert.equal(req.headers.authorization,'sample')
  const request=JSON.parse(body)
  assert.equal(request.op,'replyStream')
  stream(res,request,{subscribe},{subscribe:(id,send)=>subscribe('codex',id,send,()=>res.end())})
 })
 assert.throws(()=>stream(null,{provider:'unknown',id:'a'}))
 assert.throws(()=>stream(null,{provider:'claude',id:''}))
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const url='http://127.0.0.1:'+server.address().port+'/'
 const {window:w}=new JSDOM(html,{runScripts:'dangerously',url,pretendToBeVisual:true,beforeParse(w){
  w.matchMedia=()=>({matches:false,addEventListener(){}})
  w.localStorage.bridge='sample'
  Object.assign(w,{ReadableStream,TextDecoder,AbortController,AbortSignal})
  // Deliberately hold all snapshot requests. Only the push channel can paint.
  w.fetch=(_,opts)=>JSON.parse(opts.body).op==='replyStream'?fetch(url,opts).catch(e=>{console.log(e.message);throw e}):new Promise(()=>{})
 }})
 const log=w.document.getElementById('log')
 const visible=()=>Array.from(log.children).filter(node=>node.style.display!=='none'&&node.matches('.agent,.note')).map(node=>node.textContent)
 try{
  for(const provider of ['codex','claude','antigravity']){
   w.provider=provider
   w.view={threadId:'demo',threads:[{id:'demo',title:'测试',model:'default',online:true,cwd:'/work'}],projects:[],queue:[],
    turn:{turn_id:'turn',status:'inProgress'},items:[['user',['问题']]],streamIds:{}}
   const draw=()=>w.eval("engine=provider;id='demo';data=view;render(data,true)")
   draw()
   const key=provider+'demo'
   await until(()=>clients.size===1&&clients.has(key))
   const first=clients.get(key)
   const push=(text,done=false)=>clients.get(key).send({turnId:'turn',itemId:'1',text,done})
   push('第一')
   await until(()=>visible()[0]==='第一')
   const down=w.document.getElementById('down')
   down.hidden=false;log.scrollTop=50
   push('第一段🙂')
   await until(()=>visible()[0]==='第一段🙂')
   assert.equal(log.scrollTop,50)
   w.view.items.push(['agent','第一'],['step','工具','运行中','inProgress'])
   w.view.streamIds[1]='1'
   draw()
   assert.deepEqual(visible(),['第一段🙂'])
   assert.equal(log.children[2].textContent,'第一段🙂')
   first.close()
   await until(()=>clients.has(key)&&clients.get(key)!==first)
   push('第一段🙂\n第二段')
   await until(()=>visible()[0]==='第一段🙂\n第二段')
   push('校正后的内容',true)
   await until(()=>visible()[0]==='校正后的内容')
   w.view.items[1]=['agent','校正后的内容']
   w.view.turn.status='completed'
   draw()
   assert.deepEqual(visible(),['校正后的内容'])
   assert.equal(log.querySelectorAll('.agent').length,1)
  }
  w.dispatchEvent(new w.Event('pagehide'))
  await until(()=>!clients.size)
  console.log('三引擎 HTTP 推送、断线重连、历史对齐和页面切换通过')
 }finally{
  w.eval('replies.reset()')
  w.close();server.close();server.closeAllConnections()
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
