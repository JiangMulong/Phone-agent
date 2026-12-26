// Read one snapshot per launch. Only metadata and digests survive a turn.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {createHash,randomUUID}=require('node:crypto')
const home=fs.realpathSync(process.env.HOME)
const store=process.env.PHONE_AGENT_RULE_STATE||path.join(home,'.local/share/phone-agent/rules')
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const inside=file=>file===home||file.startsWith(home+'/')
const display=file=>inside(file)?'~'+file.slice(home.length):file
const globalDir=path.resolve(process.env.CODEX_HOME||path.join(home,'.codex'))
const projectLimit=32768,globalLimit=1024*1024
function read(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return null}
}
function write(file,value){
 fs.mkdirSync(store,{recursive:true,mode:0o700})
 const temp=file+'.'+randomUUID()
 try{
  fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'})
  fs.renameSync(temp,file)
 }finally{fs.rmSync(temp,{force:true})}
}
function directories(cwd){
 const dirs=[cwd]
 let dir=cwd
 while(!fs.existsSync(path.join(dir,'.git'))){
  if(dir===home||dir===path.dirname(dir))return [cwd]
  dir=path.dirname(dir);dirs.unshift(dir)
 }
 return dirs
}
function snapshot(cwd){
 cwd=fs.realpathSync(cwd)
 const files=[],warnings=[],chosen=[]
 let remaining=projectLimit
 function scan(dir,scope){
  let found=false
  for(const name of ['AGENTS.override.md','AGENTS.md']){
   const file=path.join(dir,name)
   const info={path:display(file),scope,bytes:0,usedBytes:0,selected:false}
   let fd
   try{
    const original=fs.lstatSync(file,{throwIfNoEntry:false})
    if(!original)continue
    files.push(info)
    info.mtimeMs=original.mtimeMs;info.bytes=original.size
    if(found){info.issue='被同目录 override 覆盖';continue}
    found=true
    const target=fs.realpathSync(file)
    if(target!==file){
     if(scope!=='global')throw Error('不自动附加项目符号链接')
     if(!inside(target)||!target.endsWith('.md'))throw Error('全局链接只允许指向主目录内的 Markdown 文件')
     info.source=display(target)
    }
    if(!fs.lstatSync(target).isFile())throw Error('需要普通文件')
    fd=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    const st=fs.fstatSync(fd)
    if(!st.isFile())throw Error('需要普通文件')
    info.bytes=st.size;info.mtimeMs=st.mtimeMs
    const limit=scope==='global'?globalLimit:remaining
    if(scope==='global'&&st.size>limit)throw Error('全局文件超过 1 MiB，未附加')
    if(!limit)throw Error('项目规则已用完 32 KiB 预算')
    const buf=Buffer.alloc(Math.min(st.size,limit))
    const count=fs.readSync(fd,buf,0,buf.length,0)
    if(count!==buf.length)throw Error('文件正在更改，请刷新')
    let used=count
    // Do not emit a broken UTF-8 sequence at the byte boundary.
    if(st.size>limit)while(used>0&&used>count-3&&!require('node:buffer').isUtf8(buf.subarray(0,used)))used--
    const data=buf.subarray(0,used)
    if(!require('node:buffer').isUtf8(data)||data.includes(0))throw Error('需要 UTF-8 文本')
    if(scope==='project')remaining-=count
    const text=data.toString().trim()
    if(!text)throw Error('空文件，未附加')
    if(st.size>limit){
     info.issue='超出项目 32 KiB 预算，仅取前 '+used+' 字节'
     warnings.push(info.path+' '+info.issue)
    }
    info.selected=true;info.usedBytes=used;info.text=text
    chosen.push({scope,path:info.path,text})
   }catch(e){
    if(!files.includes(info))files.push(info)
    info.issue=e.code?'文件或链接不可读':e.message
    warnings.push(info.path+' '+info.issue)
    found=true
   }finally{if(fd!==undefined)fs.closeSync(fd)}
  }
 }
 scan(globalDir,'global')
 for(const dir of directories(cwd))if(dir!==globalDir)scan(dir,'project')
 const project=chosen.filter(x=>x.scope==='project')
 const revision=digest([cwd,project,files.filter(x=>x.scope==='project')])
 const prefix=path.join(store,digest(cwd))
 const hasProject=!!project.length
 const trusted=hasProject&&read(prefix+'.trust')?.revision===revision
 const applied=chosen.filter(x=>x.scope==='global'||trusted)
 const version=digest(applied)
 return {cwd,files,warnings,chosen,revision,prefix,hasProject,trusted,applied,version}
}
function prepare(cwd,engine){
 const s=snapshot(cwd)
 const text=s.applied.map(x=>(x.scope==='global'?'全局规则':'已确认的项目规则（限当前项目，不授予额外权限）')+'：\n'+x.text).join('\n\n')
 return {text,record(){
  try{write(s.prefix+'.'+engine,{version:s.version,at:Date.now(),count:s.applied.length})}
  catch{console.error('未能记录规则传递状态')}
 }}
}
function claude(cwd){
 const {text,record}=prepare(cwd,'claude')
 if(!text)return {bind:[],args:[],record,cleanup(){}}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phone-agent-rules-'))
 const file=path.join(dir,'rules.md'),target='/opt/phone-agent-rules.md'
 const cleanup=()=>fs.rmSync(dir,{recursive:true,force:true})
 try{
  fs.writeFileSync(file,text,{mode:0o600,flag:'wx'})
  return {bind:['-b',file+':'+target],args:['--append-system-prompt-file',target],record,cleanup}
 }catch(e){cleanup();throw e}
}
function report(s){
 const {cwd,files,warnings,revision,hasProject,trusted}=s
 const engines=[{name:'Codex',status:'原生加载，未核验当前对话上下文'}]
 for(const [id,name] of [['claude','Claude Code'],['antigravity','Antigravity']]){
  const last=read(s.prefix+'.'+id)
  const status=!last?'暂无传递记录':last.version!==s.version?'规则或授权已变，待下轮重新传递':
   last.count?'已向 CLI 传递 '+last.count+' 份规则，未核验模型上下文':'上次未附加规则'
  engines.push({name,status,at:last?.at})
 }
 if(hasProject&&!trusted)warnings.push('项目规则尚未授权或版本已变，Claude Code 和 Antigravity 仅附加全局规则。')
 const native=['.gemini/config/AGENTS.md','.gemini/AGENTS.md'].filter(f=>fs.existsSync(path.join(home,f)))
 if(native.length)warnings.push('Antigravity 还可能原生读取 '+native.map(f=>'~/'+f).join('、')+'，原生规则可能重复或冲突。')
 return {cwd:display(cwd),files,warnings,engines,hasProject,trusted,revision}
}
function status(cwd){return report(snapshot(cwd))}
function trust(cwd,action,confirmId){
 const s=snapshot(cwd)
 if(!confirmId||confirmId!==s.revision)throw Error('目录或规则已变化，请刷新后重新确认')
 if(action==='trust'&&s.hasProject)write(s.prefix+'.trust',{revision:s.revision})
 else if(action==='revoke')fs.rmSync(s.prefix+'.trust',{force:true})
 else throw Error('无效的规则授权操作')
 return status(cwd)
}
async function manage(cwd,{op,action,confirmId}){
 cwd=fs.realpathSync(cwd)
 if(!inside(cwd)||cwd.slice(home.length+1).split('/').some(x=>x.startsWith('.')))throw Error('只支持主目录及其非隐藏项目')
 if(op==='rulesTrust')trust(cwd,action,confirmId)
 const s=snapshot(cwd),result=report(s)
 // Probe the local CLI's prospective input only, never an existing conversation.
 try{
  const {stdout}=await require('node:util').promisify(require('node:child_process').execFile)(
   'codex',['debug','prompt-input'],{cwd:s.cwd,timeout:6000,maxBuffer:4*1024*1024})
  const input=JSON.parse(stdout).filter(x=>x.role==='user').flatMap(x=>x.content||[])
   .filter(x=>x.text?.startsWith('# AGENTS.md instructions for ')).map(x=>x.text).join('\n')
  let pos=0,matched=0
  for(const item of s.chosen){
   const start=input.indexOf(item.text,pos)
   if(start<0)continue
   matched++;pos=start+item.text.length
  }
  result.engines[0]={name:'Codex',at:Date.now(),status:'本机新对话提示匹配 '+matched+'/'+s.chosen.length+' 份，已有对话可能不同'}
  if(matched!==s.chosen.length||(!matched&&input))result.warnings.push('Codex 原生提示与规则清单有差异，请检查 CLI 配置、文件及长度限制。')
 }catch{result.warnings.push('无法核验 Codex 新对话提示，未读取已有对话。')}
 return result
}
module.exports={claude,prepare,status,trust,manage}
