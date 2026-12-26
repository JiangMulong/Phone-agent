// Run once from native Termux when the old engine host lacks the restart API.
const fs=require('node:fs'),path=require('node:path')
const delay=require('node:timers/promises').setTimeout
const entry=require.resolve('./engine-host.cjs')
const socket=path.join(process.env.HOME,'.local/share/phone-agent/engine.sock')
const call=require('./engine-client.cjs')()
function identify(pid){
 const base='/proc/'+pid
 try{
  const args=fs.readFileSync(base+'/cmdline','utf8').split('\0')
  return fs.realpathSync(base+'/exe')===fs.realpathSync(process.execPath)&&fs.realpathSync(base+'/cwd')===__dirname&&args[1]===entry&&args[2]===socket
 }catch{return false}
}
async function run(){
 const status=await call('status')
 if(status.engineInstance)return console.log('已支持手机端重启，无需升级。')
 if(status.active!==0)throw Error('请等 Claude Code 和 Antigravity 的任务与审批全部结束再试')
 const matches=fs.readdirSync('/proc').filter(p=>/^\d+$/.test(p)&&identify(p))
 if(matches.length!==1)throw Error('未找到唯一的本项目引擎后台，未停止服务')
 const pid=Number(matches[0])
 const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout})
 let answer
 try{answer=await rl.question(`将重启空闲的引擎后台 PID ${pid}，请勿同时提交新任务。输入 yes 确认：`)}finally{rl.close()}
 if(answer.trim()!=='yes')return
 const current=await call('status')
 if(current.engineInstance||current.active!==0||!identify(pid))throw Error('后台已变化或存在任务，未停止服务')
 process.kill(pid,'SIGTERM')
 for(let i=0;i<60&&identify(pid);i++)await delay(100)
 if(identify(pid))throw Error('旧进程尚未退出，请检查服务')
 const next=await call('status')
 if(!next.engineInstance)throw Error('新版后台未就绪，请检查安装目录')
 console.log('引擎后台已升级。请在设置中重启桥接并刷新界面。')
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
