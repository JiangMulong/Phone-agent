const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const {inbox,savedFailure}=require('./prompts.cjs')
const box=inbox(()=>{}),threadId='test',turnId='round'
const emit=(method,params)=>box.receive({method,params:{threadId,turnId,...params}})
const stream={message:'Reconnecting... 2/5 - example.invalid',codexErrorInfo:{responseStreamDisconnected:{httpStatusCode:null}}}
emit('error',{willRetry:true,error:stream})
const retry=box.notice(threadId,turnId)
assert.equal(retry.kind,'stream')
assert.equal(retry.attempt,2)
assert.equal(retry.limit,5)
assert(!JSON.stringify(retry).includes('invalid'))
assert(!box.notice('other',turnId)&&!box.notice(threadId,'other'))
emit('item/started',{item:{type:'userMessage'}})
assert(box.retrying(threadId,turnId))
emit('item/agentMessage/delta',{})
assert(box.notice(threadId,turnId).resumedAt)
assert(!box.retrying(threadId,turnId))
emit('error',{willRetry:true,error:stream})
emit('turn/completed',{turn:{id:turnId,status:'interrupted'}})
assert(!box.retrying(threadId,turnId))
assert.equal(box.notice(threadId,turnId).kind,'stream')
emit('turn/started',{turn:{id:'next'}})
assert(!box.notice(threadId,turnId))
emit('error',{willRetry:false,error:{message:'network is unreachable'}})
assert.equal(box.notice(threadId,turnId).kind,'network')
emit('thread/closed',{})
assert(!box.notice(threadId,turnId))
for(const [error,expected] of [
 [{message:'error sending request: timed out'},'timeout'],
 [{message:'DNS error'},'dns'],
 [{codexErrorInfo:{httpConnectionFailed:{httpStatusCode:429}}},'limit'],
 [{codexErrorInfo:{responseStreamConnectionFailed:{httpStatusCode:503}}},'server'],
 [{codexErrorInfo:{responseTooManyFailedAttempts:{httpStatusCode:null}}},'exhausted'],
 [{codexErrorInfo:'unauthorized'},'auth'],[{message:'unknown'},undefined],
 [{codexErrorInfo:'contextWindowExceeded'},'context']
])assert.equal(savedFailure(JSON.stringify(error)),expected)
assert.equal(savedFailure('{'),undefined)

// Exercise the local status bar without a browser, network, user files or an account.
const html=fs.readFileSync(__dirname+'/mobile.html','utf8')
assert.doesNotMatch(html,/插入补充到当前任务|插入由 Claude 在可用时处理|运行中，可排队或打断/)
assert.match(html,/<div id=bar><button id=statusOpen[^<]*<span id=state [^]*?<span id=toast [^]*?<span id=clock>/)
const elements=new Map()
const $=id=>{
 if(!elements.has(id))elements.set(id,{style:{},setAttribute(){},querySelectorAll:()=>[]})
 return elements.get(id)
}
const ctx={$,window:{},requestArea:{children:[]},providerNames:{codex:'Codex',claude:'Claude Code',antigravity:'Antigravity'},
 msg:{value:''},images:[],docs:[],id:'test',rev:'test',pending:false,voiceTarget(){},updatePictureRisk(){},localStorage:{},
 data:{threadId:'test',threads:[{id:'test',shared:true,online:true,health:{type:'active'}}],queue:[]}}
vm.createContext(ctx)
const code=html.slice(html.indexOf('const engineOptions='),html.indexOf('const providers='))+html.slice(html.indexOf('let heartbeat='),html.indexOf("$('stop').onclick=async"))
new vm.Script(code+'\nfunction localDown(v){failed=v;localFailures=2}').runInContext(ctx)
const check=(turn,label,pattern)=>{
 ctx.data.turn=turn
 ctx.updateBar()
 assert.equal($('state').textContent,label)
 assert.match($('info').textContent,pattern)
}
$('statusDialog').showModal=function(){this.open=true}
$('title').textContent='测试长标题'
for(ctx.engine of ['codex','claude','antigravity']){
 const current={turn_id:'round',status:'inProgress',started_at:Date.now()/1000-35}
 const active={...current,retrying:true,retryKind:retry.kind,attempt:2,retryLimit:5}
 check({...current,awaitingOutput:true},'等待模型回复',/无需重复发送/)
 check(active,'重连中',/响应流中断.*2\/5/)
 assert.match($('progress').textContent,/2\/5/)
 $('statusOpen').onclick()
 assert.equal($('statusTitle').textContent,'测试长标题')
 assert.match($('statusLine').textContent,/重连中.*2\/5/)
 check({...active,retryKind:'server',retryHttpStatus:502},'重试中',/上游 HTTP 502.*自动重试/)
 assert.match($('progress').textContent,/上游 HTTP 502/)
 check({...active,retryKind:'tls'},'重连中',/TLS 安全连接失败/)
 check({...active,retryKind:'protocol'},'重试中',/响应格式异常/)
 check({...current,status:'failed',failureKind:'server',failureHttpStatus:503},'上游 HTTP 503 · 模型服务暂不可用',/稍后再试/)
 check({...current,status:'completed',gatewayIssue:{kind:'server',httpStatus:502,count:3,at:Date.now()}},'已完成',/^$/)
 assert.match($('gatewayIssue').textContent,/异常 3 次/)
 assert.equal($('issueCodes').textContent,'上游 HTTP 502')
 assert.match($('issueTip').textContent,/网关/)
 check({...current,status:'completed',gatewayIssue:{kind:'dns',localStatus:502,code:'ENOTFOUND'}},'已完成',/^$/)
 assert.match($('issueCodes').textContent,/未上报.*本机网关 HTTP 502.*ENOTFOUND/s)
 assert.match($('issueTip').textContent,/DNS/)
 check({...current,status:'completed',gatewayIssue:{kind:'stream',httpStatus:200,code:'ECONNRESET'}},'已完成',/^$/)
 assert.match($('issueCodes').textContent,/上游 HTTP 200.*ECONNRESET/s)
 assert.doesNotMatch($('issueCodes').textContent,/502/)
 check({...current,status:'completed',modelIssue:{kind:'timeout',rpcCode:-32000,code:'ETIMEDOUT'}},'已完成',/^$/)
 assert.match($('issueCodes').textContent,/JSON-RPC 错误码 -32000.*ETIMEDOUT/s)
 check({...current,status:'completed',modelIssue:{kind:'limit',cliStatus:429}},'已完成',/^$/)
 assert.match($('issueCodes').textContent,/引擎报告 HTTP 429.*来源未确认/)
 check({...current,status:'completed',modelIssue:{kind:'server',httpStatus:503,code:'httpConnectionFailed'}},'已完成',/^$/)
 assert.match($('issueCodes').textContent,/上游 HTTP 503.*httpConnectionFailed/s)
 assert.match($('issueTip').textContent,/服务暂不可用/)
 check(current,'运行中',/^$/)
 assert($('gatewayIssue').hidden)
 check({...active,retryKind:'limit',retryAt:Date.now()+3000},'重试中',/限流.*秒后/)
 assert.match($('progress').textContent,/秒后.*限流/)
 check({...current,retryKind:'stream',resumedAt:Date.now()},'连接已恢复',/继续运行/)
 check({...current,status:'interrupted'},'已中断',/未说明中断原因/)
 assert.equal($('progress').textContent,'原因未上报')
 check({...current,status:'interrupted',failureKind:'manual'},'已手动打断',/不会自动重发/)
 check({...current,status:'failed',failureKind:'timeout'},'模型请求超时',/检查网络/)
 check({...current,status:'interrupted',retryKind:'stream',retryCount:2},'已中断',/此前.*响应流中断.*2 次/)
 check({...active,compactingSince:Date.now()},'压缩重试中',/正在自动重连/)
 ctx.localDown(true)
 vm.runInContext('bridgeStatusCode=403',ctx)
 check(active,'本机重连中',/Termux.*2 次/)
 assert.match($('bridgeIssue').textContent,/本机桥接.*403/)
 ctx.localDown(false)
 check({...current,status:'completed',resumedAt:Date.now()},'已完成',/重试后任务已完成/)
 check({...current,status:'completed'},'已完成',/^(?!.*重连)/)
 check(current,'运行中',/^$/)
 assert.equal($('progress').textContent,'')
}
console.log('三引擎状态栏、重连进度、恢复、手动打断、未知中断和错误分类通过')

// Exercise focus transitions without assuming the keyboard is open.
const events={},classes=new Set(['compact'])
Object.assign($('compose'),{
 classList:{contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)},
 addEventListener:(type,handler)=>events[type]=handler,
 contains:node=>[ctx.msg,$('model'),$('add'),$('voice')].includes(node)
})
ctx.document={activeElement:null}
ctx.log={scrollTop:10,scrollHeight:80}
// The center must allow scrolling through to the log when messages pass behind it.
assert.match(html,/#titlebox\.overText\{visibility:hidden;pointer-events:none\}/)
assert(html.includes('-webkit-mask-image:var(--fade);mask-image:var(--fade)'))
assert(html.includes('padding:calc(var(--system-top) + 6px)'))
assert(html.includes('black calc(var(--system-top) + 92px)'))
const themeScript=html.slice(html.indexOf('let systemBarPort'),html.indexOf("$('fontSize').value=Number"))
for(const native of [true,false]){
 const events={},sent=[],systemLight={matches:true}
 const root={style:{},dataset:{},classList:{add(){}}}
 const themeCtx={navigator:{userAgent:native?'CodexDesk/1 StatusBar/1':'Chrome'},
  window:{addEventListener:(type,cb)=>events[type]=cb},systemLight,mode:'system',
  document:{documentElement:root,querySelector:()=>({})},$}
 $('themes').children=[]
 vm.runInNewContext(themeScript,themeCtx)
 themeCtx.applyAppearance()
 if(!native){assert(!events.message);continue}
 const message={source:null,data:'codex-recorder',ports:[{postMessage:m=>sent.push(m)}]}
 events.message({...message,source:{}})
 assert.deepEqual(sent,[])
 events.message(message)
 systemLight.matches=false
 themeCtx.applyAppearance()
 for(const mode of ['light','dark']){themeCtx.mode=mode;themeCtx.applyAppearance()}
 assert.deepEqual(sent,['theme:light','theme:dark','theme:light','theme:dark'])
}
console.log('系统栏浅色、深色、跟随系统、拒绝子窗口和普通浏览器兼容模拟通过')
let titleHidden
$('titlebox').classList={toggle:(name,value)=>{assert.equal(name,'overText');titleHidden=value}}
new vm.Script(html.slice(html.indexOf('log.onscroll='),html.indexOf("$('down').onclick="))).runInContext(ctx)
for(const top of [0,1,100,0]){
 ctx.log.scrollTop=top
 ctx.log.onscroll()
 assert.equal(titleHidden,top>0)
}
const layout=html.slice(html.indexOf("const composer=$('compose')"),html.indexOf('msg.oninput=()=>'))
new vm.Script(layout).runInContext(ctx)
const compact=()=>classes.has('compact')
assert.match(html,/<header>.*id=menu.*id=titlebox.*id=chatMore.*<svg.*<\/header>/)
assert.doesNotMatch(html,/id=create\b|\$\('create'\)/)
assert.match(html,/<div id=compose class=compact>/)
for(const target of [$('add'),$('voice')]){
 events.focusin({target})
 assert(compact())
}
$('down').hidden=true
events.focusin({target:ctx.msg})
assert(!compact())
assert.equal(ctx.log.scrollTop,80)
events.focusout({relatedTarget:$('model')})
assert(!compact())
events.focusout({relatedTarget:null})
assert(compact())
$('down').hidden=false
ctx.log.scrollTop=10
ctx.msg.value='draft'
ctx.layoutComposer()
events.focusout({relatedTarget:null})
assert(!compact())
ctx.msg.value=''
ctx.images.push('image')
ctx.layoutComposer()
assert(!compact())
ctx.images.length=0
ctx.layoutComposer()
assert(compact())
assert.equal(ctx.log.scrollTop,10)
console.log('悬浮栏结构、输入区焦点切换、草稿保留及滚动位置模拟通过')

const installCode=html.slice(html.indexOf('const nativeApp='),html.indexOf("$('serviceRefresh').onclick="))
assert.match(html,/<details id=installTools><summary>安装与配对<\/summary>.*id=apkDownload .*href="\/Codex.apk" download>/)
for(const app of [false,true]){
 const nodes={installTools:{},apkDownload:{download:true,removeAttribute(key){delete this[key]}},pairCode:{},pairNote:{}}
 vm.runInNewContext(installCode,{$:key=>nodes[key],navigator:{userAgent:app?'CodexDesk/1 WebTabs/1':'Chrome'},location:{origin:'http://127.0.0.1:8787'}})
 assert(!nodes.installTools.hidden)
 assert.equal(!!nodes.pairCode.hidden,app)
 assert.equal(!!nodes.apkDownload.download,!app)
 if(app)assert(nodes.pairNote.textContent.includes('http://127.0.0.1:8787/Codex.apk'))
}
console.log('独立应用和浏览器的安装入口、下载方式和配对按钮模拟通过')

const linkCode=html.slice(html.indexOf('function webAddress('),html.indexOf('const webUrl='))
const origin='http://127.0.0.1:8787'
for(const nativeApp of [true,false]){
 const page={URL,nativeApp,location:{origin},navigator:{userAgent:'WebTabs/1'},
  el:(tag,text)=>({tag,text,append(){}}),document:{createTextNode:text=>({text})}}
 vm.runInNewContext(linkCode,page)
 const apk=origin+'/Codex.apk'
 const a=page.webLink('下载',apk)
 assert.equal(a.href,apk)
 assert.equal(a.target,nativeApp?undefined:'_blank')
 assert.equal(a.referrerPolicy,'no-referrer')
 for(const path of ['/','/pair','/Codex.apk?x','/Codex.apk#x','/a/../Codex.apk','/codex.apk']){
  assert(!page.webLink('链接',origin+path).href)
 }
}
console.log('聊天 APK 下载链接及其他同源路径过滤通过')

const appNodes={},commands=[]
const app={$:key=>appNodes[key]??={},navigator:{userAgent:'CodexDesk/1 AppUpdate/1 AppVersion/1.8'},
 systemBarPort:{postMessage:cmd=>commands.push(cmd)},drafts:new Map(),msg:{value:''},images:[],docs:[],confirm:()=>false}
vm.runInNewContext(installCode,app)
assert.equal(appNodes.appVersion.textContent,'Codex 1.8')
assert(appNodes.installTools.hidden)
app.checkForUpdate()
assert.deepEqual(commands,['check-update'])
assert(appNodes.updateApp.hidden&&appNodes.checkApp.disabled)
app.apkState('available','1.9')
assert.equal(appNodes.updateApp.textContent,'更新到 1.9')
assert(!appNodes.updateApp.hidden)
let denied=false
app.msg.value='draft'
appNodes.updateApp.onclick({preventDefault(){denied=true}})
assert(denied)
for(const state of ['current','error','denied','invalid','submitted']){
 app.apkState(state,'')
 assert(appNodes.updateApp.hidden&&!appNodes.checkApp.disabled)
}
assert.equal(commands.length,1)
console.log('当前版本、新版本、草稿保护和取消更新后重试通过')

const menuLogic=html.slice(html.indexOf('function togglePin(t)'),html.indexOf("$('menu').onclick="))
const pinLogic=html.slice(html.indexOf('const chatKey='),html.indexOf('const drafts='))
assert.match(html,/<dialog id=chatMenu[^]*?<button id=agentOpen[^]*?<\/dialog>/)
for(const engine of ['codex','claude','antigravity']){
 const nodes={},actions=[]
 const node=id=>nodes[id]??={showModal(){this.open=true},close(){this.open=false},click(){actions.push(id)},addEventListener(event,fn){this[event]=fn}}
 const ctx={$:node,engine,id:'sample',pending:false,data:{threadId:'sample',threads:[{id:'sample',title:'Example',projectId:'base'}]},window:{},localStorage:{},pins:[],list(){},chooseEngine:p=>actions.push(['new',p]),manage:(t,archived)=>actions.push(['manage',t.provider,t.id,archived]),warn:msg=>actions.push(msg)}
 vm.runInNewContext(pinLogic+'\n'+menuLogic,ctx)
 const menu=node('chatMenu')
 const open=()=>{node('chatMore').onclick();assert(menu.open)}
 const choose=name=>{
  let blocked=false
  menu.click({target:{closest:()=>node(name)},stopImmediatePropagation(){blocked=true}})
  assert(!menu.open)
  if(!blocked)node(name).onclick()
 }
 open()
 assert.equal(node('chatMenuTitle').textContent,'Example')
 choose('quickNew')
 assert.deepEqual(actions.pop(),['new','base'])
 open();choose('quickPin')
 assert.equal(ctx.pins[0],engine+':sample')
 open()
 assert.equal(node('quickPinLabel').textContent,'取消置顶')
 choose('quickPin')
 assert.equal(ctx.pins.length,0)
 open();choose('quickManage')
 assert.deepEqual(actions.pop(),['manage',engine,'sample',false])
 for(const [target,action] of [['quickModel','model'],['quickFiles','files'],['quickStatus','statusOpen']]){
  open();choose(target);assert.equal(actions.pop(),action)
 }
 open();ctx.id='other';choose('quickManage')
 assert.match(actions.pop(),/已切换/)
 open();assert(node('chatOptions').hidden);choose('quickNew')
 assert.deepEqual(actions.pop(),['new',''])
}
console.log('三引擎右上角操作菜单、置顶、管理、项目新建和切换保护通过')
