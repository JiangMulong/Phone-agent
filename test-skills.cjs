const fs=require('node:fs'),assert=require('node:assert/strict')
async function run(){
 const root=fs.mkdtempSync(require('node:os').tmpdir()+'/skills-')
 try{
  process.env.HOME=root+'/home'
  fs.mkdirSync(process.env.HOME)
  const skills=require('./skills.cjs')
  const state=root+'/state',dir=root+'/.claude'
  fs.mkdirSync(dir+'/skills/check',{recursive:true});fs.mkdirSync(dir+'/commands')
  fs.writeFileSync(dir+'/skills/check/SKILL.md','---\ndescription: 检查代码\n---\nprivate body')
  fs.writeFileSync(dir+'/commands/report.md','private body')
  fs.symlinkSync(dir+'/commands/report.md',dir+'/commands/link.md')
  const items=skills.claude(root,state)
  assert.equal(items.length,2);assert.equal(items[0].description,'检查代码')
  const listed=JSON.stringify(skills.publicList(items));assert(!listed.includes('private body')&&!listed.includes('path'))
  const text=skills.instructions(root,state,'/report @{check} test')
  assert(text.includes('/work/.claude/commands/report.md')&&text.includes('/work/.claude/skills/check/SKILL.md'))
  assert.throws(()=>skills.instructions(root,state,'@{../file}'))
  const rpc=async(op,args)=>{assert.equal(op,'skills/list');assert.deepEqual(args.cwds,[root]);return {data:[{cwd:root,skills:[{name:'check',enabled:true,path:'mock-path'},{name:'disabled',enabled:false}]}]}}
  const input=[];await skills.attach(rpc,root,'@{check} @{check}',input)
  assert.deepEqual(input,[{type:'skill',name:'check',path:'mock-path'}])
  await assert.rejects(skills.attach(rpc,root,'@{disabled}',[]))
  const sub=root+'/workspace',pkg=process.env.HOME+'/.phone-agent/skills/example'
 for(const name of [pkg+'/references',sub+'/.agents/skills/shared',sub+'/.claude/skills/review',state+'/skills/private']){
  fs.mkdirSync(name,{recursive:true});fs.writeFileSync(name+'/SKILL.md','test')
 }
 fs.writeFileSync(pkg+'/SKILL.md','example');fs.symlinkSync(dir+'/commands/report.md',pkg+'/unrelated')
 const backend=async()=>({data:[{cwd:sub,skills:[{name:'builtin',enabled:true,scope:'system',path:'system-path'},{name:'download',enabled:true,scope:'user',path:'user-path'}]}]})
 for(const engine of ['Codex','Claude','Antigravity']){
  const session=engine==='Claude'?state:null
  const view=await skills.list(backend,sub,session,engine)
  assert(view.skills.some(x=>x.name==='example'&&x.scope.includes('自建共享')))
  for(const [name,owner] of [['builtin','Codex'],['download','Codex'],['review','Claude'],['shared','Antigravity']]){
   assert.equal(view.skills.some(x=>x.name===name),engine===owner)
   if(engine!==owner)await assert.rejects(skills.resolve(backend,sub,session,engine,'@{'+name+'}'))
  }
  assert.equal(view.skills.some(x=>x.name==='private'),!!session)
  assert(!JSON.stringify(view).includes(root))
  const selected=await skills.resolve(backend,sub,session,engine,'@{example}')
  if(engine==='Claude'){
   const dirs=[],prompt=skills.instructions(sub,state,'@{example}',false,selected,dirs)
   assert(prompt.includes('/root/mobile-state/shared-skill-'))
   assert(fs.existsSync(dirs[0]+'/references/SKILL.md'));assert(!fs.existsSync(dirs[0]+'/unrelated'))
  }else if(engine==='Antigravity')assert(skills.instructions(sub,state,'@{example}',true,selected).includes(pkg+'/SKILL.md'))
 }
 assert.throws(()=>skills.instructions(sub,state,'@{builtin}',false,[{name:'builtin',path:'system-path'}]))
 const cross=[];await skills.attach(backend,sub,'@{builtin} @{example}',cross)
 assert.equal(cross[0].type,'skill');assert(cross[1].text.includes('/.phone-agent/skills/example/SKILL.md'))
 const fallback=await skills.list(async()=>{throw Error('offline')},sub)
 assert(fallback.warning&&fallback.skills.some(s=>s.name==='example'))
 console.log('三引擎互通、会话私有隔离、容器资源复制及离线回退通过')
 console.log('技能发现、命令、路径校验和 Codex 原生输入通过')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e);process.exitCode=1})
