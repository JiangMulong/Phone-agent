const fs=require('node:fs'),path=require('node:path'),https=require('node:https')
const {randomBytes}=require('node:crypto')
const {fork}=require('node:child_process')
const {createInterface}=require('node:readline')
const home=fs.realpathSync(process.env.HOME)
const base=path.join(home,'.local/share/claude-ds')
async function launch({cwd,config,session,resume,text,images=[],profile=":read-only",effort,stateDir,onEvent,send=https.request}){
 const token=randomBytes(32).toString('hex'),url=new URL(config.url)
 const server=config.backend==='openai'?require('./claude-openai.cjs').gateway(config,token,send,onEvent,effort):
  config.tiered?require('./claude-deepseek.cjs').gateway(config,token,send,onEvent):require(base+'/start.cjs').gateway(config.key,token,(opts,cb)=>{
  opts.hostname=url.hostname
  opts.port=url.port||443
  opts.path=url.pathname.replace(/\/$/,'')+opts.path.slice('/anthropic'.length)
  opts.headers['x-api-key']=config.key
  return send(opts,res=>{
   if(res.statusCode>=400)onEvent({type:'diagnostic',detail:String(res.statusCode)})
   cb(res)
  })
 })
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
 function close(){server.close();server.closeAllConnections()}
 try{
  const env={
   ANTHROPIC_BASE_URL:'http://127.0.0.1:'+server.address().port,ANTHROPIC_AUTH_TOKEN:token,
   ...require('./claude-tiers.cjs').environment(config),
   CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1',API_MAX_RETRIES:'1'
  }
  const basic='Read,Glob,Grep,AskUserQuestion'
  const agent=profile!==':read-only'?',Agent':''
  const tools=profile===':read-only'?basic:basic+',Edit,Write,Bash'
  const allowed=profile==='yolo'?'Read,Glob,Grep,Edit,Write,Bash':profile===':workspace'?'Read,Glob,Grep,Edit,Write':'Read,Glob,Grep'
  if(stateDir)env.CLAUDE_CONFIG_DIR='/root/mobile-state'
  const rules=path.join(home,'.codex','AGENTS.md')
  const shared=fs.existsSync(rules)&&fs.lstatSync(rules).isFile()
  const args=['login','--isolated','-b',base+'/package:/opt/claude','-b',cwd+':/work','-w','/work',
   ...(shared?['-b',rules+':/opt/phone-agent-rules.md']:[]),
   ...(stateDir?['-b',stateDir+':/root/mobile-state']:[]),
   ...Object.entries(env).flatMap(([k,v])=>['--env',k+'='+v]),'claude-ds','--','/opt/claude/claude',
   ...(shared?['--append-system-prompt-file','/opt/phone-agent-rules.md']:[]),
   '-p','--verbose','--output-format','stream-json','--include-partial-messages','--setting-sources','user',
   '--settings',JSON.stringify({permissions:{ask:profile==='ask'?['Bash','Write','Edit']:profile===':workspace'?['Bash']:[]}}),
   '--strict-mcp-config','--input-format','stream-json','--permission-prompt-tool','stdio',
   '--permission-mode','default','--tools',tools+agent,'--allowedTools',allowed+agent,
   ...(effort?['--effort',effort]:[]),
   '--model',env.ANTHROPIC_MODEL,resume?'--resume':'--session-id',session]
  const child=fork(require.resolve('./claude-supervisor.cjs'),[],{cwd,detached:true,silent:true,execArgv:[]})
  let tail=''
  child.stderr.on('data',chunk=>{tail=(tail+chunk).slice(-4096)})
  child.send({command:'proot-distro',args})
  child.stdin.on('error',()=>{})
  function write(value){
   if(!child.stdin.writable)throw Error('本轮已结束')
   child.stdin.write(JSON.stringify(value)+'\n')
  }
  function insert(text,images=[]){
   const content=images.map(src=>{
    const [meta,data]=src.split(',')
    return {type:'image',source:{type:'base64',media_type:meta.slice(5,-7),data}}
   })
   if(text)content.push({type:'text',text})
   write({type:'user',message:{role:'user',content}})
  }
  insert(text,images)
  const lines=createInterface({input:child.stdout})
  lines.on('line',line=>{
   let event
   try{event=JSON.parse(line)}catch{return}
   if(event.type==='result')child.stdin.end()
   onEvent(event)
  })
  const done=new Promise(resolve=>{
   child.on('error',()=>resolve(1))
   child.on('close',resolve)
  }).then(code=>{
   if(tail)onEvent({type:'diagnostic',detail:tail})
   return code
  }).finally(close)
  return {done,insert,write,stop(){
   if(child.connected)child.send({stop:true},()=>{})
  }}
 }catch(e){close();throw e}
}
module.exports={launch,base}
