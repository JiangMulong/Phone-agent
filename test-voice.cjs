const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm')
const voice=require('./voice.cjs')
async function ui(apk=false){
 const {JSDOM}=require('jsdom')
 const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
 let Processor,processor,stops=0
 vm.runInNewContext(fs.readFileSync('voice-worklet.js','utf8'),{
  AudioWorkletProcessor:class{constructor(){this.port={}}},registerProcessor:(name,p)=>Processor=p
 })
 let rejectUpload=false,offline=false,rejectInsert=false,native=true,recognized='语音测试',defer
 const calls=[]
 const dom=new JSDOM(html,{url:'http://127.0.0.1:8787/',runScripts:'dangerously',beforeParse(w){
  if(apk){
   Object.defineProperty(w.navigator,'userAgent',{value:'CodexDesk/1 Voice/1 NativeMic/1'})
   w.localStorage.bridge='mock'
  }
  w.TextEncoder=TextEncoder
  Object.defineProperty(w.document,'hidden',{value:false,writable:true})
  w.matchMedia=()=>({matches:false,addEventListener(){}})
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  w.AudioContext=class{
   constructor({sampleRate=24000}={}){this.sampleRate=sampleRate;this.audioWorklet={addModule:async()=>{}}}
   async resume(){}
   async close(){}
   createMediaStreamSource(){return {connect(){}}}
  }
  w.AudioWorkletNode=class{
   constructor(){
    processor=new Processor()
    this.port={postMessage:()=>processor.port.onmessage()}
    processor.port.postMessage=data=>this.port.onmessage({data})
   }
   connect(){}
   disconnect(){}
  }
  w.navigator.mediaDevices={getUserMedia:async()=>({getTracks:()=>[{stop(){stops++}}],getAudioTracks:()=>[{}]})}
  w.fetch=async(_,opts)=>{
   const req=JSON.parse(opts.body);calls.push(req)
   if(rejectUpload&&req.op==='steer')return {ok:false,json:async()=>({error:'ChatGPT 附件上传未完成'})}
   if(defer&&req.op==='steer')await defer
   if(offline&&req.op==='steer')throw new w.TypeError('Failed to fetch')
   if(rejectInsert&&req.claude?.op==='steer')return {ok:false,json:async()=>({error:'该轮尚未启动或已结束'})}
   if(req.op==='voiceCheck'&&!native)return {ok:false,json:async()=>({error:'不支持'})}
   if(req.op==='voiceText'){
    assert(voice.valid(req.audio))
    if(defer)await defer
    return {ok:true,json:async()=>({text:recognized})}
   }
   if(req.op==='send'&&req.continueFrom)return {ok:true,json:async()=>({ok:true,continuedThreadId:'continued'})}
   const row={id:req.op==='read'&&req.id==='continued'?'continued':'demo',title:'test',model:'mock',cwd:'/work',shared:true,online:true}
   return {ok:true,json:async()=>({configured:true,model:'mock',threadId:row.id,threads:[row],rev:row.id,projects:[],items:[],queue:[]})}
  }
 }})
 try{
  const w=dom.window,$=id=>w.document.getElementById(id)
  const wait=()=>new Promise(r=>setTimeout(r,30))
  await wait()
  $('msg').value='draft'
  w.eval("images=['data:image/png;base64,YWJj'];preview()")
  const samples=Float32Array.from({length:24000},(_,i)=>Math.sin(i*2*Math.PI*440/24000)*0.2)
  if(apk){
   const commands=[],port={postMessage:c=>commands.push(c)}
   const event=new w.MessageEvent('message',{data:'codex-recorder'})
   Object.defineProperty(event,'ports',{value:[port]})
   w.dispatchEvent(event)
   const chunk=(id,hz)=>port.onmessage({data:id+':'+hz+':'+Buffer.alloc(hz/5,8).toString('base64')})
   $('voice').click();await wait()
   assert.equal(commands[0],'start:1')
   port.onmessage({data:'1:unavailable'})
   assert($('voiceDialog').open&&!$('voiceRetry').hidden)
   $('voiceRetry').click();await wait()
   chunk(1,48000)
   assert($('voiceText').disabled)
   chunk(2,48000)
   $('voiceCancel').click()
   assert.equal(commands.at(-1),'stop:2')
   $('voice').click();await wait()
   chunk(3,48000)
   w.document.hidden=true;w.document.dispatchEvent(new w.Event('visibilitychange'))
   assert.equal(commands.at(-1),'stop:3')
   assert(!messagesSent())
   function messagesSent(){return calls.some(r=>r.op==='send')}
   w.document.hidden=false
   for(const [i,hz] of [48000,44100,16000].entries()){
    $('voice').click();await wait()
    for(let k=0;k<10;k++)chunk(i+4,hz)
    assert.equal($('voiceStatus').textContent,'录音中 · 1.0 秒')
    $('voiceSend').click();await wait()
    const records=calls.filter(r=>r.op==='send')
    assert.equal(records.length,i+1)
    assert(voice.valid(records.at(-1).audio))
    assert.equal(Buffer.from(records.at(-1).audio.split(',')[1],'base64').length,48044)
   }
   assert.equal(stops,0)
   console.log('模拟原生录音、重试、旧数据隔离、取消、切后台和多采样率通过')
   return
  }
  for(const mode of ['cancel','silent','send']){
   $('voice').click();await wait()
   assert($('voiceDialog').open&&!$('voiceSend').disabled)
   processor.process([[mode==='silent'?new Float32Array(24000):samples]])
   $(mode==='cancel'?'voiceCancel':'voiceSend').click()
   await wait()
   assert(!$('voiceDialog').open)
   assert.equal(calls.filter(r=>r.op==='send').length,mode==='send'?1:0)
  }
  const req=calls.find(r=>r.op==='send')
  assert(voice.valid(req.audio))
  assert(!voice.valid(req.audio.slice(0,-4)))
  assert(!req.text&&!req.images&&req.id==='demo')
  assert.equal($('msg').value,'draft')
  assert.equal($('pics').children.length,1)
  assert.equal(stops,3)
  const messages=()=>calls.map(r=>r.claude||r).filter(r=>r.op==='send')
  for(const mode of ['text','unsupported','empty','cancel','claude']){
   native=mode==='text'
   if(mode==='claude')w.eval("engine='claude'")
   const count=messages().length
   let resolve
   if(mode==='cancel')defer=new Promise(r=>resolve=r)
   recognized=mode==='empty'?'':'语音测试'
   $('voice').click();await wait()
   assert($('voiceDialog').open&&!$('voiceText').disabled)
   assert.equal($('voiceSend').hidden,!native)
   processor.process([[samples]])
   $('voiceText').click();await wait()
   if(resolve){$('voiceCancel').click();resolve();defer=null;await wait()}
   assert(!$('voiceDialog').open)
   if(mode==='cancel'||mode==='empty'){assert.equal(messages().length,count);continue}
   assert.equal(messages().length,count+1)
   assert.deepEqual(messages().at(-1),{op:'send',id:'demo',text:recognized,images:[]})
   assert.equal(calls.some(r=>r.claude?.op==='send'),mode==='claude')
   assert.equal($('msg').value,'draft')
   assert.equal($('pics').children.length,1)
  }
  assert.equal(calls.filter(r=>r.op==='voiceText').length,5)
  assert.equal(calls.filter(r=>r.op==='voiceCheck').length,7)
  w.eval("engine='antigravity'")
  for(const button of ['voiceSend','voiceText']){
   $('voice').click();await wait()
   assert(!$('voiceSend').hidden&&!$('voiceSend').disabled)
   processor.process([[samples]])
   $(button).click();await wait()
   const sent=calls.filter(r=>r.antigravity?.op==='send').at(-1).antigravity
   if(button==='voiceSend')assert(voice.valid(sent.audio)&&sent.model==='mock'&&!sent.text)
   else assert(sent.text===recognized&&!sent.audio)
  }
  assert.equal(calls.filter(r=>r.antigravity?.op==='voiceCheck').length,2)
  native=true
  // Freeze the scheduled read as well as explicit refreshes during this simulated turn.
  w.eval("clearTimeout(pollTimer);poll=async()=>{};data.turn={status:'inProgress',turn_id:'sample',started_at:Date.now()/1000};data.threads[0].health={type:'active'};updateBar()")
  $('msg').value='';w.eval('images=[];updateBar()')
  for(const [provider,button,op] of [['antigravity','voiceText','send'],['codex','voiceSend','send'],['codex','voiceSend','steer'],['codex','voiceText','steer'],['claude','voiceText','steer']]){
   const first=calls.length
   w.eval("engine='"+provider+"';updateBar()")
   $('voice').click();await wait()
   assert.equal($('voiceMode').hidden,provider==='antigravity')
   assert.equal($('voiceQueue').getAttribute('aria-pressed'),'true')
   if(op==='steer')$('voiceSteer').click()
   processor.process([[samples]])
   $(button).click();await wait()
   const requests=calls.slice(first).map(r=>provider==='codex'?r:r[provider]).filter(r=>['send','steer'].includes(r?.op))
   assert.equal(requests.length,1)
   const sent=requests[0]
   assert.equal(sent.op,op)
   assert.equal(sent.turnId,op==='steer'?'sample':undefined)
   if(button==='voiceSend')assert(voice.valid(sent.audio))
   else assert.equal(sent.text,recognized)
  }
  w.eval("engine='codex';data.voiceLimit=6000000;data.mediaBytes=data.voiceLimit-1000;data.hostedMedia=true")
  rejectUpload=true
  $('voice').click();await wait()
  $('voiceSteer').click();processor.process([[samples]]);await wait()
  assert($('voiceRisk').hidden)
  $('voiceSend').click();await wait()
  assert($('voiceDialog').open&&!$('voiceSend').disabled)
  assert.equal($('voiceSteer').getAttribute('aria-pressed'),'true')
  assert.match($('voiceStatus').textContent,/附件上传/)
  rejectUpload=false
  $('voiceSend').click();await wait()
  assert.equal(calls.at(-1).op,'steer')
  w.eval("delete data.hostedMedia")
  $('voice').click();await wait()
  assert($('voiceRisk').hidden)
  processor.process([[samples]]);await wait()
  assert(!$('voiceRisk').hidden&&!$('voiceSend').disabled&&!$('voiceText').disabled)
  assert.match($('voiceRisk').textContent,/建议转文字/)
  $('voiceCancel').click();await wait()
  w.eval("data.mediaBytes=0;data.turn.retrying=true;updateBar()")
  assert.equal($('state').textContent,'重试中')
  const first=calls.length
  $('voice').click();await wait()
  assert($('voiceRisk').hidden)
  $('voiceSteer').click();processor.process([[samples]]);$('voiceSend').click();await wait()
  assert($('voiceDialog').open&&!$('voiceSteer').disabled&&!$('voiceSend').disabled)
  assert.match($('voiceStatus').textContent,/重试/)
  assert(!calls.slice(first).some(r=>['send','steer'].includes(r.op)))
  w.eval('data.turn.retrying=false;updateBar()')
  $('voiceText').click();await wait()
  const resumed=calls.slice(first).filter(r=>['send','steer'].includes(r.op))
  assert.deepEqual(resumed,[{op:'steer',id:'demo',turnId:'sample',text:recognized,images:[],voiceInsert:true}])
  assert(!$('voiceDialog').open&&!w.eval('pending'))
  offline=true
  $('voice').click();await wait()
  $('voiceSteer').click();processor.process([[samples]]);$('voiceSend').click();await wait()
  assert($('voiceDialog').open&&!$('voiceCancel').disabled&&!w.eval('pending'))
  assert.match($('voiceStatus').textContent,/未收到发送确认/)
  const countBeforeRetry=calls.length
  w.confirm=()=>false
  $('voiceSend').click();await wait()
  assert.equal(calls.length,countBeforeRetry)
  offline=false
  w.confirm=()=>true
  $('voiceSend').click();await wait()
  assert.equal(calls.length,countBeforeRetry+1)
  assert(!$('voiceDialog').open)
  let unblock
  defer=new Promise(r=>unblock=r)
  $('voice').click();await wait()
  $('voiceSteer').click();processor.process([[samples]]);$('voiceSend').click();await wait()
  assert(w.eval('pending'))
  w.eval('epoch++')
  unblock();await wait()
  assert(!$('voiceDialog').open&&!w.eval('pending'),'旧发送回执应释放录音窗')
  w.eval("engine='claude';updateBar()")
  const before=calls.length
  defer=new Promise(r=>unblock=r)
  $('voice').click();await wait()
  $('voiceSteer').click();processor.process([[samples]]);$('voiceText').click();await wait()
  w.eval("data.turn.turn_id='another';data.queuePaused=true;updateBar()")
  unblock();await wait()
  assert($('voiceDialog').open&&$('voiceMode').hidden&&!$('voiceText').disabled)
  assert(!calls.slice(before).some(r=>['send','steer'].includes((r.claude||r).op)))
  $('voiceCancel').click()
  w.eval("data.queuePaused=false;updateBar()")
  rejectInsert=true
  $('voice').click();await wait()
  $('voiceSteer').click();processor.process([[samples]]);$('voiceText').click();await wait()
  assert($('voiceDialog').open&&!$('voiceCancel').disabled&&!$('voiceText').disabled)
  assert.match($('voiceHint').textContent,/录音已保留/)
  $('voiceCancel').click()
  assert(!$('voiceDialog').open&&!w.eval('pending'))
  console.log('原音插入、转文字插入、默认排队、轮次变更拦截通过')
  const media=w.navigator.mediaDevices,open=media.getUserMedia
  let attempts=0
  media.getUserMedia=async()=>{attempts++;throw new w.DOMException('Could not start audio source','NotReadableError')}
  $('voice').click();await new Promise(r=>setTimeout(r,730))
  assert.equal(attempts,2)
  assert($('voiceDialog').open&&!$('voiceRetry').hidden)
  assert.match($('voiceHint').textContent,/NotReadableError/)
  media.getUserMedia=open
  $('voiceRetry').click();await wait()
  assert(!$('voiceText').disabled)
  $('voiceCancel').click()
  await assert.rejects(voice.transcribe('invalid'))
  await assert.rejects(voice.check(async()=>({data:[{model:'x',inputModalities:['text']}]}),'x'))
  console.log('双引擎转文字、空结果、取消、静音、WAV 格式、直接发送、草稿隔离和不支持的模型检查通过')
  w.eval("engine='codex';data.voiceLimit=6000000;data.mediaBytes=6100000;data.turn={turn_id:'last',status:'completed'};data.threads[0].health={type:'idle'};updateBar()")
  assert(!$('voiceNext').hidden)
  $('voiceStay').click();assert.equal(w.eval('continueFrom()'),undefined)
  $('voiceStay').click();assert.equal(w.eval('continueFrom()'),'last')
  $('voiceAuto').click();assert($('voiceNext').hidden)
  $('voiceAuto').click();assert(!$('voiceNext').hidden)
  w.eval("data.queue=[['q',['sample']]];updateBar()")
  assert($('voiceNext').hidden)
  w.eval("data.queue=[];updateBar()")
  $('msg').value='keep draft'
  $('voice').click();await wait()
  processor.process([[samples]]);$('voiceSend').click();await wait()
  const auto=calls.filter(r=>r.continueFrom)
  assert.equal(auto.length,1)
  assert.equal(auto[0].continueFrom,'last')
  assert.equal(auto[0].id,'demo')
  assert(voice.validWav(auto[0].audio))
  assert.equal(w.eval('id'),'continued')
  assert.equal(w.eval("drafts.get('codex:demo').text"),'keep draft')
  assert.equal($('msg').value,'')
  console.log('自动续聊目标、保留草稿、单次跳过、偏好及队列保护通过')
  return req.audio
 }finally{dom.window.close()}
}
ui(true).then(()=>ui()).then(url=>process.argv.includes('--cli')&&integration(url)).catch(e=>{console.error(e.message.slice(0,140));process.exitCode=1})

async function integration(url){
 const http=require('node:http'),os=require('node:os')
 const tmp=fs.mkdtempSync(os.tmpdir()+'/voice-test-')
 let sent=false,release
 const hold=new Promise(r=>release=r)
 const server=http.createServer(async(req,res)=>{
  let body=''
  for await(const part of req)body+=part
  if(body.includes('input_audio')&&body.includes(url.split(',')[1].slice(0,80)))sent=true
  await hold
  res.writeHead(400,{'content-type':'application/json'})
  res.end(JSON.stringify({error:{message:'test end',type:'invalid_request_error'}}))
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const base='http://127.0.0.1:'+server.address().port+'/v1'
 fs.writeFileSync(tmp+'/config.toml',`model_provider="localtest"
model="gpt-6.3-astra"
[model_providers.localtest]
name="localtest"
base_url="${base}"
wire_api="responses"
request_max_retries=0
stream_max_retries=0
`)
 const child=require('node:child_process').spawn('codex',['app-server'],{cwd:tmp,env:{PATH:process.env.PATH,HOME:tmp,CODEX_HOME:tmp,TMPDIR:tmp,PREFIX:process.env.PREFIX},stdio:['pipe','pipe','ignore']})
 const done=new Promise(r=>child.on('exit',r))
 const replies=new Map()
 let id=0
 const send=m=>child.stdin.write(JSON.stringify(m)+'\n')
 const call=(method,params)=>new Promise((resolve,reject)=>{
  replies.set(++id,{resolve,reject,method});send({id,method,params})
 })
 require('node:readline').createInterface({input:child.stdout}).on('line',line=>{
  const msg=JSON.parse(line),p=replies.get(msg.id)
  if(p){replies.delete(msg.id);if(msg.error)p.reject(Error(p.method+' failed '+msg.error.code));else p.resolve(msg.result)}
 })
 const timeout=new Promise((_,reject)=>setTimeout(()=>reject(Error('local CLI timeout')),20000).unref())
 try{
  await Promise.race([timeout,(async()=>{
   await call('initialize',{clientInfo:{name:'voice_test',version:'1'},capabilities:{experimentalApi:true}})
   send({method:'initialized'})
   const {thread,modelProvider}=await call('thread/start',{cwd:tmp,ephemeral:true,modelProvider:'localtest',model:'gpt-6.3-astra',sandbox:'read-only'})
   assert.equal(modelProvider,'localtest')
   const {turn}=await call('turn/start',{threadId:thread.id,input:[{type:'audio',url}]})
   for(let i=0;i<80&&!sent;i++)await new Promise(r=>setTimeout(r,100))
   assert(sent,'未在回环模型请求中找到音频')
   const result=await call('turn/steer',{threadId:thread.id,expectedTurnId:turn.id,input:[{type:'audio',url}],clientUserMessageId:crypto.randomUUID()})
   assert.equal(result.turnId,turn.id)
   console.log('隔离 Codex CLI 已发送原音并接受同一轮次的原音插入')
  })()])
 }finally{
  release();child.kill();await done;server.close();fs.rmSync(tmp,{recursive:true,force:true})
 }
}
