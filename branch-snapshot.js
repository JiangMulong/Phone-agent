function branchSnapshot(items,index,title){
 if(!Number.isSafeInteger(index)||index<0||index>=items.length||!['user','agent'].includes(items[index][0])||items[index][2]==='commentary')throw Error('分支起点已变化，请刷新')
 const rows=[]
 let remaining=60000,truncated=false,pictures=0,recordings=0
 function clip(text){
  if(!text.trim())return ''
  if(text.length<=remaining){remaining-=text.length;return text}
  truncated=true
  if(remaining<2)return ''
  let cut=text.length-remaining+1
  if(/[\uDC00-\uDFFF]/.test(text[cut]))cut++
  remaining=0
  return '…'+text.slice(cut)
 }
 for(let i=index;i>=0;i--){
  const [role,body,phase]=items[i]
  if(role==='user'&&phase==='missingMedia')throw Error('原对话有无法读取的附件，未创建分支')
  if(role==='agent'&&phase!=='commentary'){
   const text=clip(body)
   if(text)rows.push(['agent',text])
  }else if(role==='user'){
   const parts=[]
   for(const part of body){
    if(typeof part==='string'){
     const text=clip(part)
     if(text)parts.push(text)
    }else{
     const key=part.audio?'audio':'src'
     if(!/^media:[a-f0-9]{64}$/.test(part[key]))throw Error('历史附件引用不可用，请刷新后再试')
     parts.push({[key]:part[key],bytes:part.bytes})
     if(part.audio)recordings++;else pictures++
    }
   }
   if(parts.length)rows.push(['user',parts])
  }
  if(rows.length>500||pictures+recordings>500)throw Error('分支超过 500 条消息或附件，请选择更早的起点')
 }
 const name=Array.from((title||'新对话').replace(/（分支）$/,'')).slice(0,44).join('')+'（分支）'
 return {branch:{name,items:rows.reverse()},truncated,pictures,recordings}
}
if(typeof module!=='undefined')module.exports=branchSnapshot
