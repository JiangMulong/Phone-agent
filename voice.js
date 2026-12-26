(()=>{
 const dialog=$('voiceDialog'),send=$('voiceSend'),asText=$('voiceText'),cancel=$('voiceCancel'),status=$('voiceStatus')
 const retry=$('voiceRetry'),hint=$('voiceHint')
 const risk=$('voiceRisk')
 function updateRisk(s){
  if(!risk||!data?.voiceLimit||!s.model||s.submit)return
  const frames=Math.ceil((s.length+156)/480)
  const encoded=s.opus?22+4*Math.ceil((91+frames*51+27*Math.ceil(frames/50))/3):s.mp3?(Math.ceil(s.length/576)+2)*192+23:4*Math.ceil((44+2*s.length)/3)+22
  const bytes=(data.mediaBytes||0)+(data.hostedMedia?0:encoded)
  const size=(bytes/1e6).toFixed(1)
  if(bytes<data.voiceLimit||s.warnedSize===size)return
  s.warnedSize=size
  risk.textContent=s.continueFrom?'本次会在新对话中发送，只带最近文字摘录，不带旧附件。':'累计附件编码后约 '+size+' MB。重连可能超时，建议转文字。压缩上下文仍可能保留附件。'
  risk.hidden=false
 }
 const mode=$('voiceMode'),queue=$('voiceQueue'),steer=$('voiceSteer')
 function canInsert(s){
  const thread=data?.threads.find(t=>t.id===s.id)
  return engineOptions[s.provider].steer&&thread?.shared&&thread.health?.type==='active'&&
   s.turnId&&data.turn?.turn_id===s.turnId&&data.turn.status==='inProgress'&&!$('steer').disabled
 }
 function selectMode(insert){
  if(!session||session.submit)return
  session.insert=insert
  queue.setAttribute('aria-pressed',String(!insert))
  steer.setAttribute('aria-pressed',String(insert))
  asText.textContent=insert?'转文字插入':'转文字发送'
  send.textContent=insert?'插入原音':'发送原音'
 }
 queue.onclick=()=>selectMode(false)
 steer.onclick=()=>selectMode(true)
 const rate=24000,limit=rate*60
 let session,port,serial=0
 window.addEventListener('message',e=>{
  if(!nativeApp||e.data!=='codex-recorder'||(e.source!==null&&e.source!==window)||!e.ports?.length)return
  port=e.ports[0]
  port.onmessage=event=>{
   const s=session
   if(!s?.nativeId||s.ready||s.port!==e.ports[0])return
   const [key,value,pcm]=event.data.split(':')
   if(key!==s.nativeId)return
   if(value==='limit')return ready(s)
   if(!pcm)return problem(s,({denied:'请在应用权限中允许 Codex 录音',closed:'录音已中断',busy:'麦克风正在使用中'})[value]||'系统录音失败，请检查麦克风 ('+value+')')
   if(!valid(s))return problem(s,'页面或对话已切换，请重试')
   s.requesting=false
   s.hz=Number(value)
   const binary=atob(pcm)
   const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0))
   receive(s,new Int16Array(bytes.buffer))
   asText.disabled=false;send.disabled=!s.model
  }
 })
 function wav(chunks,length){
  const bytes=new Uint8Array(44+length*2),h=new DataView(bytes.buffer)
  const tag=(at,s)=>bytes.set(new TextEncoder().encode(s),at)
  const u16=(at,n)=>h.setUint16(at,n,true),u32=(at,n)=>h.setUint32(at,n,true)
  tag(0,'RIFF');u32(4,bytes.length-8);tag(8,'WAVEfmt ');u32(16,16)
  u16(20,1);u16(22,1);u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16)
  tag(36,'data');u32(40,length*2)
  let i=44
  for(const chunk of chunks)for(const sample of chunk){h.setInt16(i,sample,true);i+=2}
  let binary=''
  for(let n=0;n<bytes.length;n+=8192)binary+=String.fromCharCode(...bytes.subarray(n,n+8192))
  return 'data:audio/wav;base64,'+btoa(binary)
 }
 function release(s){
  clearTimeout(s.timer);clearTimeout(s.startup)
  if(s.port){s.port.postMessage('stop:'+s.nativeId);s.port=null}
  s.stream?.getTracks().forEach(t=>t.stop())
  s.stream=null
  s.node?.disconnect()
  if(s.context?.state!=='closed')s.context?.close().catch(()=>{})
 }
 function finish(s,message){
  if(session!==s)return
  session=null;release(s)
  dialog.close()
  if(message)warn(message)
 }
 function valid(s){
  return s===session&&dialog.open&&engine===s.provider&&s.id===id&&s.epoch===epoch&&data?.threadId===id&&!document.hidden
 }
 function ready(s){
  if(s.ready)return
  s.ready=true;release(s)
  status.textContent='已录制 '+(s.length/rate).toFixed(1)+' 秒'
  send.disabled=!s.model;asText.disabled=false
 }
 function keepRecording(s,retrying=false){
  s.submit=false
  if(retrying){
   steer.disabled=queue.disabled=false
   status.textContent='Codex 正在重试模型请求，未插入'
   hint.textContent='录音已保留。可等待恢复后再插入，或选择排队。'
   send.disabled=!s.model;asText.disabled=cancel.disabled=false
   return
  }
  selectMode(false)
  mode.hidden=true
  send.disabled=!s.model;asText.disabled=cancel.disabled=false
  status.textContent=data.queuePaused?'队列已暂停，语音未发送':'当前任务已变化，未插入'
  hint.textContent='录音已保留，不会自动发送。可重新选择发送或取消。'
 }
 function disconnected(s){
  s.submit=false
  if(s.sending)s.unconfirmed=true
  steer.disabled=queue.disabled=false
  send.disabled=!s.model;asText.disabled=cancel.disabled=false
  status.textContent=s.unconfirmed?'未收到发送确认':'连接中断，未发送'
  hint.textContent=s.unconfirmed?'录音已保留。消息可能已送达，重发可能重复。':'录音已保留，恢复连接后可手动重试。'
 }
 async function transmit(s){
  if(!valid(s))return finish(s,'对话状态已变化，语音未发送')
  if(pending||failed||!rev)return disconnected(s)
  if(s.length<rate/4||!s.sound)return finish(s,'录音太短或没有声音，未发送')
  if(data.queuePaused||s.insert&&!canInsert(s))return keepRecording(s)
  if(s.insert&&data.turn.retrying)return keepRecording(s,true)
  const audio=wav(s.chunks,s.length)
  send.disabled=asText.disabled=true
  try{
   let body={id:s.id,model:s.model,audio}
   if(s.asText){
    status.textContent='正在本机转文字…'
    const {text}=await api('voiceText',{id:s.id,audio},s.provider)
    if(!valid(s))return finish(s,'对话状态已变化，未发送')
    if(pending||failed||!rev)return disconnected(s)
    if(!text?.trim())return finish(s,'没有识别出文字，未发送')
    body={id:s.id,text,images:[]}
   }
   if(data.queuePaused||s.insert&&!canInsert(s))return keepRecording(s)
   if(s.insert&&data.turn.retrying)return keepRecording(s,true)
   if(s.insert){
    body.turnId=s.turnId
    if(s.provider==='codex'&&s.asText)body.voiceInsert=true
   }
   if(!s.insert){
    if(s.continueFrom!==continueFrom())return keepRecording(s)
    body.continueFrom=s.continueFrom
   }
   s.sending=pending=true
   cancel.disabled=true;status.textContent=body.audio?'正在发送语音，等待确认…':'正在发送…';updateBar()
   const current=await messageManager.send(s.insert?'steer':'send',body,()=>{
    finish(s,s.insert?(s.provider==='claude'?'已提交补充消息':'Codex 已接收补充消息，等待模型处理'):'语音已提交')
   })
   if(!current)finish(s)
  }catch(e){
   if((e.unconfirmed&&s===session)||(valid(s)&&messageManager.uncertain(e)))return disconnected(s)
   if(valid(s)&&s.insert&&e.message==='Codex 正在重试模型请求，未插入')return keepRecording(s,true)
   if(valid(s)&&s.insert&&/正在压缩上下文|当前任务已结束或已切换，未插入|该轮尚未启动或已结束/.test(e.message))return keepRecording(s)
   if(valid(s)&&/附件|ChatGPT 登录账号/.test(e.message)){
    s.submit=false
    steer.disabled=queue.disabled=false
    send.disabled=!s.model;asText.disabled=cancel.disabled=false
    status.textContent=e.message
    hint.textContent='录音已保留，可重试或转文字。'
    return
   }
   if(valid(s)&&(s.continueFrom||/压缩.*未发送|原音压缩失败|原音编码不完整/.test(e.message))){
    keepRecording(s);status.textContent=e.message;return
   }
   finish(s,e.message)
  }
  finally{if(s.sending){s.sending=pending=false;updateBar()}}
 }
 // Carry fractional sample boundaries across chunks, including 44.1 kHz devices.
 function resample(s,chunk){
  const hz=s.hz||s.context.sampleRate
  if(hz===rate)return chunk
  const out=new Int16Array(Math.ceil(chunk.length*rate/hz)+1)
  let n=0
  for(const x of chunk){
   let left=rate
   while(left>0){
    const weight=Math.min(hz-s.phase,left)
    s.sum+=x*weight;s.phase+=weight;left-=weight
    if(s.phase===hz){out[n++]=Math.round(s.sum/hz);s.phase=s.sum=0}
   }
  }
  return out.subarray(0,n)
 }
 function receive(s,chunk){
  if(s!==session||s.ready)return
  if(!chunk){ready(s);if(s.submit)transmit(s);return}
  clearTimeout(s.startup)
  const part=resample(s,chunk).subarray(0,limit-s.length)
  s.chunks.push(part);s.length+=part.length
  updateRisk(s)
  if(!s.sound)s.sound=part.some(x=>Math.abs(x)>45)
  status.textContent='录音中 · '+(s.length/rate).toFixed(1)+' 秒'
  if(s.length===limit){ready(s);if(s.submit)transmit(s)}
 }
 function problem(s,message){
  if(session!==s||s.ready)return
  session=null;release(s)
  mode.hidden=true
  if(risk)risk.hidden=true
  status.textContent='未能录音'
  hint.textContent=message
  send.hidden=asText.hidden=true
  retry.hidden=cancel.disabled=false
  cancel.textContent='关闭'
 }
 async function openMic(s){
  for(let attempt=0;attempt<2;attempt++){
   try{return await navigator.mediaDevices.getUserMedia({audio:true})}
   catch(e){
    if(e.name!=='NotReadableError'||attempt||!valid(s))throw e
    status.textContent='麦克风暂时不可用，正在重试…'
    await new Promise(resolve=>setTimeout(resolve,650))
    if(!valid(s))throw e
   }
  }
 }
 async function capture(s){
  const ctx=s.context
  if(ctx.audioWorklet&&window.AudioWorkletNode){
   try{
    await ctx.audioWorklet.addModule('/voice-worklet.js')
    if(!valid(s))return
    const node=new AudioWorkletNode(ctx,'voice-recorder')
    node.port.onmessage=e=>receive(s,e.data)
    node.onprocessorerror=()=>problem(s,'录音处理失败，请重试')
    return node
   }catch(e){if(!ctx.createScriptProcessor)throw e}
  }
  const node=ctx.createScriptProcessor(2048,1,1)
  node.onaudioprocess=e=>{
   const samples=e.inputBuffer.getChannelData(0)
   receive(s,Int16Array.from(samples,x=>Math.round(Math.max(-1,Math.min(1,x))*32767)))
  }
  return node
 }
 $('voice').onclick=retry.onclick=async()=>{
  if(!messageManager)return warn($('messageNotice').textContent)
  if(pending||session)return
  if(!id||!rev||data?.threadId!==id||failed)return warn('请先连接对话')
  if(engineOptions[engine].apiSettings&&!data.configured)return configureClaude()
  if(engineOptions[engine].apiSettings&&data.endpointChanged)return warn('API 地址已更换，请新建对话')
  if(nativeApp&&!navigator.userAgent.includes('Voice/1'))return warn('请覆盖安装 Codex 1.4 或更新版以启用麦克风')
  const s=session={id,provider:engine,epoch,chunks:[],length:0,phase:0,sum:0,requesting:true}
  if(risk){risk.hidden=true;risk.textContent=''}
  s.turnId=data.turn?.turn_id
  s.continueFrom=continueFrom()
  mode.hidden=!canInsert(s)
  steer.disabled=queue.disabled=false
  selectMode(false)
  warn('');status.textContent='正在开启麦克风…'
  retry.hidden=send.hidden=send.disabled=asText.disabled=true
  asText.hidden=cancel.disabled=false;cancel.textContent='取消'
  hint.textContent='最长 60 秒。中文在本机识别，仅发送文字。'
  if(!dialog.open)dialog.showModal()
  try{
   if(nativeApp&&navigator.userAgent.includes('NativeMic/1')){
    if(!port)return problem(s,'系统录音尚未连接，请刷新界面后重试')
    s.nativeId=String(++serial);s.port=port
    s.startup=setTimeout(()=>problem(s,'未收到系统录音数据，请确认麦克风权限后重试'),20000)
    port.postMessage('start:'+s.nativeId)
   }else{
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)return problem(s,'此浏览器不支持录音，请更新 Chrome 或系统 WebView')
    s.stream=await openMic(s)
    s.requesting=false
    if(!valid(s)){release(s);return problem(s,'页面或对话已切换，请重试')}
    s.stream.getAudioTracks()[0].onended=()=>problem(s,'麦克风已断开，请重试')
    status.textContent='正在启动录音…'
    s.startup=setTimeout(()=>problem(s,'未收到麦克风数据，请检查录音权限后重试'),6000)
    s.context=new AudioContext()
    const [node]=await Promise.all([capture(s),s.context.resume()])
    if(!valid(s))return problem(s,'页面或对话已切换，请重试')
    s.node=node
    s.context.createMediaStreamSource(s.stream).connect(node)
    node.connect(s.context.destination)
    status.textContent='录音中 · 0 秒';asText.disabled=false
    s.timer=setTimeout(()=>{if(!s.ready)ready(s)},61000)
   }
   if(engineOptions[s.provider].voiceCheck){
    const cfg=await api('voiceCheck',{id},s.provider).catch(e=>{
     if(valid(s)&&!s.submit&&s.provider==='antigravity')hint.textContent=(e.message||'无法检查原音能力')+'。可在本机转文字发送。'
     return null
    })
    if(!valid(s)||s.submit||!cfg?.model)return
    s.model=cfg.model;s.mp3=cfg.codec==='mp3';s.opus=cfg.codec==='opus'
    updateRisk(s)
    send.hidden=false;send.disabled=asText.disabled
    hint.textContent=s.opus||s.mp3?'最长 60 秒。原音自动压缩为 '+(s.opus?'Opus':'MP3')+'，也可在本机转文字。':'最长 60 秒。可直接发送原音，或在本机识别中文后仅发送文字。'
   }
  }catch(e){
   const app=nativeApp?'Codex':'Chrome'
   const message={
    NotAllowedError:'请在系统设置 → 应用 → '+app+' → 权限中允许麦克风，再重试。',
    NotFoundError:'找不到麦克风，请检查录音设备。',
    NotReadableError:'无法打开麦克风。请检查系统麦克风开关、录音权限，结束通话或其他录音后重试。'
   }[e.name]||'录音启动失败'
   problem(s,message+' ('+e.name+' · '+e.message+')')
  }
 }
 send.onclick=()=>end(false)
 asText.onclick=()=>end(true)
 function end(textOnly){
  const s=session
  if(!s||s.sending||s.submit)return
  if(!textOnly&&!s.model)return
  if(s.unconfirmed&&!confirm('上次没有收到发送确认，可能已送达。确定要重复发送吗？'))return
  steer.disabled=queue.disabled=true
  s.asText=textOnly;s.submit=true
  if(s.ready)return transmit(s)
  send.disabled=asText.disabled=true
  if(s.nativeId||!s.node.port)return receive(s,null)
  s.node.port.postMessage('stop')
  clearTimeout(s.timer)
  s.timer=setTimeout(()=>{if(!s.ready)finish(s,'录音中断，未发送')},2500)
 }
 function abort(){if(session&&!session.sending)finish(session)}
 cancel.onclick=()=>session?abort():dialog.close()
 dialog.onclose=()=>{if(!dialog.open)abort()}
 dialog.oncancel=e=>{if(session?.sending)e.preventDefault();else abort()}
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&!session?.requesting)abort()})
 window.addEventListener('pagehide',abort)
})()
