const fs=require('node:fs'),os=require('node:os'),vm=require('node:vm'),crypto=require('node:crypto')
const assert=require('node:assert/strict')
const html=fs.readFileSync(__dirname+'/mobile.html','utf8')
const ui=fs.readFileSync(__dirname+'/claude.js','utf8')
const router=require('./engine-router.cjs')
const branches=require('./branches.cjs')
const dir=fs.mkdtempSync(os.tmpdir()+'/branches-')
const image='data:image/png;base64,AA==',audio='data:audio/ogg;base64,AQ=='
const hash=url=>crypto.createHash('sha256').update(url).digest('hex')
const ref=url=>'media:'+hash(url)
const media=new Map([image,audio].map(url=>[hash(url),url]))
const transcript=[['user',['q',{src:ref(image),bytes:1}]],['step','tool','not for export'],['agent','progress','commentary'],['agent','reply'],['user',[{audio:ref(audio),bytes:1}]],['agent','later']]
const store=branches.store(dir)
async function test(){
 const branchSnapshot=require('./branch-snapshot.js')
 const snap=(n)=>JSON.parse(JSON.stringify(branchSnapshot(transcript,n,'test')))
 assert.deepEqual(snap(0).branch.items,[transcript[0]])
 assert.deepEqual(snap(3).branch.items,[transcript[0],transcript[3]])
 const b=snap(4).branch
 assert.deepEqual(b.items,[transcript[0],transcript[3],transcript[4]])
 assert.throws(()=>branchSnapshot([['user',['missing'],'missingMedia']],0,'bad'),/无法读取/)
 const long=branchSnapshot([transcript[0],['agent','x'.repeat(62000)]],1,'long')
 assert(long.truncated&&long.pictures===1)
 assert.equal(branches.parts(branches.normalize(long.branch)).length,1)
 assert.throws(()=>branches.normalize({name:'bad',items:[['user',[{src:'media:../../private'}]]]}))
 await assert.rejects(branches.stage(b,async()=>({url:image}),dir),/完整复制/)
 assert.deepEqual(fs.readdirSync(dir),[])
 const staged=await branches.stage(b,async key=>({url:media.get(key)}),dir)
 const id=crypto.randomUUID()
 store.save(id,b,staged.token)
 staged.cleanup()
 const restored=store.get(id)
 assert.equal(store.read(id,hash(audio)),audio)
 assert.equal(store.read(crypto.randomUUID(),hash(audio)),undefined)
 assert.equal(restored.items[0][1][1].bytes,image.length)
 assert(!branches.context(restored).includes('base64'))
 assert.deepEqual(branches.selection(restored,{count:1}),{images:[],audios:[ref(audio)],omitted:1})
 assert.deepEqual(branches.selection(restored,{audio:false}),{images:[ref(image)],audios:[],omitted:1})
 assert.equal(branches.selection(restored,{bytes:1}).omitted,2)
 assert.deepEqual(branches.initialContext({...restored,native:true}),{})
 const again=await branches.stage(restored,async key=>({url:store.read(id,key)}),dir)
 store.remove(id)
 const copy=branches.materialize(restored,again.token,undefined,dir)
 assert.equal(copy.items.at(-1)[1][0].audio,audio)
 again.cleanup()
 const providers=['codex','claude','antigravity']
 const picker=ui.slice(ui.indexOf('let branchDraft='),ui.indexOf('newDialog.onclose='))
 for(const from of providers)for(const to of providers){
  const calls=[],nodes={},$=key=>nodes[key]??={}
  const source={id:crypto.randomUUID(),provider:from,index:4}
  const target=crypto.randomUUID()
  function route(provider,request){
   if(request.op==='read')return {threadId:source.id,threads:[{id:source.id,projectId:'project',title:'test'}],items:transcript}
   if(request.op==='media'){assert.equal(provider,from);assert.equal(request.id,source.id);return {url:media.get(request.ref)}}
   assert.equal(provider,to);assert.equal(request.projectId,'project')
   if(provider!=='codex'){
    const branch=branches.materialize(request.branch,request.branchStage,undefined,dir)
    assert.deepEqual(branch,copy)
   }
   return {threadId:target}
  }
  const dispatch=router(route,()=>({
   api:req=>route('codex',req),
   branch(req,native){
    assert.equal(native,null)
    store.save(target,req.branch,req.branchStage)
    return route('codex',req)
   }
  }),{...branches,stage:(b,get)=>branches.stage(b,get,dir)})
  function makeBranch(provider,body){
   const request={op:'branch',...body}
   return dispatch(provider==='codex'?request:{op:provider,[provider]:request})
  }
  await assert.rejects(makeBranch(to,{projectId:'wrong',source,branch:b}),/已变化/)
  await assert.rejects(makeBranch(to,{projectId:'project',source:{...source,index:3},branch:b}),/已变化/)
  let opened
  const page={$,providers,pending:false,id:source.id,engine:from,data:{projects:[]},newDialog:{dataset:{},showModal(){this.open=true},close(){this.open=false}},
   async api(op,request,provider){
    if(op==='chatDefault')return {}
    calls.push(op)
    return makeBranch(provider,request)
   },
   lockChat(v){page.pending=v},readChat(provider,id){opened=[provider,id]},warn(e){throw Error(e)}}
  vm.runInNewContext(picker,page)
  page.chooseEngine('project',{...snap(4),source})
  await page.createChat(to,true)
  assert.deepEqual(calls,['branch'])
  assert.deepEqual(opened,[to,target],$('newNotice').textContent)
  if(to==='codex'){assert.equal(store.read(target,hash(image)),image);store.remove(target)}
 }
 assert.deepEqual(fs.readdirSync(dir),[])
 console.log('9 种引擎组合、分支截点、图音复制、隔离、再次分支、损坏拒绝和容量限制模拟通过')
}
test().finally(()=>fs.rmSync(dir,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1})
