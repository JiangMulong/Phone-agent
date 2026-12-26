// Shared by the classic browser scripts and the Node adapters.
const attachmentPolicy=Object.freeze({
 // Bump only when a client/server attachment contract changes.
 revision:2,
 maxCount:5,
 maxDocumentBytes:10_000_000,
 maxImageEdge:1920,
 // Encoded attachments in the composer, not the full JSON body limit.
 maxRequestChars:19_000_000,
 maxDocumentText:96_000,
 continuationBytes:6_000_000,
 maxBodyChars:20_000_000,
 get countError(){return `图片和文件合计最多 ${this.maxCount} 个`},
 get sizeError(){return `普通文件合计最多 ${this.maxDocumentBytes/1e6} MB`},
 requestError:'附件合计过大，请分开发送',
 get textError(){return `带文件发送时，文字最多 ${this.maxDocumentText} 字`}
})
if(typeof module==='object'&&module.exports)module.exports=attachmentPolicy
