// Index independently stored local copies. Never scan transcripts for paths.
// A read rebuilds just the owning thread's references, even with a cached index.
const fs=require('node:fs'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {maxDocumentBytes,maxBodyChars}=require('./attachment-policy.js')
const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants
const idOK=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/i.test(s)
const refOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const hash=value=>crypto.createHash('sha256').update(value).digest('hex')
const engines=['codex','claude','antigravity']
const safeName=name=>typeof name==='string'&&name.trim()&&name.length<=255&&!/[\/\\\p{C}\p{Zl}\p{Zp}]/u.test(name)
function invalid(){throw Error('附件不可用或已变化，请刷新')}
function info(path,dir=false){
 const stat=fs.lstatSync(path,{bigint:true,throwIfNoEntry:false})
 if(!stat)return
 if(!(dir?stat.isDirectory():stat.isFile())||fs.realpathSync(path)!==path)invalid()
 return stat
}
const identity=s=>s.dev+'-'+s.ino
const version=s=>[identity(s),s.size,s.mtimeNs,s.ctimeNs].join(':')
function bytes(path,stat,max){
 if(!stat||stat.size>max||stat.nlink!==1n)invalid()
 const fd=fs.openSync(path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
 try{
  const current=()=>version(fs.fstatSync(fd,{bigint:true}))
  if(current()!==version(stat)||fs.readlinkSync('/proc/self/fd/'+fd)!==path)invalid()
  const buf=Buffer.alloc(Number(stat.size))
  for(let pos=0;pos<buf.length;){
   const n=fs.readSync(fd,buf,pos,buf.length-pos,pos)
   if(!n)invalid()
   pos+=n
  }
  if(current()!==version(stat))invalid()
  return buf
 }finally{fs.closeSync(fd)}
}
const json=(path,max)=>JSON.parse(bytes(path,info(path),max).toString())
const ls=path=>info(path,true)?fs.readdirSync(path):[]
function database(path){
 const stat=info(path)
 if(!stat)return
 if(stat.nlink!==1n)invalid()
 for(const suffix of ['-wal','-shm','-journal']){
  const side=info(path+suffix)
  if(side&&side.nlink!==1n)invalid()
 }
 const db=new DatabaseSync(path,{readOnly:true,timeout:1200})
 try{db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');return db}
 catch(e){db.close();throw e}
}
const prefix=/^data:(image\/(?:jpeg|webp|png)|audio\/(?:wav|mpeg|ogg));base64,/
function media(url,row){
 if(typeof url!=='string'||url.length>maxBodyChars||hash(url)!==row.ref)invalid()
 const match=prefix.exec(url)
 if(!match||!match[1].startsWith(row.type+'/'))invalid()
 const base64=url.slice(match[0].length)
 if(!base64||Buffer.from(base64,'base64').toString('base64')!==base64)invalid()
 return {base64,mime:match[1]}
}
// Reader workers are short lived. Reuse one unchanged CLI session during
// a thumbnail burst, checking its real path and inode on every request.
let last
function cliSession(path,reuse){
 const stat=info(path)
 if(!stat||stat.nlink!==1n)invalid()
 const tag=version(stat)
 if(reuse&&last?.path===path&&last.tag===tag)return last.value
 const value=JSON.parse(bytes(path,stat,64_000_000).toString())
 if(reuse)last={path,tag,value}
 return value
}
function collect(home,previous,target,duplicates,scope){
 const only=target||scope
 const share=fs.realpathSync(home)+'/.local/share',agent=share+'/phone-agent'
 const roots={codex:agent+'/codex-documents',claude:share+'/claude-ds/mobile',antigravity:share+'/antigravity-mobile'}
 const rows=[],warnings=new Set(),problems='部分附件或会话无法核实，统计可能不完整'
 let result
 function attempt(work){
  try{return work()}catch{warnings.add(problems)}
 }
 function add(meta,fields,locator,fetch){
  const {thread,engine}=meta
  const key=hash(JSON.stringify([engine,thread,...locator]))
  if(target&&target.key!==key)return
  const row={key,thread,engine,title:meta.title||'未知对话',archived:!!meta.archived,
   projectId:meta.projectId||'',removable:false,...fields}
  if(!meta.known){row.status='unknown';row.removable=false;warnings.add(problems)}
  if(target){
   if(row.status!=='ok'||target.version!==row.version||target.type!==row.type||target.name!==row.name)invalid()
   result=fetch(row)
  }else{
   const old=previous?.get(key)
   if(row.type==='file'&&old?.version===row.version&&refOK(old?.digest))row.digest=old.digest
   if(duplicates&&row.type==='file'&&row.status==='ok'&&!row.digest){
    row.digest=attempt(()=>crypto.createHash('sha256').update(fetch(row).base64,'base64').digest('hex'))
   }
   rows.push(row)
  }
 }
 function uploads(root,meta){
  if(target&&target.type!=='file')return
  const dir=root+'/'+meta.thread+'/uploads'
  for(const batch of target?[target.batch]:ls(dir)){
   if(typeof batch!=='string'||!/^batch-[a-zA-Z0-9]{6}$/.test(batch))continue
   attempt(()=>{
    const folder=dir+'/'+batch,entries=ls(folder)
    const names=entries.includes('names.json')?attempt(()=>json(folder+'/names.json',16384)):null
    const found=new Set()
    for(const file of entries){
     const match=/^file-([1-5])(?:\.[a-z0-9]{1,16})?$/i.exec(file)
     if(!match)continue
     const path=folder+'/'+file,stat=attempt(()=>info(path))
     if(!stat)continue
     found.add(Number(match[1])-1)
     const original=Array.isArray(names)&&names[Number(match[1])-1]
     const name=safeName(original)?original:file
     const physical=identity(stat)
     const ok=stat.nlink===1n&&stat.size<=maxDocumentBytes
     add(meta,{physical,name,batch,type:'file',source:'upload',size:Number(stat.size),time:Number(stat.mtimeMs),
      status:ok?'ok':'unknown',version:version(stat)},['document',batch,file],
      ()=>({base64:bytes(path,stat,maxDocumentBytes).toString('base64'),mime:'application/octet-stream'}))
    }
    if(!target&&Array.isArray(names))names.slice(0,5).forEach((name,i)=>{
     if(found.has(i)||!safeName(name))return
     const key=['missing',batch,i]
     add(meta,{physical:hash(folder+'/'+i),name,type:'file',source:'upload',size:0,time:0,status:'missing'},key)
    })
   })
  }
 }
 function references(meta,folder,chat,branchOnly=false){
  const located=new Map()
  function part(value,type,source,index,slot){
   const ref=branchOnly&&typeof value==='string'&&value.startsWith('media:')?value.slice(6):value?.image
   if(!refOK(ref))return // Older inline payloads remain in the original history.
   if(target&&target.ref!==ref)return
   const path=folder+'/'+ref
   if(!located.has(ref))located.set(ref,attempt(()=>info(path)))
   const stat=located.get(ref),size=Number(stat?.size||0)
   const status=!stat?'missing':stat.nlink===1n&&size>0&&size<=maxBodyChars+2?'ok':'unknown'
   const messageIndex=source==='queue'?undefined:index
   add(meta,{name:(type==='audio'?'语音':'图片')+' '+ref.slice(0,8),ref,digest:ref,type,source,
    messageIndex,size,time:Number(stat?.mtimeMs||0),status,version:stat?version(stat):'',
    physical:stat?identity(stat):hash(path)},[source,index,slot,ref],row=>{
     const value=bytes(path,stat,maxBodyChars+2).toString()
     return media(branchOnly?value:JSON.parse(value),row)
    })
  }
  let index=0
  for(const [source,items] of [['branch',chat.branch?.items],['history',chat.items]]){
   for(const [role,body] of items||[]){
    if(role==='user'&&Array.isArray(body))body.forEach((p,slot)=>{
     if(p?.src||p?.audio)part(p.audio||p.src,p.audio?'audio':'image',source,index,slot)
    })
    index++
   }
  }
  for(const [i,m] of (chat.queue||[]).entries()){
   if(m.audio)part(m.audio,'audio','queue',i,'audio')
   m.images?.forEach((p,slot)=>part(p,'image','queue',i,slot))
  }
  // A detached blob may belong to a write in progress. Never open or clean it.
  if(!target)for(const ref of ls(folder))if(refOK(ref)&&!located.has(ref))attempt(()=>{
   const stat=info(folder+'/'+ref)
   if(stat)add(meta,{physical:identity(stat),name:'未关联媒体 '+ref.slice(0,8),type:'file',source:branchOnly?'branch':'history',
    size:Number(stat.size),time:Number(stat.mtimeMs),status:'unknown'},['unlinked',ref])
  })
 }
 function cli(engine){
  const root=roots[engine]
  const threads=only?[only.thread]:new Set(['sessions','images','state'].flatMap(name=>attempt(()=>ls(root+'/'+name))||[]))
  for(const thread of threads)if(idOK(thread))attempt(()=>{
   const session=root+'/sessions/'+thread
   const c=attempt(()=>cliSession(session,!!target))
   const known=c?.id===thread&&Array.isArray(c.items)&&Array.isArray(c.queue)
   const meta={engine,thread,known,title:known&&typeof c.title==='string'?c.title.slice(0,256):'',
    projectId:known&&typeof c.projectId==='string'?c.projectId:'',archived:known&&c.archived}
   attempt(()=>uploads(root+'/state',meta))
   if(target?.type!=='file')references(meta,root+'/images/'+thread,known?c:{})
  })
 }
 function codex(){
  const state=attempt(()=>database(fs.realpathSync(home)+'/.codex/state_5.sqlite'))
  const db=attempt(()=>database(agent+'/codex-files/files.sqlite'))
  try{
   const lookup=attempt(()=>state?.prepare('SELECT name,title,project_id projectId,archived,updated_at FROM threads WHERE id=?'))
   const memo=new Map()
   function metadata(thread){
    if(!memo.has(thread)){
     const value=attempt(()=>lookup?.get(thread))
     memo.set(thread,{thread,engine:'codex',known:!!value,title:value&&require('./titles.cjs').display(value).slice(0,256),
      archived:value?.archived,projectId:value?.projectId,time:(value?.updated_at||0)*1000})
    }
    return memo.get(thread)
   }
   const docs=only?[only.thread]:attempt(()=>ls(roots.codex))||[]
   for(const id of docs)if(idOK(id))attempt(()=>uploads(roots.codex,metadata(id)))
   if(target?.type==='file')return
   const folder=agent+'/branches'
   const snapshots=only?(!target||target.source==='branch'?[only.thread+'.json']:[]):
    new Set((attempt(()=>ls(folder))||[]).map(name=>name.replace(/\.json\.media$/,'.json')))
   for(const file of snapshots)if(file.endsWith('.json')&&idOK(file.slice(0,-5)))attempt(()=>{
    const path=folder+'/'+file
    references(metadata(file.slice(0,-5)),path+'.media',{branch:info(path)&&json(path,2_000_000)},true)
   })
   if(!db||target?.source==='branch')return
   const stamped=db.prepare('PRAGMA table_info(links)').all().some(x=>x.name==='stamp')
   const options=target?[target.thread,target.file]:scope?[scope.thread]:[]
   const where=target?' WHERE thread=? AND file=?':scope?' WHERE thread=?':''
   const query='SELECT thread,file,links.ref,bytes,(SELECT count(*) FROM links l WHERE l.ref=links.ref) refs,'+(stamped?'stamp':'NULL stamp')+
    ',substr(media.url,1,32) header FROM links LEFT JOIN media USING(ref)'+where
   function hosted(item,removed){
    const {thread,file,ref,stamp,bytes}=item
    if(!idOK(thread)||!refOK(ref)||typeof file!=='string'||!/^file[-_a-z0-9]{1,160}$/i.test(file))invalid()
    const meta=metadata(thread),mime=prefix.exec(item.header)?.[1]
    const type=removed?item.type:mime?.startsWith('audio/')?'audio':'image'
    const status=removed?'removed':item.header==null?'missing':mime&&bytes>0&&bytes<=maxBodyChars?'ok':'unknown'
    add(meta,{type,file,ref,digest:ref,source:'history',name:(type==='audio'?'语音':'图片')+' '+ref.slice(0,8),
     size:status==='ok'?bytes:0,physical:'codex-'+ref,status,removable:status==='ok'&&meta.archived===0&&item.refs===1,
     version:ref+':'+bytes+':'+(stamp||0),time:stamp||meta.time,estimated:!stamp},['hosted',file,ref],row=>{
      const url=db.prepare('SELECT url FROM media JOIN links USING(ref) WHERE thread=? AND file=? AND ref=? AND length(CAST(url AS BLOB))=?').get(thread,file,ref,bytes)?.url
      return media(url,row)
     })
   }
   for(const item of db.prepare(query).iterate(...options))attempt(()=>hosted(item,false))
   if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='removed'").get()){
    for(const item of db.prepare('SELECT thread,file,ref,bytes,type,stamp FROM removed'+where).iterate(...options))attempt(()=>hosted(item,true))
   }
  }finally{db?.close();state?.close()}
 }
 for(const engine of engines)if(!only||engine===only.engine)attempt(()=>engine==='codex'?codex():cli(engine))
 if(target){if(!result)invalid();return result}
 return {rows,warnings:[...warnings]}
}
function scan(home,previous,duplicates,scope){
 if(scope&&(!idOK(scope.thread)||!engines.includes(scope.engine)))invalid()
 return collect(home,previous,null,duplicates,scope)
}
function read(home,row){
 if(!idOK(row?.thread)||!engines.includes(row.engine)||!refOK(row.key)||row.status!=='ok')invalid()
 try{return collect(home,null,row)}catch{invalid()}
}
module.exports={scan,read}
