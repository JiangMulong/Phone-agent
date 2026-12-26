// Upgrade the local Termux launcher without copying credentials into this repo.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
function upgrade(source,manager){
 const old=`    const rules=process.env.HOME+'/.codex/AGENTS.md'
    const shared=fs.existsSync(rules)&&fs.lstatSync(rules).isFile()
    const mount=shared?['-b',rules+':/opt/phone-agent-rules.md']:[]
    const instructions=shared?['--append-system-prompt-file','/opt/phone-agent-rules.md']:[]
`
 const start='    const cwd=process.cwd()\n'
 const exit="    child.on('close',code=>{server.close();server.closeAllConnections();process.exitCode=code??1})"
 const marker='    // Phone-agent rules v1\n'
 const block=marker+`    const rules=require(${JSON.stringify(manager)}).claude(cwd)
    const mount=rules.bind,instructions=rules.args
    process.once('exit',rules.cleanup)
`
 const close=`    child.on('close',code=>{
      if(code===0&&!args.some(x=>['--version','-v','--help','-h'].includes(x)))rules.record()
      rules.cleanup()
      server.close();server.closeAllConnections();process.exitCode=code??1
    })`
 if(source.includes(start+block)&&source.includes(close))return source
 const once=part=>source.split(part).length===2
 if(source.includes(marker)||![start,exit,"const child=spawn('proot-distro'", "'/opt/claude/claude',"].every(once))throw Error('未识别 Claude 启动脚本，未修改')
 if(source.includes(start+old)){
  if(!once('...mount,')||!once('...instructions,'))throw Error('规则挂载参数不匹配，未修改')
  source=source.replace(start+old,start)
 }else{
  const work="'-w',cwd,...flags,",cli="'/opt/claude/claude',...args]"
  if(!once(work)||!once(cli)||source.includes('--append-system-prompt'))throw Error('启动参数不匹配，未修改')
  source=source.replace(work,"'-w',cwd,...mount,...flags,").replace(cli,"'/opt/claude/claude',...instructions,...args]")
 }
 return source.replace(start,()=>start+block).replace(exit,close)
}
function install(){
 const file=path.join(fs.realpathSync(process.env.HOME),'.local/share/claude-ds/start.cjs')
 const stat=fs.lstatSync(file)
 if(!stat.isFile()||fs.realpathSync(file)!==file||stat.uid!==process.getuid())throw Error('Claude 启动脚本路径或属主异常')
 const source=fs.readFileSync(file,'utf8')
 const next=upgrade(source,require.resolve('./agent-rules.cjs'))
 if(next===source)return console.log('Claude 启动入口已接入规则管理器')
 try{new vm.Script(next)}catch{throw Error('启动脚本语法检查未通过，未修改')}
 const tmp=file+'.'+require('node:crypto').randomUUID()
 try{
  fs.writeFileSync(tmp,next,{flag:'wx',mode:stat.mode&0o700})
  if(fs.readFileSync(file,'utf8')!==source)throw Error('启动脚本已变化，未修改')
  fs.renameSync(tmp,file)
 }finally{fs.rmSync(tmp,{force:true})}
 console.log('Claude 启动入口已接入规则管理器')
}
if(require.main===module)try{install()}catch(e){console.error(e.message);process.exitCode=1}
module.exports=upgrade
