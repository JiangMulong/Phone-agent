const viewer=$('viewer'),fileBody=$('fileBody')
let page,trail=[],fileSeq=0,sourceMode=false,viewerId='',viewerEngine=''
// Explicit relative paths bypass the chat shorthand for a repeated project name.
function previewPath(relative){
 return relative&&relative!=='~/.codex/AGENTS.md'?'./'+relative:relative
}
function fileLink(label,target,base){
 if(!target||/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target))return document.createTextNode(label)
 let file=target.split(/[?#]/)[0].replace(/:\d+(?::\d+)?$/,'')
 try{file=decodeURIComponent(file)}catch{}
 if(base!==undefined&&!file.startsWith('/')&&!file.startsWith('~/'))file=(base||'.')+'/'+file
 const b=el('button',label,'fileLink')
 b.title=file
 b.onclick=()=>viewFile(file)
 return b
}
function appendMarkdown(parent,nodes,dir){
 for(const node of nodes){
 if(typeof node==='string'){parent.append(node);continue}
 const [tag,children,url]=node
 const child=tag==='a'?fileLink('',url,dir):el(tag)
 if(child.nodeType===3){
 appendMarkdown(parent,children,dir)
 if(url)parent.append(' ('+url+')')
 }else{
 appendMarkdown(child,children,dir)
 parent.append(child)
 }
 }
}
const fileCollator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const fileDate=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const filePrefs=typeof localStorage!=='undefined'?localStorage:{}
let sortField=['name','size','stamp'].includes(filePrefs.fileSort)?filePrefs.fileSort:'stamp'
let ascending=filePrefs.fileDirection==='asc'
function compareFiles(a,b){
 if(a.dir!==b.dir)return a.dir?-1:1
 const byName=fileCollator.compare(a.name,b.name)||a.name.localeCompare(b.name)
 if(sortField==='size'&&a.dir)return byName
 if(sortField==='size'&&Number.isFinite(a.size)!==Number.isFinite(b.size))return Number.isFinite(a.size)?-1:1
 const delta=sortField==='name'?byName:a[sortField]-b[sortField]
 return delta?(ascending?delta:-delta):byName
}
function fileSize(n){
 if(!Number.isFinite(n))return '—'
 if(n<1024)return n+' B'
 const scale=Math.min(4,Math.floor(Math.log2(n)/10))
 return Number((n/1024**scale).toFixed(1))+' '+['B','KB','MB','GB','TB'][scale]
}
function changeFileOrder(field,asc){
 sortField=filePrefs.fileSort=field;ascending=asc;filePrefs.fileDirection=asc?'asc':'desc'
 if(page?.entries)drawFile()
}
$('fileSort').onchange=()=>changeFileOrder($('fileSort').value,$('fileSort').value==='name')
$('fileDirection').onclick=()=>changeFileOrder(sortField,!ascending)
function drawFile(){
 const v=page
 fileBody.replaceChildren()
 fileBody.scrollTop=0
 $('fileMode').hidden=!(v.nodes||v.html)
 $('fileMode').textContent=sourceMode?'预览':'源码'
 $('fileFilters').hidden=!v.entries||!!selectedFiles.size
 if(v.entries){
 const q=$('fileSearch').value.toLowerCase()
 const dir=v.relative?v.relative+'/':''
 $('fileSort').value=sortField
 $('fileDirection').textContent=ascending?'↑':'↓'
 $('fileDirection').title=ascending?'升序，点按改为降序':'降序，点按改为升序'
 const missingSize=sortField==='size'&&v.entries.some(e=>!e.dir&&!Number.isFinite(e.size))
 const sizeHint='未收到文件大小，请重启桥接和引擎后台后刷新'
 if(missingSize)fileMessage(sizeHint)
 else if($('fileInfo').textContent===sizeHint)fileMessage('')
 drawFileTools(v)
 for(const entry of v.entries.filter(e=>e.name.toLowerCase().includes(q)).sort(compareFiles)){
 const row=el('button',null,'fileRow '+(entry.dir?'folderRow':'documentRow'))
 row.title=entry.name
 row.append(el('span',entry.name,'entryName'),el('small',fileDate.format(entry.stamp)+(entry.previewable===false&&!entry.dir?' · 仅管理':''),'entryDate'),el('small',entry.dir?'›':fileSize(entry.size),'entrySize'))
 row.onclick=()=>viewFile(previewPath(dir+entry.name),entry.dir)
 if(v.manage&&entry.key){
  row.classList.add('manageable')
  row.setAttribute('aria-pressed',String(selectedFiles.has(entry.name)))
  holdToManage(row,()=>toggleFile(v,entry))
  row.onclick=()=>{
   if(selectedFiles.size)return toggleFile(v,entry)
   if(!entry.dir&&entry.previewable===false)return fileMessage('此格式不能预览，长按可管理')
   return viewFile(previewPath(dir+entry.name),entry.dir)
  }
 }
 fileBody.append(row)
 }
 if(!fileBody.children.length)fileBody.append(el('small',q?'没有匹配的项目':'没有可显示的文件'))
 }else if(v.src)fileBody.append(picture(v.src))
 else if(sourceMode||(!v.nodes&&!v.html))fileBody.append(el('pre',v.source||'（空文件）'))
 else if(v.nodes){
 const article=el('article')
 appendMarkdown(article,v.nodes,previewPath(v.relative).split('/').slice(0,-1).join('/'))
 fileBody.append(article)
 }else{
 const frame=el('iframe')
 frame.setAttribute('sandbox','')
 frame.title='静态网页预览'
 frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">`+v.html
 fileBody.append(frame)
 }
}
async function viewFile(file='',browse=false,replace=false){
 if(fileBusy)return
 clearOriginal();selectedFiles.clear();showSelection()
 $('fileTools').hidden=$('fileTransfer').hidden=true
 if(!viewer.open){
 if(!id){$('feedback').textContent='请先选择对话';return}
 viewerId=id;viewerEngine=engine;trail=[];viewer.showModal()
 }
 const seq=++fileSeq
 if(!replace)trail.push({file,browse})
 page=null;sourceMode=false
 $('fileName').textContent=file||'工作目录'
 $('fileBack').disabled=trail.length<2
 $('fileFilters').hidden=$('fileMode').hidden=true
 $('fileSearch').value=''
 $('fileInfo').textContent='正在读取…'
 fileBody.replaceChildren()
 try{
 const v=await api(browse?'fileList':'filePreview',{id:viewerId,file},viewerEngine)
 if(seq!==fileSeq||!viewer.open)return
 trail.at(-1).file=previewPath(v.relative)
 page=v
 $('fileName').textContent=v.relative||v.manage?.cwd||'工作目录'
 $('fileName').title=v.manage?v.manage.cwd+(v.relative?'/'+v.relative:''):$('fileName').textContent
 $('fileInfo').textContent=browse?(v.manage?'':'只读 · 仅列出支持预览的格式'):(v.html?'静态预览 · 脚本和外部资源已禁用':'当前文件 · '+new Date(v.stamp).toLocaleString('zh-CN'))
 drawFile()
 }catch(e){if(seq===fileSeq)$('fileInfo').textContent=e.message}
}
$('fileSearch').oninput=()=>{if(page?.entries)drawFile()}
$('fileMode').onclick=()=>{if(page){sourceMode=!sourceMode;drawFile()}}
$('fileBack').onclick=()=>{
 if(selectedFiles.size)return cancelSelection()
 if(fileBusy||trail.length<2)return
 trail.pop();const t=trail.at(-1);return viewFile(t.file,t.browse,true)
}
$('fileReload').onclick=()=>{const t=trail.at(-1);if(t)return viewFile(t.file,t.browse,true)}
$('fileClose').onclick=()=>viewer.close()
viewer.onclose=()=>{fileSeq++;fileBody.replaceChildren();page=null;trail=[];transfer=null;importTarget=null;fileChoice=null;selectedFiles.clear();clearOriginal()}
$('files').onclick=()=>viewFile('',true)

// Mutations only start from a managed directory listing, never a chat link.
let fileBusy=false,transfer=null,fileChoice=null,importTarget=null,original=null
const fileActions=$('fileActions')
function fileCurrent(v){return viewer.open&&page===v&&v?.manage&&viewerId===id&&viewerEngine===engine}
function atDir(v,name){return v.relative?v.relative+'/'+name:name}
function projectLabel(){return page.manage.cwd||'当前项目'}
function fileMessage(text){$('fileInfo').textContent=text}
const selectedFiles=new Map()
let externalPage=null
$('systemFiles').onclick=()=>{
 if(!fileCurrent(page)||fileBusy)return
 if(!systemBarPort)return fileMessage('系统文件入口未就绪，请重新打开应用')
 externalPage=page
 fileMessage('在系统「文件」的 Termux 中打开 '+projectLabel()+'/'+page.relative)
 systemBarPort.postMessage('open-termux-files')
}
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{
 if(!externalPage||document.hidden)return
 const v=externalPage;externalPage=null
 if(fileCurrent(v))$('fileReload').onclick()
})
function showSelection(){
 const n=selectedFiles.size
 $('fileSelection').hidden=$('fileOptions').hidden=!n
 $('fileCount').textContent='已选 '+n+' 项'
 $('fileRename').disabled=n!==1
 $('fileFilters').hidden=!!n||!page?.entries
 $('fileBack').disabled=!n&&trail.length<2
 if(!page?.manage)return
 $('fileTools').hidden=!!n
 $('fileTransfer').hidden=!!n||!transfer
 const all=page.entries.filter(e=>e.key&&e.name.toLowerCase().includes($('fileSearch').value.toLowerCase()))
 $('fileAll').textContent=n===all.length?'取消全选':'全选'
 for(const row of fileBody.querySelectorAll('.manageable'))row.setAttribute('aria-pressed',String(selectedFiles.has(row.firstChild.textContent)))
}
function toggleFile(v,entry){
 if(fileBusy||!fileCurrent(v))return
 if(!selectedFiles.delete(entry.name))selectedFiles.set(entry.name,entry)
 showSelection()
}
function cancelSelection(){if(fileBusy)return;selectedFiles.clear();showSelection()}
$('fileCancel').onclick=cancelSelection
$('fileAll').onclick=()=>{
 if(fileBusy)return
 const q=$('fileSearch').value.toLowerCase(),n=selectedFiles.size
 for(const e of page.entries)if(e.key&&e.name.toLowerCase().includes(q))selectedFiles.set(e.name,e)
 if(selectedFiles.size===n)selectedFiles.clear()
 showSelection()
}
function drawFileTools(v){
 $('fileTools').hidden=!v.manage||!!selectedFiles.size
 if(!v.manage)return
 $('systemFiles').hidden=!nativeApp||!navigator.userAgent.includes('SystemFiles/1')
 $('fileUp').hidden=!v.relative
 if(transfer&&(transfer.projectId!==v.manage.projectId||transfer.rootKey!==v.manage.rootKey))transfer=null
 $('fileTransfer').hidden=!transfer
 if(transfer){
  const label=transfer.action==='move'?'剪切':'复制'
  $('transferHint').textContent=label+' '+transfer.items.length+' 项 · 请选择目标目录'
  $('transferHere').textContent='粘贴到这里'
 }
}
$('fileUp').onclick=()=>{
 if(page?.manage&&page.relative&&!fileBusy)return viewFile(previewPath(page.relative.split('/').slice(0,-1).join('/')),true)
}
$('fileDismiss').onclick=()=>fileActions.close()
fileActions.onclose=()=>{if(!fileActions.open)fileChoice=null}
function fileForm(choice,action,title,note){
 if(fileBusy||!fileCurrent(choice.v))return
 fileChoice={...choice,action}
 $('fileActionTitle').textContent=title
 $('fileForm').hidden=false
 const deleting=action==='delete',many=choice.items?.length>1
 const paths=choice.items?.map(item=>item.source).join('\n')||''
 $('filePath').textContent=deleting?projectLabel()+'/\n'+paths:'目标目录：'+projectLabel()+'/'+choice.v.relative+(paths?'\n来源：\n'+paths:'')
 $('fileNewName').disabled=$('fileLabel').hidden=deleting||many
 $('fileNewName').value=choice.items?.[0].name||choice.name||''
 $('fileNote').textContent=note
 $('fileApply').textContent=deleting?'确认永久删除':title
 $('fileApply').classList.toggle('fileDanger',deleting)
 if(!fileActions.open)fileActions.showModal()
 if(!deleting&&!many){$('fileNewName').focus();$('fileNewName').select()}
}
$('fileMkdir').onclick=()=>fileForm({v:page},'mkdir','新建文件夹','只在当前目录下新建一层。')
async function prepareSelection(action){
 const v=page
 if(!selectedFiles.size||fileBusy||!fileCurrent(v))return
 const items=Array.from(selectedFiles.values(),e=>({source:atDir(v,e.name),name:e.name,key:e.key,folder:e.dir}))
 let dirs=0,files=0
 fileBusy=true
 try{
  for(const item of items){
   if(!item.folder){files++;continue}
   const file={...v.manage,dir:v.relative,action:'inspect',source:item.source,key:item.key}
   const tree=await api('fileManage',{id:viewerId,file},viewerEngine)
   if(!fileCurrent(v))return
   if(!tree.treeKey)throw Error('请更新服务后再操作文件夹')
   item.treeKey=tree.treeKey;dirs+=tree.dirs;files+=tree.files
  }
 }catch(e){if(fileCurrent(v))fileMessage(e.message);return}
 finally{fileBusy=false}
 const summary='共 '+dirs+' 个文件夹、'+files+' 个文件（含子项）。'
 if(action==='delete')return fileForm({v,items},action,'删除 '+items.length+' 项',summary+'无法撤销，其他对话也会受影响。')
 if(action==='rename')return fileForm({v,items},'move','重命名',summary)
 transfer={items,action,summary,projectId:v.manage.projectId,rootKey:v.manage.rootKey}
 cancelSelection();drawFileTools(v)
}
for(const [button,action] of Object.entries({fileRename:'rename',fileMove:'move',fileCopy:'copy',fileDelete:'delete'}))$(button).onclick=()=>prepareSelection(action)
$('transferCancel').onclick=()=>{transfer=null;drawFileTools(page)}
$('transferHere').onclick=()=>fileForm({...transfer,v:page},transfer.action,transfer.action==='move'?'移动到这里':'复制到这里',transfer.summary+'同名不会覆盖。')
$('fileImport').onclick=()=>{
 if(fileBusy||!fileCurrent(page))return
 if(nativeApp&&!navigator.userAgent.includes('ChatFiles/1'))return fileMessage('请更新应用或使用 Chrome 导入。')
 clearOriginal();importTarget=page;$('projectInput').click()
}
$('projectInput').onchange=()=>{
 const input=$('projectInput'),f=input.files[0],v=importTarget
 input.value='';importTarget=null
 if(!f||!fileCurrent(v))return
 if(typeof attachmentPolicy==='undefined')return fileMessage('请重启桥接并刷新页面')
 if(f.size>attachmentPolicy.maxDocumentBytes)return fileMessage(attachmentPolicy.sizeError)
 fileForm({v,name:f.name,upload:f},'import','复制到这里','从手机导入原文件，不压缩、不发送给模型。默认保留原件。')
}
function clearOriginal(){original=null;$('removeOriginal').hidden=true}
$('fileForm').onsubmit=async event=>{
 event.preventDefault()
 if(fileBusy||!fileChoice)return
 const {v,items,action,upload}=fileChoice
 if(!fileCurrent(v))return fileActions.close()
 const changes=(items||[{}]).map(({source,key,treeKey,name})=>{
  const file={...v.manage,dir:v.relative,source,key,treeKey,action,name:items?.length>1?name:$('fileNewName').value}
  if(action==='delete')file.confirm=source
  return file
 })
 const conflict=action!=='delete'&&changes.find(f=>v.entries.some(e=>e.name===f.name))
 if(conflict){
  $('fileNote').textContent='已存在「'+conflict.name+'」，请换个名称或目标目录。'
  if(changes.length===1){$('fileNewName').focus();$('fileNewName').select()}
  return
 }
 const file=changes[0]
 fileActions.close();clearOriginal();fileBusy=true
 let result,done=0,error
 try{
  if(upload)file.base64=(await encodeDocument(upload)).base64
  for(const change of changes){
   if(!fileCurrent(v))return
   fileMessage('正在处理 '+(done+1)+' / '+changes.length)
   result=await api('fileManage',{id:viewerId,file:change},viewerEngine)
   done++
  }
 }catch(e){error=e.name==='TimeoutError'||e.name==='TypeError'?'未收到确认，请刷新目录核对结果。':e.message}
 finally{fileBusy=false}
 if(!fileCurrent(v))return
 if(action!=='mkdir'&&action!=='import')transfer=null
 const expected=fileSeq+1
 await viewFile(previewPath(v.relative),true,true)
 if(fileSeq!==expected||!fileCurrent(page)||v.manage.rootKey!==page.manage.rootKey)return
 if(error)return fileMessage('已完成 '+done+' / '+changes.length+'，已停止。'+error)
 if(changes.length>1)return fileMessage('已完成 '+done+' 项')
 if(!upload){fileMessage(({delete:'已删除',mkdir:'已新建',move:'已移动或重命名',copy:'已复制'})[action]+'：'+result.relative);return}
 fileMessage('已复制到 '+result.relative+'，手机原件已保留。')
 const entry=page.entries.find(item=>item.name===file.name)
 if(entry?.key&&nativeApp&&navigator.userAgent.includes('ProjectImport/1')&&systemBarPort&&/^[a-f0-9]{64}$/.test(result.sha256)){
  original={v:page,sha256:result.sha256,relative:result.relative,name:file.name,key:entry.key}
  $('removeOriginal').hidden=false
 }
}
$('removeOriginal').onclick=async()=>{
 if(!original||!fileCurrent(original.v)||fileBusy||$('removeOriginal').hidden)return
 const {v,key,name,sha256}=original
 $('removeOriginal').hidden=true;fileBusy=true
 try{
  const file={...v.manage,action:'verifyImport',dir:v.relative,key,name,sha256}
  const verified=await api('fileManage',{id:viewerId,file},viewerEngine)
  if(!fileCurrent(v))return
  if(verified.sha256!==sha256)throw Error()
  fileMessage('等待系统核验原件，请在弹窗中确认。')
  systemBarPort.postMessage('finish-import:'+sha256)
 }catch{if(fileCurrent(v))fileMessage('未能核对项目副本，手机原件已保留。')}
 finally{fileBusy=false}
}
window.projectImportResult=status=>{
 if(!original||!fileCurrent(original.v))return
 fileMessage('项目副本：'+original.relative+'。'+(status==='deleted'?'已删除手机原件。':status==='kept'?'手机原件已保留。':'请在系统文件管理器核对原件。'))
 clearOriginal()
}
