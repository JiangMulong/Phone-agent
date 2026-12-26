const prefix='data:audio/wav;base64,'
function valid(url){
 if(typeof url!=='string'||!url.startsWith(prefix)||url.length>3840100)return false
 const b=Buffer.from(url.slice(prefix.length),'base64')
 return b.length>=12044&&b.length<=2880044&&b.length%2===0&&
  b.toString('ascii',0,4)==='RIFF'&&b.readUInt32LE(4)===b.length-8&&
  b.toString('ascii',8,16)==='WAVEfmt '&&b.readUInt32LE(16)===16&&
  b.readUInt16LE(20)===1&&b.readUInt16LE(22)===1&&b.readUInt32LE(24)===24000&&
  b.readUInt32LE(28)===48000&&b.readUInt16LE(32)===2&&b.readUInt16LE(34)===16&&
  b.toString('ascii',36,40)==='data'&&b.readUInt32LE(40)===b.length-44&&
  prefix+b.toString('base64')===url
}
async function check(rpc,model){
 let cursor
 const available=[]
 do{
  const result=await rpc('model/list',{cursor})
  for(const m of result.data)if(m.inputModalities?.includes('audio')){
   if(m.model===model||m.id===model)return
   if(!m.hidden)available.push(m.model)
  }
  cursor=result.nextCursor
 }while(cursor)
 throw Error('当前模型不支持语音'+(available.length?'，可在模型菜单选择 '+available[0]:''))
}
module.exports={valid,check}

let recognizing=false
module.exports.transcribe=async function transcribe(audio){
 if(!valid(audio))throw Error('语音格式或长度无效')
 if(recognizing)throw Error('本机正在转写其他录音，请稍后重试')
 recognizing=true
 try{
  const text=await new Promise((resolve,reject)=>{
   const child=require('node:child_process').spawn('python3',['-I',__dirname+'/voice-transcribe.py'],{
    stdio:['pipe','pipe','ignore'],timeout:60000,killSignal:'SIGKILL'
   })
   let output=''
   const fail=()=>reject(Error('本机转写失败，请检查语音组件或缩短录音'))
   child.stdout.setEncoding('utf8')
   child.stdout.on('data',s=>{output+=s})
   child.once('error',fail)
   child.once('close',code=>code===0?resolve(output.trim()):fail())
   child.stdin.on('error',()=>{})
   child.stdin.end(Buffer.from(audio.slice(prefix.length),'base64').subarray(44))
  })
  if(!text)throw Error('没有识别出文字，未发送')
  return {text}
 }finally{recognizing=false}
}
