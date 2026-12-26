// Our Ogg Opus profile uses 20 ms mono packets at 20 kbps, 50 packets per page.
// RFC 7845 granule positions and pre-skip are in 48 kHz units.
const {randomBytes}=require('node:crypto')
const prefix='data:audio/ogg;base64,'
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 let v=i<<24
 for(let j=0;j<8;j++)v=(v<<1)^(v<0?0x04c11db7:0)
 return v
})
function page(serial,index,flags,end,body,size){
 const n=body.length/size
 const buf=Buffer.alloc(27+n+body.length)
 buf.write('OggS');buf[5]=flags
 buf.writeUInt32LE(end,6);buf.writeUInt32LE(serial,14);buf.writeUInt32LE(index,18)
 buf[26]=n;buf.fill(size,27,27+n);body.copy(buf,27+n)
 let crc=0
 for(const byte of buf)crc=(crc<<8)^crcTable[(crc>>>24)^byte]
 buf.writeUInt32LE(crc>>>0,22)
 return buf
}
function wrap(raw,samples,serial=randomBytes(4).readUInt32LE()){
 const skip=raw.readUInt16LE(),end=samples*2+skip,packets=raw.subarray(2)
 if(!skip||skip>=960||samples<6000||samples>1440000||packets.length!==Math.ceil(end/960)*50)
  throw Error('原音编码不完整，未发送')
 const head=Buffer.alloc(19),tags=Buffer.alloc(16)
 head.write('OpusHead');head[8]=1;head[9]=1;head.writeUInt16LE(skip,10);head.writeUInt32LE(24000,12)
 tags.write('OpusTags')
 const pages=[page(serial,0,2,0,head,19),page(serial,1,0,0,tags,16)]
 for(let offset=0;offset<packets.length;offset+=2500){
  const part=packets.subarray(offset,offset+2500),last=offset+part.length===packets.length
  pages.push(page(serial,pages.length,last?4:0,last?end:(offset+part.length)/50*960,part,50))
 }
 return prefix+Buffer.concat(pages).toString('base64')
}
// Only accept exactly the pages produced above, including CRC, lengths and timing.
function unpack(url){
 if(typeof url!=='string'||!url.startsWith(prefix)||url.length>207000)return null
 const b=Buffer.from(url.slice(prefix.length),'base64')
 if(b.length<119)return null
 const parts=[b.subarray(38,40)]
 let end=0
 for(let at=91;at<b.length;){
  if(at+27>b.length)return null
  const n=b[at+26]
  if(!n||n>50||at+27+n*51>b.length)return null
  end=b.readUInt32LE(at+6)
  parts.push(b.subarray(at+27+n,at+27+n*51))
  at+=27+n*51
 }
 const raw=Buffer.concat(parts),samples=(end-raw.readUInt16LE())/2
 if(!Number.isInteger(samples))return null
 try{
  if(wrap(raw,samples,b.readUInt32LE(14))!==url)return null
 }catch{return null}
 return {raw,samples}
}
module.exports={prefix,wrap,unpack}
