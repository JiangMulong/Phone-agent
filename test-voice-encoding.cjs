const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const ogg=require('./voice-ogg.cjs')
const {valid,validWav,compress,transcribe}=require('./voice.cjs')

function wav(samples){
 const b=Buffer.alloc(44+samples*2)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16)
 b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28)
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40)
 for(let i=0;i<samples;i++)b.writeInt16LE(Math.round(Math.sin(i*.1)*4096),44+i*2)
 return 'data:audio/wav;base64,'+b.toString('base64')
}

async function test(){
 const legacy=Buffer.alloc(13*144)
 for(let i=0;i<legacy.length;i+=144)legacy.writeUInt32BE(0xfff364c4,i)
 assert(valid('data:audio/mpeg;base64,'+legacy.toString('base64')))
 for(const samples of [5999,1440001])await assert.rejects(compress(wav(samples)),/格式或长度/)
 for(const samples of [6000,6336,6337,24000,1440000]){
  const raw=wav(samples),url=await compress(raw)
  assert(valid(raw)&&validWav(raw))
  assert(url.startsWith(ogg.prefix)&&valid(url)&&!validWav(url))
  assert(url.length<raw.length/12)
  assert(await compress(url)===url)
  assert(!valid(url.slice(0,-4))&&!valid(url+' '))
  const audio=Buffer.from(url.split(',')[1],'base64')
  const packet=ogg.unpack(url)
  assert.equal(packet.samples,samples)
  const pcm=execFileSync('python3',['-I',__dirname+'/voice-codec.py','opus-decode'],{input:packet.raw,maxBuffer:2880000})
  assert(pcm.length>=samples*2&&pcm.length<samples*2+1400&&pcm.length<=2880000)
  let correlation=0
  for(let i=0;i<samples;i++)correlation+=Math.sin(i*.1)*pcm.readInt16LE(i*2)
  assert(correlation/samples>1500,'解码采样与合成信号不一致')
  audio[144]^=1
  assert(!valid(ogg.prefix+audio.toString('base64')))
 }
 console.log('WAV、旧 MP3 和 Opus 长度边界、分页校验、重复压缩及本机解码通过')
 if(!process.argv.includes('--sense'))return
 // Resample the distributed offline test clip in memory, as in test-sense.py.
 const clip=execFileSync('python3',['-I','-c',`
import array, io, sys, wave
with wave.open('.voice/sense/test_wavs/zh.wav') as f:
    assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (16000, 1, 2)
    src = array.array('h', f.readframes(f.getnframes()))
out = io.BytesIO()
with wave.open(out,'wb') as w:
    w.setparams((1,2,24000,0,'NONE','NONE'))
    w.writeframes(array.array('h', (src[i * 2 // 3] for i in range(len(src)*3//2))).tobytes())
sys.stdout.buffer.write(out.getvalue())
`],{cwd:__dirname})
 const url=await compress('data:audio/wav;base64,'+clip.toString('base64'))
 assert((await transcribe(url)).text.includes('开放时间'))
 console.log('SenseVoice 本机识别压缩后普通话样例通过')
}
test().catch(e=>{console.error(e.message.slice(0,150));process.exitCode=1})
