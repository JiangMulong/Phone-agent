const fs=require('node:fs'),path=require('node:path')
const parse5=require('parse5')
const md=require('markdown-it')({html:false,maxNesting:30})
const home=fs.realpathSync(process.env.HOME)
const images={png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp',gif:'gif',avif:'avif',bmp:'bmp'}
const text=new Set('txt css scss less js mjs cjs jsx ts tsx vue svelte py sh bash zsh java kt kts c h cpp hpp cs go rs rb php lua swift sql json jsonl jsonc xml svg yaml yml toml ini csv tsv diff patch dart gradle properties webmanifest'.split(' '))
function kind(name){
 const ext=path.extname(name).slice(1).toLowerCase()
 if(Object.hasOwn(images,ext))return images[ext]
 if(['md','markdown','mdx'].includes(ext))return 'markdown'
 if(['html','htm'].includes(ext))return 'html'
 if(text.has(ext)||['Dockerfile','Makefile','LICENSE'].includes(name))return 'text'
}
function blocked(name){
 return name.startsWith('.')||['node_modules','__pycache__'].includes(name)||
 /^(?:credentials?|secrets?|tokens?|auth|service[-_]account|id_rsa)(?:[.-]|$)/i.test(name)
}
function inside(root,p){
 const rel=path.relative(root,p)
 return rel!=='..'&&!rel.startsWith('../')&&!path.isAbsolute(rel)
}
function resolve(cwd,file,browse){
 if(typeof file!=='string'||file.length>4096||file.includes('\0'))throw Error('文件路径无效')
 const root=fs.realpathSync(cwd)
 // Chat links sometimes include the project directory itself. Never shadow
 // a real entry (including a broken symlink) or reinterpret explicit paths.
 const prefix=path.basename(root)
 if(!browse&&root!==home&&prefix!=='~'&&file.startsWith(prefix+'/')&&inside(home,root)){
  const parts=file.split('/')
  if(parts.every(name=>name&&name!=='.'&&name!=='..')&&
     !fs.lstatSync(path.join(root,prefix),{throwIfNoEntry:false})){
   file='./'+parts.slice(1).join('/')
  }
 }
 const abs=file.startsWith('~/')?path.resolve(home,file.slice(2)):path.resolve(root,file)
 // Only the global instructions may cross the project boundary, never a directory.
 const globalRules=!browse&&abs===path.join(home,'.codex/AGENTS.md')&&
  (file==='~/.codex/AGENTS.md'||file===abs||root===home&&file==='.codex/AGENTS.md')
 if(!inside(home,root)||(!globalRules&&!inside(root,abs)))throw Error('仅可查看当前工作目录内的文件和全局 AGENTS.md')
 let dir=home
 for(const name of path.relative(home,abs).split('/').filter(Boolean)){
 if(blocked(name)&&!(globalRules&&dir===home&&name==='.codex'))throw Error('此路径不提供预览')
 dir=path.join(dir,name)
 if(fs.lstatSync(dir).isSymbolicLink())throw Error('不支持符号链接')
 }
 return {abs,relative:globalRules?'~/.codex/AGENTS.md':path.relative(root,abs)}
}
const tags=new Set('p br hr h1 h2 h3 h4 h5 h6 blockquote pre code strong em s ul ol li table thead tbody tr th td a img'.split(' '))
function markdown(source){
 function convert(n){
 if(n.nodeName==='#text')return n.value
 const tag=n.tagName
 if(!tags.has(tag))return ''
 const attrs=Object.fromEntries(n.attrs.map(a=>[a.name,a.value]))
 if(tag==='img')return ['a',[attrs.alt||'查看图片'],attrs.src]
 return [tag,n.childNodes.map(convert),tag==='a'?attrs.href:undefined]
 }
 return parse5.parseFragment(md.render(source)).childNodes.map(convert)
}
function html(source){
 const doc=parse5.parse(source)
 const drop=new Set('base meta link script noscript iframe frame frameset object embed template svg math portal'.split(' '))
 const stack=[doc]
 while(stack.length){
 const node=stack.pop()
 if(node.attrs)node.attrs=node.attrs.filter(a=>!/^on/i.test(a.name)&&!['href','action','formaction','target','ping','srcset','background','poster','srcdoc'].includes(a.name)&&(a.name!=='src'||(node.tagName==='img'&&/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(a.value))))
 if(!node.childNodes)continue
 node.childNodes=node.childNodes.filter(n=>!drop.has(n.tagName))
 stack.push(...node.childNodes)
 }
 return parse5.serialize(doc)
}
function preview(cwd,file='',browse=false){
 try{
 const {abs,relative}=resolve(cwd,file,browse)
 if(browse){
 const entries=fs.readdirSync(abs,{withFileTypes:true})
 .filter(e=>!blocked(e.name)&&(e.isDirectory()||e.isFile()&&kind(e.name)))
 .map(e=>({name:e.name,dir:e.isDirectory(),stamp:fs.statSync(path.join(abs,e.name)).mtimeMs}))
 .sort((a,b)=>Number(b.dir)-Number(a.dir)||b.stamp-a.stamp||a.name.localeCompare(b.name))
 return {relative,entries}
 }
 const type=kind(path.basename(abs))
 if(!type)throw Error('暂不支持此格式')
 const image=Object.values(images).includes(type)
 const fd=fs.openSync(abs,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
 let bytes,stamp
 try{
 const stat=fs.fstatSync(fd)
 if(!stat.isFile())throw Error('请选择普通文件')
 const limit=(image?8:1)*1024*1024
 if(stat.size>limit)throw Error('超过预览限制（图片 8 MiB，文本 1 MiB）')
 stamp=stat.mtimeMs
 const buf=Buffer.alloc(stat.size)
 bytes=buf.subarray(0,fs.readSync(fd,buf,0,buf.length,0))
 }finally{fs.closeSync(fd)}
 const out={relative,type,stamp}
 if(image)return {...out,src:'data:image/'+type+';base64,'+bytes.toString('base64')}
 if(bytes.includes(0))throw Error('不支持二进制文件')
 try{out.source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw Error('仅支持 UTF-8 文本')}
 if(type==='markdown')out.nodes=markdown(out.source)
 if(type==='html')out.html=html(out.source)
 return out
 }catch(e){if(e.code)throw Error('文件不存在、已移动或不可读');throw e}
}
module.exports={preview,kind}
