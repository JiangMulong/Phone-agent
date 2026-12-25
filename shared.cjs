const WS=require('ws')
module.exports=(method,params={})=>new Promise((resolve,reject)=>{
 const s=new WS('ws+unix://'+__dirname+'/mobile.sock:/',{handshakeTimeout:2000})
 const timer=setTimeout(()=>finish(Error('共享服务超时')),8000)
 function finish(err,value){clearTimeout(timer);s.close();if(err)reject(err);else resolve(value)}
 const send=x=>s.send(JSON.stringify(x))
 s.on('error',finish)
 s.on('close',()=>finish(Error('共享服务未连接')))
 s.on('open',()=>send({id:1,method:'initialize',params:{clientInfo:{name:'termux_mobile',version:'1.0'},capabilities:{experimentalApi:true}}}))
 s.on('message',buf=>{
 const m=JSON.parse(buf)
 if(m.method)return
 if(m.error)return finish(Error(m.error.message))
 if(m.id===1){send({method:'initialized'});send({method,id:2,params})}
 if(m.id===2)finish(null,m.result)
 })
})
