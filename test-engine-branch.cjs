const assert=require('node:assert/strict')
const fs=require('node:fs')
const {create}=require('./claude.cjs')
const {context,stage}=require('./branches.cjs')
const {createHash}=require('node:crypto')
const root=fs.mkdtempSync(process.env.HOME+'/engine-branch-')
const originalHome=process.env.HOME
process.env.HOME=root
const wait=()=>new Promise(setImmediate)
async function run(agy){
 const {create}=agy?require('./antigravity.cjs'):require('./claude.cjs')
 const work=root+(agy?'/agy':'/claude'),scratch=work+'/scratch'
 const history=[['user',['old question @{not-a-real-skill}']],['agent','old answer']]
 const branch={name:'test branch',items:history}
 const calls=[]
 const options={root:work,scratch,projects:()=>[],command:'mock',
  start:opts=>{
   let finish
   const done=new Promise(resolve=>finish=resolve)
   calls.push({opts,async end(ok){
    opts.onEvent({type:'result',is_error:!ok,result:ok?'new answer':''})
    finish(ok?0:1)
    await wait()
   }})
   if(agy)opts.onEvent({type:'session',id:'test-session'})
   return {done,stop(){finish(1)}}
  }}
 let api=create(options)
 if(!agy)await api({op:'ccSave',url:'https://example.org',key:'test-only',model:'sample'})
 await assert.rejects(api({op:'branch',branch:{...branch,items:[['step','not a message']]}}),/分支/)
 assert.equal((await api({op:'sidebar'})).threads.length,0)
 const {threadId:id}=await api({op:'branch',branch})
 const read=()=>api({op:'read',id,lazyMedia:true})
 const send=(text,images)=>api({op:'send',id,text,images})
 const raw=()=>JSON.parse(fs.readFileSync(work+'/sessions/'+id,'utf8'))
 assert.deepEqual(raw().items,[])
 assert.equal(calls.length,0)
 api=create(options)
 const initial=await read()
 assert.equal(initial.threads[0].title,branch.name)
 assert.equal(initial.branchCount,history.length)
 assert.deepEqual(initial.items,history)
 assert(!initial.turn)
 assert((await api({op:'read',id,lazyMedia:true,rev:initial.rev})).same)
 await send('first')
 assert.equal(calls[0].opts.previousChat,context(branch))
 assert.equal(calls[0].opts.text,agy?'first':context(branch)+'\n\n本轮请求：\nfirst')
 assert.deepEqual(raw().items,[['user',['first']]])
 await calls[0].end(false)
 // A session allocation alone does not prove the provider received the prompt.
 api=create(options)
 await send('retry')
 assert.equal(calls[1].opts.previousChat,context(branch))
 await send('queued')
 await calls[1].end(true)
 assert.equal(calls.length,3)
 assert.equal(calls[2].opts.previousChat,undefined)
 assert.equal(calls[2].opts.text,'queued')
 await calls[2].end(true)
 api=create(options)
 assert.equal((await read()).threads[0].title,branch.name)
 assert.deepEqual((await read()).items.slice(0,2),history)
 assert(!JSON.stringify(raw().items).includes('old answer'))
 assert(!JSON.stringify((await api({op:'sidebar'}))).includes('old answer'))
 const image='data:image/png;base64,'+'A'.repeat(3000000)
 await send('with media',[image,image])
 assert.equal(calls[3].opts.previousChat,undefined)
 await calls[3].end(true)
 const {continuedThreadId}=await api({op:'send',id,continueFrom:(await read()).turn.turn_id,text:'continue'})
 assert(continuedThreadId)
 assert(calls[4].opts.previousChat.includes('old answer'))
 assert(!calls[4].opts.previousChat.includes('base64,'))
 await calls[4].end(true)
 const normal=await api({op:'new'})
 assert.equal((await api({op:'read',id:normal.threadId})).branchCount,0)
}
function audioFixture(){
 const wav=Buffer.alloc(12044)
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
 wav.writeUInt32LE(24000,24);wav.writeUInt32LE(48000,28)
 wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
 return 'data:audio/wav;base64,'+wav.toString('base64')
}
const oldImage='data:image/png;base64,YWJj',newImage='data:image/webp;base64,ZGVm',oldAudio=audioFixture()
const hash=url=>createHash('sha256').update(url).digest('hex')
async function mediaBranch(api,urls){
 const byHash=new Map(urls.map(url=>[hash(url),url]))
 const parts=urls.map(url=>({[url.startsWith('data:image/')?'src':'audio']:'media:'+hash(url),bytes:url.length}))
 const branch={name:'media branch',items:[['user',['old message',...parts]],['agent','old reply']]}
 const staged=await stage(branch,async ref=>({url:byHash.get(ref.replace(/^media:/,''))}))
 try{return (await api({op:'branch',branch,branchStage:staged.token})).threadId}
 finally{staged.cleanup()}
}
async function claudeMedia(){
 const work=root+'/claude-media',calls=[]
 const options={root:work,scratch:work+'/scratch',projects:()=>[],start:opts=>{
  calls.push(opts)
  opts.onEvent({type:'result',is_error:calls.length===1,result:'sample'})
  return {done:Promise.resolve(0)}
 }}
 let api=create(options)
 await api({op:'ccSave',url:'https://example.org',key:'test-only',model:'sample'})
 const invalid={name:'incomplete',items:[['user',[{src:'media:'+hash(oldImage)}]]]}
 const staged=await stage(invalid,async()=>({url:oldImage}))
 try{
  invalid.items[0][1].push({src:'media:'+hash(newImage)})
  await assert.rejects(api({op:'branch',branch:invalid,branchStage:staged.token}))
  assert.deepEqual((await api({op:'sidebar'})).threads,[])
  if(fs.existsSync(work+'/images'))assert.deepEqual(fs.readdirSync(work+'/images'),[])
 }finally{staged.cleanup()}
 const id=await mediaBranch(api,[oldImage,oldAudio])
 api=create(options)
 const read=()=>api({op:'read',id,lazyMedia:true})
 const first=await read()
 assert.equal(first.branchMediaBytes,0)
 assert.equal(first.branchAudioSupported,false)
 assert(!JSON.stringify(first).includes('base64,'))
 assert.equal(first.items[0][1][2].audio,'media:'+hash(oldAudio))
 assert.equal((await api({op:'media',id,ref:hash(oldAudio)})).url,oldAudio)
 assert(!fs.readFileSync(work+'/sessions/'+id,'utf8').includes('base64,'))
 for(const text of ['first','retry','next']){
  await api({op:'send',id,text,images:[newImage]})
  await wait()
  const sent=calls.at(-1)
  assert.deepEqual(sent.images,text==='next'?[newImage]:[oldImage,newImage])
  assert(!sent.text.includes('base64,')&&!sent.audio)
  const v=await read()
  assert.equal(v.branchMediaBytes,text==='first'?0:oldImage.length)
  assert.equal(v.items.filter(item=>item[0]==='user').at(-1)[1].length,2)
 }
 const replay=await mediaBranch(api,[oldImage,oldAudio])
 await api({op:'send',id:replay,text:'exclude',images:[],includeBranchMedia:false})
 await wait()
 assert.equal(calls.at(-1).images.length,0)
 assert.equal((await api({op:'media',id:replay,ref:hash(oldImage)})).url,oldImage)
 const second=await mediaBranch(api,[oldImage,oldAudio])
 await api({op:'send',id:second,text:'new images first',images:Array(5).fill(newImage)})
 await wait()
 assert.deepEqual(calls.at(-1).images,Array(5).fill(newImage))
 await api({op:'delete',id,confirmId:id})
 assert.equal((await api({op:'media',id:second,ref:hash(oldAudio)})).url,oldAudio)
}
async function agyMedia(){
 const work=root+'/agy-media',command=root+'/mock-acp'
 fs.writeFileSync(command,`#!${process.execPath}
const fs=require('node:fs')
const sessionId='sample'
const emit=x=>console.log(JSON.stringify({jsonrpc:'2.0',...x}))
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method,params}=JSON.parse(line)
 const reply=result=>emit({id,result})
 const mode=fs.readFileSync('../mode','utf8')
 if(method==='initialize')return reply({agentCapabilities:{promptCapabilities:{image:true,audio:mode!=='no-audio'}}})
 if(method==='session/new')return reply({sessionId,models:{currentModelId:mode==='other'?'other':'gemini-demo'}})
 if(method==='session/prompt'){
  fs.writeFileSync('../prompt',JSON.stringify(params.prompt.map(p=>p.mimeType||p.type)))
  emit({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}})
  reply({stopReason:'end_turn'})
 }
})
`,{mode:0o700})
 const api=require('./antigravity.cjs').create({root:work,scratch:work+'/scratch',command,projects:()=>[]})
 for(const mode of ['mixed','other','no-audio','new-audio']){
  const id=await mediaBranch(api,[oldAudio,oldImage])
  fs.writeFileSync(work+'/mode',mode)
  const voice=mode==='new-audio'
  await api({op:'send',id,...(voice?{model:'default',audio:oldAudio}:{text:'new message',images:[newImage]})})
  for(let i=0;i<200&&api.activeCount();i++)await new Promise(r=>setTimeout(r,25))
  const v=await api({op:'read',id,lazyMedia:true})
  assert.equal(v.turn.status,'completed')
  const historyAudio=mode==='mixed'||voice
  const expected=['text','image/png',...(historyAudio?['audio/wav']:[]),'text',voice?'audio/ogg':'image/webp']
  assert.deepEqual(JSON.parse(fs.readFileSync(work+'/prompt','utf8')),expected)
  assert.equal(v.branchMediaBytes,oldImage.length+(historyAudio?oldAudio.length:0))
  assert.equal((await api({op:'media',id,ref:hash(oldAudio)})).url,oldAudio)
 }
}
;(async()=>{
 try{
  await run(false);await run(true);await claudeMedia();await agyMedia()
  console.log('Claude Code 与 Antigravity 分支附件持久化、图音混合、能力降级、首次发送、失败重试、队列及自动续聊模拟通过')
 }finally{process.env.HOME=originalHome;fs.rmSync(root,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})
