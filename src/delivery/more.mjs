import {audit} from '../telegram/access.mjs'
import {bm25,enabled,disabledReason} from '../search/free.mjs'
import {expand,expandArxiv,rerank} from '../ai/intelligence.mjs'
import {searchConfig,one,all,run,sql,tg,send,tokenFor,hookSecret,ownerCheck} from '../core.mjs'
import {page,rankBatch,sources,retryDelay} from '../search/sources.mjs'

const ttl=86400000
const names=['PubMed','Europe PMC','Препринты','arXiv']
const stages=[0,1,2,4]
const keys=items=>[...new Set(items.flatMap(v=>v.aliases))]

export async function collect(env,now) {
  await env.DB.batch([
    sql(env,'DELETE FROM team_invites WHERE expires<=?',now),
    sql(env,'DELETE FROM team_sessions WHERE updated<=?',now-ttl),
    sql(env,'DELETE FROM team_log WHERE at<=?',now-90*ttl),
    sql(env,'DELETE FROM continuations WHERE expires<=?',now),
    sql(env,"DELETE FROM search_keys WHERE expires<=? AND NOT EXISTS (SELECT 1 FROM continuations c WHERE c.feed=search_keys.feed AND c.kind='manual') AND NOT EXISTS (SELECT 1 FROM feeds f WHERE f.id=search_keys.feed AND f.job IS NOT NULL)",now),
    sql(env,'DELETE FROM ncbi_gate WHERE next_ms<=? AND blocked_ms<=?',now,now),
    sql(env,'DELETE FROM ai_usage WHERE day<?',new Date(now-7*ttl).toISOString().slice(0,10)),
    sql(env,'DELETE FROM ai_cooldowns WHERE expires<=?',now),
    sql(env,"UPDATE papers SET title='',url='',source='',abstract='' WHERE id IN (SELECT id FROM papers WHERE state='sent' AND (abstract<>'' OR title<>'') LIMIT 200)")
  ])
}

export async function progress(env,row,job,text) {
  if(!job.message || text===job.previous) return
  job.previous=text
  try {
    const {owner}=await one(env,'SELECT owner FROM bots WHERE id=?',row.bot)
    await tg(await tokenFor(env,row.bot),'editMessageText',{chat_id:owner,message_id:job.message,text})
    return true
  } catch {}
}

function reason(e) {
  if(e?.gate) return 'ожидание доступа превысило лимит'
  if(e?.status===429) return 'лимит запросов (HTTP 429)'
  if(e?.status===503) return 'HTTP 503 · сервис временно недоступен'
  if(e?.status>=300&&e.status<400) return 'HTTP '+e.status+' · перенаправление заблокировано'
  if(e?.status) return 'HTTP '+e.status
  if(e?.message==='NCBI database'||e?.message?.startsWith('D1_ERROR')) return 'ошибка базы D1'
  if(e?.message==='NCBI query') return 'PubMed отклонил поисковый запрос'
  if(e?.message==='NCBI validation') return 'неожиданный формат ответа PubMed'
  if(e?.message?.includes('Invalid redirect')) return 'параметр перенаправления не поддерживается Worker'
  if(e?.name==='TypeError') return 'ошибка запроса или обработки данных (TypeError)'
  if(['TimeoutError','AbortError'].includes(e?.name)) return 'истекло время ожидания'
  if(e?.name==='SyntaxError'||e?.message==='Empty PubMed') return 'не удалось разобрать ответ'
  return 'не удалось получить данные'
}

export function breakdown(state,f={}) {
  const lines=[]
  for(const [i,name] of sources.entries()) {
    const k=i===4?3:i===3?2:i
    const skip=state.archive?.seed?(i?'поиск по PMID':''):disabledReason(f,i,true)
    if(skip||state.active?.[k]===false) {
      lines.push('⏸ '+name+' — '+(skip||'не запрашивался'))
      continue
    }
    const ppr=k===2
    const issue=state.issues?.[k]
    const n=ppr?state.servers?.[i-2]||0:state.totals?.[k]||0
    const label=name+(ppr?' (Europe PMC)':'')
    lines.push((issue?'⚠️ ':'✅ ')+label+' — '+(issue?issue.reason+(n?' (получено '+n+')':''):n))
  }
  if(state.servers?.[2]) lines.push('Другие препринты или сервер не указан · '+state.servers[2])
  return lines.join('\n')
}

export function counts(state,portion) {
  return ['Записей из баз до объединения · '+(state.totals||[]).reduce((a,b)=>a+b,0),
    'Уникальных статей в подборке · '+(state.count+state.buffer.length),
    'Показано ранее · '+(state.count-portion),
    'В этом выпуске · '+portion,
    'Осталось загруженных · '+state.buffer.length]
}

// A bounded lookahead keeps at least one extra unique result when available.
// A new round runs only when the buffer is too small to fill another page.
export async function search(env,row,c,job) {
  const state=job.window??={session:crypto.randomUUID(),mode:job.mode||0,buffer:[],cursor:names.map(()=>0),round:0,count:0,archive:job.archive}
  const related=job.archive.seed
  state.active??=names.map((_,i)=>related?i===0:enabled(c.filters,stages[i],true))
  state.issues??={}
  const retry=state.retry
  const batch={picks:state.buffer,pages:state.round,defer:true}
  if(retry || (batch.picks.length<=c.limit && state.cursor.some(v=>v!==null))) {
    const results=await Promise.allSettled(state.cursor.map((cursor,stage)=>cursor===null||(retry&&!retry.includes(stage))?null:
      page({...job.archive,archive:true,start:job.start,end:job.end,cursor,stage:stages[stage],filters:c.filters},c.tags,env,row.bot)))
    const incoming=[],again=[]
    let delay=0
    delete state.retry
    state.totals??=names.map(()=>0)
    for(const [i,result] of results.entries()) {
      if(result.status==='rejected') {
        state.fail??=names.map(()=>0)
        const e=result.reason
        state.blocked??=names.map(()=>0)
        if(e?.gate) state.blocked[i]++
        else state.fail[i]++
        const wait=retryDelay(e,state.fail[i],state.blocked[i])
        if(wait) {
          again.push(i)
          delay=Math.max(delay,Math.ceil(wait))
        } else {
          state.issues[i]={cursor:state.cursor[i],reason:reason(e)}
          state.cursor[i]=null
        }
        continue
      }
      if(!result.value) continue
      if(state.fail) state.fail[i]=0
      if(state.blocked) state.blocked[i]=0
      const {rows,next}=result.value
      if(i===2) {
        state.servers??=[0,0,0]
        for(const v of rows) state.servers[v.meta.bases.includes(2)?0:v.meta.bases.includes(3)?1:2]++
      }
      state.totals[i]+=rows.length
      state.cursor[i]=next&&next!==state.cursor[i]?next:null
      incoming.push(rows)
    }
    const aliases=keys(incoming.flat())
    const seen=new Set(aliases.length?(await all(env,
      'SELECT alias FROM search_keys WHERE feed=? AND session=? AND alias IN (SELECT value FROM json_each(?))',
      row.id,state.session,JSON.stringify(aliases))).map(x=>x.alias):[])
    for(const rows of incoming) rankBatch(batch,rows,related?[]:c.tags)
    if(!related||c.filters?.minimum) bm25(batch.picks,c.tags)
    if(c.filters?.minimum) batch.picks=batch.picks.filter(x=>x.lexical>=c.filters.minimum)
    // Keep aliases discovered through cross-database matches, even after delivery.
    const duplicates=batch.picks.filter(x=>x.aliases.some(a=>seen.has(a)))
    state.buffer=batch.picks.filter(x=>!x.aliases.some(a=>seen.has(a)))
    if(duplicates.length) await remember(env,row,state,duplicates)
    if(again.length) {
      state.retry=again
      job.delay=delay
      await progress(env,row,job,'Поиск продолжается · '+again.map(i=>names[i]+(state.fail[i]?' ('+(state.fail[i]+1)+'/3)':' · ожидание доступа')).join(', ')+'\nПовтор через '+delay+' с.')
      return false
    }
    state.round++
    if(state.buffer.length<=c.limit && state.cursor.some(v=>v!==null)) return false
  }
  if(state.mode && !job.rankReady) {
    job.rankReady=true
    await progress(env,row,job,state.mode===2&&!state.expanded?'Глубокий поиск · уточняю запрос…':'Оцениваю релевантность · '+state.buffer.length+' статей')
    return false
  }
  if(state.mode===2 && !state.expanded) {
    state.expanded=true
    await expand(env,row,c,job)
    if(c.filters?.minimum) state.buffer=state.buffer.filter(x=>x.lexical>=c.filters.minimum)
    await progress(env,row,job,(state.webEnabled===false?'Глубокий поиск · поиск по научным базам':'Глубокий поиск · подтверждено веб-источников: '+(state.verified||0))+'\nОцениваю релевантность · '+state.buffer.length+' статей')
    return false
  }
  if(state.arxivTasks?.length) {
    await expandArxiv(env,c,job)
    return false
  }
  if(state.mode && !await rerank(env,row,c,job,state.buffer,state.mode===2)) return false
  job.picks=state.buffer.splice(0,c.limit)
  job.picks.forEach((v,i)=>{v.id=i+1})
  job.stage=sources.length
  const stats=breakdown(state,c.filters)
  await progress(env,row,job,'Подборка статей · '+(job.archive?.seed?'PMID '+job.archive.seed:job.start+' — '+job.end)+'\nПросмотрено до объединения повторов\n'+stats+'\nОтобрано для выдачи · '+job.picks.length+
    (state.buffer.length?'\nЕщё в запасе · '+state.buffer.length:'')+(c.summary?'\nГотовлю обзоры…':'\nГотовлю публикации…'))
  return true
}

async function remember(env,row,state,items) {
  return run(env,'INSERT OR IGNORE INTO search_keys(feed,session,alias,expires) SELECT ?,?,value,? FROM json_each(?)',
    row.id,state.session,Date.now()+ttl,JSON.stringify(keys(items)))
}

export function deepReport(state) {
  const web=state.webEnabled===false?'Веб-поиск · не подключён для этого провайдера':
    state.webEnabled===true?(state.webService?'Веб-поиск · '+state.webService+'\n':'')+'Веб-источники, подтверждённые в базе · '+(state.verified||0):'Веб-поиск · нет данных о запуске'
  const pmc=state.read?'Статей с анализом фрагментов PMC · '+state.read:
    state.pmcFailed?'PMC · ошибка оценки фрагментов':
    state.checked?'PMC · подходящих фрагментов не получено':
    state.rankFailed?'PMC · анализ пропущен из-за сбоя оценки ИИ':'PMC · анализ не запускался'
  return web+'\n'+pmc
}

export async function finish(env,row,c,job) {
  const state=job.window
  const kind=state?'manual':'regular'
  if(job.archive&&!state) return
  const more=state?state.buffer.length>0:!!await one(env,"SELECT 1 FROM papers WHERE feed=? AND state='new' LIMIT 1",row.id)
  const failed=Object.keys(state?.issues||{}).length>0
  if(state) {
    state.count+=job.picks.length
    if(more||failed) {
      await remember(env,row,state,job.picks)
    } else await run(env,'DELETE FROM search_keys WHERE feed=? AND session=?',row.id,state.session)
  }
  const nonce=crypto.randomUUID()
  const expires=Date.now()+ttl
  const payload=JSON.stringify(state||{scores:job.scores})
  const queries=[]
  // Tie the continuation to the same committed feed transition.
  const guard=' AND EXISTS(SELECT 1 FROM feeds WHERE id=? AND version=?)'
  queries.push(sql(env,'DELETE FROM continuations WHERE feed=? AND kind=?'+guard,row.id,kind,row.id,row.version))
  if(more||failed) queries.push(sql(env,'INSERT INTO continuations(feed,kind,nonce,expires,payload) SELECT ?,?,?,?,? WHERE 1'+guard,
    row.id,kind,nonce,expires,payload,row.id,row.version))
  queries.push(sql(env,'UPDATE feeds SET due=?,last_ok=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',job.nextDue,job.last,row.id,row.version))
  const changed=(await env.DB.batch(queries)).at(-1)
  if(!changed.meta.changes) return
  const extra=state?.mode===2?'\n'+deepReport(state):''
  const partial=failed||job.errors.length>0
  const report=state?[
    (partial?'⚠️ Подборка завершена частично':'✅ Сбор завершён')+' · '+c.title,
    job.archive.seed?'PMID '+job.archive.seed:job.start+' — '+job.end+' UTC',
    breakdown(state,c.filters)+extra,
    ...counts(state,job.picks.length),
    ...new Set(job.errors)
  ].join('\n'):''
  const edited=state && await progress(env,row,job,partial?'⚠️ Подборка завершена частично · '+c.title+' · подробности в итоговом сообщении':report)
  const actions=[]
  if(more) actions.push([{text:'Показать ещё',callback_data:'more:'+nonce}])
  if(failed) actions.push([{text:'🔄 Повторить поиск',callback_data:'retry:'+nonce}])
  const notice=state&&(partial||(!edited&&(job.message||!job.picks.length)))?report:''
  if(!actions.length&&!notice) return
  const {owner}=await one(env,'SELECT owner FROM bots WHERE id=?',row.bot)
  const token=await tokenFor(env,row.bot)
  if(!actions.length) return send(token,owner,notice)
  const text=(notice||(c.title+' · '+(state?'В подборке показано '+state.count:'В очереди есть ещё статьи')))+
    (failed?'\n«Повторить поиск» проверит недоступные источники и учтёт уже загруженные статьи.':'')+
    (more?'\nСледующая порция до '+c.limit+' статей.':'')+' Срок действия кнопок — 24 часа.'+((state?state.mode:c.mode)?' Оценка новых результатов расходует API.':'')
  try {
    const hook=await tg(token,'getWebhookInfo')
    if(hook.url && !hook.allowed_updates?.includes('callback_query')) {
      const url=new URL(hook.url)
      if(url.protocol!=='https:'||!url.hostname.endsWith('.workers.dev')||url.pathname!=='/bot/'+row.bot) throw Error('hook')
      await tg(token,'setWebhook',{url:hook.url,secret_token:await hookSecret(env,row.bot),allowed_updates:['message','callback_query'],max_connections:1})
    }
    await send(token,owner,text,{inline_keyboard:actions})
  } catch {await send(token,owner,text+(more?'\n/more '+nonce:'')+(failed?'\n/retry '+nonce:''))}
}

export async function continueFeed(env,id,u,dispatch) {
  const query=u.callback_query
  const msg=query?.message||u.message
  const user=query?.from||msg?.from
  if(msg?.chat?.type!=='private'||msg.chat.id!==user?.id) return
  const match=(query?.data||msg.text||'').match(/^(more:|retry:|publish:|republish:|\/retry |\/more )([a-f0-9-]{36})$/)
  if(!match) return
  const token=await tokenFor(env,id)
  const answer=async text=>{
    if(query) return tg(token,'answerCallbackQuery',{callback_query_id:query.id,text}).catch(()=>{})
    if(text) return send(token,user.id,text)
  }
  const row=await one(env,'SELECT f.*,s.kind,s.payload FROM continuations s JOIN feeds f ON f.id=s.feed JOIN bots b ON b.id=f.bot WHERE s.nonce=? AND s.expires>? AND f.bot=? AND b.owner=?',
    match[2],Date.now(),id,user.id)
  if(!row) return answer('Кнопка уже использована или устарела.')
  if(row.job||row.lease>Date.now()) return answer('Сбор ещё идёт. Повторите позже.')
  const c=searchConfig(row.config)
  const state=JSON.parse(row.payload)
  const retry=['retry:','republish:','/retry '].includes(match[1])
  if(retry) {
    const indices=Object.keys(state.issues||{}).map(Number)
    if(!indices.length) return answer('Повтор недоступен.')
    for(const i of indices) {
      state.cursor[i]=state.issues[i].cursor
      state.fail[i]=0
      if(state.blocked) state.blocked[i]=0
    }
    state.retry=indices
    state.issues={}
  } else if(state.archive&&!state.buffer.length) return answer('Нет следующей порции.')
  if(c.channel) {
    if(!await ownerCheck(token,id,user.id,c.channel)) return answer('Проверьте права в канале.')
    if(!['publish:','republish:'].includes(match[1])) {
      await answer()
      return send(token,user.id,'Опубликовать ещё до '+c.limit+' статей в «'+c.title+'»?',
        {inline_keyboard:[[{text:'Да, опубликовать',callback_data:(retry?'republish:':'publish:')+match[2]}]]})
    }
  }
  const job={manual:true,mode:state.mode||0,restore:row.due,deadline:Date.now()+ttl,more:true,archive:state.archive,window:state.archive?state:undefined}
  if(!state.archive) Object.assign(job,{scores:state.scores,stage:sources.length,end:new Date().toISOString().slice(0,10),left:c.limit,errors:[]})
  const queued=await one(env,'UPDATE feeds SET due=?,job=?,version=version+1 WHERE id=? AND version=? AND job IS NULL AND EXISTS(SELECT 1 FROM continuations WHERE nonce=? AND feed=? AND expires>?) RETURNING id,version',
    Date.now(),JSON.stringify(job),row.id,row.version,match[2],row.id,Date.now())
  if(!queued) return answer('Эта порция уже запрошена.')
  await run(env,'DELETE FROM continuations WHERE nonce=?',match[2])
  if(c.channel) await audit(env,row.id,user.id,retry?'Повтор поиска':'Показать ещё').run()
  await answer(retry?'Повторяю поиск':'Готовлю следующую порцию')
  if(state.archive) {
    try {
      const status=await send(token,user.id,retry?'Повторяю поиск…':'Готовлю следующую порцию…')
      if(status?.message_id) await run(env,'UPDATE feeds SET job=? WHERE id=? AND version=? AND lease=0',JSON.stringify({...job,message:status.message_id}),row.id,queued.version)
    } catch {}
  }
  if(query) await tg(token,'editMessageReplyMarkup',{chat_id:user.id,message_id:msg.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{})
  await dispatch(queued)
}
