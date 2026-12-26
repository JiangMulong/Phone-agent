const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
async function checkViewer(cwd,preview,engine){
 const nodes={},requests=[]
 const el=(tag,textContent)=>({textContent,children:[],append(...items){this.children.push(...items)},replaceChildren(){this.children=[]}})
 const $=id=>nodes[id]??=el()
 $('viewer').showModal=()=>{$('viewer').open=true}
 const ui={$,el,window:{},id:'test',engine,api(op,body,provider){
  requests.push([provider,body.file])
  return preview(cwd,body.file,op==='fileList')
 }}
 require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'viewer.js'),'utf8'),ui)
 const repeated='示例项目/AGENTS.md'
 await ui.fileLink('聊天',repeated).onclick()
 assert.equal($('fileName').textContent,'AGENTS.md')
 ui.engine=engine==='claude'?'codex':'claude'
 await $('fileReload').onclick()
 assert.deepEqual(requests.at(-1),[engine,'./AGENTS.md'])
 await $('files').onclick()
 const row=$('fileBody').children.find(e=>e.children[0].textContent==='index.md')
 await row.onclick()
 assert.deepEqual(requests.at(-1),[engine,'./index.md'])
 const [article]=$('fileBody').children
 const [link]=article.children[0].children
 await link.onclick()
 assert.equal(requests.at(-1)[1],'./'+repeated)
 assert.match($('fileInfo').textContent,/文件不存在/)
 await $('fileBack').onclick()
 assert.deepEqual(requests.at(-1),[engine,'./index.md'])
}
async function test(){
const root=fs.mkdtempSync(path.join(__dirname,'test-'))
const originalHome=process.env.HOME
try{
 process.env.HOME=root
 const {preview}=require('./index.cjs')
 const write=(name,s)=>fs.writeFileSync(path.join(root,name),s)
 write('文档.md','# 示例\n\n[示例](demo.html)\n\n|a|b|\n|---|---|\n|1|2|\n\n<script>bad()</script>')
 write('demo.html','<meta http-equiv=refresh content=0><style>p{color:red}</style><script>bad()</script><a href="http://example.org" onclick="bad()">text</a><iframe></iframe>')
 write('code.js','const x=1')
 write('.hidden.txt','hidden')
 write('big.txt',Buffer.alloc(1024*1024+1))
 fs.symlinkSync(path.join(root,'code.js'),path.join(root,'link.js'))
 const nodes=preview(root,'文档.md').nodes
 for(const tag of ['h1','p','table'])assert(nodes.some(n=>n[0]===tag))
 const v=preview(root,'demo.html')
 assert.match(v.source,/script/)
 assert.match(v.html,/color:red/)
 assert.doesNotMatch(v.html,/script|onclick|href|iframe|meta/i)
 assert.equal(preview(root,'code.js').source,'const x=1')
 for(const f of ['../index.cjs','link.js','.hidden.txt','big.txt','/etc/passwd'])assert.throws(()=>preview(root,f))
 const list=preview(root,'',true).entries.map(x=>x.name)
 assert(list.includes('文档.md')&&!list.includes('link.js')&&!list.includes('.hidden.txt'))
 const project=path.join(root,'project')
 fs.mkdirSync(project)
 fs.mkdirSync(path.join(root,'.codex'))
 write('.codex/AGENTS.md','# Global')
 write('project/AGENTS.md','# Local')
 write('.codex/other.md','hidden')
 assert.equal(preview(project,'AGENTS.md').source,'# Local')
 assert.equal(preview(project,'~/project/AGENTS.md').source,'# Local')
 const nested=path.join(project,'示例项目')
 fs.mkdirSync(nested)
 fs.mkdirSync(path.join(nested,'docs'))
 write('project/示例项目/AGENTS.md','# Example')
 write('project/示例项目/docs/info.md','# Info')
 write('project/示例项目/index.md','[doc](示例项目/AGENTS.md)')
 for(const engine of ['codex','claude','antigravity'])await checkViewer(nested,preview,engine)
 const named=preview(nested,'示例项目/AGENTS.md')
 assert.equal(named.relative,'AGENTS.md')
 assert.equal(named.source,'# Example')
 assert.equal(preview(nested,'示例项目/docs/info.md').relative,'docs/info.md')
 assert.throws(()=>preview(nested,'示例项目/docs',true))
 for(const file of ['其他项目/AGENTS.md','示例项目/../../AGENTS.md','示例项目//AGENTS.md',
  './示例项目/AGENTS.md','~/project/示例项目/示例项目/AGENTS.md'])assert.throws(()=>preview(nested,file))
 write('project/示例项目/.secret.md','hidden')
 assert.throws(()=>preview(nested,'示例项目/.secret.md'),/不提供预览/)
 fs.symlinkSync(path.join(project,'AGENTS.md'),path.join(nested,'outside.md'))
 assert.throws(()=>preview(nested,'示例项目/outside.md'),/符号链接/)
 const same=path.join(nested,'示例项目')
 fs.symlinkSync(path.join(root,'missing'),same)
 assert.throws(()=>preview(nested,'示例项目/AGENTS.md'),/符号链接/)
 fs.unlinkSync(same)
 fs.mkdirSync(same)
 assert.throws(()=>preview(nested,'示例项目/AGENTS.md'))
 write('project/示例项目/示例项目/AGENTS.md','# Nested')
 assert.equal(preview(nested,'示例项目/AGENTS.md').source,'# Nested')
 for(const name of ['~/.codex/AGENTS.md',path.join(root,'.codex/AGENTS.md')]){
  const page=preview(project,name)
  assert.equal(page.relative,'~/.codex/AGENTS.md')
  assert.equal(page.source,'# Global')
  assert.equal(page.nodes[0][0],'h1')
  assert.throws(()=>preview(project,name,true))
 }
 assert.equal(preview(root,'.codex/AGENTS.md').source,'# Global')
 for(const name of ['~/.codex/other.md','../.codex/AGENTS.md','~/code.js','~/.codex/sub/../AGENTS.md'])assert.throws(()=>preview(project,name))
 assert.throws(()=>preview(project,'~/.codex',true))
 fs.renameSync(path.join(root,'.codex'),path.join(root,'actual'))
 fs.symlinkSync(path.join(root,'actual'),path.join(root,'.codex'))
 assert.throws(()=>preview(project,'~/.codex/AGENTS.md'),/符号链接/)
 console.log('preview OK')
}finally{process.env.HOME=originalHome;fs.rmSync(root,{recursive:true})}
}
test().catch(e=>{console.error(e);process.exitCode=1})
