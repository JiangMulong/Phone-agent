const {JSDOM}=require('jsdom')
const fs=require('node:fs'),assert=require('node:assert/strict')
const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
const calls=[],requests=[]
let configured=false,failClaude='',mixed=false
const routes=[]
const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
 w.matchMedia=()=>({matches:false,addEventListener(){}})
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
 w.fetch=async(_,opts)=>{
  const body=JSON.parse(opts.body)
  const cc=body.op==='claude',req=cc?body.claude:body
  calls.push(req.op);requests.push(req)
  routes.push([cc?'claude':'codex',req.op,req.id])
  if(req.op==='fileList'||req.op==='filePreview'){
   const result=require('./preview/index.cjs').preview(__dirname,req.file,req.op==='fileList')
   return {ok:true,json:async()=>result}
  }
  if(cc&&req.op===failClaude)throw Error('mock unavailable')
  const id=req.op==='new'?'fresh-'+calls.filter(x=>x==='new').length:req.op==='read'&&req.id?req.id:cc?'target':'source'
  const row={id,model:cc?'deepseek':'codex',effort:'medium',title:id,cwd:'/work',projectId:'sample',online:true,shared:true,stamp:1}
  const v={threads:[row],projects:[{id:'sample',name:'sample',path:'/work'}],threadId:id,items:[['user',['test message']],['agent','test reply'],['step','test tool','secret tool output']],queue:[],rev:id,configured,models:[{model:row.model,levels:[{reasoningEffort:'medium'}],default:'medium'}]}
  if(req.op==='sidebar'||req.op==='archives'){
   v.states={[id]:{state:cc?'approval':'running',queued:cc?2:0}}
   row.stamp=cc?5:1
   if(mixed)row.title='same'
  }
  if(req.op==='permissionRead'||req.op==='permissionSet')Object.assign(v,{profile:req.profile||'ask',allowed:['ask','yolo'],cwd:'/work'})
  if(req.op==='chatDefault')v.defaultMode='yolo'
  if(req.op==='ccConfig')Object.assign(v,{url:'https://example.org',model:'test'})
  if(req.op==='ccSave')configured=true
  return {ok:true,json:async()=>v}
 }
}})
async function test(){
 const w=dom.window,$=id=>w.document.getElementById(id)
 const settle=()=>new Promise(r=>setTimeout(r,30))
 await settle()
 assert.equal($('title').textContent,'source')
 assert(!$('quickTools').contains($('permissions')))
 assert($('actions').contains($('permissions')))
 async function checkFiles(provider,thread){
  $('files').click()
  await settle()
  const open=async name=>{
   const row=[...$('fileBody').querySelectorAll('.fileRow')].find(b=>b.firstChild.textContent===name)
   assert(row)
   row.click()
   await settle()
  }
  await open('docs')
  await open('DEVELOPMENT.md')
  assert($('fileBody').querySelector('article'))
  $('fileReload').click()
  await settle()
  assert.equal($('fileName').textContent,'docs/DEVELOPMENT.md')
  $('fileBack').click()
  await settle()
  assert.equal($('fileName').textContent,'docs')
  $('fileBack').click()
  await settle()
  await open('mobile.html')
  assert($('fileBody').querySelector('iframe'))
  assert.deepEqual(routes.filter(([,op])=>op==='fileList'||op==='filePreview').slice(-7),
   ['fileList','fileList','filePreview','filePreview','fileList','fileList','filePreview'].map(op=>[provider,op,thread]))
  $('fileClose').click()
  console.log(provider,'目录、文件预览、刷新与返回通过')
 }
 async function checkPermission(provider,expected){
  const current=$('title').textContent,confirmations=[]
  w.confirm=text=>{confirmations.push(text);return true}
  button(provider).parentNode.querySelector('.more').click()
  $('permissions').click()
  await settle()
  assert($('permissionDialog').open)
  assert.equal($('permissionName').textContent,$('subject').textContent)
  $('permissionSelect').value='yolo'
  $('permissionSelect').onchange()
  assert.equal($('permissionHint').textContent.includes('可信项目'),provider==='claude')
  $('permissionApply').click()
  await settle()
  assert.equal(confirmations.length,provider==='codex'?2:1)
  for(const op of ['permissionRead','permissionSet']){
   assert.deepEqual(routes.filter(r=>r[1]===op).at(-1),[provider,op,expected])
  }
  assert.equal(requests.filter(r=>r.op==='permissionSet').at(-1).confirmId,expected)
  assert.equal($('title').textContent,current)
  $('permissionClose').click()
  $('dismissActions').click()
 }
 mixed=true
 $('msg').value='source draft'
 w.eval("images=['data:image/png;base64,YWJj'];preview()")
 const button=provider=>$('threads').querySelector('.engineIcon.'+provider)?.closest('button')
 $('menu').click()
 await settle()
 await checkFiles('codex','source')
 assert.equal($('threads').querySelectorAll('.engineIcon').length,2)
 assert($('threads').textContent.includes('sample · 2'))
 assert($('threads').querySelector('.engineIcon').classList.contains('claude'))
 assert(button('claude').textContent.includes('等待确认 · 排队 2'))
 assert(button('codex').textContent.includes('运行中'))
 button('codex').nextSibling.click()
 assert($('threads').querySelector('.engineIcon').classList.contains('codex'))
 $('search').value='claude'
 $('search').oninput()
 assert(!button('codex'))
 failClaude='read'
 button('claude').click()
 await settle()
 assert.equal($('title').textContent,'source')
 assert.equal($('msg').value,'source draft')
 assert.equal($('pics').children.length,1)
 failClaude=''
 button('claude').click()
 await settle()
 assert(!$('drawer').open)
 assert.equal($('title').textContent,'target')
 assert.equal($('msg').value,'')
 assert.equal($('pics').children.length,0)
 assert.equal(w.localStorage.chatEngine,'claude')
 assert.equal(w.document.title,'Codex · Termux')
 assert.equal($('appName').textContent,'Codex')
 assert(!calls.includes('new')&&!calls.includes('ccConfig')&&!calls.includes('send'))
 assert(routes.some(([p,op,id])=>p==='claude'&&op==='read'&&id==='target'))
 $('menu').click()
 await settle()
 assert(button('claude').classList.contains('active'))
 await checkFiles('claude','target')
 await checkPermission('codex','source')
 button('codex').click()
 await settle()
 assert.equal($('msg').value,'source draft')
 assert.equal($('pics').children.length,1)
 w.eval("images=[];preview()")
 assert.equal(w.localStorage.chatEngine,'codex')
 failClaude='sidebar'
 $('menu').click()
 await settle()
 assert(button('codex'))
 assert($('listNotice').textContent.includes('Claude Code'))
 failClaude=''
 await checkPermission('claude','target')
 button('claude').parentNode.querySelector('.more').click()
 $('action').click()
 await settle()
 assert(routes.some(([p,op,id])=>p==='claude'&&op==='archive'&&id==='target'))
 assert.equal($('title').textContent,'source')
 $('saved').click()
 await settle()
 assert(button('claude')&&button('codex'))
 button('claude').click()
 assert($('permissions').closest('[hidden]'))
 $('action').click()
 await settle()
 assert(routes.some(([p,op,id])=>p==='claude'&&op==='unarchive'&&id==='target'))
 $('back').click()
 mixed=false
 console.log('双引擎合并、状态、搜索置顶、直接进入、独立草稿、失败回退和跨引擎归档恢复通过')
 $('msg').value='draft'
 $('model').click()
 await settle()
 assert(!$('ccOpen')&&!$('carryText')&&!$('engines'))
 assert($('ccSetup').hidden)
 assert.equal($('modelSelect').value,'codex')
 $('dismiss').click()
 $('create').click()
 assert($('newDialog').open)
 assert.equal($('newProject').textContent,'sample')
 await settle()
 assert($('claudeDefault').textContent.includes('YOLO'))
 $('newClaude').click()
 await settle()
 assert($('ccConfig').open)
 $('ccCancel').click()
 $('cancelNew').click()
 assert(!calls.includes('new'))
 assert.equal($('msg').value,'draft')
 $('create').click()
 $('newClaude').click()
 await settle()
 $('ccKey').value='test-only'
 $('ccSave').click()
 await settle()
 assert(!$('ccConfig').open&&!$('newDialog').open)
 assert.equal($('ccKey').value,'')
 assert.equal($('title').textContent,'fresh-1')
 assert.equal($('msg').value,'')
 assert.equal(w.localStorage.chatEngine,'claude')
 assert.equal(w.document.title,'Codex · Termux')
 assert.equal($('appName').textContent,'Codex')
 assert.equal(requests.find(x=>x.op==='new').projectId,'sample')
 $('model').click()
 await settle()
 assert(!$('ccSetup').hidden)
 assert.equal($('modelSelect').value,'deepseek')
 $('dismiss').click()
 $('menu').click()
 await settle()
 button('codex').click()
 await settle()
 assert.equal($('msg').value,'draft')
 $('menu').click()
 $('newChat').click()
 assert.equal($('newProject').textContent,'普通对话')
 $('newCodex').click()
 $('newCodex').click()
 await settle()
 assert.equal($('title').textContent,'fresh-2')
 assert.equal($('msg').value,'')
 $('menu').click()
 await settle()
 $('threads').querySelector('.projectHead button:nth-child(2)').click()
 assert.equal($('newProject').textContent,'sample')
 failClaude='new'
 $('newClaude').click()
 await settle()
 assert($('newDialog').open)
 assert.equal($('title').textContent,'fresh-2')
 failClaude=''
 $('newClaude').click()
 await settle()
 assert.equal($('title').textContent,'fresh-4')
 assert.deepEqual(routes.filter(([,op])=>op==='new'),[['claude','new',''],['codex','new',''],['claude','new',''],['claude','new','']])
 assert.deepEqual(requests.filter(r=>r.op==='new').map(r=>r.projectId),['sample','','sample','sample'])
 assert(!calls.includes('send'))
 assert(!Object.keys(w.localStorage).some(k=>k.includes('-to-')))
 w.renderRequests({threadId:'fresh-4',prompts:[{type:'question',token:'choose',actions:['answer'],questions:[{id:'0',question:'pick',multiSelect:true,required:true,options:[{label:'A'},{label:'B'},{label:'C'}]}]}]})
 const options=w.document.querySelectorAll('.requestOption')
 options[0].click();options[1].click();options[2].click();options[2].click()
 $('requests').querySelector('textarea').value='D'
 $('requests').querySelector('.primary').click()
 await settle()
 assert.equal(requests.find(x=>x.op==='reply').answers[0],'A, B, D')
 w.eval("render({...data,queuePaused:true,queue:[['q',['waiting']]]})")
 assert($('queue').textContent.includes('清空队列'))
 $('queue').querySelector('button').click()
 await settle()
 assert.equal(requests.find(x=>x.op==='queueResume').qid,'q')
 console.log('多选提问与队列控制通过')
 console.log('三处新建入口、引擎固定、首次配置、权限提示、取消、防重复和失败重试通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>dom.window.close())
