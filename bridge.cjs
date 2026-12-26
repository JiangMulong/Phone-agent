process.chdir(__dirname)
const fs=require('node:fs'),rpc=require('./rpc.cjs'),crypto=require('node:crypto')
const host='127.0.0.1:8787',origin='http://'+host,key=(fs.existsSync('.url')&&fs.readFileSync('.url','utf8').trim().match(/#([a-f0-9]{64})$/)?.[1])||crypto.randomBytes(32).toString('hex')
const engines=require('./engine-client.cjs')()
const policy=require('./attachment-policy.js')
let pairing
const dispatch=require('./engine-router.cjs')(engines)
async function api(body){
 const {op,confirmId,audio}=body
 if(op==='engineRestart')return engines('restart',{confirmId})
 if(op==='serviceStatus'){
  const [host,codex]=await Promise.all([engines('status'),rpc('thread/loaded/list').then(()=>true,()=>false)])
  return {...host,codex,bridgeAttachments:policy.revision,switching:restart.status().switching}
 }
 if(op==='voiceText')return require('./voice.cjs').transcribe(audio)
 if(op==='pairCode'){
 pairing={code:String(crypto.randomInt(10000000,100000000)),expires:Date.now()+300000,tries:5}
 return {code:pairing.code}
 }
 return dispatch(body)
}
const server=require('http').createServer(async(req,res)=>{
 const send=(code,body,type='application/json')=>{res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; frame-src 'self'; manifest-src 'self'; img-src data:; media-src data:; frame-ancestors 'none'; base-uri 'none'"});res.end(body)}
 if(req.headers.host!==host)return send(403,'{}')
 if(req.method==='GET'){
 const routes={'/branch-snapshot.js':'application/javascript','/voice.js':'application/javascript','/voice-worklet.js':'application/javascript','/skills.js':'application/javascript','/agents.js':'application/javascript','/agents.css':'text/css','/claude.js':'application/javascript','/claude.css':'text/css','/prompts.js':'application/javascript','/prompts.css':'text/css','/preview/viewer.js':'application/javascript','/preview/viewer.css':'text/css','/sw.js':'application/javascript','/manifest.webmanifest':'application/manifest+json','/icon192.png':'image/png','/icon512.png':'image/png','/mask512.png':'image/png'}
 routes['/attachments.js']='application/javascript'
 routes['/attachments.css']='text/css'
 routes['/messages.js']='application/javascript'
 routes['/reply-stream.js']='application/javascript'
 routes['/attachment-policy.js']='application/javascript'
 if(Object.hasOwn(routes,req.url))return send(200,fs.readFileSync(req.url.slice(1)),routes[req.url])
 if(req.url==='/Codex.apk'){
 res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Disposition':'attachment; filename="'+req.url.slice(1)+'"','Cache-Control':'no-store'})
 return fs.createReadStream('install'+req.url).on('error',()=>res.destroy()).pipe(res)
 }
 }
 if(req.method==='GET'&&req.url==='/')return send(200,fs.readFileSync('mobile.html'),'text/html')
 if(req.method==='POST'&&req.url==='/pair'&&req.headers.origin===origin){
 if(!pairing||Date.now()>=pairing.expires||pairing.tries--<=0||pairing.code!==req.headers['x-pair-code'])return send(403,JSON.stringify({error:'配对码无效或已过期，请重新生成'}))
 pairing=null
 return send(200,JSON.stringify({token:key}))
 }
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers.authorization!==key)return send(403,JSON.stringify({error:'请通过 Termux 重新打开页面'}))
 try{
 if(req.headers['x-mobile']==='1'&&!fs.existsSync('.paired'))fs.writeFileSync('.paired','')
 let data='';req.setEncoding('utf8')
 for await(const chunk of req){data+=chunk;if(data.length>policy.maxBodyChars)throw Error(policy.requestError)}
 const body=JSON.parse(data)
 if(body.op==='replyStream'&&!restart.status().switching)return require('./reply-stream.cjs')(res,body,engines,require('./codex-stream.cjs'))
 if(body.op==='bridgeStatus')return send(200,JSON.stringify({...restart.status(),...await engines('status'),persistent:true}))
 if(body.op==='bridgeRestart')return send(200,JSON.stringify(await restart.replace(body,res)))
 const leave=restart.enter()
 try{send(200,JSON.stringify(await api(body)||{}))}finally{leave()}
 }catch(e){send(400,JSON.stringify({error:e.message}))}
})
const restart=require('./bridge-restart.cjs')(server,__filename,rpc.prepareHandoff)
restart.listen(8787,'127.0.0.1',()=>{
 const link=origin+'/#'+key
 if(process.argv[2]!=='--take-listener')fs.writeFileSync('.url',link+'\n',{mode:0o600})
 console.log(origin)
 if(process.argv.includes('--open'))require('child_process').spawn('termux-open-url',[link]).on('error',()=>{})
})
