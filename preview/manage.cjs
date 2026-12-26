const fs=require('node:fs'),path=require('node:path')
const {createHash,createHmac,randomBytes,randomUUID}=require('node:crypto')
const home=fs.realpathSync(process.env.HOME),secret=randomBytes(32)
const {O_RDONLY,O_DIRECTORY,O_NOFOLLOW,O_NONBLOCK}=fs.constants
// Linux O_PATH is not exported by Node. Pin an entry without opening a
// possibly substituted FIFO/device or needing to read a directory's contents.
const O_PATH=0o10000000
const meta={bigint:true},noEntry={...meta,throwIfNoEntry:false}
const {maxDocumentBytes:maxBytes}=require('../attachment-policy.js')
const changed='文件或目录已变化，请刷新后重试'
const blocked='此路径不提供项目文件操作'
const privateNames=new Set('node_modules __pycache__ current sessions transcripts history state chat-files codex-documents codex-files android-keystore mobile-state antigravity-mobile claude-ds phone-agent storage'.split(' '))
const privatePaths=['CODEX_HOME','CLAUDE_CONFIG_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME','PHONE_AGENT_RULE_STATE']
 .map(k=>process.env[k]).filter(p=>p&&path.isAbsolute(p)).map(p=>{
  try{return fs.realpathSync(p)}catch{return path.resolve(p)}
 }).filter(p=>p!==home)
function allowed(name){
 const n=name.normalize('NFKC').toLowerCase()
 return !!n&&n.trim()===n&&!/^[.~]|^[a-z]:/.test(n)&&Buffer.byteLength(name)<=255&&!/[\\/\p{C}\p{Zl}\p{Zp}]/u.test(n)&&
  !privateNames.has(n)&&
  !/(?:^|[._ -])(?:credentials?|secrets?|tokens?|auth|oauth|passwd|passwords?|api[-_ ]?keys?|private[-_ ]?keys?|keystores?|service[-_ ]?accounts?|id_(?:rsa|dsa|ecdsa|ed25519)|signing|sessions?|transcripts?)(?:$|[._ -])/u.test(n)&&
  !/\.(?:pass|pem|key|p8|p12|pfx|jks|keystore|kdbx?|ppk|crt|cer|der|csr|pub|gpg|asc|sig|idsig|apk|sqlite\d*|db|jsonl|sock|log|bak|backup|dump)(?:$|[._ -])/u.test(n)
}
function parts(rel,empty=false){
 if(typeof rel!=='string'||Buffer.byteLength(rel)>4096)throw Error('项目相对路径无效')
 if(empty&&rel==='')return []
 const names=rel.split('/')
 if(!names.every(allowed))throw Error(blocked)
 return names
}
function beneath(parent,p){return p.startsWith(parent==='/'?'/':parent+'/')&&p!==parent}
function isProject(cwd,id){
 return typeof id==='string'&&id.trim().length>0&&id.length<=1024&&typeof cwd==='string'&&
  path.isAbsolute(cwd)&&beneath(home,path.resolve(cwd))
}
const fdPath=(fd,name)=>'/proc/self/fd/'+fd+(name===undefined?'':'/'+name)
const identity=s=>[s.dev,s.ino,s.birthtimeNs].map(String)
// Android may expose ctime as birthtime. Adding a child then invalidates
// even the parent directory's key. Keep a bounded set of O_PATH references
// for ambiguous timestamps so the inode cannot be reused under an old key.
// Eviction drops the random generation as well, invalidating old listings.
const pinnedDirs=new Map()
function dirIdentity(n){
 const {dev,ino,birthtimeNs,ctimeNs}=n.stat
 const id=[n.mount,dev,ino].join(':')
 let pin=pinnedDirs.get(id)
 if(pin)pinnedDirs.delete(id)
 else{
  if(birthtimeNs!==ctimeNs)return [n.mount,...identity(n.stat)]
  const fd=fs.openSync(fdPath(n.fd),O_PATH|O_DIRECTORY)
  pin={fd,generation:randomUUID()}
 }
 pinnedDirs.set(id,pin)
 if(pinnedDirs.size>64){
  const oldest=pinnedDirs.keys().next().value
  fs.closeSync(pinnedDirs.get(oldest).fd)
  pinnedDirs.delete(oldest)
 }
 return [id,pin.generation]
}
const version=s=>[...identity(s),...[s.ctimeNs,s.mtimeNs,s.size,s.mode,s.nlink].map(String)]
const key=(...payload)=>createHmac('sha256',secret).update(JSON.stringify(payload)).digest('hex')
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino
function mount(fd){
 const id=/^mnt_id:\s*(\d+)$/m.exec(fs.readFileSync('/proc/self/fdinfo/'+fd,'utf8'))?.[1]
 if(!id)throw Error('当前环境不支持安全的项目文件操作')
 return id
}
function safePath(p){if(privatePaths.some(dir=>p===dir||beneath(dir,p)))throw Error(blocked)}
function guard(node){
 if(fs.readlinkSync(fdPath(node.fd))!==node.abs)throw Error(changed)
 const visible=fs.lstatSync(node.abs,noEntry)
 if(!visible||!same(visible,node.stat))throw Error(changed)
}
// Linux/Termux procfs lets Node address a single child of an open directory.
// Never resolve a user path past an unchecked component, or fall back to
// mutating an absolute path if procfs is unavailable.
function scope(cwd,id,run){
 if(!isProject(cwd,id))throw Error('当前工作目录只读')
 const rootPath=path.resolve(cwd)
 if(cwd!==rootPath)throw Error('项目目录无效')
 const rootParts=parts(path.relative(home,rootPath)),fds=[]
 function open(at,abs,flags,check){
  safePath(abs)
  const fd=fs.openSync(at,O_PATH|O_NOFOLLOW|flags)
  fds.push(fd)
  const node={fd,abs,stat:fs.fstatSync(fd,meta),mount:mount(fd)}
  guard(node)
  if(check&&node.mount!==check.mount)throw Error(blocked)
  return node
 }
 try{
  const homeNode=open(home,home,O_DIRECTORY)
  function walk(parent,names){
   const chain=[]
   for(const name of names){
    guard(parent)
    const node=open(fdPath(parent.fd,name),path.join(parent.abs,name),O_DIRECTORY,parent)
    parent=node;chain.push(node)
   }
   return chain
  }
  const rootChain=walk(homeNode,rootParts),root=rootChain.at(-1)
  const rootKey=key('root',id,root.abs,[homeNode,...rootChain].map(dirIdentity))
  function directory(rel){
   const chain=walk(root,parts(rel,true)),node=chain.at(-1)||root
   return {...node,dirKey:key('dir',rootKey,rel,chain.map(dirIdentity))}
  }
  function item(dir,name){
   safePath(path.join(dir.abs,name))
   const at=fdPath(dir.fd,name),stat=fs.lstatSync(at,noEntry)
   if(!stat||(!stat.isDirectory()&&!(stat.isFile()&&stat.nlink===1n))||stat.dev!==dir.stat.dev)throw Error(blocked)
   return {at,stat,key:key('item',dir.dirKey,name,version(stat))}
  }
  function pin(dir,name,entry){
   const node=open(entry.at,path.join(dir.abs,name),0,dir)
   if(key('item',dir.dirKey,name,version(node.stat))!==entry.key)throw Error(changed)
   return node
  }
  function file(dir,name,entry){
   if(!entry.stat.isFile())throw Error('请选择普通文件')
   return pin(dir,name,entry)
  }
  function listItem(dir,name){
   const entry=item(dir,name),before=fds.length
   try{pin(dir,name,entry);return entry}
   finally{if(fds.length!==before)fs.closeSync(fds.pop())}
  }
  function readFile(node,run){
   const fd=fs.openSync(fdPath(node.fd),O_RDONLY|O_NONBLOCK)
   try{
    if(!same(node.stat,fs.fstatSync(fd,meta)))throw Error(changed)
    return run(fd)
   }finally{fs.closeSync(fd)}
  }
  return run({root,rootKey,directory,item,pin,file,listItem,readFile})
 }finally{for(const fd of fds.reverse())fs.closeSync(fd)}
}
function list(cwd,id,relative,canPreview){
 return scope(cwd,id,({root,rootKey,directory,listItem})=>{
  const dir=directory(relative),entries=[]
  for(const raw of fs.readdirSync(fdPath(dir.fd),{encoding:'buffer'})){
   const name=raw.toString('utf8')
   if(!allowed(name)||!raw.equals(Buffer.from(name)))continue
   let entry
   try{entry=listItem(dir,name)}catch{continue}
   const {stat,key}=entry
   entries.push({name,dir:stat.isDirectory(),size:stat.isFile()?Number(stat.size):null,stamp:Number(stat.mtimeNs)/1e6,key,
    previewable:stat.isFile()&&canPreview(name,stat.size)})
  }
  guard(root);guard(dir)
  return {relative,entries,manage:{projectId:id,rootKey,dirKey:dir.dirKey,cwd:'~/'+path.relative(home,cwd)}}
 })
}
function read(cwd,id,relative,run){
 return scope(cwd,id,({root,directory,item,file,readFile})=>{
  const names=parts(relative),name=names.pop(),dir=directory(names.join('/'))
  const entry=item(dir,name),node=file(dir,name,entry)
  const check=()=>{
   guard(root);guard(dir);guard(node)
   if(item(dir,name).key!==entry.key)throw Error(changed)
  }
  check()
  const result=readFile(node,run)
  check()
  return result
 })
}
function decode(base64){
 if(typeof base64!=='string')throw Error('文件数据无效')
 if(base64.length>Math.ceil(maxBytes/3)*4)throw Error('文件不能超过 10 MB')
 const bytes=Buffer.from(base64,'base64')
 if(bytes.length>maxBytes)throw Error('文件不能超过 10 MB')
 if(bytes.toString('base64')!==base64)throw Error('文件数据无效')
 return bytes
}
function copy(src,dest,remaining){
 const buf=Buffer.alloc(64*1024)
 while(remaining>0n){
  const n=fs.readSync(src,buf,0,remaining<BigInt(buf.length)?Number(remaining):buf.length,null)
  if(!n)throw Error(changed)
  remaining-=BigInt(n)
  let pos=0
  while(pos<n){
   const written=fs.writeSync(dest,buf,pos,n-pos)
   if(!written)throw Error('文件写入失败')
   pos+=written
  }
 }
}
// Publish a fully written file with link(2), which never replaces an existing
// destination. The staged name is private and is removed even on EEXIST.
function publish(dir,name,write,check,importBytes){
 guard(dir)
 const tmp=fs.mkdtempSync(fdPath(dir.fd,'.file-manage-'))
 const tmpName=path.basename(tmp)
 let fd,node,stage,created
 try{
  fd=fs.openSync(tmp,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_NONBLOCK)
  node={fd,abs:path.join(dir.abs,tmpName),stat:fs.fstatSync(fd,meta)}
  guard(node)
  if(mount(fd)!==dir.mount)throw Error(blocked)
  stage=fdPath(fd,randomUUID())
  const out=fs.openSync(stage,'wx',0o600)
  created=true
  try{write(out)}finally{fs.closeSync(out)}
  guard(node);check()
  try{fs.linkSync(stage,fdPath(dir.fd,name))}
  catch(e){
   // Some Android filesystems deny hard links. Only a validated import
   // has the complete bytes available for an independent exclusive write.
   if(!importBytes||!['EACCES','EPERM','EOPNOTSUPP'].includes(e.code))throw e
   check()
   const dest=fdPath(dir.fd,name)
   const file=fs.openSync(dest,'wx',0o600)
   try{
    const opened={fd:file,abs:path.join(dir.abs,name),stat:fs.fstatSync(file,meta)}
    guard(opened);check()
    fs.writeFileSync(file,importBytes)
    guard(opened);check()
    const after=fs.fstatSync(file,meta)
    if(after.nlink!==1n||after.size!==BigInt(importBytes.length))throw Error(changed)
   }catch{throw Error('目标可能留下不完整的副本，请刷新并核对文件')}
   finally{fs.closeSync(file)}
  }
 }finally{
  try{
   if(created)fs.unlinkSync(stage)
   if(node){
    const current=fs.lstatSync(tmp,noEntry)
    if(current&&same(current,node.stat))fs.rmdirSync(tmp)
   }
  }finally{if(fd!==undefined)fs.closeSync(fd)}
 }
}
// Directory work is synchronous. Stream directory entries so even a single
// oversized directory is rejected without allocating its full listing.
const treeLimits={entries:1024,bytes:64n*1024n*1024n,depth:24}
const sameVersion=(a,b)=>same(a,b)&&a.birthtimeNs===b.birthtimeNs&&a.ctimeNs===b.ctimeNs&&
 a.mtimeNs===b.mtimeNs&&a.size===b.size&&a.mode===b.mode&&a.nlink===b.nlink
function treeNames(node,remaining){
 const names=[],dir=fs.opendirSync(fdPath(node.fd),{encoding:'buffer'})
 try{
  for(let row;(row=dir.readSync());){
   if(names.length>=remaining)throw Error('目录不能超过 1024 项（含本目录）')
   const name=row.name.toString('utf8')
   if(!row.name.equals(Buffer.from(name))||!allowed(name))throw Error(blocked)
   names.push(name)
  }
 }finally{dir.closeSync()}
 return names.sort()
}
function child(parent,name,run){
 guard(parent)
 const abs=path.join(parent.abs,name),at=fdPath(parent.fd,name)
 const fd=fs.openSync(at,O_PATH|O_NOFOLLOW)
 try{
  const node={fd,abs,at,stat:fs.fstatSync(fd,meta),mount:mount(fd)}
  guard(node)
  if(node.mount!==parent.mount||node.stat.dev!==parent.stat.dev)throw Error(blocked)
  return run(node)
 }finally{fs.closeSync(fd)}
}
function scanTree(root,sourceAbs,targetAbs){
 let files=0,dirs=0,bytes=0n,entries=0
 function visit(node,name,rel,depth){
  if(++entries>treeLimits.entries)throw Error('目录不能超过 1024 项（含本目录）')
  if(depth>treeLimits.depth)throw Error('目录下最多支持 24 层')
  const source=rel?sourceAbs+'/'+rel:sourceAbs,target=targetAbs&&(rel?targetAbs+'/'+rel:targetAbs)
  if(Buffer.byteLength(source)>4096||(target&&Buffer.byteLength(target)>4096))throw Error('目录内路径过长')
  safePath(source)
  if(target)safePath(target)
  const {stat,mount}=node,tree={name,stat,mount}
  if(stat.isDirectory()){
   dirs++
   tree.children=treeNames(node,treeLimits.entries-entries)
    .map(n=>child(node,n,next=>visit(next,n,rel?rel+'/'+n:n,depth+1)))
  }else{
   if(!stat.isFile()||stat.nlink!==1n)throw Error(blocked)
   files++;bytes+=stat.size
   if(bytes>treeLimits.bytes)throw Error('目录文件合计不能超过 64 MiB')
  }
  guard(node)
  if(!sameVersion(stat,fs.fstatSync(node.fd,meta)))throw Error(changed)
  return tree
 }
 const tree=visit(root,'','',0)
 return {tree,files,dirs,bytes:Number(bytes)}
}
function treeVersion(tree,renamedRoot=false){
 const v=version(tree.stat)
 // Some filesystems update both times on rename. Root identity, mode,
 // size, link count and the full contents manifest must still match.
 if(renamedRoot)v.splice(3,2)
 return [tree.name,tree.mount,v,tree.children?.map(n=>treeVersion(n))]
}
function matches(node,tree){
 if(node.mount!==tree.mount||!sameVersion(node.stat,tree.stat))throw Error(changed)
}
function removeChildren(dir,tree,check){
 if(!sameVersion(tree.stat,fs.fstatSync(dir.fd,meta)))throw Error(changed)
 for(const expected of tree.children)child(dir,expected.name,node=>{
  matches(node,expected)
  if(expected.children)removeChildren(node,expected,check)
  check();guard(dir);guard(node)
  if(expected.children)fs.rmdirSync(node.at)
  else{
   if(!sameVersion(expected.stat,fs.fstatSync(node.fd,meta)))throw Error(changed)
   fs.unlinkSync(node.at)
  }
 })
}
function deleteTree(ctx,parent,base,src,tree,check,checkCopy=()=>{}){
 // Stage with a single same-mount rename, then recheck the detached tree.
 // Never recursively remove an unverified directory by its user path.
 const tmpName=path.basename(fs.mkdtempSync(fdPath(parent.fd,'.file-manage-')))
 let staged=false,purging=false,removed=false
 try{
  child(parent,tmpName,tmp=>{
   try{
    check();guard(tmp)
    const stagedPath=fdPath(tmp.fd,'entry')
    if(fs.lstatSync(stagedPath,noEntry))throw Error(changed)
    fs.renameSync(fdPath(parent.fd,base),stagedPath)
    staged=true
    const checkStage=()=>{guard(ctx.root);guard(parent);guard(tmp)}
    child(tmp,'entry',parked=>{
     const {tree:actual}=scanTree(parked,src.abs)
     if(key(treeVersion(tree,true))!==key(treeVersion(actual,true)))throw Error(changed)
     checkCopy()
     purging=true
     removeChildren(parked,actual,checkStage)
     checkStage();guard(parked)
     fs.rmdirSync(parked.at)
     removed=true
    })
   }finally{
    if(!staged||removed){guard(tmp);fs.rmdirSync(tmp.at)}
   }
  })
 }catch(e){
  if(staged&&!removed)throw Error((purging?'目录移除未完成，可能已删除部分内容':'暂存后校验失败，尚未删除内容')+
   '；未自动还原，请在原目录旁的 '+tmpName+'/entry 核对')
  if(removed)throw Error('原目录已移除，但暂存目录清理失败，请刷新核对')
  throw e
 }
}
function copyTree(ctx,src,tree,dst,name,check,verify){
 const to=fdPath(dst.fd,name)
 // mkdir and O_EXCL give no-replace semantics without requiring a native
 // renameat2 binding. A directory copy is visible while being populated.
 check()
 fs.mkdirSync(to,{mode:0o700})
 const created={name,children:[]}
 function fill(from,expected,to,record){
  if(!to.stat.isDirectory())throw Error(changed)
  record.stat=to.stat
  for(const entry of expected.children)child(from,entry.name,input=>{
   matches(input,entry)
   check();guard(to);guard(input)
   const out=fdPath(to.fd,entry.name),next={name:entry.name}
   if(entry.children){
    fs.mkdirSync(out,{mode:0o700})
    next.children=[];record.children.push(next)
    child(to,entry.name,output=>fill(input,entry,output,next))
   }else{
    const fd=fs.openSync(out,'wx',0o600)
    record.children.push(next)
    try{
     ctx.readFile(input,source=>copy(source,fd,entry.stat.size))
     fs.fchmodSync(fd,0o600|Number(entry.stat.mode&0o100n))
    }finally{try{next.stat=fs.fstatSync(fd,meta)}finally{fs.closeSync(fd)}}
    guard(input)
    if(!sameVersion(entry.stat,fs.fstatSync(input.fd,meta)))throw Error(changed)
   }
  })
 }
 function checkCopy(dir,record,remove=false){
  if(!record.stat||!same(dir.stat,record.stat)||!dir.stat.isDirectory())throw Error(changed)
  if(!remove){
   const names=treeNames(dir,record.children.length)
   if(names.length!==record.children.length||names.some((n,i)=>n!==record.children[i].name))throw Error(changed)
  }
  for(const expected of record.children)child(dir,expected.name,node=>{
   if(!expected.stat)throw Error(changed)
   if(expected.children)checkCopy(node,expected,remove)
   else{
    if(!sameVersion(node.stat,expected.stat))throw Error(changed)
    if(remove){guard(node);fs.unlinkSync(node.at)}
   }
  })
  guard(dir)
  if(remove)fs.rmdirSync(dir.at)
  else if(!sameVersion(dir.stat,fs.fstatSync(dir.fd,meta)))throw Error(changed)
 }
 const verifyCopy=()=>child(dst,name,out=>checkCopy(out,created))
 try{
  child(dst,name,out=>fill(src,tree,out,created))
  verify()
  verifyCopy()
 }catch(e){
  try{child(dst,name,out=>checkCopy(out,created,true))}
  catch{throw Error('目录复制未完成且目标未能完全清理；原目录未移除，请刷新核对')}
  throw e
 }
 return verifyCopy
}
// The caller supplies cwd/projectId from the authorized conversation, never
// from the request. Keys bind that scope and detect stale directory/file rows.
function manage(cwd,projectId,change){
 try{
  if(!change||change.projectId!==projectId||!['mkdir','copy','move','delete','inspect','import','verifyImport'].includes(change.action))throw Error('项目文件请求无效')
  const {action,dir,dirKey,rootKey,name,source,confirm}=change
  const transfer=action==='copy'||action==='move',inspect=action==='inspect'
  return scope(cwd,projectId,ctx=>{
   if(rootKey!==ctx.rootKey)throw Error(changed)
   const dst=ctx.directory(dir)
   if(dirKey!==dst.dirKey)throw Error(changed)
   const checkTarget=()=>{guard(ctx.root);guard(dst)}
   let relative=source
   if(action!=='delete'&&!inspect){
    if(typeof name!=='string'||!allowed(name))throw Error('请输入单个允许的文件或目录名')
    relative=dir?dir+'/'+name:name
    parts(relative)
    safePath(path.join(ctx.root.abs,relative))
    if(action==='verifyImport'){
     const entry=ctx.item(dst,name)
     if(entry.key!==change.key||entry.stat.size>BigInt(maxBytes))throw Error(changed)
     const node=ctx.file(dst,name,entry)
     const sha256=ctx.readFile(node,fd=>{
      const bytes=Buffer.alloc(Number(entry.stat.size))
      if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length)throw Error(changed)
      return createHash('sha256').update(bytes).digest('hex')
     })
     checkTarget();guard(node)
     if(ctx.item(dst,name).key!==entry.key||sha256!==change.sha256)throw Error(changed)
     return {relative,sha256}
    }
    if(fs.lstatSync(fdPath(dst.fd,name),noEntry))throw Error('目标已存在，不会覆盖')
   }
   if(transfer||action==='delete'||inspect){
    const names=parts(source),base=names.pop(),parent=ctx.directory(names.join('/'))
    const entry=ctx.item(parent,base)
    if(entry.key!==change.key)throw Error(changed)
    const isDir=entry.stat.isDirectory(),src=ctx.pin(parent,base,entry)
    const checkSource=()=>{
     checkTarget();guard(parent);guard(src)
     if(ctx.item(parent,base).key!==entry.key)throw Error(changed)
    }
    if(action==='delete'&&confirm!==source)throw Error('请确认要删除的原文件路径')
    if(isDir){
     if(!transfer&&dst.dirKey!==parent.dirKey)throw Error(changed)
     if(transfer&&(dst.abs===src.abs||beneath(src.abs,dst.abs)))throw Error('不能将目录复制或移动到其自身内部')
     if(!inspect&&(typeof change.treeKey!=='string'||!/^[0-9a-f]{64}$/.test(change.treeKey)))throw Error('请先预检目录并确认')
     const target=transfer?path.join(dst.abs,name):null
     // The preflight is done in the source listing, before a paste destination
     // is chosen. Its key therefore binds the source listing, not the paste
     // location, which is independently bound and checked by dirKey.
     const scan=()=>{
      checkSource()
      const result=scanTree(src,src.abs,target)
      checkSource()
      return {...result,treeKey:key('tree',entry.key,treeVersion(result.tree))}
     }
     const {tree,files,dirs,bytes,treeKey}=scan()
     if(inspect)return {files,dirs,bytes,treeKey}
     if(change.treeKey!==treeKey)throw Error(changed)
     if(action==='delete')deleteTree(ctx,parent,base,src,tree,checkSource)
     else{
      const verify=()=>{if(scan().treeKey!==treeKey)throw Error(changed)}
      const verifyCopy=copyTree(ctx,src,tree,dst,name,checkSource,verify)
      if(action==='move'){
       // Preserve the copy whenever the source cannot be safely removed.
       try{deleteTree(ctx,parent,base,src,tree,()=>{checkSource();verifyCopy()},verifyCopy)}
       catch(e){throw Error('目标副本已创建；'+(e.code?'未能确认移除原目录，请刷新核对':e.message))}
      }
     }
     return {relative}
    }
    if(inspect)throw Error('仅支持预检目录')
    if(action==='delete'){
     checkSource()
     fs.unlinkSync(entry.at)
    }else{
     publish(dst,name,out=>{
      ctx.readFile(src,fd=>copy(fd,out,entry.stat.size))
      fs.fchmodSync(out,0o600|Number(entry.stat.mode&0o100n))
     },checkSource)
     if(action==='move'){
      // Node has no atomic no-replace rename. If unlink fails, retain the
      // published copy rather than deleting an entry another process may use.
      try{checkSource();fs.unlinkSync(entry.at)}catch{throw Error('目标副本已创建，未能确认移除原文件；请刷新核对')}
     }
    }
   }else if(action==='mkdir'){
    checkTarget()
    fs.mkdirSync(fdPath(dst.fd,name),{mode:0o700})
   }else{
    const bytes=decode(change.base64),sha256=createHash('sha256').update(bytes).digest('hex')
    publish(dst,name,out=>fs.writeFileSync(out,bytes),checkTarget,bytes)
    return {relative,sha256}
   }
   return {relative}
  })
 }catch(e){
  if(e.code==='EEXIST')throw Error('目标已存在，不会覆盖')
  if(e.code)throw Error('文件或目录不存在、已移动或不可操作')
  throw e
 }
}
module.exports={isProject,list,read,manage}
