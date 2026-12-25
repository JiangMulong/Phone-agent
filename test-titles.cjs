const assert=require('node:assert/strict')
const {draftName,display,format,naming}=require('./titles.cjs')
;(async()=>{
 const draft=draftName()
 assert.equal(display({name:draft,title:''}),draft)
 assert.equal(display({name:draft,title:'请帮我修复标题。还有细节'}),'修复标题')
 assert.equal(display({name:'新对话 · 功能规划',title:'首条消息'}),'新对话 · 功能规划')
 assert.equal(display({name:null,title:'## **整理文档**\n第二行'}),'整理文档')
 assert.equal(display({title:'😀'.repeat(40)}),'😀'.repeat(32)+'…')
 assert.deepEqual(format([{name:'手工名称',title:'首条消息',id:1}]),[{id:1,title:'手工名称'}])
 const row={name:draft,title:''},writes=[]
 const db={prepare:()=>({get:()=>row})}
 const svc=naming(db,async(method,{name})=>{
 assert.equal(method,'thread/name/set')
 writes.push(name);row.name=name
 })
 await svc.afterStart('test','第一条任务说明',false)
 await svc.afterStart('test','后续消息',false)
 assert.deepEqual(writes,['第一条任务说明'])
 row.name=draft
 await Promise.all([svc.afterStart('test','自动标题',false),svc.rename('test','手工名称')])
 assert.equal(row.name,'手工名称')
 await svc.afterStart('test','后续',false)
 assert.equal(row.name,'手工名称')
 row.name=draft
 await svc.afterStart('test','',true)
 assert.equal(row.name,'图片对话')
 row.name=null;row.title='普通对话原生标题'
 await svc.afterStart('test','后续',false)
 assert.equal(row.name,null)
 console.log('titles OK')
})()
