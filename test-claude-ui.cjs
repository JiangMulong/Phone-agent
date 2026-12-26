const {JSDOM}=require('jsdom')
const fs=require('node:fs'),assert=require('node:assert/strict')
const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
const agyDetail='参数\n{}\n\n输出\n'+'长'.repeat(20000)+'<b>END</b>'
const calls=[],requests=[],observed=new Set()
let intersect
let configured=false,failClaude='',mixed=false
const routes=[],agySettings=[]
const ruleCalls=[]
let trusted=false,revision='r1'
let releaseModels
const bridge={instance:'first',active:2}
const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
 w.IntersectionObserver=class{
  constructor(fn){intersect=fn}
  observe(node){observed.add(node)}
  unobserve(node){observed.delete(node)}
 }
 w.matchMedia=()=>({matches:false,addEventListener(){}})
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
 w.fetch=async(_,opts)=>{
  const body=JSON.parse(opts.body)
  const rules=body.claude||body.antigravity||body
  if(['rulesStatus','rulesTrust'].includes(rules.op)){
   ruleCalls.push(body)
   if(rules.op==='rulesTrust'){
    if(rules.confirmId!==revision)return {ok:false,json:async()=>({error:'规则已更改'})}
    trusted=rules.action==='trust'
   }
   return {ok:true,json:async()=>({cwd:'/work',trusted,revision,hasProject:true,
    engines:['Codex','Claude Code','Antigravity'].map(name=>({name,status:'已检查',at:123456})),
    files:[{scope:'global',path:'~/AGENTS.md',source:'~/shared.md',selected:true,mtimeMs:123456,bytes:5,usedBytes:5},
     {scope:'project',path:'/work/AGENTS.override.md',selected:true,bytes:64,usedBytes:7,text:'<img />'},
     {scope:'project',path:'/work/AGENTS.md',selected:false,issue:'被覆盖'}],warnings:['项目规则过长']})}
  }
  if(body.op==='antigravity'){
   const r=body.antigravity
   routes.push(['antigravity',r.op,r.id,r.images,r.qid,r.turnId])
   if(r.op==='settings')agySettings.push(r)
   if(r.op==='models'&&r.refresh)await new Promise(resolve=>releaseModels=resolve)
   const row={id:'agy-test',title:'agy-test',model:'gemini-4-neon-high',effort:'default',shared:true,online:true,cwd:'/work'}
   return {ok:true,json:async()=>({threadId:row.id,threads:r.op==='read'?[row]:[],items:[['step','execute','{}','completed'],['step','read','{}\n'+agyDetail,'completed']],projects:[],queue:[],rev:'agy',states:{},defaultMode:'native',models:['default','gemini-4-neon-high','gemini-4-neon-medium','gemini-4-carbon-low','gemini-4-carbon-high'].map(model=>({model,levels:[{reasoningEffort:'default'}],default:'default'}))})}
  }
  const cc=body.op==='claude',req=cc?body.claude:body
  calls.push(req.op);requests.push(req)
  if(body.op==='serviceStatus')return {ok:true,json:async()=>({codex:true,engineInstance:'host1',claudeActive:bridge.active,agyActive:0,active:bridge.active})}
  if(body.op==='engineRestart')return {ok:true,json:async()=>({engineInstance:'host2'})}
  if(body.op==='bridgeStatus')return {ok:true,json:async()=>({...bridge})}
  if(body.op==='bridgeRestart'){
   bridge.instance='second'
   return {ok:true,json:async()=>({restarting:true})}
  }
  routes.push([cc?'claude':'codex',req.op,req.id,...(req.op==='queueSteer'?[req.images,req.qid,req.turnId]:[])])
  if(req.op==='fileList'||req.op==='filePreview'){
   const result=require('./preview/index.cjs').preview(__dirname,req.file,req.op==='fileList')
   return {ok:true,json:async()=>result}
  }
  if(cc&&req.op===failClaude)throw Error('mock unavailable')
  const id=req.op==='new'?'fresh-'+calls.filter(x=>x==='new').length:req.op==='read'&&req.id?req.id:cc?'target':'source'
  const row={id,model:cc?'deepseek':'codex',effort:'medium',title:id,cwd:'/work',projectId:'sample',online:true,shared:true,stamp:1}
  const v={threads:[row],projects:[{id:'sample',name:'sample',path:'/work'}],threadId:id,items:[['user',['test message']],['agent','test reply'],['step','test tool','secret tool output']],queue:[],rev:id,configured,models:[{model:row.model,levels:[{reasoningEffort:'medium'}],default:'medium'}]}
  if(cc&&req.op==='models')v.models=[
   {...v.models[0],backend:'anthropic',group:'DeepSeek',configured:true,tiered:true,label:'全 DeepSeek · 分级',detail:'Haiku：Flash'},
   {...v.models[0],backend:'anthropic',group:'DeepSeek',configured:true},
   {...v.models[0],backend:'openai',group:'OpenAI',host:'api.openai.com',model:'gpt-6.3-astra',tiered:true,label:'全 OpenAI · 分级',configured:false},
   {...v.models[0],backend:'openai',group:'OpenAI',host:'example.org',model:'gpt-4.1',configured:false}
  ]
  if(req.op==='sidebar'||req.op==='archives'){
   v.states={[id]:{state:cc?'approval':'running',queued:cc?2:0}}
   row.stamp=cc?5:1
   if(mixed)row.title='same'
  }
  if(req.op==='permissionRead'||req.op==='permissionSet')Object.assign(v,{profile:req.profile||'ask',allowed:['ask','yolo'],cwd:'/work'})
  if(req.op==='chatDefault')v.defaultMode='yolo'
  if(req.op==='ccConfig')Object.assign(v,req.backend==='openai'?{backend:'openai',url:'https://api.openai.com/v1',model:'gpt-4.1',configured:false}:{url:'https://example.org',model:'test'})
  if(req.op==='ccSave'){configured=true;Object.assign(v,{backend:req.backend,model:req.model,url:req.url,configured:true})}
  return {ok:true,json:async()=>v}
 }
}})
async function test(){
 const w=dom.window,$=id=>w.document.getElementById(id)
 const hold=target=>target.dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true}))
 const settle=()=>new Promise(r=>setTimeout(r,30))
 await settle()
 assert.equal($('title').textContent,'source')
 const policy=require('./attachment-policy.js')
 const ready={bridgeAttachments:policy.revision,engineAttachments:policy.revision}
 assert.match(w.attachmentStatus(ready),/版本一致/)
 assert.match(w.attachmentStatus({...ready,engineAttachments:undefined}),/重启引擎后台/)
 assert.match(w.attachmentStatus({...ready,bridgeAttachments:undefined}),/重启桥接/)
 assert.match(w.attachmentStatus({...ready,bridgeAttachments:policy.revision+1}),/刷新网页/)
 const normalFetch=w.fetch
 try{
  w.fetch=async()=>({ok:false,status:400,json:async()=>({error:'无效操作'})})
  await assert.rejects(w.api('sendFiles',{},'codex'),/重启桥接/)
  for(const p of ['claude','antigravity'])await assert.rejects(w.api('sendFiles',{},p),/重启引擎后台/)
  await assert.rejects(w.api('send',{},'codex'),/^Error: 无效操作$/)
 }finally{w.fetch=normalFetch}
 console.log('附件接口版本、旧桥接与旧后台定向提示通过')
 let opened=0
 $('docInput').addEventListener('click',()=>opened++)
 $('add').click()
 assert.equal(opened,1);assert.equal($('docInput').accept,'');assert($('docInput').multiple)
 const longName='长文件名'.repeat(24)+'.pdf'
 Object.defineProperty($('docInput'),'files',{configurable:true,value:[new w.File(['a'],longName),new w.File(['b'],'保留.txt')]})
 await $('docInput').onchange()
 const selected=$('draftFiles')
 assert(!$('compose').classList.contains('compact'))
 assert.equal(selected.children.length,2)
 assert.equal(selected.querySelector('.docName').textContent,longName)
 assert.equal(selected.querySelector('.removeDoc').textContent,'× 移除')
 selected.querySelector('.removeDoc').click()
 assert.equal(selected.children.length,1)
 assert.equal(selected.querySelector('.docName').textContent,'保留.txt')
 selected.querySelector('.removeDoc').click()
 assert.equal(selected.children.length,0)
 assert.equal(w.eval('docs.length'),0)
 assert(!$('toast').textContent.includes('文件将随消息'))
 const decoded=[]
 w.createImageBitmap=async f=>{decoded.push(f.name);return {width:100,height:100,close(){}}}
 w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){}})
 w.HTMLCanvasElement.prototype.toBlob=(done,type,quality)=>{
  assert.equal(type,'image/webp');assert.equal(quality,.88)
  assert(!$('transfer').hidden)
  assert.match($('transfer').textContent,/正在处理图片/)
  done(new w.Blob(['abc'],{type}))
 }
 $('add').click()
 Object.defineProperty($('docInput'),'files',{configurable:true,value:[new w.File(['a'],'图片',{type:'image/jpeg'}),new w.File(['b'],'照片.PNG'),new w.File(['c'],'资料.pdf',{type:'application/pdf'})]})
 await $('docInput').onchange()
 assert.deepEqual(decoded,['图片','照片.PNG'])
 assert($('transfer').hidden)
 assert.equal(w.eval('images[0]'),'data:image/webp;base64,YWJj')
 assert.equal($('pics').children.length,2);assert.equal(selected.children.length,1)
 assert.equal(selected.querySelector('.docName').textContent,'资料.pdf')
 $('pics').firstChild.click();assert.equal(selected.children.length,1)
 selected.querySelector('.removeDoc').click();assert.equal($('pics').children.length,1)
 $('pics').firstChild.click()
 console.log('加号直达、图文混选、类型识别、逐项移除与清空提示通过')
 const links=w.document.createElement('div')
 w.rich(links,'[授权](https://github.com/login/device) 和 https://example.org/a?x=1&y=2。 [本地](README.md)')
 assert.deepEqual([...links.querySelectorAll('a')].map(a=>a.href),['https://github.com/login/device','https://example.org/a?x=1&y=2'])
 assert.equal(links.querySelector('a').target,'_blank')
 assert.equal(links.querySelector('.fileLink').title,'README.md')
 for(const unsafe of ['javascript:alert(1)','file:///tmp/test','https://fake@example.org','http://127.0.0.1:8787/'])assert(!w.webAddress(unsafe))
 $('webOpen').click()
 $('webUrl').value='github.com/login/device'
 $('webUrl').oninput()
 assert.equal($('webGo').href,'https://github.com/login/device')
 $('webUrl').value='javascript:alert(1)'
 $('webUrl').oninput()
 assert(!$('webGo').hasAttribute('href'))
 $('webClose').click()
 console.log('网页链接、网址输入与本地预览分流通过')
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
  hold(button(provider))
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
 w.eval("data.projects=[];data.projectsStale=true;render(data)")
 assert($('projectNotice').textContent.includes('暂时'))
 assert($('threads').textContent.includes('项目名称暂不可用 · 2'))
 assert($('threads').textContent.includes('普通对话 · 0'))
 hold(button('claude'))
 assert.equal($('destination').value,'sample')
 assert($('chatTimes').textContent.includes('创建时间 未记录')&&$('chatTimes').textContent.includes('最近活动'))
 assert($('moveChat').disabled)
 $('actions').dispatchEvent(new w.MouseEvent('click',{bubbles:true,clientX:-5,clientY:-5}))
 assert(!$('actions').open)
 w.eval("data.projects=[{id:'sample',name:'sample',path:'/work'}];data.projectsStale=false;render(data)")
 assert.equal($('projectNotice').textContent,'')
 assert($('threads').textContent.includes('sample · 2'))
 assert($('threads').querySelector('.engineIcon').classList.contains('claude'))
 assert(button('claude').textContent.includes('等待确认 · 排队 2'))
 assert(button('codex').textContent.includes('运行中'))
 hold(button('codex'));assert.equal($('pinChat').textContent,'置顶');$('pinChat').click()
 assert(button('codex').querySelector('.badge').style.getPropertyValue('--spin-delay').endsWith('ms'))
 const claudeState=w.eval("JSON.stringify(statuses.claude)")
 w.eval("for(const k in statuses.claude)statuses.claude[k]={state:'done'};seen={};seenSince=0.5;lastList='';list()")
 assert(button('claude').querySelector('.badge').hasAttribute('data-unread'))
 assert(button('claude').textContent.includes('有新消息'))
 assert(!button('codex').querySelector('.badge').hasAttribute('data-unread'))
 w.eval("seenSince=Date.now()/1000;lastList='';list()")
 assert(!button('claude').querySelector('.badge').hasAttribute('data-unread'))
 w.eval("for(const k in statuses.claude)statuses.claude[k]={state:'offline'};seen={};seenSince=0.5;lastList='';list()")
 assert.equal(button('claude').querySelector('.badge').dataset.state,'offline')
 assert(!button('claude').querySelector('.badge').hasAttribute('data-unread'))
 assert(button('claude').textContent.includes('已离线'))
 assert(html.includes('.badge[data-state=offline]:before{')&&!html.includes('[data-state=offline],[data-state=failed]'))
 // 侧边栏排序：按最新时间、按名称、按创建时间，且置顶优先
 w.eval(`
  snapshots.codex=[
   {id:'s-new-upd',projectId:'sample',title:'Zebra',stamp:300,created:100,cwd:'/work'},
   {id:'s-alpha',projectId:'sample',title:'Alpha',stamp:100,created:200,cwd:'/work'},
   {id:'s-new-crt',projectId:'sample',title:'Middle',stamp:200,created:300,cwd:'/work'}
  ]
  snapshots.claude=[];snapshots.antigravity=[]
  pins=['codex:s-alpha']
  lastList='';list()
 `)
 const order=()=>[...$('threads').querySelectorAll('.chatHeading b')].map(b=>b.textContent)
 assert.deepEqual(order(),['Alpha','Zebra','Middle'])
 $('sortBy').value='created';$('sortBy').onchange()
 assert.equal(w.localStorage.sortBy,'created')
 assert.deepEqual(order(),['Alpha','Middle','Zebra'])
 $('sortBy').value='name';$('sortBy').onchange()
 assert.equal(w.localStorage.sortBy,'name')
 assert.deepEqual(order(),['Alpha','Middle','Zebra'])
 w.eval("pins=[];lastList='';list()")
 assert.deepEqual(order(),['Alpha','Middle','Zebra'])
 $('sortBy').value='updated';$('sortBy').onchange()
 assert.deepEqual(order(),['Zebra','Middle','Alpha'])
 w.eval("statuses.claude="+claudeState+";pins=['codex:source'];snapshots.codex=[{id:'source',projectId:'sample',title:'source',stamp:1,cwd:'/work'}];snapshots.claude=[{id:'target',projectId:'sample',title:'target',stamp:2,cwd:'/work'}];lastList='';list()")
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
 hold(button('claude'))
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
 if(!$('drawer').open){$('menu').click();await settle()}
 $('threads').querySelector('[aria-label="在sample中新建对话"]').click()
 assert($('newDialog').open)
 assert.equal($('newProject').textContent,'sample')
 await settle()
 assert($('claudeDefault').textContent.includes('YOLO'))
 $('newClaude').click()
 await settle()
 assert($('ccConfig').open)
 assert.equal($('ccBackend').value,'openai')
 assert.equal($('ccModel').value,'gpt-6.3-astra')
 $('ccCancel').click()
 $('cancelNew').click()
 assert(!calls.includes('new'))
 assert.equal($('msg').value,'draft')
 if(!$('drawer').open){$('menu').click();await settle()}
 $('threads').querySelector('[aria-label="在sample中新建对话"]').click()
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
 assert(!$('newBackend'))
 assert(requests.filter(r=>r.op==='new').every(r=>!r.backend))
 $('model').click()
 await settle()
 assert.equal($('modelSelect').querySelectorAll('optgroup').length,2)
 $('modelSelect').value='gpt-4.1'
 $('modelSelect').onchange()
 assert($('connection').textContent.includes('example.org'))
 $('apply').click()
 await settle()
 assert($('ccConfig').open)
 assert.equal($('ccUrl').value,'https://api.openai.com/v1')
 $('ccKey').value='new-test'
 $('ccSave').click()
 await settle()
 assert.equal(requests.filter(r=>r.op==='ccSave').at(-1).backend,'openai')
 const change=requests.filter(r=>r.op==='settings').at(-1)
 assert.equal(change.backend,'openai')
 assert.equal(change.id,'fresh-4')
 assert.equal(change.model,'gpt-4.1')
 assert.equal(change.tiered,false)
 $('model').click();await settle()
 $('modelSelect').value='@tiers:anthropic';$('modelSelect').onchange()
 assert($('connection').textContent.includes('Haiku：Flash'))
 $('apply').click();await settle()
 assert.equal(requests.filter(r=>r.op==='settings').at(-1).tiered,true)
 $('model').click();await settle()
 $('modelSelect').value='@tiers:openai';$('modelSelect').onchange()
 assert(!$('mainLabel').hidden)
 $('mainSelect').value='gpt-6.2-sol'
 $('apply').click();await settle()
 assert($('ccModel').readOnly&&$('ccUrl').readOnly)
 $('ccKey').value='new-test';$('ccSave').click();await settle()
 const tier=requests.filter(r=>r.op==='settings').at(-1)
 assert(tier.tiered&&tier.model==='gpt-6.2-sol'&&tier.backend==='openai')
 assert.equal(requests.filter(r=>r.op==='ccSave').at(-1).model,'gpt-4.1')
 assert.equal(calls.filter(x=>x==='new').length,4)
 assert(!JSON.stringify(w.localStorage).includes('new-test'))
 console.log('新建免选接口、统一模型菜单和同会话配置 OpenAI 通过')
 $('newChat').click();await settle()
 $('newAntigravity').click();await settle()
 assert.equal(w.localStorage.chatEngine,'antigravity')
 assert.equal($('title').textContent,'agy-test')
 assert(!$('add').hidden&&$('steer').hidden)
 w.eval("images=['data:image/webp;base64,YWJj'];preview()")
 $('send').click();await settle()
 assert(routes.some(([p,op,id,pics])=>p==='antigravity'&&op==='send'&&id==='agy-test'&&pics?.[0]==='data:image/webp;base64,YWJj'))
 assert.equal($('pics').children.length,0)
 $('model').click();await settle()
 assert(!$('agyLabel').hidden&&$('ccSetup').hidden)
 assert.equal($('model').textContent,'gemini-4-neon · 高 ▾')
 assert.equal($('log').querySelector('.toolSummary').textContent,'execute · 完成')
 const toolPanel=$('log').querySelector('details')
 toolPanel.querySelector('summary').click()
 assert(toolPanel.open)
 assert.equal(toolPanel.querySelector('pre').textContent,agyDetail)
 assert(!toolPanel.querySelector('b'))
 assert.deepEqual([...$('modelSelect').options].map(o=>o.value),['default','gemini-4-neon','gemini-4-carbon'])
 assert.equal($('effortSelect').value,'high')
 $('refreshModels').click()
 assert(!$('fields').disabled&&$('refreshModels').disabled)
 $('modelSelect').value='gemini-4-carbon';$('modelSelect').onchange()
 assert.deepEqual([...$('effortSelect').options].map(o=>o.value),['low','high'])
 $('effortSelect').value='low'
 releaseModels();await settle()
 assert.equal($('modelSelect').value,'gemini-4-carbon')
 assert.equal($('effortSelect').value,'low')
 $('apply').click();await settle()
 assert.equal(agySettings.at(-1).model,'gemini-4-carbon-low')
 assert.equal(agySettings.at(-1).effort,'default')
 $('model').click();await settle()
 $('agyModel').value='gemini-test-model';$('apply').click();await settle()
 assert(routes.some(([p,op,id])=>p==='antigravity'&&op==='settings'&&id==='agy-test'))
 console.log('Antigravity 新建、引擎固定、能力显示及模型路由通过')
 assert.deepEqual([...$('quickTools').children].map(b=>b.id),['files','webOpen','reloadUI','openSettings'])
 for(const item of ['ccSettings','skillOpen','rulesOpen','appearanceBtn','chatDefault','restartBridge','installTools']){
  assert($('appSettings').contains($(item))&&!$('drawer').contains($(item)))
 }
 $('menu').click();$('openSettings').click();await settle()
 assert($('appSettings').open&&$('defaultScope').textContent.includes('Antigravity'))
 $('appearanceBtn').click();assert($('appearance').open);$('doneAppearance').click()
 $('ccSettings').click();await settle();assert($('ccConfig').open);$('ccCancel').click()
 $('skillOpen').click();await settle();assert($('skillPanel').open);$('skillClose').click()
 assert($('appSettings').open)
 $('closeSettings').click();assert($('drawer').open&&!$('appSettings').open)
 $('openSettings').click()
 $('appSettings').dispatchEvent(new w.MouseEvent('click',{clientX:-1}))
 assert(!$('appSettings').open&&$('drawer').open)
 $('back').click();await settle()
 console.log('侧栏四个快捷入口、设置分组、子菜单与空白处返回通过')
 w.eval("poll=async()=>{};engine='codex';data.threads[0].shared=true;data.threads[0].health={type:'idle'};data.turn={status:'inProgress',retrying:true};data.queue=[];render(data);updateBar()")
 assert($('stop').hidden&&!$('send').hidden&&!$('send').disabled)
 assert.match($('info').textContent,/上轮未正常结束/)
 w.eval("data.threads[0].health={type:'active'};data.turn={status:'inProgress',retrying:true};render(data);updateBar()")
 assert(!$('stop').hidden&&$('send').hidden)
 assert.equal($('state').textContent,'重试中')
 w.eval("data.turn.gatewayIssue={kind:'connection',code:'ECONNRESET',localStatus:502,count:2,at:Date.now()}")
 $('statusOpen').click()
 assert($('statusDialog').open&&!$('issuePanel').hidden)
 assert.match($('issueCodes').textContent,/未上报.*本机网关 HTTP 502.*ECONNRESET/s)
 assert.match($('issueTip').textContent,/连接被重置/)
 w.eval("data.turn.gatewayIssue={kind:'server',httpStatus:502,count:3,at:Date.now()};updateBar()")
 assert.equal($('issueCodes').textContent,'上游 HTTP 502')
 w.eval("engine='claude';data.turn.retryKind='limit';data.turn.gatewayIssue={kind:'limit',httpStatus:200,localStatus:429,code:'rate_limit_exceeded',count:1};updateBar()")
 assert.match($('gatewayIssue').textContent,/请求受到限流/)
 assert.match($('issueCodes').textContent,/上游 HTTP 200.*本机网关 HTTP 429/s)
 assert.match($('statusLine').textContent,/请求受到限流/)
 assert.match($('issueTip').textContent,/自动降低并发/)
 w.eval("engine='codex';delete data.turn.retryKind;delete data.turn.gatewayIssue;data.turn.retrying=false;updateBar()")
 assert($('issuePanel').hidden)
 $('statusDialog').close()
 w.eval("data.turn={status:'inProgress',turn_id:'current',started_at:Date.now()/1000-160,awaitingOutput:true};updateBar()")
 assert.equal($('state').textContent,'等待模型回复')
 assert.equal(w.eval("historyMediaBytes({items:[['user',[{audio:'abc'},'text']]],queue:[['q',[{audio:'def'}]]]})"),6)
 w.eval("data.mediaBytes=data.voiceLimit=6000000;data.turn.retrying=true;data.turn.retryCount=2;data.turn.streamError=true;updateBar()")
 assert.match($('info').textContent,/响应流中断.*2 次.*文字续聊/)
 w.eval("data.turn.retrying=false")
 w.eval("data.turn.compactingSince=Date.now()-125000;render(data);updateBar()")
 assert.equal($('state').textContent,'正在压缩上下文')
 assert.match($('info').textContent,/2m 05s/)
 w.eval("engine='antigravity';updateBar()")
 assert.equal($('state').textContent,'正在压缩上下文')
 assert.match($('sub').textContent,/Antigravity/)
 w.eval("engine='codex';updateBar()")
 assert($('steer').disabled&&!$('stop').disabled)
 w.eval("data.turn.retrying=true;updateBar()")
 assert.equal($('state').textContent,'压缩重试中')
 w.eval("data.turn={status:'completed'};data.items.push(['compact','上下文已压缩',62000]);render(data);updateBar()")
 assert.match($('log').textContent,/上下文已压缩 · 用时 1m 02s/)
 assert.equal($('state').textContent,'已完成')
 w.eval("data.items.pop()")
 console.log('后台空闲、等待回复、重试、压缩状态及耗时通过')
 assert($('send').querySelector('svg path'))
 const savedFetch=w.fetch
 for(const provider of ['codex','claude','antigravity']){
  const sent=[]
  let changed=false
  w.fetch=async(_,opts)=>{
   const body=JSON.parse(opts.body),req=provider==='codex'?body:body[provider]
   if(req.op==='read')return {ok:true,json:async()=>changed?{threadId:req.id,threads:[{id:req.id,online:true}],turn:{status:'completed'}}:{same:true}}
   sent.push(req)
   return {ok:true,json:async()=>({ok:true})}
  }
  w.eval("engine='"+provider+"';rev='test';data.configured=true;data.threads[0].health={type:'idle'};data.turn={turn_id:'paused',status:'interrupted'};data.mediaBytes=data.voiceLimit=6000000;data.queue=[];msg.value='';msg.oninput()")
  assert.equal($('send').getAttribute('aria-label'),'继续上次任务')
  assert.equal(w.getComputedStyle($('send')).display,'grid')
  assert($('voiceNext').hidden)
  w.eval("data.queuePaused=true;updateBar()")
  assert($('send').disabled)
  w.eval("data.queuePaused=false;msg.value='自己的消息';msg.oninput()")
  assert.equal($('send').getAttribute('aria-label'),'发送')
  await $('send').onclick()
  assert.equal(sent.pop().text,'自己的消息')
  w.eval("images=['demo'];preview()")
  assert.equal($('send').getAttribute('aria-label'),'发送')
  w.eval("images=[];preview()")
  changed=true
  await $('send').onclick()
  assert.equal(sent.length,0)
  changed=false
  const first=$('send').onclick()
  $('send').click()
  await first
  assert.deepEqual(sent,[{id:'agy-test',op:'send',text:'请继续上次未完成的任务。',images:[]}])
  w.eval("rev='stale';updateBar()")
  assert.equal($('send').dataset.continue,'false')
 }
 w.fetch=savedFetch
 w.eval("data.mediaBytes=0;data.threads[0].health={type:'active'};data.turn={status:'completed'};updateBar()")
 console.log('三引擎空输入继续、原会话绑定、轮次变化、防连点和草稿优先通过')
 for(const provider of ['codex','claude','antigravity']){
  w.eval("engine='"+provider+"';data.turn={status:'inProgress',turn_id:'current',started_at:Date.now()/1000};data.threads[0].shared=true;data.queue=[['one',['first']],['two',[{audio:'demo'}]]];render(data);updateBar()")
  const request=()=>provider==='codex'?ruleCalls.at(-1):ruleCalls.at(-1)[provider]
  await $('rulesOpen').onclick()
  assert.deepEqual(request(),{id:'agy-test',op:'rulesStatus'})
  assert($('rulesPanel').open)
  for(const term of ['Codex','Claude Code','Antigravity','~/shared.md','7 / 64 字节','被覆盖','项目规则过长'])assert($('rulesBody').textContent.includes(term))
  assert(!$('rulesBody').querySelector('img')&&!$('rulesBody').querySelector('details').open)
  assert.equal($('rulesBody').querySelector('pre').textContent,'<img />')
  w.confirm=()=>false
  $('rulesTrust').click()
  assert.equal(request().op,'rulesStatus')
  w.confirm=()=>true
  revision+='new'
  await $('rulesTrust').onclick()
  assert(!trusted&&$('rulesTrust').hidden&&$('rulesNotice').textContent.includes('规则已更改'))
  await $('rulesRefresh').onclick()
  await $('rulesTrust').onclick()
  assert.deepEqual(request(),{id:'agy-test',op:'rulesTrust',confirmId:revision,action:'trust'})
  assert(trusted&&$('rulesTrust').textContent==='撤销信任')
  await $('rulesTrust').onclick()
  assert(!trusted&&request().action==='revoke')
  $('rulesClose').click()
  assert(!$('rulesPanel').open&&!$('rulesBody').textContent)
  const buttons=$('queue').querySelectorAll('.queueInsert')
  assert.equal(buttons.length,2)
  assert.equal(buttons[0].disabled,provider==='antigravity')
  assert.equal(buttons[1].textContent,provider==='antigravity'?'移到队首':'插入')
  const start=routes.length
  buttons[1].click();buttons[1].click();await settle()
  const hits=routes.slice(start).filter(r=>r[1]==='queueSteer')
  assert.equal(hits.length,1)
  assert.deepEqual(hits[0],[provider,'queueSteer','agy-test',undefined,'two','current'])
  w.eval("data.turn.status='completed';render(data)")
  assert(!$('queue').querySelector('.queueInsert'))
 }
 console.log('三个引擎的排队操作、目标绑定与防重复提交通过')
 console.log('三引擎规则管理、文本预览、刷新、过期拒绝和信任撤销通过')
 const copied=[]
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>copied.push(text)}})
 const question='第一问\n```sh\necho hello\n```'
 const answer='# 总览\n\n## **章节**\r\n正文\n### 小标题\n#标签\n#### 四\n##### 五\n###### 六\n**回答**\n```c++\r\n  a < b;\r\n```\n```\n# next()\n```'
 w.copyItems=[['user',[question,{src:'demo'}]],['agent','进度','commentary'],['step','工具','隐藏输出'],['agent',answer],['user',[{audio:'demo'}]],['agent','另一条回复']]
 for(const provider of ['codex','claude','antigravity']){
  w.eval("engine='"+provider+"';render({...data,items:window.copyItems})")
  assert.equal($('log').querySelectorAll('.branchBtn').length,4)
  assert($('log').querySelector('.copyAnswer + .branchBtn'))
  const reply=$('log').querySelector('.agent')
  assert.deepEqual([...reply.querySelectorAll('.replyHeading')].map(h=>h.tagName),['H1','H2','H3','H4','H5','H6'])
  assert.equal(reply.querySelector('h2 strong').textContent,'章节')
  assert.equal(reply.querySelector('h2').nextSibling.textContent,'正文')
  assert(reply.textContent.includes('#标签'))
  assert.equal(w.getComputedStyle(reply.querySelector('h2')).fontSize,'1.32em')
  assert($('log').querySelector('.copyQuestion + .branchBtn'))
  const buttons=[...$('log').querySelectorAll('.copyBtn')]
  assert(buttons.every(b=>!b.textContent&&b.querySelector('svg path')))
  assert.deepEqual(buttons.map(x=>x.getAttribute('aria-label')),['复制代码','复制提问','复制代码','复制代码','复制回答','复制回答'])
  for(const b of buttons){await b.onclick();assert.equal(b.textContent,'');assert.equal(b.dataset.state,'done');assert.equal(b.getAttribute('aria-label'),'已复制')}
  assert.deepEqual(copied.splice(0),['echo hello',question,'  a < b;','# next()',answer,'另一条回复'])
 }
 w.navigator.clipboard.writeText=async()=>{throw Error('denied')}
 w.document.execCommand=cmd=>{assert.equal(cmd,'copy');copied.push(w.document.activeElement.value);return true}
 await $('log').querySelector('.copyQuestion').onclick()
 assert.deepEqual(copied,[question])
 assert(!w.document.querySelector('textarea[readonly]'))
 w.document.execCommand=()=>false
 const fail=$('log').querySelector('.copyAnswer')
 await fail.onclick()
 assert.equal(fail.textContent,'')
 assert.equal(fail.dataset.state,'error')
 assert.equal(fail.getAttribute('aria-label'),'复制失败')
 w.eval('render(data)')
 console.log('三个引擎提问、回答和代码分别复制，剪贴板降级与失败提示通过')
 const confirmations=[]
 w.confirm=msg=>{confirmations.push(msg);return true}
 await $('restartBridge').onclick()
 assert.match($('restartNotice').textContent,/旧版桥接无法保留/)
 assert.equal(confirmations.length,0)
 assert(!calls.includes('bridgeRestart'))
 bridge.persistent=true
 await $('restartBridge').onclick()
 assert.equal(confirmations.length,1)
 assert.match(confirmations[0],/继续运行/)
 assert.match(confirmations[0],/配对码会失效/)
 assert.deepEqual(requests.filter(r=>r.op==='bridgeRestart'),[{op:'bridgeRestart',id:'',confirmId:'first'}])
 assert.match($('restartNotice').textContent,/桥接已重启/)
 await $('serviceStatus').onclick()
 assert.match($('restartNotice').textContent,/Codex：在线.*Claude Code：2/)
 await $('restartEngine').onclick()
 assert.match($('restartNotice').textContent,/等待任务/)
 assert(!calls.includes('engineRestart'))
 bridge.active=0
 w.confirm=()=>false
 await $('restartEngine').onclick();assert(!calls.includes('engineRestart'))
 w.confirm=()=>true
 await Promise.all([$('restartEngine').onclick(),$('restartEngine').onclick()])
 assert.deepEqual(requests.filter(r=>r.op==='engineRestart'),[{op:'engineRestart',id:'',confirmId:'host1'}])
 assert.match($('restartNotice').textContent,/引擎后台已重启/)
 for(const provider of ['codex','antigravity','claude']){
  w.eval("engine='"+provider+"';data.items=[['agent','first'],['user',[{audio:'data:audio/ogg;base64,YWJj'}]],['agent','response']];render(data)")
  const player=$('log').querySelector('audio')
  assert(player&&player.preload==='none')
  const observer=new w.MutationObserver(()=>{})
  observer.observe($('log'),{subtree:true,childList:true,attributes:true,attributeFilter:['src']})
  player.currentTime=1.5
  w.eval("data.items=JSON.parse(JSON.stringify(data.items));data.items[2][1]+=' more';render(data);data.items.unshift(['step','added']);render(data);render(data)")
  assert.equal($('log').querySelector('audio'),player)
  assert.equal(player.currentTime,1.5)
  assert.match($('log').textContent,/response more/)
  assert(!observer.takeRecords().some(r=>r.target===player||[...r.removedNodes].some(n=>n.contains(player))))
  observer.disconnect()
  w.eval("data.items=[];render(data)")
  assert(!player.isConnected)
 }
 assert(requests.some(r=>r.op==='read'&&r.lazyMedia===true))
 const mediaRequests=[],played=[]
 w.HTMLMediaElement.prototype.play=async function(){played.push(this)}
 const recorded=w.fetch
 w.fetch=(url,options)=>{
  const body=JSON.parse(options.body)
  const req=body.claude||body.antigravity||body
  if(req.op!=='media')return recorded(url,options)
  return new Promise(resolve=>mediaRequests.push({
   req,provider:req===body?'codex':body.op,
   reply:url=>resolve({ok:!!url,json:async()=>url?{url}:{error:'unavailable'}})
  }))
 }
 const imageRef='a'.repeat(64),audioRef='b'.repeat(64)
 const imageURL='data:image/png;base64,YWJj',audioURL='data:audio/ogg;base64,YWJj'
 w.parts=[{src:'media:'+imageRef,bytes:4000000},{audio:'media:'+audioRef,bytes:2000000}]
 for(const provider of ['codex','claude','antigravity']){
  w.eval("engine='"+provider+"';data.items=[['user',parts]];data.mediaLimit=6000000;data.threadId=id;data.queue=[];data.turn={status:'completed',turn_id:'media-turn'};data.threads[0].health={type:'idle'};data.threads[0].shared=true;render(data);updateBar()")
  assert.equal(w.eval('continueFrom()'),'media-turn')
  assert.equal(mediaRequests.length,0)
  const image=$('log').querySelector('.loadImage'),audio=$('log').querySelector('.loadAudio')
  assert(observed.has(image)&&!observed.has(audio))
  intersect([{target:image,isIntersecting:false}])
  assert.equal(mediaRequests.length,0)
  intersect([{target:image,isIntersecting:true}])
  const first=mediaRequests.shift()
  assert.equal(first.req.id,w.eval('id'))
  assert.equal(first.req.ref,imageRef)
  assert.equal(first.provider,provider)
  first.reply(null);await settle()
  assert.match(image.textContent,/重试/)
  image.click();mediaRequests.shift().reply(imageURL);await settle()
  assert.equal($('log').querySelector('img').src,imageURL)
  audio.click();audio.click()
  assert.equal(mediaRequests.length,1)
  const sound=mediaRequests.shift()
  assert.equal(sound.req.ref,audioRef)
  sound.reply(audioURL);await settle()
  const player=$('log').querySelector('audio')
  assert.equal(player.src,audioURL);assert.equal(played.pop(),player)
  w.eval('render(data)')
  assert.equal($('log').querySelector('audio'),player)
 }
 w.eval("data.items=[['user',[{src:'abc'},{audio:'abcd'}]]];data.queue=[['q',[{src:'ef'}]]];render(data)")
 assert.equal(w.eval('data.mediaBytes'),9)
 assert.equal(w.eval("historyMediaBytes({items:[['user',[{audio:'media:test',hosted:true,bytes:6210000},{src:'abc'}]]],queue:[['q',[{src:'media:photo',hosted:true,bytes:6000000}]]],mediaLimit:6000000})"),3)
 w.eval("data.mediaLimit=10;images=['abc'];preview()")
 assert(!$('pictureRisk').hidden)
 w.eval("images=[];preview();delete data.mediaLimit;render(data)")
 assert($('pictureRisk').hidden)
 assert.equal(w.eval('data.mediaBytes'),4)
 w.eval("data.items=[['user',[...Array(7).fill(parts[0]),parts[1]]]];render(data)")
 $('log').querySelector('.loadAudio').click()
 intersect([...$('log').querySelectorAll('.loadImage')].map(target=>({target,isIntersecting:true})))
 assert.equal(mediaRequests.length,3)
 w.eval("data.items=[];render(data)")
 for(const r of mediaRequests.splice(0))r.reply(r.req.ref===imageRef?imageURL:audioURL)
 await settle()
 assert.equal(played.length,0)
 assert.equal(mediaRequests.length,0)
 assert.equal(observed.size,0)
 console.log('三引擎图片按需读取、语音点播、重试、并发限制、切换隔离、混合计量及旧后台兼容通过')
 console.log('刷新、流式回复、前插步骤都保留音频控件及播放进度，移除消息后释放')
 console.log('服务状态、忙碌保护、取消与重复重启拦截通过')
 console.log('旧版保护、常驻后台重启提示、无中断请求及桥接重连通过')
 console.log('多选提问与队列控制通过')
 console.log('三处新建入口、引擎固定、首次配置、权限提示、取消、防重复和失败重试通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>dom.window.close())
