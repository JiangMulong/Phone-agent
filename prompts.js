// Preserve the same input controls across history polls. Replies never use the chat queue.
const requestArea=$('requests')
function requestCard(v,threadId){
 const title={question:'需要你回答',files:'确认文件修改',permissions:'确认权限范围',command:'确认命令',mcp:'工具请求 · '+v.server}
 const box=el('details',null,'requestCard')
 box.open=true
 box.dataset.token=v.token
 box.append(el('summary',title[v.type]))
 if(v.asyncMessage)box.append(el('small','回答将作为消息发送，任务结束后会继续新一轮。'))
 if(v.reason)box.append(el('p',v.reason))
 if(v.details)box.append(el('pre',JSON.stringify(v.details,null,2)))
 if(v.type==='permissions')box.append(el('small','同意后，所列权限仅在本轮有效。'))
 if(!v.actions.includes('accept')&&v.type!=='question')box.append(el('small','此请求无法在这里批准，请到原客户端核对。'))
 const fields=el('fieldset'),error=el('small',null,'requestError')
 error.setAttribute('role','alert')
 const inputs=new Map()
 for(const [i,q] of (v.questions||[]).entries()){
 const group=el('div',null,'questionGroup')
 const label=el('label')
 const question=el('p')
 rich(question,q.question||'')
 label.append(el('strong',q.header||'问题 '+(i+1)),question)
 if(!q.required)label.append(el('small','选填'))
 const input=el(q.isSecret?'input':'textarea')
 if(q.isSecret)input.type='password'
 input.autocomplete='off'
 input.rows=2
 input.placeholder=q.options?.length?'选择上方选项或自行输入':'输入你的回答'
 input.maxLength=32000
 const options=el('div'),selected=new Set()
 if(q.multiSelect){
 label.append(el('small','可多选，再点一次取消'))
 input.placeholder='可补充其他回答'
 }
 for(const opt of q.options||[]){
 const choice=el('button',opt.label,'requestOption')
 if(opt.description)choice.append(el('small',opt.description))
 choice.setAttribute('aria-pressed','false')
 choice.onclick=()=>{
 if(q.multiSelect){
 if(selected.has(opt.label))selected.delete(opt.label)
 else selected.add(opt.label)
 choice.setAttribute('aria-pressed',String(selected.has(opt.label)))
 error.textContent=''
 return
 }
 input.value=opt.label
 for(const b of options.children)b.setAttribute('aria-pressed',String(b===choice))
 error.textContent=''
 }
 options.append(choice)
 }
 if(!q.multiSelect)input.oninput=()=>{for(const b of options.children)b.setAttribute('aria-pressed','false')}
 const inputId='question-'+v.token+'-'+i
 input.id=inputId;label.htmlFor=inputId
 group.append(label,options)
 if(v.type==='mcp'&&q.options)input.hidden=true
 group.append(input)
 fields.append(group);inputs.set(q.id,()=>q.multiSelect?[...selected,input.value.trim()].filter(Boolean).join(', '):input.value)
 }
 const buttons=el('div',null,'requestActions')
 const labels={answer:'提交回答',accept:v.type==='permissions'?'允许本轮':v.type==='mcp'?'确认提交':'仅允许这次',decline:'拒绝',cancel:v.type==='command'||v.type==='files'?'取消本轮':'取消请求'}
 for(const action of v.actions){
 const button=el('button',labels[action],action==='answer'||action==='accept'?'primary':'')
 button.onclick=async()=>{
 if(fields.disabled)return
 if(id!==threadId){error.textContent='对话已切换，请重新打开';return}
 const answers=Object.fromEntries([...inputs].map(([k,answer])=>[k,answer()]))
 if(action==='answer'||action==='accept'){
 if(v.questions?.some(q=>q.required&&!answers[q.id].trim())){error.textContent='请回答所有必答问题';return}
 if(action==='accept'&&!confirm('确认提交以上选择？'))return
 }
 fields.disabled=true;error.textContent='正在提交…'
 try{
 await api('reply',{id:threadId,token:v.token,action,answers:action==='answer'||action==='accept'?answers:undefined})
 box.remove()
 if(threadId===id){warn(action==='answer'?'回答已发送':'已发送处理决定');rev='';poll()}
 }catch(e){
 error.textContent=e.message;fields.disabled=false
 if(id===threadId){rev='';poll()}
 }
 }
 buttons.append(button)
 }
 buttons.prepend(error);fields.append(buttons)
 box.append(fields)
 return box
}
function renderRequests(data){
 const list=data?.prompts||[]
 for(const box of [...requestArea.children])if(!list.some(x=>x.token===box.dataset.token))box.remove()
 for(const v of list)if(![...requestArea.children].some(box=>box.dataset.token===v.token))requestArea.append(requestCard(v,data.threadId))
}
