const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom')
const tmp=fs.mkdtempSync(path.join(__dirname,'viewer-test-')),cwd=path.join(tmp,'example'),old=process.env.HOME
process.env.HOME=tmp
const {preview,manage}=require('./index.cjs')
const html=fs.readFileSync(path.join(__dirname,'../mobile.html'),'utf8')
const dom=new JSDOM('<button id=files></button>'+html.slice(html.indexOf('<dialog id=viewer '),html.indexOf('<dialog id=ccConfig ')),{runScripts:'outside-only',url:'http://127.0.0.1:8787/'})
const w=dom.window,$=id=>w.document.getElementById(id),messages=[]
Object.defineProperty(w.navigator,'userAgent',{value:'ChatFiles/1 ProjectImport/1 SystemFiles/1'})
w.eval(html.slice(html.indexOf('function holdToManage('),html.indexOf('\n}',html.indexOf('function holdToManage('))+2))
w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
w.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
Object.assign(w,{$,el(tag,text,cls){const e=w.document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e},
 id:'example',engine:'codex',nativeApp:true,systemBarPort:{postMessage:cmd=>messages.push(cmd)},attachmentPolicy:require('../attachment-policy.js'),
 encodeDocument:f=>Promise.resolve({base64:Buffer.from(f.contents).toString('base64')}),
 api:async(op,{id,file},provider)=>{
  assert.equal(id,'example');assert.equal(provider,'codex')
  return op==='fileManage'?manage(cwd,'p',file):preview(cwd,file,op==='fileList','p')
 }})
w.eval(fs.readFileSync(path.join(__dirname,'viewer.js'),'utf8'))
const submit=()=> $('fileForm').onsubmit({preventDefault(){}})
const pick=async name=>{
 $('fileImport').click()
 Object.defineProperty($('projectInput'),'files',{configurable:true,value:[{name,contents:'example',size:7}]})
 $('projectInput').onchange();assert.equal($('fileApply').textContent,'复制到这里');await submit()
}
async function test(){
 fs.mkdirSync(cwd);await $('files').onclick()
 assert(!$('fileTools').hidden)
 $('fileMkdir').click();$('fileNewName').value='sub';await submit()
 await pick('x.pdf');assert.equal(fs.readFileSync(cwd+'/x.pdf','utf8'),'example')
 assert.deepEqual(messages,[]);assert(!$('removeOriginal').hidden)
 await $('removeOriginal').onclick();assert.match(messages[0],/^finish-import:[a-f0-9]{64}$/)
 w.projectImportResult('kept');assert.match($('fileInfo').textContent,/保留/)
 await pick('other.pdf');fs.writeFileSync(cwd+'/other.pdf','new')
 await $('removeOriginal').onclick();assert.equal(messages.length,1);assert.match($('fileInfo').textContent,/未能核对/)
 assert(!$('systemFiles').hidden);$('systemFiles').click();assert.equal(messages.at(-1),'open-termux-files')
 assert(!w.document.querySelector('.fileMore'))
 const row=name=>[...$('fileBody').querySelectorAll('.fileRow')].find(e=>e.firstChild.textContent===name)
 const options=name=>row(name).dispatchEvent(new w.MouseEvent('contextmenu',{bubbles:true,cancelable:true}))
 options('x.pdf');$('fileCopy').click();await $('fileBody').querySelector('.fileRow').onclick()
 $('transferHere').click();await submit();assert(fs.existsSync(cwd+'/sub/x.pdf'))
 options('x.pdf');$('fileRename').click();$('fileNewName').value='new.pdf';await submit()
 options('new.pdf');$('fileMove').click();await $('fileUp').onclick();$('transferHere').click();await submit()
 assert(!fs.existsSync(cwd+'/sub/new.pdf'));assert(fs.existsSync(cwd+'/new.pdf'))
 options('new.pdf');$('fileDelete').click();$('fileDismiss').click();assert(fs.existsSync(cwd+'/new.pdf'))
 $('fileDelete').click();await submit();assert(!fs.existsSync(cwd+'/new.pdf'))
 assert(fs.existsSync(cwd+'/x.pdf'))
 $('fileMkdir').click();$('fileNewName').value='dest';await submit()
 fs.writeFileSync(cwd+'/sub/hello.txt','hello');await $('fileReload').onclick()
 row('sub').dispatchEvent(new w.MouseEvent('pointerdown',{bubbles:true}))
 await new Promise(r=>setTimeout(r,560))
 row('sub').dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:1}))
 assert.equal($('fileCount').textContent,'已选 1 项')
 row('x.pdf').click();assert($('fileRename').disabled)
 await $('fileCopy').onclick();await row('dest').onclick();$('transferHere').click();await submit()
 assert.equal(fs.readFileSync(cwd+'/dest/sub/hello.txt','utf8'),'hello')
 options('sub');$('fileAll').click();assert.equal($('fileCount').textContent,'已选 2 项')
 await $('fileDelete').onclick();assert.match($('fileNote').textContent,/1 个文件夹、2 个文件/)
 await submit();assert.deepEqual(fs.readdirSync(cwd+'/dest'),[])
 await $('fileUp').onclick();options('sub');await $('fileRename').onclick();$('fileNewName').value='renamed';await submit()
 options('renamed');await $('fileMove').onclick();assert(fs.existsSync(cwd+'/renamed'))
 await row('dest').onclick();$('transferHere').click();await submit()
 assert(!fs.existsSync(cwd+'/renamed'));assert(fs.existsSync(cwd+'/dest/renamed/hello.txt'))
 for(const [name,size,time] of [['a10.txt',0,200],['a2.txt',2048,100],['b.txt',7,300]]){
  const path=cwd+'/dest/'+name
  fs.writeFileSync(path,Buffer.alloc(size));fs.utimesSync(path,time,time)
 }
 await $('fileReload').onclick()
 const names=()=>[...$('fileBody').querySelectorAll('.entryName')].map(e=>e.textContent)
 const sort=type=>{$('fileSort').value=type;$('fileSort').onchange()}
 assert.deepEqual(names(),['renamed','b.txt','a10.txt','a2.txt'])
 sort('name');assert.deepEqual(names(),['renamed','a2.txt','a10.txt','b.txt'])
 $('fileDirection').click();assert.deepEqual(names(),['renamed','b.txt','a10.txt','a2.txt'])
 sort('size');assert.deepEqual(names(),['renamed','a2.txt','b.txt','a10.txt'])
 assert.equal(row('a2.txt').querySelector('.entrySize').textContent,'2 KB')
 assert.equal(row('a10.txt').querySelector('.entrySize').textContent,'0 B')
 $('fileDirection').click();await $('fileReload').onclick()
 assert.deepEqual(names(),['renamed','a10.txt','b.txt','a2.txt'])
 assert.equal(w.localStorage.fileSort,'size');assert.equal(w.localStorage.fileDirection,'asc')
 $('fileSearch').value='a';$('fileSearch').oninput();sort('stamp');$('fileDirection').click()
 assert.deepEqual(names(),['renamed','a2.txt','a10.txt'])
 const api=w.api
 w.api=async(...args)=>{
  const result=await api(...args)
  for(const entry of result.entries)delete entry.size
  return result
 }
 await $('fileReload').onclick();sort('size')
 assert.equal(row('a2.txt').querySelector('.entrySize').textContent,'—')
 assert.match($('fileInfo').textContent,/未收到文件大小/)
 sort('name');assert.doesNotMatch($('fileInfo').textContent,/未收到文件大小/)
 console.log('文件管理、混合多选、三种排序、反序、筛选、偏好与旧后台缺少大小提示通过')
}
test().finally(()=>{w.close();process.env.HOME=old;fs.rmSync(tmp,{recursive:true,force:true})})
