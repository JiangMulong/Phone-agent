const viewer=$('viewer'),fileBody=$('fileBody')
let page,trail=[],fileSeq=0,sourceMode=false,viewerId=''
function fileLink(label,target,base=''){
 if(!target||/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target))return document.createTextNode(label)
 let file=target.split(/[?#]/)[0].replace(/:\d+(?::\d+)?$/,'')
 try{file=decodeURIComponent(file)}catch{}
 if(base&&!file.startsWith('/')&&!file.startsWith('~/'))file=base+'/'+file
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
function drawFile(){
 const v=page
 fileBody.replaceChildren()
 fileBody.scrollTop=0
 $('fileMode').hidden=!(v.nodes||v.html)
 $('fileMode').textContent=sourceMode?'预览':'源码'
 $('fileSearch').hidden=!v.entries
 if(v.entries){
 const q=$('fileSearch').value.toLowerCase()
 const dir=v.relative?v.relative+'/':''
 for(const entry of v.entries){
 if(!entry.name.toLowerCase().includes(q))continue
 const row=el('button',null,'fileRow')
 row.append(el('span',entry.name),el('small',entry.dir?'目录 ›':new Date(entry.stamp).toLocaleString('zh-CN')))
 row.onclick=()=>viewFile(dir+entry.name,entry.dir)
 fileBody.append(row)
 }
 if(!fileBody.children.length)fileBody.append(el('small','没有可预览的文件'))
 }else if(v.src)fileBody.append(picture(v.src))
 else if(sourceMode||(!v.nodes&&!v.html))fileBody.append(el('pre',v.source||'（空文件）'))
 else if(v.nodes){
 const article=el('article')
 appendMarkdown(article,v.nodes,v.relative.split('/').slice(0,-1).join('/'))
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
 if(!viewer.open){
 if(!id){$('feedback').textContent='请先选择对话';return}
 viewerId=id;trail=[];viewer.showModal()
 }
 const seq=++fileSeq
 if(!replace)trail.push({file,browse})
 page=null;sourceMode=false
 $('fileName').textContent=file||'工作目录'
 $('fileBack').disabled=trail.length<2
 $('fileSearch').hidden=$('fileMode').hidden=true
 $('fileSearch').value=''
 $('fileInfo').textContent='正在读取…'
 fileBody.replaceChildren()
 try{
 const v=await api(browse?'fileList':'filePreview',{id:viewerId,file})
 if(seq!==fileSeq||!viewer.open)return
 page=v
 $('fileName').textContent=v.relative||'工作目录'
 $('fileInfo').textContent=browse?'文件按修改时间排序 · 仅列出支持的格式':(v.html?'静态预览 · 脚本和外部资源已禁用':'当前文件 · '+new Date(v.stamp).toLocaleString('zh-CN'))
 drawFile()
 }catch(e){if(seq===fileSeq)$('fileInfo').textContent=e.message}
}
$('fileSearch').oninput=()=>{if(page?.entries)drawFile()}
$('fileMode').onclick=()=>{if(page){sourceMode=!sourceMode;drawFile()}}
$('fileBack').onclick=()=>{
 if(trail.length<2)return
 trail.pop();const t=trail.at(-1);viewFile(t.file,t.browse,true)
}
$('fileReload').onclick=()=>{const t=trail.at(-1);if(t)viewFile(t.file,t.browse,true)}
$('fileClose').onclick=()=>viewer.close()
viewer.onclose=()=>{fileSeq++;fileBody.replaceChildren();page=null;trail=[]}
$('files').onclick=()=>viewFile('',true)
