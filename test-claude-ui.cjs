const {JSDOM}=require('jsdom')
const fs=require('node:fs'),assert=require('node:assert/strict')
const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
const calls=[],requests=[],observed=new Set()
let intersect
let configured=false,failClaude='',mixed=false
const routes=[]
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
  if(body.op==='antigravity'){
   const r=body.antigravity
   routes.push(['antigravity',r.op,r.id,r.images,r.qid,r.turnId])
   const row={id:'agy-test',title:'agy-test',model:'default',effort:'default',shared:true,online:true,cwd:'/work'}
   return {ok:true,json:async()=>({threadId:row.id,threads:r.op==='read'?[row]:[],items:[],projects:[],queue:[],rev:'agy',states:{},defaultMode:'native',models:[{model:'default',levels:[{reasoningEffort:'default'}],default:'default'}]})}
  }
  const cc=body.op==='claude',req=cc?body.claude:body
  calls.push(req.op);requests.push(req)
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
 const settle=()=>new Promise(r=>setTimeout(r,30))
 await settle()
 assert.equal($('title').textContent,'source')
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
 $('agyModel').value='gemini-test-model';$('apply').click();await settle()
 assert(routes.some(([p,op,id])=>p==='antigravity'&&op==='settings'&&id==='agy-test'))
 console.log('Antigravity 新建、引擎固定、能力显示及模型路由通过')
 assert.deepEqual([...$('quickTools').children].map(b=>b.id),['files','webOpen','reloadUI','openSettings'])
 for(const item of ['ccSettings','skillOpen','appearanceBtn','chatDefault','restartBridge','installTools']){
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
 w.eval("poll=async()=>{}")
 for(const provider of ['codex','claude','antigravity']){
  w.eval("engine='"+provider+"';data.turn={status:'inProgress',turn_id:'current',started_at:Date.now()/1000};data.threads[0].shared=true;data.queue=[['one',['first']],['two',[{audio:'demo'}]]];render(data);updateBar()")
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
 console.log('旧版保护、常驻后台重启提示、无中断请求及桥接重连通过')
 console.log('多选提问与队列控制通过')
 console.log('三处新建入口、引擎固定、首次配置、权限提示、取消、防重复和失败重试通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>dom.window.close())
