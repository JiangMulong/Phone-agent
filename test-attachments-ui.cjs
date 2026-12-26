const fs=require('node:fs'),assert=require('node:assert/strict')
const {JSDOM}=require('jsdom')
const html=fs.readFileSync(__dirname+'/mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(__dirname+'/'+name,'utf8')+'</script>')
assert(html.indexOf('<dialog id=viewer ')<html.indexOf('<dialog id=attachmentCenter '))
assert(html.indexOf('<dialog id=attachmentCenter ')<html.indexOf('<dialog id=attDetail '))
const calls=[],saved=[],rows=[],confirmations=[]
let directory=0,answer=false,block,wait,changed=false
for(let i=0;i<55;i++){
 const engine=['codex','claude','antigravity'][i%3]
 rows.push({engine,thread:engine+'-test',title:'测试 '+engine,projectId:'test',name:i===0?'<img>.txt':'附件'+i+'.txt',key:'k'+i,
  size:10,time:10000-i,type:i===3?'image':i===5?'audio':'file',status:i===4?'missing':'ok',source:'history',
  physical:'p'+(i===2?1:i),removable:i===3,messageIndex:0,digest:i<=2?'same':'h'+i})
}
const reply=value=>({ok:true,json:async()=>value})
const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
 w.matchMedia=()=>({matches:false,addEventListener(){}})
 w.TextDecoder=TextDecoder
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
 w.confirm=text=>{confirmations.push(text);return answer}
 w.prompt=(_,name)=>name
 w.fetch=async(_,options)=>{
  const body=JSON.parse(options.body)
  const provider=body.claude?'claude':body.antigravity?'antigravity':'codex'
  const request=body.claude||body.antigravity||body
  if(body.op==='attachments'){
   calls.push(body)
   if(body.action==='read'){
    if(block)await block
    return reply({mime:body.key==='k3'?'image/webp':body.key==='k5'?'audio/ogg':'application/octet-stream',base64:'PGI+Cg=='})
   }
   if(body.action==='plan'){if(block)await block;return reply({token:'once',count:1,bytes:10})}
   if(body.action==='remove'){
    rows[3].status='removed';rows[3].removable=false
    return reply({count:1})
   }
   return reply({rows,warnings:[],cacheBytes:100})
  }
  if(request.op==='fileList')return reply({relative:'',entries:[],manage:{projectId:'test',cwd:changed&&directory?'~/new':'~/test',dirKey:'d'+directory++}})
  if(request.op==='fileManage'){saved.push(request.file);return reply({})}
  const id=provider+'-test'
  return reply({threads:[{id,title:'测试',projectId:'test',model:'x',shared:true,online:true,cwd:'/work'}],
   projects:[{id:'test',name:'测试项目'}],threadId:id,items:[['user',['文字']]],queue:[],rev:'one',states:{}})
 }
}})
const w=dom.window,$=id=>w.document.getElementById(id)
const tick=()=>new Promise(r=>setTimeout(r,20))
const items=()=>[...$('attList').querySelectorAll('button')]
async function click(id){$(id).click();await tick()}
function filter(id,value){$(id).value=value;$(id).onchange()}
async function run(){
 await tick()
 await click('chatMore');await click('quickAttachments')
 assert($('attachmentCenter').open)
 assert.equal(items().length,19)
 assert.equal(calls.length,1)
 assert.equal(calls[0].autoClear,true)
 await click('attClose');await click('attachmentSettings')
 assert.equal(items().length,50)
 assert.match($('attTotals').textContent,/530 B/)
 assert.equal($('attList').querySelectorAll('img').length,0)
 await click('attNext');assert.equal(items().length,5)
 filter('attEngine','antigravity')
 assert(items().every(n=>n.textContent.includes('Antigravity')))
 filter('attType','audio')
 assert.equal(items().length,1)
 items()[0].click();await tick()
 assert($('attPreview').querySelector('audio'))
 assert($('attDraft').hidden)
 await click('attBack')
 filter('attEngine','');filter('attType','')
 filter('attReview','issue')
 assert.equal(items().length,1);items()[0].click();await tick()
 assert($('attDraft').hidden&&$('attSave').hidden&&$('attDelete').hidden)
 await click('attBack')
 filter('attReview','duplicate');await tick()
 assert.equal(items().length,3)
 assert.equal($('attList').querySelectorAll('.attGroup').length,1)
 items()[0].click();await tick()
 assert.equal($('attName').textContent,'<img>.txt')
 assert.equal($('attPreview').querySelector('pre').textContent,'<b>\n')
 assert(!$('attPreview').querySelector('b'))
 await click('attDraft')
 assert(!$('attachmentCenter').open)
 assert.match($('draftFiles').textContent,/<img>.txt/)
 await click('fileAttachments')
 await click('attAuto');await click('attRefresh')
 assert.equal(calls.at(-1).autoClear,false)
 await click('attClear')
 assert.deepEqual(calls.slice(-2).map(x=>x.action),['clearCache','list'])
 await click('attRebuild')
 assert.equal(calls.at(-1).action,'rebuild')
 await click('attSelect')
 items()[0].click();items()[1].click()
 answer=true
 await click('attCopy')
 assert.deepEqual(saved.map(s=>s.dirKey),['d0','d1'])
 assert(saved.every(s=>s.base64==='PGI+Cg=='&&s.action==='import'&&s.projectId==='test'))
 directory=0;changed=true
 await click('attSelect');items()[0].click();items()[1].click()
 await click('attCopy')
 assert.match($('attNotice').textContent,/根目录已变化/)
 assert.equal(saved.length,3)
 filter('attReview','remove')
 assert.equal(items().length,1)
 items()[0].click();await tick()
 const count=confirmations.length
 block=new Promise(resolve=>wait=resolve)
 await click('attDelete')
 $('attDetail').close()
 wait();await tick();block=null
 assert.equal(confirmations.length,count)
 items()[0].click();await tick()
 answer=false;await click('attDelete')
 assert.equal(calls.at(-1).action,'plan')
 assert.match(confirmations.at(-1),/永久清理/)
 answer=true;await click('attDelete')
 assert.deepEqual(calls.slice(-3).map(x=>x.action),['plan','remove','refresh'])
 assert.equal(calls.at(-2).token,'once')
 assert.equal(items().length,0)
 filter('attReview','')
 block=new Promise(resolve=>wait=resolve)
 items()[0].click()
 await click('attBack');await click('attClose')
 wait();await tick()
 assert(!$('attPreview').textContent)
 await click('attachmentSettings')
 filter('attEngine','claude')
 items()[0].click();await tick()
 await click('attJump')
 assert.equal(w.localStorage.chatEngine,'claude')
 assert.equal(calls.at(-1).op,'attachments')
 console.log('附件管理界面模拟通过，覆盖三引擎、分页、筛选、预览、复用、项目保存、清理确认、跳转与过期结果隔离')
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.close())
