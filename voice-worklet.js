class VoiceRecorder extends AudioWorkletProcessor{
 constructor(){
  super()
  this.buf=new Int16Array(2048)
  this.n=0
  this.port.onmessage=()=>{this.flush();this.port.postMessage(null)}
 }
 flush(){
  if(this.n)this.port.postMessage(this.buf.slice(0,this.n))
  this.n=0
 }
 process(inputs){
  const channel=inputs[0]?.[0]
  if(channel)for(const x of channel){
   this.buf[this.n++]=Math.round(Math.max(-1,Math.min(1,x))*32767)
   if(this.n===this.buf.length)this.flush()
  }
  return true
 }
}
registerProcessor('voice-recorder',VoiceRecorder)
