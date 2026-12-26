const assert=require('node:assert/strict')
const fs=require('node:fs')
const {JSDOM}=require('jsdom')

const html=fs.readFileSync(__dirname+'/mobile.html','utf8').replace(/<script src="\/([^"\n]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(__dirname+'/'+name,'utf8')+'</script>')
const providers=['codex','claude','antigravity']
const tick=()=>new Promise(resolve=>setImmediate(resolve))

async function page(test,initialProvider='codex'){
 let hidden=false,now=1_000_000,timerId=0
 const timers=new Map(),reads=[],sidebars=[]
 let run='completed',sideState='idle',failRead=false,failSidebar=false,holdRead,holdSidebar,holdSend
 const snapshot=(id,provider)=>({threadId:id,rev:run,items:[],projects:[],queue:[],configured:true,
  turn:{turn_id:'turn',status:run,started_at:now/1000},threads:[{id,title:id,model:'default',online:true,shared:true,cwd:'/mock',health:{type:run==='inProgress'?'active':'idle'},provider}]})
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
  w.localStorage.chatEngine=initialProvider
  w.matchMedia=()=>({matches:false,addEventListener(){}})
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
  Object.defineProperty(w.document,'visibilityState',{get:()=>hidden?'hidden':'visible'})
  Object.defineProperty(w.document,'hidden',{get:()=>hidden})
  w.Date.now=()=>now
  const schedule=(cb,delay,repeat)=>{timers.set(++timerId,{cb,at:now+delay,repeat});return timerId}
  w.setTimeout=(cb,delay)=>schedule(cb,delay,0)
  w.setInterval=(cb,delay)=>schedule(cb,delay,delay)
  w.clearTimeout=w.clearInterval=id=>timers.delete(id)
  w.fetch=async(_,{body,signal})=>{
   const payload=JSON.parse(body),provider=providers.includes(payload.op)?payload.op:'codex'
   const req=payload[provider]||payload
   const response=v=>({ok:true,json:async()=>v})
   if(req.op==='read'){
    reads.push({at:now,provider,signal,...req})
    if(holdRead){const deferred=holdRead;holdRead=null;await deferred.promise}
    if(failRead===403)return {ok:false,status:403,json:async()=>({error:'mock pairing rejected'})}
    if(failRead)throw Error('mock bridge unavailable')
    const id=req.id||'mock'
    return response(req.rev===run?{same:true,threadId:id}:snapshot(id,provider))
   }
   if(req.op==='sidebar'){
    sidebars.push({at:now,provider})
    if(holdSidebar){const deferred=holdSidebar;holdSidebar=null;await deferred.promise}
    if(failSidebar)throw Error('mock sidebar unavailable')
    return response({threads:[{id:'mock',title:'mock'}],states:{mock:{state:provider==='antigravity'?sideState:'idle'}}})
   }
   if(req.op==='send'){
    if(holdSend){const deferred=holdSend;holdSend=null;await deferred.promise}
    run='inProgress';return response(w.receipt||{})
   }
   throw Error('unexpected mock request: '+req.op)
  }
 }})
 const w=dom.window,$=id=>w.document.getElementById(id)
 async function advance(ms){
  const end=now+ms
  for(let i=0;;i++){
   assert(i<3000,'unexpected timer loop')
   const first=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0]
   if(!first)break
   const [id,t]=first
   now=t.at
   if(t.repeat)t.at+=t.repeat
   else timers.delete(id)
   t.cb()
   await tick()
  }
  now=end
 }
 function hold(op){
  let release
  const deferred={promise:new Promise(resolve=>release=resolve)}
  if(op==='read')holdRead=deferred
  else if(op==='sidebar')holdSidebar=deferred
  else holdSend=deferred
  return release
 }
 try{
  await tick();await advance(0)
  await test({w,$,reads,sidebars,advance,hold,
   run:v=>run=v,sideState:v=>sideState=v,failRead:v=>failRead=v,failSidebar:v=>failSidebar=v,
   visible:v=>{hidden=!v;w.document.dispatchEvent(new w.Event('visibilitychange'))}})
 }finally{dom.window.close()}
}

async function test(){
 await page(async({w,$,reads,advance,failRead,visible,run})=>{
  assert.equal(reads.length,1)
  for(const delay of [1300,1300,2600,5200,10400,15000,15000]){
   const count=reads.length
   await advance(delay-1);assert.equal(reads.length,count)
   await advance(1);assert.equal(reads.length,count+1)
   assert.equal($('state').textContent,'已完成');assert(!$('send').disabled)
  }
  visible(false);const count=reads.length
  await advance(60000);assert.equal(reads.length,count)
  visible(true);await advance(0);assert.equal(reads.length,count+1);assert(!$('send').disabled)
  failRead(true);w.poll();await advance(0);assert(!$('send').disabled)
  for(const delay of [2600,5200,10400,20800,30000,30000]){
   const count=reads.length
   await advance(delay-1);assert.equal(reads.length,count)
   await advance(1);assert.equal(reads.length,count+1);assert($('send').disabled)
   assert.match($('state').textContent,/本机重连中/)
  }
  const countAfterFailures=reads.length
  failRead(false);run('inProgress');w.dispatchEvent(new w.Event('online'));await advance(0)
  assert.equal(reads.length,countAfterFailures+1);assert.equal($('state').textContent,'运行中')
  for(let i=0;i<4;i++){
   const count=reads.length
   await advance(1299);assert.equal(reads.length,count)
   await advance(1);assert.equal(reads.length,count+1)
  }
  failRead(403);w.poll();await advance(0)
  assert.equal($('state').textContent,'配对失效');assert($('send').disabled)
 })
 await page(async({w,$,reads,advance,hold,visible,failRead})=>{
  await advance(14000)
  const releaseRead=hold('read')
  w.poll();await advance(0);const count=reads.length
  const releaseSend=hold('send')
  $('msg').value='mock message';$('msg').oninput()
  const sent=$('send').onclick()
  assert(!reads.at(-1).signal.aborted,'keep polling while waiting for submission')
  releaseSend();await sent
  assert(reads.at(-1).signal.aborted,'cancel the old read on acknowledgement')
  w.poll();w.poll();await advance(0)
  assert.equal(reads.length,count+1,'refresh without waiting for the old read')
  assert.equal($('state').textContent,'运行中')
  failRead(true);releaseRead();await tick();failRead(false)
  await advance(0)
  assert.equal(reads.length,count+1,'a single immediate follow-up after sending')
  assert.equal($('state').textContent,'运行中')
  assert.equal(w.eval('localFailures'),0,'obsolete failure ignored')
  const releaseHidden=hold('read')
  await advance(1300);visible(false);failRead(true);releaseHidden();await tick()
  assert.equal(w.eval('localFailures'),0,'background failure ignored')
  failRead(false);visible(true);await advance(0)
  assert.equal($('state').textContent,'运行中')
  const releaseStale=hold('read')
  await advance(1300)
  w.eval("epoch++;opening=true")
  releaseStale();await tick();await advance(0)
  const countOpening=reads.length
  w.eval("epoch++;opening=false;engine='claude';id='other';rev=''")
  await advance(1300)
  assert.equal(reads.length,countOpening+1)
  assert.equal(reads.at(-1).provider,'claude');assert.equal(reads.at(-1).id,'other')
  assert.equal($('title').textContent,'other')
 })
 for(const provider of providers)await page(async({w,$,advance,hold})=>{
  const preview=()=>$('log').querySelector('.submitted .user')
  const send=()=>{$('msg').value='同文';$('msg').oninput();return w.submitMessage('send')}
  w.receipt={queueId:'mine'}
  await send()
  w.eval("data.queue=[['other',['同文']]];render(data,true)")
  assert(preview(),'其他同文队列项不能确认本次发送')
  // 模拟摘掉长临时消息后浏览器将 scrollTop 限制到新的最大值。
  const group=preview().parentElement
  $('down').hidden=false;$('log').scrollTop=120
  group.remove=()=>{w.Element.prototype.remove.call(group);$('log').scrollTop=30}
  w.eval("data.queue.push(['mine',['附件摘要']]);render(data,true)")
  assert(!preview(),'优先按队列 ID 匹配')
  assert.equal($('log').scrollTop,120,'恢复摘除临时组之前的阅读位置')
  w.receipt={queueId:'taken'}
  await send()
  w.eval("data.items.push(['user',['同文']]);render(data,true)")
  assert(!preview(),'已被取出的消息可由历史确认')
  w.receipt={}
  await send()
  await advance(30001)
  assert(!preview())
  assert.match($('toast').textContent,/暂未同步/)
  const release=hold('send'),late=send()
  w.eval("epoch++;id='other';msg.value='新草稿'")
  release();await late
  assert.equal($('msg').value,'新草稿')
  assert(!preview())
 },provider)
 for(const provider of providers)await page(async({w,$})=>{
  let sends=0
  const fetch=w.fetch
  w.fetch=async(url,options)=>{
   const body=JSON.parse(options.body)
   if((body[provider]||body).op!=='send')return fetch(url,options)
   sends++
   throw new w.TypeError('模拟连接中断')
  }
  $('msg').value='保留草稿';$('msg').oninput()
  await w.submitMessage('send')
  assert.equal(sends,1)
  assert.equal($('msg').value,'保留草稿')
  assert.match($('toast').textContent,/可能已送达/)
  assert(!$('log').querySelector('.submitted'))
 },provider)
 for(const provider of providers)await page(async({w,$,advance,hold})=>{
  const previews=()=>$('log').querySelectorAll('.submitted .user')
  const send=async()=>{
   $('msg').value='重复 <b>内容</b>';$('msg').oninput()
   await w.submitMessage('send')
  }
  await send();await send()
  assert.equal(previews().length,2)
  assert(!$('log').querySelector('b'))
  assert.equal($('msg').value,'')
  w.eval("data.items.push(['user',['重复 <b>内容</b>']]);render(data,true)")
  assert.equal(previews().length,1)
  w.eval("data.queue.push(['queued',['重复 <b>内容</b>']]);render(data,true)")
  assert.equal(previews().length,0)
  const release=hold('send')
  w.eval("images=['data:image/webp;base64,YWJj'];preview()")
  const sending=w.submitMessage('send')
  assert(!$('transfer').hidden)
  assert.match($('transfer').textContent,/正在发送/)
  await advance(1000)
  assert.match($('transfer').textContent,/1 秒/)
  release();await sending
  assert($('transfer').hidden)
  assert($('log').querySelector('.submitted img'))
  w.eval("data.items.push(['user',[{src:'media:fake'}]]);render(data,true)")
  assert.equal(previews().length,0)
  const releaseLate=hold('send')
  const late=send()
  w.eval("data.items.push(['user',['重复 <b>内容</b>']]);render(data,true)")
  releaseLate();await late
  assert.equal(previews().length,0,'history already arrived before acknowledgement')
  w.eval("images=['data:image/webp;base64,YWJj'];preview()")
  w.fetch=async()=>({ok:false,status:400,json:async()=>({error:'附件上传未完成'})})
  await send()
  assert.equal(previews().length,0)
  assert($('transfer').hidden)
  assert.equal($('msg').value,'重复 <b>内容</b>')
  assert.equal(w.eval('images.length'),1)
 },provider)
 for(const provider of providers)await page(async({w,$,reads,advance,hold,run})=>{
  const releaseOld=hold('read')
  w.poll();await advance(0)
  const old=reads.at(-1),releaseNew=hold('read')
  w.pollAfterSend();await advance(0)
  assert.equal(reads.at(-1).provider,provider)
  assert(old.signal.aborted&&!reads.at(-1).signal.aborted)
  // Simulate fetch ignoring the cancellation. Its success must not render
  // stale data or release the lock held by the replacement request.
  run('inProgress');releaseOld();await tick()
  assert.equal($('state').textContent,'已完成')
  const count=reads.length
  await advance(5000);assert.equal(reads.length,count)
  releaseNew();await tick()
  assert.equal($('state').textContent,'运行中')
 },provider)
 await page(async({w,$,sidebars,advance,hold,visible,sideState,failSidebar})=>{
  $('menu').click();await advance(0)
  assert.deepEqual(sidebars.map(s=>s.provider),providers)
  for(const delay of [2000,4000,8000,16000,16000]){
   const count=sidebars.length
   await advance(delay-1);assert.equal(sidebars.length,count)
   await advance(1);assert.equal(sidebars.length,count+3)
  }
  sideState('approval');w.refreshStatuses();await advance(0)
  for(let i=0;i<3;i++){
   const count=sidebars.length
   await advance(1999);assert.equal(sidebars.length,count)
   await advance(1);assert.equal(sidebars.length,count+3)
  }
  const release=hold('sidebar')
  w.refreshStatuses();await advance(0);const count=sidebars.length
  w.refreshStatuses();w.refreshStatuses();await advance(0);assert.equal(sidebars.length,count)
  release();await tick();await advance(0);assert.equal(sidebars.length,count+3)
  visible(false);await advance(60000);assert.equal(sidebars.length,count+3)
  visible(true);await advance(0);assert.equal(sidebars.length,count+6)
  failSidebar(true);w.refreshStatuses();await advance(0)
  for(const delay of [2000,4000,8000,16000,30000,30000]){
   const count=sidebars.length
   await advance(delay-1);assert.equal(sidebars.length,count)
   await advance(1);assert.equal(sidebars.length,count+3)
  }
  const beforeClose=sidebars.length
  $('back').click();await advance(60000);assert.equal(sidebars.length,beforeClose)
 })
 console.log('模拟时钟验证：聊天与侧栏忙闲、退避、前后台、发送与会话切换竞态通过')
}
test().catch(error=>{console.error(error);process.exitCode=1})
