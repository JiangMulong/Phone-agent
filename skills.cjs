const fs=require('node:fs'),path=require('node:path')
const home=fs.realpathSync(process.env.HOME)
const valid=n=>typeof n==='string'&&/^[\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,127}$/u.test(n)
const mentions=text=>[...new Set(Array.from(text.matchAll(/@\{([^{}\s]+)\}/g),m=>m[1]))]
function scan(dir,scope,source,command=false){
 const items=[]
 if(!fs.existsSync(dir)||fs.realpathSync(dir)!==dir||!fs.statSync(dir).isDirectory())return items
 for(const entry of fs.readdirSync(dir,{withFileTypes:true}).slice(0,500)){
  if(command?!entry.isFile()||!entry.name.endsWith('.md'):!entry.isDirectory())continue
  const name=command?entry.name.slice(0,-3):entry.name
  if(!valid(name))continue
  const file=path.join(dir,entry.name,command?'':'SKILL.md')
  if(!fs.existsSync(file))continue
  const stat=fs.lstatSync(file)
  if(!stat.isFile()||stat.size>262144)continue
  const header=fs.readFileSync(file,'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||''
  if(/^user-invocable:\s*false\s*$/m.test(header))continue
  const description=header.match(/^description:[ \t]*(.*)$/m)?.[1]?.slice(0,240)||''
  items.push({name,description,scope,source,command,path:file})
 }
 return items
}
function local(cwd,state,engine='Claude'){
 const items=scan(home+'/.phone-agent/skills','个人','自建共享')
 if(engine==='Claude'){
  items.push(...scan(cwd+'/.claude/skills','项目','Claude'),...scan(home+'/.claude/skills','个人','Claude'),...scan(cwd+'/.claude/commands','项目','Claude',true))
  if(state)items.push(...scan(state+'/skills','会话','Claude'),...scan(state+'/commands','会话','Claude',true))
 }else if(engine==='Antigravity'){
  for(const dir of ['.agents','.agent'])items.push(...scan(path.join(cwd,dir,'skills'),'项目',engine))
  for(const dir of ['.gemini/config','.agents'])items.push(...scan(path.join(home,dir,'skills'),'个人',engine))
 }
 return items
}
function merge(items,engine){
 const priority=s=>engine==='Codex'&&s.source==='Codex'?-1:({会话:0,项目:1,个人:2,系统:3}[s.scope]??4)*2+(s.source===engine?0:1)
 const map=new Map()
 for(const item of items.sort((a,b)=>priority(a)-priority(b))){
  const key=(item.command?'/':'@')+item.name
  if(!map.has(key))map.set(key,item)
 }
 return [...map.values()]
}
async function catalog(rpc,cwd,state,engine='Codex'){
 const items=local(cwd,state,engine)
 let warning=''
 if(engine==='Codex'&&rpc){
  try{
   const {data}=await rpc('skills/list',{cwds:[cwd],forceReload:true})
   const row=data.find(r=>r.cwd===cwd)
   if(!row)throw Error('missing workspace')
   for(const s of row.skills){
    if(!valid(s.name)||typeof s.path!=='string')continue
    if(!s.enabled){
     for(let i=items.length-1;i>=0;i--)if(items[i].path===s.path)items.splice(i,1)
     continue
    }
    const scope=({user:'个人',repo:'项目',system:'系统',admin:'系统'})[s.scope]||'个人'
    items.push({name:s.name,path:s.path,source:'Codex',scope,description:(s.shortDescription||s.description||'').slice(0,240)})
   }
  }catch{warning='Codex 技能暂不可用，已显示本地技能，请稍后刷新。'}
 }
 return {items:merge(items,engine),warning}
}
const publicList=items=>({skills:items.map(({name,description,scope,command,source})=>({name,description,scope:scope+' · '+source,command:!!command}))})
async function list(...args){
 const {items,warning}=await catalog(...args)
 return {...publicList(items),warning}
}
function select(items,name,warning){
 const item=items.find(s=>s.name===name&&!s.command)
 if(!item)throw Error(warning||'找不到技能 '+name+'，请刷新列表')
 return item
}
async function resolve(rpc,cwd,state,engine,text){
 const names=mentions(text)
 if(!names.length)return []
 const {items,warning}=await catalog(rpc,cwd,state,engine)
 return names.map(name=>{
  const {path,source}=select(items,name,warning)
  return {name,path,source}
 })
}
function check(file){
 if(!path.isAbsolute(file)||path.basename(file)!=='SKILL.md'||!fs.existsSync(file)||fs.realpathSync(file)!==file||!fs.statSync(file).isFile())throw Error('技能文件不可用或路径已变化，请刷新技能列表')
 return file
}
async function attach(rpc,cwd,text,input){
 const files=[]
 for(const s of await resolve(rpc,cwd,null,'Codex',text)){
  if(s.source==='Codex')input.push({type:'skill',name:s.name,path:s.path})
  else files.push(check(s.path))
 }
 if(files.length)input.push({type:'text',text:'请遵循当前权限，读取并应用以下技能说明：\n'+files.join('\n'),text_elements:[]})
}
// Only copy explicitly selected packages into the existing per-session mount.
// Never mount the host home, expose sibling skills, or follow symbolic links.
function snapshot(file,state,temporary){
 const root=path.dirname(file)
 if(!path.dirname(root).split(path.sep).includes('skills')||path.basename(root)==='skills')throw Error('不支持此技能目录结构')
 if(fs.realpathSync(state)!==state)throw Error('会话目录已变化')
 const dest=fs.mkdtempSync(state+'/shared-skill-')
 let count=0,bytes=0
 function copy(from,to,depth){
  for(const entry of fs.readdirSync(from,{withFileTypes:true})){
   if(entry.name.startsWith('.')||entry.name==='node_modules'||entry.isSymbolicLink())continue
   if(++count>500||depth>10)throw Error('技能包含的文件过多')
   const src=path.join(from,entry.name),out=path.join(to,entry.name)
   if(entry.isDirectory()){fs.mkdirSync(out,{mode:0o700});copy(src,out,depth+1)}
   else if(entry.isFile()){
    const st=fs.lstatSync(src)
    if(!st.isFile()||st.nlink!==1||fs.realpathSync(src)!==src)throw Error('技能文件已变化或包含硬链接')
    if((bytes+=st.size)>16*1024*1024)throw Error('技能包超过 16 MiB')
    fs.copyFileSync(src,out,fs.constants.COPYFILE_EXCL)
   }
  }
 }
 try{copy(root,dest,0)}catch(e){fs.rmSync(dest,{recursive:true,force:true});throw e}
 temporary?.push(dest)
 return '/root/mobile-state/'+path.basename(dest)+'/SKILL.md'
}
function instructions(cwd,state,text,agy=false,selected,temporary){
 const names=mentions(text),command=!agy&&text.match(/^\/([\p{L}\p{N}_.:-]+)(?:\s|$)/u)?.[1]
 if(!names.length&&!command)return text
 // Re-check queued references against the current sharing policy, including old queues.
 const engine=agy?'Antigravity':'Claude'
 const items=merge(local(cwd,agy?null:state,engine),engine)
 const files=names.map(name=>{
  const file=check(select(items,name).path)
  if(selected&&select(selected,name).path!==file)throw Error('技能来源已变化，请重新选择技能')
  if(agy)return file
  if(file.startsWith(state+'/skills/'))return '/root/mobile-state/'+path.relative(state,file)
  if(file.startsWith(cwd+'/'))return '/work/'+path.relative(cwd,file)
  return snapshot(file,state,temporary)
 })
 if(command){
  const file=[...scan(cwd+'/.claude/commands','项目','Claude',true),...scan(state+'/commands','会话','Claude',true)].find(s=>s.name===command)?.path
  if(file)files.push(file.startsWith(state+'/')?'/root/mobile-state/'+path.relative(state,file):'/work/'+path.relative(cwd,file))
 }
 return files.length?'请遵循当前权限，读取并应用以下技能或命令文件（命令后的文字是参数）：\n'+files.join('\n')+'\n\n'+text:text
}
module.exports={list,resolve,attach,instructions,mentions,publicList,claude:local}
