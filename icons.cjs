const z=require('zlib'),fs=require('fs')
const num=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const chunk=(tag,data)=>{const b=Buffer.concat([Buffer.from(tag),data]);return Buffer.concat([num(data.length),b,num(z.crc32(b))])}
for(const [name,n] of [['icon192',192],['icon512',512],['mask512',512]]){
const w=4*n+1,b=Buffer.alloc(n*w)
for(let j=0;j<n;j++)for(let i=0;i<n;i++){
 const x=i/n,y=j/n,d=Math.hypot(Math.max(0,Math.abs(x-.5)-.27),Math.max(0,Math.abs(y-.5)-.27))
 const angle=Math.abs(x+Math.abs(y-.5)-.485)<.047&&x>.26&&Math.abs(y-.5)<.19
 const cursor=x>.505&&x<.75&&y>.61&&y<.68
 const c=angle||cursor?[13,39,39]:[105+80*x,231-25*y,178+48*x]
 b.set([...c,name.startsWith('mask')?255:Math.min(255,Math.max(0,(.23-d)*n*255))],j*w+1+i*4)
}
fs.writeFileSync(name+'.png',Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([num(n),num(n),Buffer.from([8,6,0,0,0])])),chunk('IDAT',z.deflateSync(b)),chunk('IEND',Buffer.alloc(0))]))
}
