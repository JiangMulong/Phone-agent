// Disposable catalog. Originals remain authoritative. One short-lived worker
// reconciles the catalog when the manager opens, off the bridge event loop.
const fs=require('node:fs'),path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {randomUUID,createHash}=require('node:crypto')
const {isMainThread,parentPort,workerData}=require('node:worker_threads')
function location(home){
 let dir=fs.realpathSync(home)
 for(const part of ['.local','share','phone-agent','attachments']){
  dir=path.join(dir,part)
  try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  if(!fs.lstatSync(dir).isDirectory())throw Error()
 }
 fs.chmodSync(dir,0o700)
 const file=path.join(dir,'index.sqlite')
 for(const suffix of ['','-journal','-wal','-shm']){
  const stat=fs.lstatSync(file+suffix,{throwIfNoEntry:false})
  if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error()
 }
 return file
}
function cacheSize(db){
 return db.prepare('pragma freelist_count').get().freelist_count*db.prepare('pragma page_size').get().page_size
}
const owner=(engine,thread)=>createHash('sha256').update(engine+':'+thread).digest('hex')
function reconcile({home,action,autoClear,engine,thread},sources=require('./attachment-sources.cjs')){
 const target=location(home),rebuild=action==='rebuild'
 const filename=rebuild?target+'.'+randomUUID():target
 let db
 try{
  db=new DatabaseSync(filename,{timeout:1200})
  fs.chmodSync(filename,0o600)
  db.exec(`PRAGMA trusted_schema=OFF;
   CREATE TABLE IF NOT EXISTS copies(physical TEXT PRIMARY KEY,size INTEGER,digest TEXT);
   CREATE TABLE IF NOT EXISTS refs(id TEXT PRIMARY KEY,physical TEXT,metadata TEXT);`)
  if(action==='forget'){
   db.exec('BEGIN IMMEDIATE')
   db.prepare("DELETE FROM refs WHERE json_extract(metadata,'$.owner')=?").run(owner(engine,thread))
   db.exec('DELETE FROM copies WHERE physical NOT IN (SELECT physical FROM refs); COMMIT')
   return {}
  }
  if(action==='clearCache'){
   if(cacheSize(db))db.exec('VACUUM')
   return {cacheBytes:cacheSize(db)}
  }
  const previous=new Map(),partial=action==='update'
  const query='SELECT id,metadata,digest FROM refs JOIN copies USING(physical)'
  const cached=partial?db.prepare(query+" WHERE json_extract(metadata,'$.owner')=?").iterate(owner(engine,thread)):db.prepare(query).iterate()
  for(const {id,metadata,digest} of cached){
   previous.set(id,{...JSON.parse(metadata),digest})
  }
  const {rows,warnings}=sources.scan(home,previous,action==='duplicates',partial?{engine,thread}:null)
  const copies=new Map(),keys=new Set()
  for(const r of rows){
   if(r.status==='ok'&&r.type!=='file')r.digest=r.ref
   copies.set(r.physical,r)
   keys.add(r.key)
  }
  db.exec('BEGIN IMMEDIATE')
  const save=db.prepare('INSERT OR REPLACE INTO refs VALUES(?,?,?)')
  const forget=db.prepare('DELETE FROM refs WHERE id=?')
  const copy=db.prepare(`INSERT INTO copies VALUES(?,?,?) ON CONFLICT(physical)
   DO UPDATE SET size=excluded.size,digest=excluded.digest
   WHERE size IS NOT excluded.size OR digest IS NOT excluded.digest`)
  for(const {physical,size,digest} of copies.values())copy.run(physical,size,digest||null)
  for(const r of rows){
   // Never persist conversation titles, filenames, raw IDs or content in the cache.
   const meta={owner:owner(r.engine,r.thread),physical:r.physical,version:r.version,type:r.type,source:r.source}
   const old=previous.get(r.key)
   const json=JSON.stringify(meta)
   if(old)delete old.digest
   if(!old||JSON.stringify(old)!==json)save.run(r.key,r.physical,json)
  }
  for(const key of previous.keys())if(!keys.has(key))forget.run(key)
  db.exec('DELETE FROM copies WHERE physical NOT IN (SELECT physical FROM refs); COMMIT')
  if(autoClear&&cacheSize(db)>1024*1024)db.exec('VACUUM')
  const cacheBytes=cacheSize(db)
  db.close();db=null
  if(rebuild)fs.renameSync(filename,target)
  return partial?{}:{rows,warnings,cacheBytes}
 }finally{
  db?.close()
  if(rebuild)fs.rmSync(filename,{force:true})
 }
}
if(!isMainThread&&workerData?.attachmentReader){
 parentPort.on('message',({seq,row})=>{
  try{parentPort.postMessage({seq,value:require('./attachment-sources.cjs').read(workerData.home,row)})}
  catch{parentPort.postMessage({seq})}
 })
}
if(!isMainThread&&workerData?.attachmentIndex){
 try{parentPort.postMessage(reconcile(workerData))}
 catch{parentPort.postMessage({error:true})}
}
module.exports={reconcile}
