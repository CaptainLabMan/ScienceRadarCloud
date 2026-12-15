export const cloud='Cloudflare Workers AI'
export const extraProviders=['Gemini','Groq',cloud]
export const webEnabled=name=>['OpenAI','Anthropic'].includes(name)
export const looksLikeKey=s=>/^(tvly-|sk-|gsk_|AIza|AQ\.|cfat_|cfut_|[a-f0-9]{32}\s+\S{20,})/i.test(s)
export const instructions={
  Gemini:'Создайте ключ Gemini в https://aistudio.google.com/apikey и отправьте его одним сообщением. В бесплатном API Google может использовать данные для улучшения моделей.',
  Groq:'Пришлите ключ Groq (gsk_…) из https://console.groq.com/keys',
  [cloud]:'В Cloudflare откройте Workers AI → Use REST API → Create a Workers AI API Token. Пришлите Account ID и токен через пробел одним сообщением. Пример формата — ACCOUNT_ID TOKEN. Нужен отдельный токен Workers AI, без прав на развёртывание. Не отправляйте Global API Key.'
}
const account=/^([a-f0-9]{32})\s+([A-Za-z0-9_.-]{32,256})$/i
export function validKey(provider,value) {
  if(provider===cloud) {
    const pair=value.match(account)
    return !!pair&&!/^(tvly-|sk-|gsk_|AIza|AQ\.)/.test(pair[2])
  }
  if(provider==='Groq') return /^gsk_[\w-]{20,200}$/.test(value)
  if(provider==='Gemini') return /^(AIza|AQ\.)[\w.-]{20,400}$/.test(value)
  return webEnabled(provider)&&/^sk-[\w-]{15,}$/.test(value)
}

const schema={type:'object',properties:{tags:{type:'array',items:{type:'string'}}},
  required:['tags'],additionalProperties:false}
export function tagFormat(provider) {
  if(provider==='Anthropic') return {output_config:{format:{type:'json_schema',schema}}}
  const json_schema=provider===cloud?schema:{name:'search_tags',schema,...(provider==='Gemini'?{}:{strict:true})}
  return {response_format:{type:'json_schema',json_schema}}
}

// Never log or forward response bodies. Retry only when the format itself is rejected.
export async function rejectsFormat(response) {
  if(![400,422].includes(response.status)) return false
  const body=await response.text().catch(()=>'')
  return /response[_ .-]?format|json[_ .-]?schema|structured outputs?|output_config|output_format|response_schema/i.test(body)
    && /not supported|does not support|unsupported|not available|not allowed|not permitted|unknown (?:field|parameter|name)|unrecognized|unexpected keyword|extra_forbidden|not implemented/i.test(body)
}

export async function generate(provider,credentials,messages,probe=false,meter=()=>{},task=false) {
  if(!validKey(provider,credentials)) throw Error('Invalid credentials')
  let url,body,key=credentials
  if(provider===cloud) {
    const [,id,token]=credentials.match(account)
    key=token
    url='https://api.cloudflare.com/client/v4/accounts/'+id+'/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast'
    body={messages,max_tokens:probe?24:800,temperature:0.2}
    if(task==='rank'||task==='refine') {
      const field=task==='rank'?'scores':'queries'
      const items=task==='rank'?{type:'integer',minimum:0,maximum:100}:{type:'string'}
      const n=task==='rank'?JSON.parse(messages.at(-1).content).papers.length:3
      body.response_format={type:'json_schema',json_schema:{type:'object',properties:{
        [field]:{type:'array',items,minItems:task==='rank'?n:1,maxItems:n}},required:[field]}}
      const system=messages[0].content.replace('Return ONLY a JSON array of integer scores','Return a JSON object with the field scores containing an array of integer scores').replace('Return JSON array of strings only.', 'Return a JSON object with the field queries containing an array of strings.')
      body.messages=[{role:'system',content:system},...messages.slice(1)]
    }
  } else if(provider==='Groq') {
    url='https://api.groq.com/openai/v1/chat/completions'
    body={messages,model:'openai/gpt-oss-20b',max_completion_tokens:probe?256:1600,reasoning_effort:'low',include_reasoning:false}
  } else if(provider==='Gemini') {
    url='https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    body={messages,model:'gemini-3.1-flash-lite',max_tokens:probe?256:1600}
  } else throw Error('Unsupported provider')
  if(task==='tags') Object.assign(body,tagFormat(provider))
  const r=await fetch(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(probe?14000:30000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(body)})
  if(!r.ok) {
    const formatRejected=task==='tags'&&await rejectsFormat(r)
    const h=r.headers.get('retry-after')
    throw Object.assign(Error('Provider HTTP'),{status:r.status,formatRejected,retry:Math.max(1,Number(h)||Math.ceil((Date.parse(h)-Date.now())/1000)||60)})
  }
  const data=await r.json()
  meter(data.usage??data.result?.usage)
  if(data.success===false||data.errors?.length) throw Error('Provider rejected')
  const root=provider===cloud?(data.result??data):data
  const result=provider===cloud?(root.response??root.choices?.[0]?.message?.content??root):data.choices?.[0]?.message?.content
  if(provider===cloud&&['rank','refine','figures','tags'].includes(task)) {
    const field=task==='rank'?'scores':task==='refine'?'queries':task==='tags'?'tags':'figures'
    if(Array.isArray(result)) return JSON.stringify(result)
    if(Array.isArray(result?.[field])) return JSON.stringify(result[field])
  }
  if(result==null||typeof result==='string'&&!result.trim()) throw Error('Provider empty')
  if(typeof result!=='string') throw Error('Provider response')
  return result.trim()
}
