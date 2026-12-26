// Capture only the generated demo in a fresh browser profile, never the live UI.
const {execFileSync}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url')
const browser=process.env.CHROME_BIN||'google-chrome'
execFileSync(process.execPath,[path.join(__dirname,'build.cjs'),'--check'],{stdio:'inherit'})
const url=pathToFileURL(path.join(__dirname,'index.html'))
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'chrome-chat-demo-'))
try{
 for(const name of ['codex','claude','antigravity','sidebar']){
  const png=path.join(tmp,name+'.png')
  url.hash=name
  execFileSync(browser,[
   '--headless','--disable-background-networking','--disable-sync','--disable-extensions',
   '--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND',
   '--user-data-dir='+path.join(tmp,'profile'),'--window-size=390,844','--force-device-scale-factor=2',
   '--hide-scrollbars','--virtual-time-budget=500','--screenshot='+png,url.href
  ],{timeout:30000,stdio:'inherit'})
  const image=fs.readFileSync(png)
  if(image.toString('ascii',1,4)!=='PNG'||image.length<5000)throw Error('无效的演示截图 '+name)
  fs.copyFileSync(png,path.join(__dirname,name+'.png'))
 }
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
