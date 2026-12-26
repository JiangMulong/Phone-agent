const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'chat-files-'))
const old=process.env.HOME
process.env.HOME=root
const local=require('./chat-files.cjs')
const documents=[{name:'同名.pdf',base64:'AP8B'},{name:'同名.pdf',base64:'YQ=='}]
const request={id:randomUUID(),op:'sendFiles',documents,text:''}
function check(text,stateDir){
 const files=text.split('\n').filter(line=>line.includes(' → ')).map(line=>line.split(' → ')[1].replace('/root/mobile-state',stateDir))
 assert.equal(files.length,2)
 assert.notEqual(files[0],files[1])
 for(const [i,file] of files.entries()){
  assert(file.startsWith(root+'/'))
  assert.equal(fs.readFileSync(file).toString('base64'),documents[i].base64)
  assert.equal(fs.statSync(file).mode&0o777,0o600)
 }
 assert(!local.display(text).includes('/uploads/'))
 return files[0]
}
async function cli(name){
 const jobs=[]
 const api=require('./'+name+'.cjs').create({root:root+'/'+name,command:'mock',scratch:root+'/work',projects:()=>[],start:opts=>{
  jobs.push(opts);return {done:new Promise(resolve=>opts.end=resolve),insert:text=>{opts.inserted=text}}
 }})
 if(name==='claude')await api({op:'ccSave',url:'https://example.org',key:'test-only',model:'test'})
 const {threadId:id}=await api({op:'new'})
 const send={...request,id}
 await api(send)
 const job=jobs[0],first=check(job.text,job.stateDir)
 const read=()=>api({op:'read',id})
 const view=await read()
 assert.match(view.items[0][1][0],/📎 同名.pdf/)
 assert(!JSON.stringify(view.items).includes('/uploads/'))
 const receipt=await api({...send,text:'排队'})
 assert.equal(receipt.queueId,(await read()).queue[0][0])
 assert.match((await read()).queue[0][1][0],/排队/)
 const insert={...send,op:'steerFiles',turnId:view.turn.turn_id}
 if(name==='claude')check((await api(insert),job.inserted),job.stateDir)
 else await assert.rejects(api(insert),/不支持/)
 job.end();await new Promise(setImmediate)
 const queue=(await read()).queue
 await api({op:'cancel',id,qid:queue[0][0]})
 await api({op:'delete',id,confirmId:id})
 assert(!fs.existsSync(first))
}
async function codex(){
 // Supply the adapter's dependencies, never open an actual database or socket.
 const Module=require('node:module'),load=Module._load
 const {id}=request
 let sent,reject=false,status='idle'
 const rpc=async(op,args)=>{
  if(op==='thread/loaded/list')return {data:[id]}
  if(op==='thread/read')return {thread:{model:'mock',status:{type:status}}}
  if(op==='thread/name/set')return {}
  assert.equal(op,status==='idle'?'turn/start':'thread/queue/add');assert.equal(args.threadId,id);sent=args.input
  if(reject)throw Object.assign(Error('拒绝'),{rpcCode:1})
  if(status==='active')return {queuedSubmission:{id:'mock-queue'}}
 }
 rpc.prompts=async()=>[]
 const db={prepare:()=>({get:()=>undefined,all:()=>[{id,cwd:root,title:'test',stamp:0}]})}
 let api
 try{
  Module._load=function(name,...args){
   if(name==='node:sqlite')return {}
   if(name==='./rpc.cjs')return rpc
   return load.call(this,name,...args)
  }
  api=require('./codex.cjs').createAdapter(db,db,'',rpc).api
 }finally{Module._load=load}
 const dispatch=require('./engine-router.cjs')(()=>assert.fail('不应转发至 CLI'),()=>({api}))
 await dispatch(request)
 const first=check(sent[0].text)
 await dispatch({...request,text:'请阅读文档'})
 assert(sent[0].text.startsWith('请阅读文档\n'))
 check(sent[0].text)
 status='active'
 assert.equal((await dispatch(request)).queueId,'mock-queue')
 check(sent[0].text)
 reject=true
 await assert.rejects(dispatch(request),/拒绝/)
 assert.equal(fs.readdirSync(path.dirname(path.dirname(first))).length,3)
 local.remove(root+'/.local/share/phone-agent/codex-documents',id)
 assert(!fs.existsSync(first))
}
async function composer(){
 const html=fs.readFileSync('mobile.html','utf8'),vm=require('node:vm')
 const element=()=>({children:[],append(b){this.children.push(b)},replaceChildren(){this.children=[]},setAttribute(){},showModal(){this.open=true},close(){this.open=false},click(){}})
 const ui={},$=id=>ui[id]??=element(),calls=[]
 let fail=true,reads=0
 const ctx={$,el:element,attachmentPolicy:require('./attachment-policy.js'),nativeApp:false,engine:'codex',engineOptions:{codex:{}},id:'demo',epoch:0,rev:'r',pending:false,failed:false,
  images:[],docs:[],msg:{value:'',oninput(){}},layoutComposer(){},updatePictureRisk(){},updateBar(){},warn(){},continueFrom(){},followContinuation(){},poll(){},pollAfterSend(){},transferStatus:()=>()=>{},data:{items:[],queue:[]},log:element(),setTimeout:()=>0,
  FileReader:class{readAsDataURL(){reads++;this.result='data:application/pdf;base64,YQ==';this.onload()}},
  api:async(...args)=>{calls.push(args);if(fail)throw Error('模拟失败')}}
 vm.runInNewContext(fs.readFileSync('messages.js','utf8')+'\nconst messageManager=chatMessages',ctx)
 vm.runInNewContext(html.slice(html.indexOf('function preview(){'),html.indexOf("$('send').onclick=")),ctx)
 const pick=async()=>{
  $('add').onclick()
  $('docInput').files=[{name:'test.pdf',size:1}];await $('docInput').onchange()
 }
 await pick();assert.equal(reads,0);$('draftFiles').children[0].onclick();assert.equal(ctx.docs.length,0)
 await pick();await ctx.submitMessage('send');assert.equal(ctx.docs.length,1)
 assert.equal(calls[0][0],'sendFiles');assert.equal(calls[0][1].documents[0].base64,'YQ==')
 fail=false;await ctx.submitMessage('send');assert.equal(ctx.docs.length,0)
 $('add').onclick();ctx.epoch++;await $('docInput').onchange();assert.equal(ctx.docs.length,0)
 console.log('输入栏选择、移除、发送失败保留、成功清空、切换保护通过（模拟 DOM）')
}
async function test(){
 await composer()
 for(const extra of [{id:'../bad'},{documents:[{name:'../test',base64:'YQ=='}]},{documents:[{name:'x',base64:'!'}]},{documents:Array(6).fill(documents[0])},{continueFrom:'old'},{documents:[{name:'big',base64:'A'.repeat(13333336)}]}])assert.throws(()=>local.prepare({...request,...extra}))
 await cli('claude');await cli('antigravity');await codex()
 assert.deepEqual(fs.readdirSync(root+'/work'),[])
 console.log('三引擎文件发送、队列、插入限制、同名隔离、拒收回滚、删除清理通过（模拟 CLI 和 Codex RPC）')
}
test().finally(()=>{process.env.HOME=old;fs.rmSync(root,{recursive:true,force:true})})
