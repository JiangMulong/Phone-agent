const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'directory-test-')))
const cwd=path.join(home,'example'),sub=path.join(cwd,'sub')
const oldHome=process.env.HOME,stat=fs.fstatSync
try{
 process.env.HOME=home
 // Reproduce filesystems exposing ctime as birthtime even on Linux CI.
 fs.fstatSync=(...args)=>{
  const result=stat(...args)
  if(result.isDirectory()&&args[1]?.bigint)result.birthtimeNs=result.ctimeNs
  return result
 }
 fs.mkdirSync(sub,{recursive:true})
 const {preview,manage}=require('./index.cjs')
 const list=(dir='')=>preview(cwd,dir?'./'+dir:'',true,'p')
 const run=(page,action,fields)=>manage(cwd,'p',{...page.manage,dir:page.relative,action,...fields})
 const root=list(),child=list('sub')
 const {sha256}=run(root,'import',{name:'example.txt',base64:'YWJj'})
 const refreshed=list()
 assert.equal(refreshed.manage.rootKey,root.manage.rootKey)
 const {key}=refreshed.entries.find(item=>item.name==='example.txt')
 assert.equal(run(refreshed,'verifyImport',{name:'example.txt',key,sha256}).sha256,sha256)
 run(child,'mkdir',{name:'one'})
 run(child,'mkdir',{name:'two'})
 assert.equal(list('sub').manage.dirKey,child.manage.dirKey)
 fs.renameSync(sub,sub+'-old')
 fs.mkdirSync(sub)
 assert.throws(()=>run(child,'mkdir',{name:'blocked'}),/刷新/)
 fs.rmdirSync(sub)
 fs.symlinkSync(home,sub)
 assert.throws(()=>run(child,'mkdir',{name:'blocked'}))
 assert(!fs.existsSync(path.join(home,'blocked')))
 const before=fs.readdirSync('/proc/self/fd').length
 for(let i=0;i<100;i++){
  fs.mkdirSync(path.join(cwd,'folder'+i))
  list('folder'+i)
 }
 assert(fs.readdirSync('/proc/self/fd').length<=before+64)
 fs.renameSync(cwd,cwd+'-old')
 fs.mkdirSync(cwd)
 assert.throws(()=>run(root,'mkdir',{name:'blocked'}),/刷新/)
 assert.deepEqual(fs.readdirSync(cwd),[])
 console.log('目录时间漂移、导入核验、路径替换、符号链接与描述符上限通过')
}finally{
 fs.fstatSync=stat
 process.env.HOME=oldHome
 fs.rmSync(home,{recursive:true,force:true})
}
