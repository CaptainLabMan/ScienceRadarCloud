import {one,run,secret,hookSecret,send,tg} from '../core.mjs'
const root='https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// One in-memory client per source page. Never serialize it in a job or feed.
export async function ncbiClient(env,bot,provided) {
  let key=provided
  if(!key&&bot) {
    const row=await one(env,"SELECT json_extract(profile,'$.ncbiKey') AS cipher FROM bots WHERE id=?",bot)
    if(row?.cipher) key=await secret(env,'ncbi:'+bot,row.cipher,true)
  }
  const bucket=key?await hookSecret(env,'ncbi:'+key):'anonymous'
  const spacing=key?120:400
  async function reserve() {
    if(!env?.DB) return
    const now=Date.now()
    const slot=await one(env,`INSERT INTO ncbi_gate(bucket,next_ms) VALUES(?,?)
      ON CONFLICT(bucket) DO UPDATE SET next_ms=max(next_ms,?)+?
      WHERE next_ms<=? AND blocked_ms<=? RETURNING next_ms`,bucket,now+spacing,now,spacing,now+3500,now)
    if(!slot) {
      const row=await one(env,'SELECT blocked_ms FROM ncbi_gate WHERE bucket=?',bucket)
      if(row?.blocked_ms>Date.now()) throw Object.assign(Error('NCBI cooldown'),{status:429,retry:Math.ceil((row.blocked_ms-Date.now())/1000)})
      throw Object.assign(Error('NCBI busy'),{gate:true,retry:4})
    }
    const wait=slot.next_ms-spacing-Date.now()
    if(wait>0) {
      await sleep(wait)
      const row=await one(env,'SELECT blocked_ms FROM ncbi_gate WHERE bucket=?',bucket)
      if(row?.blocked_ms>Date.now()) throw Object.assign(Error('NCBI cooldown'),{status:429,retry:Math.ceil((row.blocked_ms-Date.now())/1000)})
    }
  }
  return async(method,params,probe=false)=>{
    if(!['esearch','efetch','elink'].includes(method)) throw Error('NCBI method')
    try {await reserve()} catch(e) {
      if(e.gate||e.status===429) throw e
      throw Error('NCBI database')
    }
    const query=new URLSearchParams(params)
    const opt={redirect:'manual',signal:AbortSignal.timeout(probe?9000:30000)}
    const url=root+method+'.fcgi'
    if(key) {
      query.set('api_key',key)
      opt.method='POST'
      opt.headers={'Content-Type':'application/x-www-form-urlencoded'}
      opt.body=query.toString()
    }
    let response
    try {response=await fetch(key?url:url+'?'+query,opt)}
    catch(e) {if(!probe) throw e; throw Error((opt.signal.aborted||['TimeoutError','AbortError'].includes(e.name))?'NCBI timeout':'NCBI network')}
    if(!response.ok) {
      const h=response.headers.get('retry-after')
      const retry=Number(h)||Math.ceil((Date.parse(h)-Date.now())/1000)||(response.status===429?60:0)
      if(response.status===429&&env?.DB) await run(env,'UPDATE ncbi_gate SET blocked_ms=max(blocked_ms,?) WHERE bucket=?',Date.now()+1000*Math.max(1,retry),bucket)
      throw Object.assign(Error('NCBI HTTP'),{status:response.status,retry})
    }
    if(method==='efetch') return response.text()
    let data
    try {data=await response.json()} catch(e) {if(!probe) throw e; throw Error((opt.signal.aborted||['TimeoutError','AbortError'].includes(e.name))?'NCBI timeout':'NCBI validation')}
    if(!data || typeof data!=='object') throw Error('NCBI validation')
    if(data.error && /api[ -]?key/i.test(data.error) && /invalid|not wellformed|not valid|revoked/i.test(data.error)) throw Error('NCBI invalid')
    if(data.error||data.esearchresult?.ERROR) throw Error('NCBI query')
    return data
  }
}

// Never forward upstream response text, which can include the submitted key.
function checkFailure(e) {
  if(e.gate) return 'Очередь PubMed занята. Повторите через несколько секунд.'
  if(e.status===429) return 'Превышен лимит NCBI (HTTP 429). Повторите через '+Math.max(1,e.retry||60)+' с.'
  if(e.message==='NCBI invalid'||[400,401].includes(e.status)) return 'NCBI отклонил запрос'+(e.status?' (HTTP '+e.status+')':'')+'. Проверьте ключ.'
  if(e.status) return 'PubMed вернул HTTP '+e.status+'. Повторите позже.'
  switch(e.message) {
    case 'NCBI database': return 'Ошибка доступа к таблице лимитов Cloudflare D1. Проверьте обновление базы через deploy.py.'
    case 'NCBI timeout': return 'Истекло время ожидания ответа PubMed. Повторите позже.'
    case 'NCBI network': return 'Worker не смог подключиться к PubMed. Повторите позже.'
    case 'NCBI query': return 'PubMed сообщил об ошибке запроса проверки.'
    case 'NCBI validation': return 'PubMed вернул неожиданный ответ. Повторите позже.'
    default: return 'Внутренняя ошибка проверки ключа в Worker.'
  }
}

async function checkKey(request) {
  for(let attempt=0;attempt<2;attempt++) {
    try {
      const data=await request('esearch',{db:'pubmed',term:'1[uid]',retmode:'json',retmax:1},true)
      if(!Array.isArray(data.esearchresult?.idlist)) throw Error('NCBI validation')
      return
    } catch(e) {
      if(attempt||e.retry>1||!(e.status>=500||['NCBI network','NCBI timeout','NCBI validation'].includes(e.message))) throw e
      await sleep(1000)
    }
  }
}

export async function ncbiSettings({env,id,p,value,respond,token,owner,m}) {
  const menu=(note='')=>{
    p.step='ncbiMenu'
    return respond(note+'PubMed · ключ NCBI '+(p.ncbiKey?'подключён':'не подключён')+'. Поиск работает и без ключа. Ключ используется для личной ленты и её каналов независимо от ИИ.\n\nПолучить ключ в My NCBI → Account Settings → API Key Management → Create API Key.\nhttps://www.ncbi.nlm.nih.gov/account/settings/',[p.ncbiKey?['Заменить ключ NCBI','Удалить ключ NCBI']:['Добавить ключ NCBI'],['Настройки']])
  }
  if(p.step==='ncbiInput') {
    try {await tg(token,'deleteMessage',{chat_id:owner,message_id:m.message_id})}
    catch {await send(token,owner,'Удалите сообщение с ключом вручную.')}
    if(!/^[a-zA-Z0-9_-]{16,128}$/.test(value)||value.startsWith('sk-')) return menu('Неверный формат ключа NCBI. Настройки не изменены.\n')
    try {
      const request=await ncbiClient(env,id,value)
      await checkKey(request)
    } catch(e) {
      const note=checkFailure(e)
      return menu(note+' Настройки не изменены.\n')
    }
    p.ncbiKey=await secret(env,'ncbi:'+id,value)
    return menu('Ключ NCBI проверен и сохранён.\n')
  }
  if(p.step==='ncbiDelete'&&value==='Да, удалить ключ NCBI') {
    delete p.ncbiKey
    return menu('Ключ удалён. Поиск продолжится без него.\n')
  }
  if(p.step==='ncbiMenu') {
    if(value==='Удалить ключ NCBI') {
      p.step='ncbiDelete'
      return respond('Удалить ключ NCBI для этого бота и всех его каналов?',[['Да, удалить ключ NCBI'],['Настройки']])
    }
    if(['Добавить ключ NCBI','Заменить ключ NCBI'].includes(value)) {
      p.step='ncbiInput'
      return respond('Отправьте только ключ NCBI. Бот проверит его в PubMed и попробует удалить сообщение. Ключ проходит через Telegram и сервер и хранится зашифрованным. Оператор сервиса может расшифровать его. Для отмены — /cancel.')
    }
  }
  return menu()
}
