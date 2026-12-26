// Own one isolated process group. IPC closes even if the engine host is killed.
const {spawn}=require('node:child_process')
let child,stopping=false,closed=false,timer
function signal(name){
 try{process.kill(-child.pid,name);return true}catch{return false}
}
function stop(){
 if(stopping)return
 stopping=true
 if(!child?.pid)process.exit(1)
 signal('SIGTERM')
 timer=setTimeout(()=>{
  signal('SIGKILL')
  if(closed)process.exit(1)
  // Wait for the child to be reaped before reporting completion.
 },1800)
}
process.on('disconnect',stop)
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
process.on('message',m=>{
 if(m.stop)return stop()
 if(child||stopping)return
 child=spawn(m.command,m.args,{detached:true,stdio:[0,1,2]})
 child.on('error',e=>{process.stderr.write(e.code||'spawn failed');process.exitCode=1})
 child.on('close',code=>{
  closed=true
  if(stopping&&signal(0)&&child.signalCode!=='SIGKILL')return
  clearTimeout(timer)
  process.exit(code??1)
 })
})
