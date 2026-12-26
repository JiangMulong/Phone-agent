const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm')
const policy=require('./attachment-policy.js')
const {prepare}=require('./chat-files.cjs')
const continuation=require('./voice-continuation.cjs'),branches=require('./branches.cjs')

const source=fs.readFileSync(require.resolve('./attachment-policy.js'),'utf8')
const page=vm.createContext({})
vm.runInContext(source,page)
assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(attachmentPolicy)',page)),policy)
const {maxCount,maxDocumentBytes,maxImageEdge,maxRequestChars,maxDocumentText,continuationBytes,
 countError,sizeError,requestError,textError}=policy
assert.deepEqual([maxCount,maxDocumentBytes,maxImageEdge,maxRequestChars,maxDocumentText,continuationBytes],
 [5,10_000_000,1920,19_000_000,96_000,6_000_000])
for(const error of [countError,sizeError,requestError,textError])assert(error.trim())

const document={name:'test.txt',base64:'YQ=='},image='data:image/png;base64,AA=='
const request={id:'00000000-0000-4000-8000-000000000000',documents:[document],text:''}
const images=Array(maxCount-1).fill(image),text='字'.repeat(maxDocumentText)
// Prepare validates in memory; do not call the returned storage function.
assert.equal(typeof prepare({...request,images,text}),'function')
assert.throws(()=>prepare({...request,images:[...images,image]}),{message:countError})
assert.throws(()=>prepare({...request,text:text+'字'}),{message:textError})
const large={name:'large.bin',base64:Buffer.alloc(maxDocumentBytes-1).toString('base64')}
assert.equal(typeof prepare({...request,documents:[large,document]}),'function')
assert.throws(()=>prepare({...request,documents:[large,document,document]}),{message:sizeError})
assert.throws(()=>prepare({...request,documents:[{...large,base64:large.base64+'AAAAAAAA'}]}),{message:sizeError})
assert.throws(()=>prepare({...request,documents:[{...document,base64:'a'}]}),/文件数据无效/)

const records=bytes=>[{type:'userMessage',content:[{type:'image',bytes}]}]
assert.equal(continuation.threshold,continuationBytes)
assert.throws(()=>continuation.prepare(records(continuationBytes-1),'test'),/未达到自动续聊条件/)
assert.equal(continuation.prepare(records(continuationBytes),'test').name,'test（续聊）')
const select=(...bytes)=>branches.selection({items:[['user',bytes.map((n,i)=>({src:'image-'+i,bytes:n}))]]})
assert.equal(select(...Array(maxCount+1).fill(1)).images.length,maxCount)
assert.deepEqual(select(1,continuationBytes,continuationBytes+1),{images:['image-1'],audios:[],omitted:2})
console.log('附件策略：浏览器/CommonJS 一致，文件上限与错误、分支预算、续聊阈值边界通过')
