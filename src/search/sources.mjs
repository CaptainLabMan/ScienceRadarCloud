import {ncbiClient} from './ncbi.mjs'
import {fetchArxiv} from './arxiv.mjs'
import {fetchPapers,linked} from './pubmed.mjs'
import {accepts,bm25,enabled,publicationTypes,species,bases as sources} from './free.mjs'
import {json,sql,all} from '../core.mjs'
export {sources}
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const plain=s=>(s||'').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<')
  .replace(/&#(x[\da-f]+|\d+);/gi,(_,code)=>{
    const n=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code)
    return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):' '
  }).replace(/&nbsp;/g,' ').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim()
export function paper(source,title,url,abstract,doi,pmid,published,pmcid) {
  title=plain(title)
  const aliases=['title:'+norm(title)]
  if(/^PMC[0-9]+$/.test(pmcid)) aliases.push('pmcid:'+pmcid)
  if(pmid) aliases.push('pmid:'+pmid)
  for(const d of [doi,published]) {
    const value=String(d||'').trim().toLowerCase().replace(/^https?:\/\/doi.org\//,'')
    if(value.startsWith('10.')) aliases.push('doi:'+value)
  }
  return {source,title,url,abstract:plain(abstract).slice(0,10000),aliases:[...new Set(aliases)]}
}
function alternatives(terms) {
  return terms.map(t=>t.split(/\s+\+\s+/).map(part=>part.split('|').map(v=>v.trim())))
}

export function searchExpression(terms,stage) {
  const format=phrase=>stage===4?'(ti:"'+phrase+'" OR abs:"'+phrase+'")':stage===0?'"'+phrase+'"[tiab]':'TITLE_ABS:"'+phrase+'"'
  return alternatives(terms).map(parts=>{
    const expression=parts.map(group=>{
      const choices=group.map(format).join(' OR ')
      return group.length===1?choices:'('+choices+')'
    }).join(' AND ')
    return parts.length>1?'('+expression+')':expression
  }).join(' OR ')
}

const normalizePhrase=text=>norm(text.replace(/α/gi,' alpha '))
export function matcher(terms) {
  const choices=alternatives(terms).map(parts=>parts.map(group=>group.map(part=>' '+normalizePhrase(part)+' ')))
  return item=>{
    const title=' '+normalizePhrase(plain(item.title))+' '
    const abstract=' '+normalizePhrase(plain(item.abstract))+' '
    return choices.some(parts=>parts.every(group=>group.some(word=>title.includes(word)||abstract.includes(word))))
  }
}

export function europeRecord(r) {
  const pre=r.source==='PPR'||r.pubTypeList?.pubType?.some(t=>/^preprint$/i.test(t))||false
  const publisher=r.bookOrReportDetails?.publisher||'Europe PMC'
  const v=paper(pre?'Препринт · '+publisher:'Europe PMC',r.title,
    'https://europepmc.org/article/'+r.source+'/'+r.id,r.abstractText,r.doi,r.pmid,null,r.pmcid)
  const mesh=(r.meshHeadingList?.meshHeading||[]).map(x=>x.descriptorName)
  const server=/biorxiv/i.test(publisher)?2:/medrxiv/i.test(publisher)?3:null
  v.meta={bases:pre&&server?[1,server]:[1],lang:[({deu:'ger',fra:'fre'})[r.language]||r.language],...species(mesh),oa:r.isOpenAccess==='Y',
    types:publicationTypes(r.pubTypeList?.pubType||[]),pre,date:r.firstPublicationDate,keywords:[...r.keywordList?.keyword||[],...mesh].join(' ').slice(0,900)}
  return v
}
// Busy gate checks do not consume network attempts, but may not stall a feed.
export function retryDelay(error,attempt,blocked=0) {
  if(error?.gate) return blocked<=3 && error.retry<=15 ? error.retry : 0
  if(attempt>=3 || (error?.status && error.status<500 && ![408,425,429].includes(error.status))) return 0
  const pause=Math.ceil(Math.max(attempt===1?3:10,error?.retry||0))
  return pause<=15?pause:0
}

export async function page(job,terms,env,bot) {
  const f=job.filters||{}
  if(job.seed) {
    if(job.stage!==0) return {rows:[]}
    const result=await linked(job.seed,job.kind,job.cursor||0,paper,f,await ncbiClient(env,bot))
    return {...result,rows:result.rows.filter(v=>accepts(v,{...f,sources:null}))}
  }
  if(!enabled(f,job.stage,job.archive)) return {rows:[]}
  if(job.stage===4) return fetchArxiv(env,job,searchExpression(terms,4),paper)
  const result=await rawPage(job,terms,env,bot)
  return {...result,rows:result.rows.filter(v=>accepts(v,f))}
}
async function rawPage(job,terms,env,bot) {
  const {stage,start,end,cursor}=job
  const source=sources[stage]
  const required=(job.filters?.must||[]).map(t=>stage===0?'"'+t+'"[tiab]':'TITLE_ABS:"'+t+'"')
  const clause=required.length?' AND '+required.join(' AND '):''
  const matches=matcher(terms)
  // Recheck contextual queries if a search engine relaxes an unindexed phrase.
  const refine=rows=>terms.some(t=>/\s\+\s|\bGAA\b/i.test(t)) ? rows.filter(r=>!r.abstract || matches(r)) : rows
  if(stage===0) {
    const request=await ncbiClient(env,bot)
    const dates=(start+':'+end).replaceAll('-','/')
    const term='('+searchExpression(terms,stage)+')'+clause+' AND '+dates+(job.archive?'[dp]':'[crdt]')
    const params={term,db:'pubmed',retmode:'json',retmax:job.archive?50:8,retstart:cursor,sort:job.archive?'relevance':'pub date'}
    const {esearchresult:r}=await request('esearch',params)
    if(!r.idlist.length) return {rows:[]}
    const rows=await fetchPapers(r.idlist,paper,job.filters?.oa,request)
    const offset=cursor+r.idlist.length
    return {rows:refine(rows),next:offset<Number(r.count)&&(!job.archive||offset<9999)?offset:null}
  }
  if(stage===1||job.archive) {
    const field=job.archive?'FIRST_PDATE':'FIRST_IDATE'
    const scope=!job.archive?'':stage===1?' AND (SRC:MED OR SRC:PMC)':' AND SRC:PPR'
    const query='('+searchExpression(terms,stage)+')'+clause+' AND '+field+':['+start+' TO '+end+']'+scope
    const params={query,format:'json',resultType:'core',pageSize:job.archive?50:8,cursorMark:cursor||'*'}
    const data=await json('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+new URLSearchParams(params),undefined,{},45000)
    const records=data.resultList.result
    const rows=records.filter(r=>['PPR','MED','PMC'].includes(r.source)).map(europeRecord)
    return {rows:refine(rows),next:records.length && data.nextCursorMark!==cursor?data.nextCursorMark:null}
  }
  const url=['https://api.biorxiv.org/details',source.toLowerCase(),start,end,cursor,'json'].join('/')
  const data=await json(url)
  const status=data.messages[0]
  if(status.status==='no results found') return {rows:[]}
  if(status.status!=='ok') throw Error('Preprints')
  const rows=data.collection.filter(matches).map(r=>({
    ...paper('Препринт · '+source,r.title,'https://doi.org/'+r.doi,r.abstract,r.doi,null,r.published),
    meta:{bases:[stage],pre:true,oa:true,lang:[],date:r.date,keywords:r.category||''}
  }))
  const offset=cursor+data.collection.length
  if(!data.collection.length && offset<Number(status.total)) throw Error('Incomplete')
  return {rows,next:offset<Number(status.total)?offset:null}
}

// A partial unique identity match also links later records lacking the DOI.
export async function store(env,feed,item) {
  if(!item.title) return
  const marks=item.aliases.map(()=>'?').join(',')
  const matches=await all(env,
    'SELECT DISTINCT p.id,p.state FROM aliases a JOIN papers p ON a.paper=p.id WHERE a.feed=? AND a.alias IN ('+
    marks+") ORDER BY (p.state='new'),p.id",feed,...item.aliases)
  if(matches.length) {
    const target=matches[0].id
    const statements=[]
    for(const duplicate of matches.slice(1)) {
      statements.push(sql(env,'UPDATE aliases SET paper=? WHERE paper=?',target,duplicate.id),
                      sql(env,'DELETE FROM papers WHERE id=?',duplicate.id))
    }
    const aliases=item.aliases.map(()=>'(?,?,?)').join(',')
    statements.push(sql(env,'INSERT OR IGNORE INTO aliases VALUES '+aliases,
      ...item.aliases.flatMap(a=>[feed,a,target])))
    await env.DB.batch(statements)
    return
  }
  const id=crypto.getRandomValues(new Uint32Array(2))
  const paperId=id[0]*1048576+(id[1]%1048576)
  await env.DB.batch([
    sql(env,'INSERT INTO papers(id,feed,created,title,url,source,abstract) VALUES(?,?,?,?,?,?,?)',
      paperId,feed,Date.now(),item.title,item.url,item.source,item.abstract),
    ...(item.meta?[sql(env,'INSERT INTO article_features(paper,meta) VALUES(?,?)',paperId,JSON.stringify(item.meta))]:[]),
    ...item.aliases.map(a=>sql(env,'INSERT INTO aliases VALUES(?,?,?)',feed,a,paperId))
  ])
}

// A manual search keeps its own shortlist inside the job, outside subscription history.
export function rankBatch(job,rows,terms,limit) {
  const groups=alternatives(terms).map(parts=>parts.map(words=>words.map(w=>' '+normalizePhrase(w)+' ')))
  const list=job.picks??=[]
  for(const [index,item] of rows.entries()) {
    if(!item.title) continue
    const title=' '+normalizePhrase(item.title)+' '
    const combined=title+normalizePhrase(item.abstract)+' '
    let score=0
    for(const parts of groups) {
      const hits=parts.map(words=>words.some(w=>title.includes(w))?2:words.some(w=>combined.includes(w))?1:0)
      if(hits.every(Boolean)) score=Math.max(score,hits.reduce((a,b)=>a+b,0)/hits.length)
    }
    score+=1/(1+(job.pages*30+index)/8)
    const aliases=new Set(item.aliases)
    let best={...item,abstract:item.abstract.slice(0,4000),score}
    for(let i=list.length-1;i>=0;i--) {
      const other=list[i]
      if(!other.aliases.some(a=>aliases.has(a))) continue
      list.splice(i,1)
      for(const a of other.aliases) aliases.add(a)
      if(other.score>=best.score) best=other
    }
    list.push({...best,aliases:[...aliases]})
  }
  if(!job.defer) bm25(list,terms)
  else list.sort((a,b)=>b.score-a.score)
  if(limit!=null) list.splice(limit)
}
