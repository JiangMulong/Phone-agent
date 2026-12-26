const assert=require('node:assert/strict')
const fs=require('node:fs'),{JSDOM}=require('jsdom')
const html=fs.readFileSync('mobile.html','utf8').replace(/<script src="\/([^"]+)"><\/script>/g,(_,name)=>'<script>'+fs.readFileSync(name,'utf8')+'</script>')
const {window:w}=new JSDOM(html,{runScripts:'dangerously',url:'http://127.0.0.1:8787/',beforeParse(w){
 w.fetch=()=>new Promise(()=>{})
 w.matchMedia=()=>({matches:false,addEventListener(){}})
}})
const $=id=>w.document.getElementById(id),log=$('log')
try{
 for(const provider of ['codex','claude','antigravity']){
  const view={threadId:'demo',threads:[{id:'demo',title:'示例',model:'default',online:true,cwd:'/work'}],projects:[],queue:[],
   items:[['step','任务','执行中','inProgress',null,['/work/a'],{id:'demo',progress:'开始'}],
    ['user',['测试',{audio:'data:audio/ogg;base64,AAAA'}]],['agent','回复'],['step','工具','详情','completed']]}
  function draw(){
   w.snapshot=JSON.parse(JSON.stringify(view))
   w.eval('data=snapshot;render(data,true)')
  }
  log.replaceChildren()
  w.provider=provider
  w.eval("engine=provider;id='demo';rev='1'")
  draw()
  const nodes=Array.from(log.children),audio=log.querySelector('audio'),last=log.lastChild
  nodes[0].open=last.open=true
  $('down').hidden=false;log.scrollTop=75
  const observer=new w.MutationObserver(()=>{})
  observer.observe(log,{childList:true,attributes:true,subtree:true})
  draw()
  assert.equal(observer.takeRecords().length,0,'相同快照不应改动消息区')
  view.items[0][6].progress='完成'
  draw()
  assert.equal(log.firstChild,nodes[0])
  view.items[0][2]='新输出'
  view.items[0][3]='completed'
  draw()
  assert.match(log.firstChild.textContent,/完成.*新输出/)
  assert(log.firstChild.open&&last.open)
  assert.equal(log.scrollTop,75)
  assert.equal(log.querySelector('audio'),audio)
  assert(nodes.slice(1).every(n=>n.isConnected))
  view.items.splice(1,0,['agent','插入'])
  draw()
  assert.equal(log.querySelector('audio'),audio)
  assert.equal(w.eval("logRows.get(log.querySelector('.user')).index"),2)
  view.items.splice(1,1)
  draw()
  assert.equal(log.querySelector('audio'),audio)
  assert.equal(log.lastChild,last)
  assert.equal(log.children.length,nodes.length)
  assert.equal(w.eval("logRows.get(log.querySelector('.user')).index"),1)
  view.items[2][1]='修改后的回答'
  view.items.push(['agent','追加回答'])
  draw()
  assert.equal(log.querySelectorAll('.copyAnswer').length,2)
  assert.equal(log.querySelector('.agent').textContent,'修改后的回答')
  assert(last.isConnected&&last.open)
  const answer=log.querySelector('.agent')
  view.items.splice(2,0,['step','一','详情'],['step','二','详情'])
  draw()
  assert.equal(log.querySelector('.agent'),answer)
  view.items.splice(2,2)
  draw()
  assert.equal(log.querySelector('.agent'),answer)
  assert(last.isConnected&&last.open)
  observer.disconnect()
 }
 console.log('三引擎消息增量刷新通过')
 Object.defineProperty(w.document,'visibilityState',{get:()=>'visible'})
 let now=1000000
 w.Date.now=()=>now
 const turn=w.snapshot.turn={status:'completed',duration_ms:2000}
 w.updateBar()
 const bar=new w.MutationObserver(()=>{})
 bar.observe($('bar'),{subtree:true,childList:true,attributes:true})
 w.tickBar()
 assert.equal(bar.takeRecords().length,0)
 Object.assign(turn,{status:'inProgress',turn_id:'mock',started_at:now/1000,awaitingOutput:true})
 w.updateBar()
 bar.takeRecords()
 now+=1000;w.tickBar()
 assert.equal($('clock').textContent,'(0m 01s)')
 assert.deepEqual(Array.from(bar.takeRecords(),r=>r.target.id),['clock'])
 now+=29000;w.tickBar()
 assert.equal($('state').textContent,'等待模型回复')
 Object.assign(turn,{retrying:true,retryAt:now+3000,retryKind:'network'})
 w.updateBar()
 now+=1000;w.tickBar()
 assert.match($('progress').textContent,/2 秒后/)
 Object.assign(turn,{retrying:false,awaitingOutput:false,resumedAt:now})
 w.updateBar()
 assert.equal($('state').textContent,'连接已恢复')
 now+=6000;w.tickBar()
 assert.equal($('state').textContent,'运行中')
 console.log('空闲状态、秒数、等待、重试和恢复提示通过')
}finally{w.close()}
