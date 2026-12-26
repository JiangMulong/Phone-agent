(()=>{
 const panel=$('agentPanel'),list=$('agentList'),task=$('agentTask'),notice=$('agentNotice')
 const names={pendingInit:'启动中',running:'运行中',completed:'已完成',interrupted:'已打断',errored:'失败',failed:'失败',shutdown:'已关闭',notFound:'未找到',unknown:'状态待确认'}
 const running=a=>['pendingInit','running'].includes(a.status)
 let owner='',selected='',signature='',busy=false
 const drafts=new Map()
 function key(){return engine+':'+id}
 function rows(){return data?.threadId===id?data.agents||[]:[]}
 function blocked(){
  if(!id||!rev||data?.threadId!==id||failed)return '请先连接对话'
  const row=data.threads.find(t=>t.id===id)
  if(!row?.online||!row.shared)return '请先连接共享会话'
  if(data.agentReadOnly)return '只读模式未开启子 Agent 工具'
  if(engineOptions[engine].apiSettings&&(!data.configured||data.endpointChanged))return '请先检查模型接口设置'
  if(data.queuePaused)return '请先处理已暂停的队列'
  if(data.prompts?.length)return '请先处理主对话中的提问或审批'
  return ''
 }
 function choose(a){
  selected=a?.id||''
  $('agentSubmit').textContent=a?'发送追加请求':'派发任务'
  $('agentReset').hidden=!a
  $('agentTarget').textContent=a?'追加给 '+a.name:'新建子任务'
  task.focus()
 }
 function draw(){
  const agents=rows(),count=agents.filter(running).length
  const button=$('agentOpen'),countLabel='活跃 '+count+' 个，共 '+agents.length+' 个'
  $('chatMore').setAttribute('data-active',String(count>0))
  $('agentTally').textContent=agents.length?count+'/'+agents.length:''
  button.setAttribute('data-active',String(count>0))
  button.title='子 Agent，'+countLabel
  button.setAttribute('aria-label',button.title)
  if(!panel.open)return
  if(owner!==key()){panel.close();return}
  $('agentCount').textContent=providerNames[engine]+' · '+countLabel
  const reason=blocked()
  $('agentHint').textContent=reason||'由主 Agent 执行请求，可能产生额外模型调用。状态以引擎回报为准。'
  $('agentSubmit').disabled=busy||!!reason
  const next=JSON.stringify([agents,reason,busy,$('agentActive').checked])
  if(next===signature)return
  signature=next
  const opened=new Set([...list.querySelectorAll('details[open]')].map(d=>d.dataset.agent))
  list.replaceChildren()
  for(const a of [...agents].reverse()){
   if($('agentActive').checked&&!running(a))continue
   const card=el('details'),summary=el('summary')
   card.dataset.agent=a.id;card.open=opened.has(a.id)
   const badge=el('span',names[a.status]||'状态待确认','badge')
   badge.dataset.state=running(a)?'running':a.status==='completed'?'done':['failed','errored'].includes(a.status)?'failed':'idle'
   summary.append(badge,document.createTextNode(' '+a.name))
   card.append(summary)
   if(a.model)card.append(el('small','模型 · '+a.model))
   for(const [label,value] of [['任务',a.task],['进度',a.progress],['结果',a.result]]){
    if(value)card.append(el('small',label),el('pre',value))
   }
   const extra=el('button','追加任务')
   extra.disabled=busy||!!reason
   extra.onclick=()=>choose(a)
   card.append(extra)
   if(running(a)){
    const stop=el('button','请求停止')
    stop.disabled=extra.disabled
    stop.onclick=()=>send(a,true)
    card.append(stop)
   }
   list.append(card)
  }
  if(!list.children.length)list.append(el('small',$('agentActive').checked?'暂无运行中的任务':'还没有子任务。可在下方派发第一项任务。'))
 }
 async function send(a,stop=false){
  if(pending||busy||owner!==key())return
  const reason=blocked()
  if(reason){notice.textContent=reason;return}
  if(!stop&&!task.value.trim()){notice.textContent='请填写任务内容';task.focus();return}
  if(!stop&&selected&&!a){notice.textContent='目标已变化，请重新选择';return}
  if(stop&&!confirm('请主 Agent 停止「'+a.name+'」？不会打断主对话。'))return
  const target=a?'子 Agent '+JSON.stringify({name:a.name,id:a.taskId||a.id}):''
  const text=stop?'请只停止'+target+'，并报告实际状态。不要停止其他任务。':
   (a?'请给'+target+'追加以下任务，若无法继续请说明原因，不要另开任务。':'请使用原生子 Agent 工具派发以下任务，并汇报结果。若无法派发请说明原因。')+'\n'+task.value.trim()
  const active=data.turn?.status==='inProgress'
  if(active&&(!data.turn.turn_id||stopping===data.turn.turn_id)){notice.textContent='请等待当前任务状态更新';return}
  busy=pending=true;task.disabled=true;notice.textContent='正在提交…';draw();updateBar()
  try{
   await api(active&&engineOptions[engine].steer?'steer':'send',{id,text,images:[],turnId:active?data.turn.turn_id:undefined},engine)
   if(!stop){task.value='';choose(null)}
   notice.textContent='已发给主 Agent，等待引擎回报'
   poll()
  }catch(e){notice.textContent=e.message}
  finally{busy=pending=false;task.disabled=false;draw();updateBar()}
 }
 $('agentOpen').onclick=()=>{
  if(pending)return
  if(!id||data?.threadId!==id){warn('请先打开对话');return}
  owner=key();signature='';notice.textContent=''
  task.value=drafts.get(owner)||'';choose(null)
  $('agentActive').checked=false
  panel.showModal();draw()
 }
 $('agentActive').onchange=draw
 $('agentReset').onclick=()=>choose(null)
 $('agentSubmit').onclick=()=>send(rows().find(a=>a.id===selected))
 $('agentClose').onclick=()=>panel.close()
 panel.onclose=()=>{if(task.value)drafts.set(owner,task.value);else drafts.delete(owner)}
 window.renderAgents=draw
})()
