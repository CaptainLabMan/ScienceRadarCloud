import {one,run} from '../core.mjs'
import {accepts} from './free.mjs'

const endpoint='https://export.arxiv.org/api/query'
const idPattern=/^(?:[0-9]{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v\d+)?$/i
export function arxivId(raw) {
  try {
    const u=new URL(raw)
    if(!['http:','https:'].includes(u.protocol)||!['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(u.hostname)) return
    const id=u.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)\/?$/)?.[1]?.replace(/\.pdf$/i,'')
    if(id&&idPattern.test(id)) return id.replace(/v\d+$/i,'')
  } catch {}
}

export function categories(text) {
  const values=[...new Set(text.trim().split(/[,;\s]+/).filter(Boolean))]
  if(!values.length||values.length>12||values.some(v=>!(/^[a-z][a-z-]{0,20}(?:\.[A-Z]{2})?$/.test(v)))) throw Error('category')
  return values
}

export function arxivUrl(job,expression,ids) {
  const f=job.filters||{}
  const params=new URLSearchParams({start:String(job.cursor||0),max_results:String(job.archive?30:6)})
  if(ids) {
    if(!ids.length||!ids.every(id=>idPattern.test(id))) throw Error('arXiv ID')
    params.set('id_list',ids.join(','))
  } else {
    const fields=['('+expression+')']
    if(f.arxiv?.length) fields.push('('+categories(f.arxiv.join(',')).map(x=>'cat:'+x).join(' OR ')+')')
    fields.push('submittedDate:['+job.start.replaceAll('-','')+'0000 TO '+job.end.replaceAll('-','')+'2359]')
    params.set('search_query',fields.join(' AND '))
    params.set('sortBy',job.archive?'relevance':'submittedDate')
    params.set('sortOrder','descending')
  }
  return endpoint+'?'+params
}

// A lease guards the complete response, including body reads. A crashed request
// expires after the network timeout plus margin. Contention is not an API error.
async function request(env,url) {
  const owner=crypto.randomUUID()
  const now=Date.now()
  const lease=await one(env,`INSERT INTO arxiv_gate VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,until_ms=excluded.until_ms
    WHERE arxiv_gate.until_ms<=? RETURNING id`,owner,now+35000,now)
  if(!lease) {
    const gate=await one(env,'SELECT owner,until_ms FROM arxiv_gate WHERE id=?',1)
    const wait=gate?.owner?4:Math.max(1,Math.ceil(((gate?.until_ms||now)-now)/1000))
    throw Object.assign(Error('arXiv busy'),{gate:true,retry:Math.min(900,wait)})
  }
  let pause=3100
  try {
    const r=await fetch(url,{headers:{Accept:'application/atom+xml','User-Agent':'ScienceRadar/1.0'},redirect:'manual',signal:AbortSignal.timeout(20000)})
    if(!r.ok) {
      await r.body?.cancel()
      const header=r.headers.get('retry-after')
      const retry=Number(header)||Math.ceil((Date.parse(header)-Date.now())/1000)||(r.status===429?60:0)
      pause=Math.max(pause,retry*1000)
      throw Object.assign(Error('arXiv'),{status:r.status,retry})
    }
    return await r.text()
  } finally {
    await run(env,"UPDATE arxiv_gate SET owner='',until_ms=? WHERE id=1 AND owner=?",Date.now()+pause,owner)
  }
}

const field=(s,name)=>s.match(new RegExp('<(?:[\\w-]+:)?'+name+'\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?'+name+'>','i'))?.[1].trim()
export function parseAtom(xml,job,paper,ids) {
  const count=field(xml,'totalResults')
  if(!/^\d+$/.test(count||'')||!/<\/(?:atom:)?feed>/.test(xml)) throw SyntaxError('arXiv feed')
  const entries=[...xml.matchAll(/<(?:atom:)?entry\b[^>]*>([\s\S]*?)<\/(?:atom:)?entry>/gi)]
  const start=Number(job.cursor||0)
  const offset=field(xml,'startIndex')
  if(!ids&&offset!=null&&Number(offset)!==start) throw SyntaxError('arXiv offset')
  if(!entries.length&&start<Number(count)) throw SyntaxError('arXiv incomplete')
  const rows=[]
  for(const [,entry] of entries) {
    const id=arxivId(field(entry,'id'))
    const title=field(entry,'title')
    const date=field(entry,'published')?.slice(0,10)
    if(!id||!title||!/^\d{4}-\d\d-\d\d$/.test(date||'')) throw SyntaxError('arXiv entry')
    if(date<job.start||date>job.end||(ids&&!ids.includes(id))) continue
    const cats=[...entry.matchAll(/<(?:[\w-]+:)?(?:primary_)?category\b[^>]*?\bterm=["']([^"']+)["']/gi)].map(m=>m[1])
    if(job.filters?.arxiv?.length&&!job.filters.arxiv.some(x=>cats.includes(x))) continue
    const item=paper('Препринт · arXiv',title,'https://arxiv.org/abs/'+id,field(entry,'summary')||'',field(entry,'doi'),null,'10.48550/arXiv.'+id)
    item.aliases.push('arxiv:'+id.toLowerCase())
    item.meta={bases:[4],pre:true,oa:true,date,keywords:[...new Set(cats)].join(' ')}
    if(accepts(item,job.filters)) rows.push(item)
  }
  const end=start+entries.length
  return {rows,next:!ids&&end<Number(count)?end:null}
}
export async function fetchArxiv(env,job,expression,paper,ids) {
  const xml=await request(env,arxivUrl(job,expression,ids))
  return parseAtom(xml,job,paper,ids)
}
