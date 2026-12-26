const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {randomUUID,createHash}=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {scan,read}=require('./attachment-sources.cjs')
const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'catalog-sources-')))
const share=home+'/.local/share',agent=share+'/phone-agent'
const roots={codex:agent+'/codex-documents',claude:share+'/claude-ds/mobile',antigravity:share+'/antigravity-mobile'}
const hash=s=>createHash('sha256').update(s).digest('hex')
const image='data:image/png;base64,YQ==',audio='data:audio/ogg;base64,Yg=='
const ref=hash(image),other=hash(audio)
const mkdir=p=>fs.mkdirSync(p,{recursive:true})
function save(p,x){mkdir(path.dirname(p));fs.writeFileSync(p,JSON.stringify(x))}
const ids={codex:randomUUID(),claude:randomUUID(),antigravity:randomUUID()}
let db,state
try{
 assert.deepEqual(scan(home),{rows:[],warnings:[]})
 const docs={}
 for(const [engine,root] of Object.entries(roots)){
  const id=ids[engine]
  const store=engine==='codex'?root:root+'/state'
  require('./chat-files.cjs').prepare({id,text:'',documents:[{name:'例子.txt',base64:'YQ=='}]})(store)
  const uploads=store+'/'+id+'/uploads',batch=uploads+'/'+fs.readdirSync(uploads)[0]
  docs[engine]=batch+'/file-1.txt'
  if(engine==='codex'){fs.unlinkSync(batch+'/names.json');continue}
  const p=root+'/sessions/'+id
  save(p,{id,title:'样例',archived:engine==='claude',projectId:'demo',branch:{items:[['user',[{src:{image:ref}}]]]},
   items:[['user',['text',{src:{image:ref}}]],['user',[{src:image}]]],queue:[{images:[],audio:{image:other}}]})
  save(root+'/images/'+id+'/'+ref,image)
  save(root+'/images/'+id+'/'+other,audio)
 }
 mkdir(home+'/.codex')
 state=new DatabaseSync(home+'/.codex/state_5.sqlite')
 state.exec('CREATE TABLE threads(id,name,title,archived,updated_at,project_id)')
 const id=ids.codex
 state.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?)').run(id,'标题','',0,123,'demo')
 mkdir(agent+'/codex-files')
 db=new DatabaseSync(agent+'/codex-files/files.sqlite')
 db.exec('CREATE TABLE links(thread,file,ref,bytes);CREATE TABLE media(ref,url)')
 db.prepare('INSERT INTO links VALUES(?,?,?,?)').run(id,'file-test',ref,image.length)
 db.prepare('INSERT INTO media VALUES(?,?)').run(ref,image)
 const branch=agent+'/branches/'+id+'.json'
 save(branch,{items:[['user',[{audio:'media:'+other}]]]})
 mkdir(branch+'.media')
 fs.writeFileSync(branch+'.media/'+other,audio)
 const {rows,warnings}=scan(home)
 assert.deepEqual(warnings,[])
 assert.equal(rows.length,11)
 assert.equal(new Set(rows.map(r=>r.physical)).size,9)
 assert.equal(new Set(rows.map(r=>r.key)).size,11)
 for(const row of rows){
  assert.equal(row.projectId,'demo')
  assert.equal(row.archived,row.engine==='claude')
  assert.equal(row.status,'ok')
  assert.equal(read(home,row).base64,row.type==='audio'?'Yg==':'YQ==')
  if(row.type==='file')assert.equal(row.name,row.engine==='codex'?'file-1.txt':'例子.txt')
  if(row.source==='branch')assert.equal(row.messageIndex,0)
  if(row.source==='history'&&row.engine!=='codex')assert.equal(row.messageIndex,1)
  assert.throws(()=>read(home,{...row,thread:'../'.repeat(12)}),/刷新/)
  assert.throws(()=>read(home,{...row,version:'changed'}),/刷新/)
 }
 const stored=rows.find(r=>r.removable)
 assert.equal(stored.size,image.length)
 assert.equal(stored.time,123000)
 db.exec('ALTER TABLE links ADD COLUMN stamp; UPDATE links SET stamp=456; CREATE TABLE removed(thread,file,ref,bytes,type,stamp)')
 db.prepare('INSERT INTO removed VALUES(?,?,?,?,?,?)').run(id,'file-old',other,100,'audio',450)
 const updated=scan(home).rows
 assert.equal(updated.find(r=>r.removable).time,456)
 assert.equal(updated.find(r=>r.status==='removed').size,0)
 assert.throws(()=>read(home,stored),/刷新/)
 db.prepare('INSERT INTO links VALUES(?,?,?,?,?)').run(id,'file-copy',ref,image.length,457)
 assert.equal(scan(home).rows.some(r=>r.removable),false)
 db.prepare('UPDATE media SET url=?').run(image.replace('YQ','Yw'))
 assert.throws(()=>read(home,updated.find(r=>r.removable)),/刷新/)
 const file=rows.find(r=>r.type==='file'&&r.engine==='claude')
 assert.throws(()=>read(home,{...file,batch:'../../'}),/刷新/)
 const previous=new Map([[file.key,{...file,digest:hash('a')}]])
 assert.equal(scan(home,previous).rows.find(r=>r.key===file.key).digest,hash('a'))
 fs.writeFileSync(docs.claude,'changed')
 assert.throws(()=>read(home,file),/刷新/)
 assert.equal(scan(home,previous).rows.find(r=>r.key===file.key).digest,undefined)
 const outside=home+'/other'
 fs.writeFileSync(outside,'sample')
 fs.unlinkSync(docs.claude)
 try{fs.linkSync(outside,docs.claude)}catch(e){
  if(!['EPERM','EACCES'].includes(e.code))throw e
  console.log('Hard-link fixture skipped — blocked by filesystem')
 }
 if(fs.existsSync(docs.claude)){
  assert.equal(scan(home).rows.find(r=>r.key===file.key).status,'unknown')
  fs.unlinkSync(docs.claude)
 }
 fs.symlinkSync(outside,docs.claude)
 assert(!scan(home).rows.some(r=>r.key===file.key))
 assert.throws(()=>read(home,file),/刷新/)
 const pic=rows.find(r=>r.engine==='antigravity'&&r.source==='history')
 const p=roots.antigravity+'/images/'+ids.antigravity+'/'+ref
 fs.unlinkSync(p)
 assert.equal(scan(home).rows.find(r=>r.key===pic.key).status,'missing')
 save(p,image)
 save(roots.antigravity+'/sessions/'+ids.antigravity,{id:ids.antigravity,items:[],queue:[]})
 assert.throws(()=>read(home,pic),/刷新/)
 const detached=scan(home).rows
 assert(!detached.some(r=>r.key===pic.key))
 const orphan=detached.find(r=>r.engine==='antigravity'&&r.status==='unknown')
 assert(orphan&&!orphan.removable)
 assert.throws(()=>read(home,orphan))
 fs.unlinkSync(docs.antigravity)
 assert(scan(home).rows.some(r=>r.name==='例子.txt'&&r.engine==='antigravity'&&r.status==='missing'))
 console.log('attachment sources OK')
}finally{
 db?.close();state?.close()
 fs.rmSync(home,{recursive:true,force:true})
}
