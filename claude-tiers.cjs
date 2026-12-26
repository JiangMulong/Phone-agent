const {official}=require('./claude-models.cjs')
const deepseek='https://api.deepseek.com/anthropic'
const presets={
 openai:{url:official,label:'全 OpenAI · 分级',main:'gpt-6.3-astra',opus:'gpt-6.3-astra',sonnet:'gpt-6.2-sol',haiku:'gpt-6-luna',agent:'gpt-6.2-sol'},
 anthropic:{url:deepseek,label:'全 DeepSeek · 分级',main:'deepseek-v4-pro',opus:'deepseek-v4-pro',sonnet:'deepseek-v4-flash',haiku:'deepseek-v4-flash',agent:'deepseek-v4-flash'}
}
function preset({backend,url,tiered,model}){
 const p=presets[backend]
 if(!p||p.url!==url)return null
 if(tiered&&backend==='openai'){
  if(!/^(?:gpt-|o[134](?:-|$))/.test(model))return null
  return {...p,main:model}
 }
 return p
}
function environment(config){
 const p=config.tiered?preset(config):null
 if(config.tiered&&!p)throw Error('分级预设与 API 地址不匹配')
 return {
  ANTHROPIC_MODEL:p?.main||config.model,
  ANTHROPIC_DEFAULT_HAIKU_MODEL:p?.haiku||config.model,
  ...(p?{ANTHROPIC_DEFAULT_SONNET_MODEL:p.sonnet,ANTHROPIC_DEFAULT_OPUS_MODEL:p.opus,CLAUDE_CODE_SUBAGENT_MODEL:p.agent}:{})
 }
}
function resolveModel(config,requested){
 if(!config.tiered)return config.model
 const p=preset(config)
 if(!p)throw Error('分级预设与 API 地址不匹配')
 const name=String(requested||'').toLowerCase().replace(/\[1m\]$/,'')
 for(const role of ['opus','sonnet','haiku']){
  if(name===p[role]||name===role||(/^claude-/.test(name)&&name.split('-').includes(role)))return p[role]
 }
 return name===p.agent?p.agent:p.main
}
module.exports={deepseek,preset,environment,resolveModel}
