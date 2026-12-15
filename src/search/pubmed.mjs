import {json} from '../core.mjs'
import {publicationTypes,species} from './free.mjs'
const clean=s=>(s||'').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim()
const fields=(s,name)=>Array.from(s.matchAll(new RegExp('<'+name+'\\b[^>]*>([\\s\\S]*?)</'+name+'>','g')),m=>clean(m[1]))

export function pubDate(block) {
  const raw=block.match(/<ArticleDate\b[^>]*>(.*?)<\/ArticleDate>/s)?.[1]||block.match(/<PubDate>(.*?)<\/PubDate>/s)?.[1]||''
  const year=fields(raw,'Year')[0]||raw.match(/\d{4}/)?.[0]
  if(!year) return ''
  const m=fields(raw,'Month')[0]||'1'
  const month=Number(m)||1+'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(m.slice(0,3))
  return year+'-'+String(month||1).padStart(2,'0')+'-'+(fields(raw,'Day')[0]||'1').padStart(2,'0')
}
export async function fetchPapers(ids,paper,oa,request) {
  const xml=await request('efetch',{db:'pubmed',retmode:'xml',id:ids.join(',')})
  const rows=Array.from(xml.matchAll(/<PubmedArticle>([\s\S]*?)<\/PubmedArticle>/g),([,block])=>{
    const id=fields(block,'PMID')[0]
    const title=fields(block,'ArticleTitle')[0]
    const abs=Array.from(block.split('</Article>')[0].matchAll(/<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/g),m=>{
      const label=m[1].match(/NlmCategory="(RESULTS|CONCLUSIONS|OBJECTIVE|METHODS|BACKGROUND)"/)?.[1]||m[1].match(/Label="([^"]+)"/)?.[1]
      return (label?label+': ':'')+m[2]
    }).join(' ')
    const doi=block.match(/<ArticleId IdType="doi">([^<]+)/)?.[1]
    const pre=block.includes('>Preprint</PublicationType>')
    const row=paper(pre?'Препринт · PubMed':'PubMed',title,'https://pubmed.ncbi.nlm.nih.gov/'+id+'/',abs,doi,id,null,block.match(/<ArticleId IdType="pmc">(PMC\d+)/)?.[1])
    const mesh=fields(block,'DescriptorName'),kw=fields(block,'Keyword')
    row.meta={bases:[0],pre,...species(mesh),lang:fields(block,'Language'),types:publicationTypes(fields(block,'PublicationType')),
      date:pubDate(block),keywords:kw.concat(mesh).join(' ').slice(0,900)}
    return row
  })
  if(!rows.length&&!xml.includes('<PubmedBookArticle>')) throw Error('Empty PubMed')
  if(oa&&rows.length) {
    const params=new URLSearchParams({query:'SRC:MED AND OPEN_ACCESS:Y AND ('+ids.map(i=>'EXT_ID:'+i).join(' OR ')+')',format:'json',pageSize:ids.length})
    const data=await json('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+params,undefined,{},45000)
    const open=new Set(data.resultList.result.map(r=>String(r.id)))
    for(const v of rows) v.meta.oa=v.aliases.some(a=>a.startsWith('pmid:')&&open.has(a.slice(5)))
  }
  const index=v=>ids.indexOf(v.aliases.find(x=>x.startsWith('pmid:'))?.slice(5))
  return rows.sort((a,b)=>index(a)-index(b))
}
export async function linked(seed,kind,offset,paper,filters,request) {
  if(!/^[1-9]\d{0,9}$/.test(seed)) throw Error('PMID')
  const name=kind==='cited'?'pubmed_pubmed_citedin':'pubmed_pubmed'
  const data=await request('elink',{dbfrom:'pubmed',db:'pubmed',id:seed,linkname:name,retmode:'json'})
  const links=data.linksets?.[0]?.linksetdbs?.find(x=>x.linkname===name)?.links||[]
  const ids=[...new Set(links.map(String).filter(x=>x!==seed&&/^\d+$/.test(x)))]
  if(!ids.length) return {rows:[]}
  const batch=ids.slice(offset,offset+50)
  if(!batch.length) return {rows:[]}
  const rows=await fetchPapers(kind==='newer'?[seed,...batch]:batch,paper,filters.oa,request)
  const date=rows.find(v=>v.aliases.includes('pmid:'+seed))?.meta.date
  if(kind==='newer'&&!date) throw Error('Missing publication date')
  return {rows:rows.filter(v=>!v.aliases.includes('pmid:'+seed)&&(kind!=='newer'||v.meta.date>date)),next:offset+50<ids.length?offset+50:null}
}
export async function suggestedTerms(id) {
  const params=new URLSearchParams({query:'SRC:MED AND EXT_ID:'+id,format:'json',resultType:'core'})
  const result=await json('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+params,undefined,{},45000)
  const v=result.resultList.result[0]
  if(!v) return []
  const terms=[...v.keywordList?.keyword||[],...(v.meshHeadingList?.meshHeading||[]).filter(x=>x.majorTopic_YN==='Y').map(x=>x.descriptorName)]
  return [...new Set(terms.filter(t=>t&&t.length<75&&!/^(humans|animals|male|female|adult|child)$/i.test(t)&&!/[|,+;"\[\]\\]/.test(t)))].slice(0,8)
}
