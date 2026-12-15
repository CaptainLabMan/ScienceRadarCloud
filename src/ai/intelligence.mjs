import {webService,tavily} from './discovery.mjs'
import {arxivId,fetchArxiv} from '../search/arxiv.mjs'
import {ai,all,one,json,tags,secret} from '../core.mjs'
import {accepts,bm25,enabled} from '../search/free.mjs'
import {retryDelay,paper,europeRecord,searchExpression,rankBatch,store} from '../search/sources.mjs'

const previousModes=['Стандартный','Интеллектуальный','Глубокий поиск']
export const modes=['Стандартный (без ИИ)','Интеллектуальный (ИИ для отбора)','Глубокий (ИИ для поиска и отбора)']
// Telegram can keep an old reply keyboard after a deployment.
export const modeIndex=value=>modes.includes(value)?modes.indexOf(value):previousModes.indexOf(value)
const root='https://www.ebi.ac.uk/europepmc/webservices/rest/'
const context=c=>({interests:c.topics||'',tags:c.tags})
function parse(s,field) {
  if(typeof s!=='string') throw Error('Provider response')
  const raw=s.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')
  const data=JSON.parse(raw)
  if(Array.isArray(data)) return data
  if(Array.isArray(data?.[field])) return data[field]
  throw Error(field)
}

// Never forward raw exceptions or provider bodies into the report.
export function diagnostic(e,trace) {
  const name=trace.service||'ИИ'
  let why='ошибка обработки'
  if(e?.status===429) why='лимит запросов или квоты (HTTP 429)'
  else if([401,403].includes(e?.status)) why='проверьте ключ и права (HTTP '+e.status+')'
  else if(Number.isInteger(e?.status)) why='HTTP '+e.status
  else if(['TimeoutError','AbortError'].includes(e?.name)) why='истекло время ожидания'
  else if(e?.name==='SyntaxError') why='ответ не удалось разобрать как JSON'
  else if(e?.message==='scores') why='неверное число или формат оценок'
  else if(e?.message==='tagLanguage') why='вместо английских тегов модель вернула описание или текст на русском'
  else if(e?.message==='tagLength') why='модель превысила лимит тегов (40 условий, до 200 символов каждое, до 1100 суммарно)'
  else if(['queries','tags'].includes(e?.message)) why='не получены подходящие поисковые фразы'
  else if(e?.message==='Provider empty') why='модель вернула пустой текст'
  else if(e?.message==='Provider rejected') why='сервис сообщил об ошибке генерации'
  else if(e?.message==='Provider response') why='неизвестный формат ответа модели'
  else if(e?.message==='key') why='ключ не подключён'
  else if(e?.name==='TypeError') why='сбой запроса или обработки ответа'
  return name+' · '+why
}
const profile=async(env,row)=>JSON.parse((await one(env,'SELECT profile FROM bots WHERE id=?',row.bot)).profile)
const warn=(job,text)=>{if(!job.errors.includes(text)) job.errors.push(text)}

export function identifiers(urls) {
  const out=new Set()
  for(const raw of urls) {
    try {
      const url=new URL(raw)
      const path=decodeURIComponent(url.pathname)
      const host=url.hostname.replace(/^www\./,'')
      if(url.protocol!=='https:') continue
      const pmid=host==='pubmed.ncbi.nlm.nih.gov'?path.match(/^\/(\d+)\/?$/):
        host==='europepmc.org'?path.match(/^\/article\/MED\/(\d+)\/?$/i):null
      const pmc=['pmc.ncbi.nlm.nih.gov','europepmc.org'].includes(host)&&path.match(/\/(PMC\d+)\/?$/i)
      const doi=host==='doi.org'?path.slice(1):['biorxiv.org','medrxiv.org'].includes(host)?
        path.match(/^\/content\/(10\.\d{4,9}\/[\w.-]+?)(?:v\d+)?(?:\.full|\.abstract|\.pdf)*\/?$/i)?.[1]:null
      if(pmid) out.add('(EXT_ID:'+pmid[1]+' AND SRC:MED)')
      else if(pmc) out.add('PMCID:'+pmc[1].toUpperCase())
      else if(doi&&/^10\.\d{4,9}\/[-._;()/:a-z0-9]{1,140}$/i.test(doi)) out.add('DOI:"'+doi+'"')
    } catch {}
  }
  return [...out].slice(0,12)
}

async function lookup(query,job,c) {
  const params=new URLSearchParams({query:'('+query+') AND FIRST_PDATE:['+job.start+' TO '+job.end+']',
    format:'json',resultType:'core',pageSize:12})
  const data=await json(root+'search?'+params,undefined,{},45000)
  return data.resultList.result.filter(r=>['MED','PMC','PPR'].includes(r.source)&&r.title&&
    r.firstPublicationDate>=job.start&&r.firstPublicationDate<=job.end&&/^[\w.-]+$/.test(r.id))
    .map(europeRecord).filter(v=>accepts(v,c.filters))
}

// One web discovery and one refined database query per issue, never on continuation.
export async function expand(env,row,c,job) {
  const w=job.window
  const p=await profile(env,row)
  if(!p.key) {warn(job,'Нет ключа ИИ. Использован стандартный поиск');w.mode=0;return}
  const batch={pages:0,picks:w.buffer}
  const europe=!w.issues?.[1]&&!w.issues?.[2]&&(!c.filters?.sources||c.filters.sources.some(i=>i!==4))
  const arxiv=!w.issues?.[3]&&enabled(c.filters,4,true)?(europe?'include':'only'):null
  if(!arxiv&&!europe) return
  w.arxivTasks=[]
  w.webService=webService(p)
  w.webEnabled=!!w.webService
  const trace={service:w.webService}
  if(w.webEnabled) try {
    const urls=w.webService==='Tavily'
      ?await tavily(await secret(env,'web:'+row.bot,p.tavilyKey,true),c.tags.join(' OR ').replace(/\s+\+\s+/g,' ').replaceAll('|',' OR '),job.start,job.end,arxiv)
      :await ai(env,row.bot,p,JSON.stringify({...context(c),start:job.start,end:job.end,arxiv}),'web',trace)
    if(trace.service) w.webService=trace.service
    const matches=arxiv?[...new Set(urls.map(arxivId).filter(Boolean))].slice(0,12):[]
    if(matches.length) w.arxivTasks.push({ids:matches})
    const ids=arxiv==='only'?[]:identifiers(urls)
    if(ids.length) {
      trace.service='Europe PMC'
      const allowed=new Set(ids.map(x=>x.toLowerCase()))
      const records=(await lookup(ids.join(' OR '),job,c)).filter(r=>r.aliases.some(a=>{
        const [type,...parts]=a.split(':')
        const id=parts.join(':').toLowerCase()
        if(type==='pmid') return allowed.has('(ext_id:'+id+' and src:med)')
        if(type==='pmcid') return allowed.has('pmcid:'+id)
        return type==='doi'&&allowed.has('doi:"'+id+'"')
      }))
      rankBatch(batch,records,c.tags)
      w.verified=records.length
    }
    if(!w.verified&&!matches.length) throw Error('sources')
  } catch(e) {warn(job,e.message==='sources'?'Веб-поиск не дал подтверждённых записей за период':'Веб-поиск · '+diagnostic(e,trace))}
  try {
    const payload={...context(c),titles:w.seedTitles||w.buffer.slice(0,10).map(x=>x.title.slice(0,250))}
    const expressions=parse(await ai(env,row.bot,p,JSON.stringify(payload),'refine',trace),'queries')
    if(!Array.isArray(expressions)) throw Error('queries')
    const extra=tags(expressions.filter(s=>typeof s==='string'&&s.length<150&&!/[:,;\n]/.test(s)).slice(0,3).join(', '))
    if(arxiv&&extra.length) w.arxivTasks.push({terms:extra})
    trace.service='Europe PMC'
    if(arxiv!=='only') rankBatch(batch,await lookup(searchExpression(extra,1),job,c),c.tags)
  } catch(e) {warn(job,'Дополнительный запрос · '+diagnostic(e,trace))}
}

// Keep model responses in the job so waiting for arXiv never repeats a paid call.
export async function expandArxiv(env,c,job) {
  const w=job.window
  const task=w.arxivTasks[0]
  try {
    const params={archive:true,start:job.start,end:job.end,filters:c.filters}
    const {rows}=await fetchArxiv(env,params,task.terms?searchExpression(task.terms,4):'',paper,task.ids)
    if(task.ids) {
      w.verified=(w.verified||0)+rows.length
      if(!w.verified) warn(job,'Веб-поиск не дал подтверждённых записей за период')
    }
    rankBatch({pages:0,picks:w.buffer},rows,c.tags)
    if(c.filters?.minimum) w.buffer=w.buffer.filter(x=>x.lexical>=c.filters.minimum)
  } catch(e) {
    if(e.gate) task.blocked=(task.blocked||0)+1
    else task.attempt=(task.attempt||0)+1
    job.delay=retryDelay(e,task.attempt,task.blocked)
    if(job.delay) return
    w.arxivTasks.length=0
    warn(job,'Дополнительный запрос arXiv не выполнен')
  }
  w.arxivTasks.shift()
}

// Extract bounded excerpts from open JATS bodies, never send an entire XML document.
async function passages(item,c) {
  const id=item.aliases.find(x=>/^pmcid:PMC\d+$/.test(x))?.slice(6)
  if(!id) return ''
  const response=await fetch(root+id+'/fullTextXML',{signal:AbortSignal.timeout(8000),redirect:'manual'})
  if(!response.ok||Number(response.headers.get('content-length'))>2500000) return ''
  const xml=await response.text()
  if(xml.length>2500000) return ''
  const body=xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]||''
  const terms=c.tags.flatMap(t=>t.toLowerCase().split(/\s*\|\s*|\s+\+\s+/)).slice(0,32)
  return [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(m=>m[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).filter(t=>t.length>=80)
    .map(t=>({t,score:terms.filter(term=>t.toLowerCase().includes(term)).length}))
    .sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.t.slice(0,650)).join('\n')
}

export async function score(env,row,c,p,items,extras=[],trace={}) {
  const papers=items.map((v,i)=>({title:v.title.slice(0,450),abstract:(v.abstract||'').slice(0,1800),passages:extras[i]||undefined}))
  const values=parse(await ai(env,row.bot,p,JSON.stringify({...context(c),papers}),'rank',trace),'scores')
  if(!Array.isArray(values)||values.length!==items.length||values.some(n=>!Number.isInteger(n)||n<0||n>100)) throw Error('scores')
  items.forEach((v,i)=>{v.relevance=values[i]})
}
const compare=(a,b)=>b.relevance-a.relevance||(b.score||0)-(a.score||0)

// One batch per queue task avoids concurrent calls against a shared quota.
export async function rerank(env,row,c,job,list,deep=false) {
  if(!list.length) return true
  const p=await profile(env,row)
  const trace={}
  const left=list.filter(v=>v.relevance==null)
  try {
    if(!p.key) throw Error('key')
    if(left.length) {
      await score(env,row,c,p,left.slice(0,12),[],trace)
      if(left.length>12) return false
    }
    list.sort(compare)
  } catch(e) {
    if(job.window) job.window.rankFailed=true
    warn(job,'Оценка ИИ · '+diagnostic(e,trace)+'. Сохранена базовая сортировка')
    return true
  }
  if(job.window) delete job.window.rankFailed
  if(deep && !job.window.checked) {
    job.window.checked=true
    const top=list.filter(v=>v.aliases.some(a=>a.startsWith('pmcid:'))).slice(0,4)
    const excerpts=await Promise.all(top.map(v=>passages(v,c).catch(()=>'')))
    const eligible=top.filter((_,i)=>excerpts[i])
    if(eligible.length) {
      try {
        await score(env,row,c,p,eligible,excerpts.filter(Boolean),trace)
        list.sort(compare)
        job.window.read=eligible.length
      } catch(e) {job.window.pmcFailed=true;warn(job,'Оценка фрагментов PMC · '+diagnostic(e,trace))}
    }
  }
  return true
}

// Keep subscription state separate from the manual search window and its history.
async function scheduledExpansion(env,row,c,job) {
  const w=job.deep??={buffer:[],issues:{}}
  const task={window:w,start:job.start,end:job.end,errors:job.errors}
  if(!w.expanded) {
    w.expanded=true
    if(job.errors.includes('arXiv')) w.issues[3]=true
    if(job.errors.includes('Europe PMC')) w.issues[1]=true
    w.seedTitles=(await all(env,"SELECT substr(title,1,250) AS title FROM papers WHERE feed=? AND state='new' ORDER BY created DESC,id LIMIT 10",row.id)).map(r=>r.title)
    try {await expand(env,row,c,task)}
    catch {warn(job,'Уточнение запроса недоступно')}
    delete w.seedTitles
    if(c.filters?.minimum) w.buffer=w.buffer.filter(v=>v.lexical>=c.filters.minimum)
    return false
  }
  if(w.arxivTasks?.length) {
    await expandArxiv(env,c,task)
    if(task.delay) job.delay=task.delay
    return false
  }
  if(w.buffer.length) {
    for(const entry of w.buffer.slice(0,6)) await store(env,row.id,entry)
    w.buffer.splice(0,6)
    return false
  }
  return true
}

export async function scheduledOrder(env,row,c,job) {
  const deep=c.mode===2&&!job.more
  if(deep&&!await scheduledExpansion(env,row,c,job)) return
  const list=await all(env,"SELECT p.id,p.title,p.abstract,f.meta,(SELECT alias FROM aliases WHERE paper=p.id AND alias LIKE 'pmcid:%' LIMIT 1) AS pmcid FROM papers p LEFT JOIN article_features f ON f.paper=p.id WHERE p.feed=? AND p.state='new' ORDER BY created,p.id LIMIT 60",row.id)
  for(const v of list) {v.meta=JSON.parse(v.meta||'{}');v.aliases=v.pmcid?[v.pmcid]:[]}
  bm25(list,c.tags)
  if(![1,2].includes(c.mode)||job.deep?.mode===0) {
    job.order=list.slice(0,c.limit).map(v=>v.id)
    return
  }
  job.scores??={}
  for(const v of list) v.relevance=job.scores[v.id]
  const done=await rerank(env,row,c,deep?{errors:job.errors,window:job.deep}:job,list,deep)
  for(const v of list) if(v.relevance!=null) job.scores[v.id]=v.relevance
  if(done) {
    job.order=list.slice(0,c.limit).map(v=>v.id)
    const remaining=new Set(list.slice(c.limit).map(v=>String(v.id)))
    job.scores=Object.fromEntries(Object.entries(job.scores).filter(([id])=>remaining.has(id)))
  }
}
