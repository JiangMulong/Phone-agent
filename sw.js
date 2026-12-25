self.addEventListener('install',()=>self.skipWaiting())
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
 if(e.request.mode!=='navigate'||e.request.method!=='GET')return
 e.respondWith(fetch(e.request).catch(()=>new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv=refresh content=8><style>body{background:#151515;color:white;font:17px/1.7 system-ui;margin:18vh 9vw}a{color:#9ae0bf}code{overflow-wrap:anywhere}</style><h2>正在连接 Codex</h2><p>每 8 秒自动重试。如果后台已停止，请在 Termux 中运行</p><code>sh ~/chrome-chat/start.sh</code><p><a href="/">立即重试</a></p>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})))
})
