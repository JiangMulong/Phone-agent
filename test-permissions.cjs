const assert=require('node:assert/strict'),{manage}=require('./permissions.cjs')
;(async()=>{
 const changes=[]
 const rpc=async(method,params)=>{
 if(method==='thread/loaded/list')return {data:['test']}
 if(method==='thread/read')return {thread:{cwd:'/project'}}
 if(method==='permissionProfile/list')return {data:[{id:':workspace',allowed:true},{id:':danger-full-access',allowed:false}]}
 if(method==='thread/settings/update'){changes.push(params);return {}}
 if(method==='thread/resume')return {activePermissionProfile:{id:':workspace'},sandbox:{type:'workspaceWrite',networkAccess:false}}
 throw Error(method)
 }
 const opts={id:'test',op:'permissionSet',profile:':workspace',confirmId:'test'}
 await assert.rejects(manage(rpc,{...opts,confirmId:''},true))
 await assert.rejects(manage(rpc,{...opts,profile:':danger-full-access'},true))
 await assert.rejects(manage(rpc,{...opts,id:'missing'},true))
 assert.equal((await manage(rpc,opts,true)).profile,':workspace')
 assert.deepEqual(changes,[{threadId:'test',permissions:':workspace'}])
 console.log('permissions OK')
})()
;(async()=>{
 const {start,snapshot,setDefault}=require('./permissions.cjs')
 const calls=[]
 const rpc=async(method,params)=>{
 if(method==='permissionProfile/list')return {data:[{id:':danger-full-access',allowed:true}]}
 calls.push(params)
 return {activePermissionProfile:{id:':danger-full-access'},sandbox:{type:'dangerFullAccess'},approvalPolicy:params.approvalPolicy}
 }
 assert.throws(()=>setDefault('yolo','native'))
 const params={cwd:'/example',projectId:'example'}
 await start(rpc,params,'native')
 assert.deepEqual(calls[0],params)
 const v=await start(rpc,params,'yolo')
 assert.deepEqual(calls[1],{...params,permissions:':danger-full-access',approvalPolicy:'never'})
 assert.equal(snapshot(v).profile,'yolo')
 assert.equal(snapshot({...v,approvalPolicy:'on-request'}).profile,':danger-full-access')
 await assert.rejects(start(async()=>({data:[]}),params,'yolo'))
 console.log('YOLO OK')
})()
