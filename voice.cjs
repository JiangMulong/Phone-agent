const prefix='data:audio/wav;base64,'
const ogg=require('./voice-ogg.cjs')
const mp3='data:audio/mpeg;base64,'
function validWav(url){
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
// Only the encoder's constant-rate mono MPEG-2 Layer III frames are supported.
// 24 kHz at 48 kbps gives exactly 144 bytes per 576 samples, plus two frames.
function validMp3(url){
 if(typeof url!=='string'||!url.startsWith(mp3)||url.length>mp3.length+480384)return false
 const b=Buffer.from(url.slice(mp3.length),'base64')
 if(b.length<13*144||b.length>2502*144||b.length%144||mp3+b.toString('base64')!==url)return false
 for(let i=0;i<b.length;i+=144){
  if(b.readUInt16BE(i)!==0xfff3||(b[i+2]&0xfe)!==0x64||(b[i+3]&0xc0)!==0xc0)return false
 }
 return true
}
function valid(url){return validWav(url)||validMp3(url)||!!ogg.unpack(url)}
function codec(mode,input){
 return new Promise((resolve,reject)=>{
  const encoding=mode==='encode'
  const child=require('node:child_process').execFile('python3',['-I',__dirname+'/voice-codec.py',mode],
   {encoding:'buffer',timeout:15000,killSignal:'SIGKILL',maxBuffer:encoding?360288:2880000},(err,out)=>{
    if(err)return reject(Error(encoding?'原音压缩失败，请检查 Python 和 libopus，或改用转文字':'原音解码失败，请检查 Python 和音频组件'))
    resolve(out)
   })
  child.stdin.on('error',()=>{})
  child.stdin.end(input)
 })
}
async function compress(url){
 if(validMp3(url)||ogg.unpack(url))return url
 if(!validWav(url))throw Error('语音格式或长度无效')
 const pcm=Buffer.from(url.slice(prefix.length),'base64').subarray(44)
 const encoded=await codec('encode',pcm)
 return ogg.wrap(encoded,pcm.length/2)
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
module.exports={valid,validWav,compress,check,codec:'opus'}

let recognizing=false
module.exports.transcribe=async function transcribe(audio){
 if(!valid(audio))throw Error('语音格式或长度无效')
 if(recognizing)throw Error('本机正在转写其他录音，请稍后重试')
 recognizing=true
 try{
  const opus=ogg.unpack(audio)
  const pcm=opus?(await codec('opus-decode',opus.raw)).subarray(0,opus.samples*2):audio.startsWith(mp3)?await codec('decode',Buffer.from(audio.slice(mp3.length),'base64')):
   Buffer.from(audio.slice(prefix.length),'base64').subarray(44)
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
   child.stdin.end(pcm)
  })
  if(!text)throw Error('没有识别出文字，未发送')
  return {text}
 }finally{recognizing=false}
}
