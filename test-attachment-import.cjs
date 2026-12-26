// Isolate Android's link(2) denial from the general file-manager suite.
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict')
const home=fs.realpathSync(fs.mkdtempSync(os.tmpdir()+'/attachment-save-')),cwd=home+'/project'
const old=process.env.HOME,realLink=fs.linkSync,realWrite=fs.writeFileSync
try{
 process.env.HOME=home
 fs.mkdirSync(cwd)
 const m=require('./preview/manage.cjs')
 const scope=()=>m.list(cwd,'p','',()=>true).manage
 const write=(name,base=scope())=>m.manage(cwd,'p',{...base,dir:'',name,action:'import',base64:'YQ=='})
 let collision=false,fail=false,swap=false
 fs.linkSync=(src,dst)=>{
  if(collision)realWrite(dst,'other')
  if(swap){fs.renameSync(cwd,home+'/previous');fs.mkdirSync(cwd)}
  throw Object.assign(Error('simulated'),{code:'EACCES'})
 }
 fs.writeFileSync=(fd,...args)=>{
  if(fail&&typeof fd==='number'&&fs.readlinkSync('/proc/self/fd/'+fd).endsWith('/partial.txt'))throw Error('simulated')
  return realWrite(fd,...args)
 }
 assert.equal(write('a.txt').relative,'a.txt')
 assert.equal(fs.readFileSync(cwd+'/a.txt','utf8'),'a')
 assert.equal(fs.statSync(cwd+'/a.txt').mode&0o777,0o600)
 assert.throws(()=>write('a.txt'),/不会覆盖/)
 assert.throws(()=>write('../bad.txt'))
 assert.throws(()=>write('.env'))
 collision=true
 assert.throws(()=>write('race.txt'),/不会覆盖/)
 assert.equal(fs.readFileSync(cwd+'/race.txt','utf8'),'other')
 collision=false;fail=true
 assert.throws(()=>write('partial.txt'),/不完整/)
 assert(!fs.readdirSync(cwd).some(n=>n.startsWith('.file-manage-')))
 fail=false;swap=true
 assert.throws(()=>write('changed.txt'),/变化/)
 assert.equal(fs.readdirSync(cwd).length,0)
 assert(!fs.existsSync(home+'/previous/changed.txt'))
 console.log('附件另存模拟通过：硬链接拒绝、禁止覆盖、竞态、目录替换与写入失败')
}finally{
 fs.linkSync=realLink;fs.writeFileSync=realWrite
 process.env.HOME=old
 fs.rmSync(home,{recursive:true,force:true})
}
