const fs=require('node:fs'),assert=require('node:assert/strict'),http=require('node:http')
const {spawn}=require('node:child_process')
const root=fs.mkdtempSync(require('node:os').tmpdir()+'/rules-test-')
process.env.HOME=root
process.env.CODEX_HOME=root+'/.codex'
delete process.env.PHONE_AGENT_RULE_STATE
const rules=require('./agent-rules.cjs')
const repo=root+'/repo',cwd=repo+'/sub',globalFile=root+'/.codex/AGENTS.md'
async function cli(file){
 let seen=false
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const part of req)raw+=part
  const body=JSON.parse(raw),system=JSON.stringify(body.system)
  if(system.includes('GLOBAL_TEST_ONLY')&&system.includes('PROJECT_TEST_ONLY')&&system.includes('SUB_TEST_ONLY'))seen=true
  res.writeHead(200,{'content-type':'text/event-stream'})
  const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
  emit('message_start',{message:{id:'msg_mock',type:'message',role:'assistant',model:body.model,content:[],usage:{input_tokens:10,output_tokens:1}}})
  emit('content_block_start',{index:0,content_block:{type:'text',text:''}})
  emit('content_block_delta',{index:0,delta:{type:'text_delta',text:'OK'}})
  emit('content_block_stop',{index:0})
  emit('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:1}})
  emit('message_stop',{});res.end()
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 try{
  const child=spawn('/opt/claude/claude',['-p','Reply OK','--tools','','--strict-mcp-config','--setting-sources','user','--append-system-prompt-file',file],{cwd,stdio:'ignore',timeout:25000,env:{PATH:process.env.PATH,HOME:root,CLAUDE_CONFIG_DIR:root+'/config',ANTHROPIC_AUTH_TOKEN:'mock',ANTHROPIC_BASE_URL:'http://127.0.0.1:'+server.address().port,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1'}})
  const [code]=await require('node:events').once(child,'close');assert.equal(code,0);assert(seen)
  console.log('真实 Claude CLI + 回环模拟接口：系统提示包含全局、仓库和子目录规则')
 }finally{server.close()}
}
async function test(){
 fs.mkdirSync(cwd,{recursive:true});fs.mkdirSync(repo+'/.git');fs.mkdirSync(root+'/.codex')
 assert.deepEqual(rules.claude(cwd).args,[])
 fs.writeFileSync(globalFile,'GLOBAL_TEST_ONLY');fs.writeFileSync(root+'/AGENTS.md','OUTSIDE')
 fs.writeFileSync(repo+'/AGENTS.md','PROJECT_TEST_ONLY');fs.writeFileSync(cwd+'/AGENTS.md','SUB_TEST_ONLY')
 let state=rules.status(cwd)
 assert(!state.trusted&&state.hasProject)
 assert(!rules.prepare(cwd,'claude').text.includes('PROJECT_TEST_ONLY'))
 assert.throws(()=>rules.trust(cwd,'trust','wrong'))
 state=rules.trust(cwd,'trust',state.revision)
 assert(state.trusted)
 const r=rules.claude(cwd),file=r.bind[1].split(':')[0]
 try{
  const text=fs.readFileSync(file,'utf8')
  assert.match(text,/GLOBAL_TEST_ONLY.*PROJECT_TEST_ONLY.*SUB_TEST_ONLY/s);assert(!text.includes('OUTSIDE'))
  assert.equal(fs.statSync(file).mode&511,384)
  if(process.argv.includes('--cli'))await cli(file)
  r.record()
  assert(rules.status(cwd).engines[1].at)
 }finally{r.cleanup()}
 assert(!fs.existsSync(file))
 const override=repo+'/AGENTS.override.md'
 fs.writeFileSync(override,'OVERRIDE_TEST')
 assert.throws(()=>rules.trust(cwd,'trust',state.revision))
 state=rules.status(cwd)
 assert(!state.trusted&&state.engines[1].status.includes('已变'))
 assert(state.files.some(f=>!f.selected&&f.issue.includes('覆盖')))
 state=rules.trust(cwd,'trust',state.revision)
 const agy=rules.prepare(cwd,'antigravity')
 assert.match(agy.text,/GLOBAL_TEST_ONLY.*OVERRIDE_TEST.*SUB_TEST_ONLY/s)
 assert(!agy.text.includes('PROJECT_TEST_ONLY'))
 agy.record()
 assert.equal(rules.prepare(cwd,'claude').text,agy.text)
 assert(!rules.status(repo).trusted)
 assert(!rules.trust(cwd,'revoke',state.revision).trusted)
 assert(!rules.prepare(cwd,'antigravity').text.includes('SUB_TEST_ONLY'))
 fs.writeFileSync(override,'x'.repeat(32767)+'中')
 state=rules.status(cwd)
 assert.equal(state.files.find(f=>f.path.endsWith('override.md')).usedBytes,32767)
 assert(state.warnings.some(w=>w.includes('32 KiB')))
 assert(!state.files.find(f=>f.path.includes('/sub/')).selected)
 fs.unlinkSync(override)
 fs.unlinkSync(cwd+'/AGENTS.md');fs.symlinkSync(root+'/AGENTS.md',cwd+'/AGENTS.md')
 assert(rules.status(cwd).warnings.some(w=>w.includes('符号链接')))
 fs.unlinkSync(cwd+'/AGENTS.md')
 fs.renameSync(globalFile,root+'/personal.md');fs.symlinkSync('../personal.md',globalFile)
 assert(rules.prepare(cwd,'claude').text.includes('GLOBAL_TEST_ONLY'))
 assert(rules.status(cwd).files[0].source.endsWith('personal.md'))
 fs.writeFileSync(root+'/.codex/AGENTS.override.md','GLOBAL_OVERRIDE')
 assert(!rules.prepare(cwd,'claude').text.includes('GLOBAL_TEST_ONLY'))
 if(process.argv.includes('--codex')){
  const report=await rules.manage(cwd,{op:'rulesStatus'})
  assert.match(report.engines[0].status,/2\/2/)
  console.log('Codex 新对话原生提示与管理器快照一致')
 }
 fs.unlinkSync(root+'/.codex/AGENTS.override.md')
 fs.unlinkSync(root+'/personal.md')
 assert(rules.status(cwd).warnings.some(w=>w.includes('不可读')))
 fs.unlinkSync(globalFile);fs.symlinkSync('/dev/null',globalFile)
 assert(!rules.status(cwd).files[0].selected)
 fs.writeFileSync(repo+'/AGENTS.md',Buffer.from([255]))
 assert(rules.status(cwd).warnings.some(w=>w.includes('UTF-8')))
 console.log('优先级、授权与撤销、内容变更、长度、链接、诊断和清理通过')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}))
