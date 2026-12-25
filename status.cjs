const fs=require('fs'),{spawnSync}=require('child_process'),call=require('./rpc.cjs')
function connected(id){
 let fd
 try{
 fd=fs.openSync(process.env.HOME+'/.codex/thread-writer-locks/'+id+'.lock','r')
 const r=spawnSync('flock',['-sn','-E','42','3'],{stdio:['ignore','ignore','ignore',fd],timeout:800})
 return r.status===42?true:r.status===0?false:null
 }catch(e){return e.code==='ENOENT'?false:null}
 finally{if(fd!==undefined)fs.closeSync(fd)}
}
async function interrupt(threadId,turnId,turn){
 if(!turnId||turn?.turn_id!==turnId||turn.status!=='inProgress')throw Error('该轮已结束，请刷新状态')
 if(!(await call('thread/loaded/list')).data.includes(threadId))throw Error('请先连接共享 CLI')
 await call('turn/interrupt',{threadId,turnId})
 return {ok:true}
}
module.exports={connected,interrupt}
