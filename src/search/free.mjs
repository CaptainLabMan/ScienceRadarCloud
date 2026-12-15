import {json,tags} from '../core.mjs'
const norm=s=>(s||'').normalize('NFKC').toLowerCase().replace(/α/g,' alpha ').replace(/[^\p{L}\d]+/gu,' ').trim()
const words=s=>norm(s).split(' ').filter(Boolean)
const contains=(text,t)=>text.includes(' '+norm(t)+' ')
const groups=terms=>terms.map(t=>t.split(/\s+\+\s+/).map(v=>v.split('|').map(norm).filter(Boolean)))
export const bases=['PubMed','Europe PMC','bioRxiv','medRxiv','arXiv']
// Older feeds stored the strict Humans filter as a boolean.
const subject=f=>f.subject||(f.human?'human':null)
export function species(mesh) {
  return {human:mesh.includes('Humans'),mouse:mesh.some(t=>/^Mice(?:,|$)/i.test(t))}
}
export const strictSubject=f=>typeof subject(f)==='string'&&f.strictMesh===true
const humanWords=/\b(?:humans?|homo sapiens|patients?|probands?|affected individuals?|unrelated individuals?|unrelated families|affected families|healthy volunteers?|study participants?|children|infants?|newborns?|adolescents?|men and women|women and men|uk biobank|trio exome sequencing)\b/
const mouseWords=/\b(?:mice|mouse|murine|mus musculus|c57bl\s?6[jn]?|balb c)\b/
function subjectEvidence(v,text) {
  const clean=text.replace(/\b(?:non|non )humans?\b/g,' ').replace(/\b(?:mouse|mice) (?:clicks?|cursor|pointer)\b/g,' ')
  return {human:!!v.meta?.human||humanWords.test(clean),mouse:!!v.meta?.mouse||mouseWords.test(clean)}
}

// Manual PPR queries share one endpoint. A selected Europe PMC also
// includes records indexed there, regardless of preprint server.
export function disabledReason(f={},i,archive=false) {
  const has=j=>!f.sources||f.sources.includes(j)
  const ppr=archive&&(i===2||i===3)
  if(!has(i)&&!(ppr&&has(1))) return 'не выбран в источниках'
  if(i<2) return ''
  if(f.noPre) return 'препринты исключены'
  if(strictSubject(f)) return 'строгий MeSH · '+({human:'Люди',mouse:'Мыши',both:'Люди или мыши'}[subject(f)])
  if(!ppr&&f.type) return 'фильтр типа статьи'
  if(!ppr&&f.lang) return 'фильтр языка'
  return ''
}
export function enabled(f={},i,archive=false) {
  if(archive&&i===2) return !disabledReason(f,2,true)||!disabledReason(f,3,true)
  return !disabledReason(f,i,archive)
}
export function accepts(v,f={}) {
  const m=v.meta||{}
  if(f.sources&&!f.sources.some(i=>(m.bases||[]).includes(i))) return false
  if((f.noPre&&m.pre)||(f.oa&&!m.oa)) return false
  const target=subject(f)
  if(typeof target==='string') {
    const evidence=strictSubject(f)?m:subjectEvidence(v,norm([v.title,v.abstract,m.keywords].join(' ')))
    // Keep the stored 'both' preset compatible with existing subscriptions.
    if(target==='both'&&!evidence.human&&!evidence.mouse) return false
    if(target==='human'&&!evidence.human) return false
    if(target==='mouse'&&!evidence.mouse) return false
  }
  if(Array.isArray(target)) {
    const fields=[v.title,v.abstract,m.keywords].map(t=>' '+norm(t)+' ')
    if(!target.some(term=>fields.some(field=>contains(field,term)))) return false
  }
  if(f.lang&&!(m.lang||[]).includes(f.lang)) return false
  if(f.type&&!m.types?.includes(f.type)) return false
  const text=' '+norm(v.title+' '+v.abstract)+' '
  if(f.must?.some(x=>!contains(text,x))||f.not?.some(x=>contains(text,x))) return false
  return true
}
export function publicationTypes(names) {
  const s=names.join(' ').toLowerCase()
  const out=[]
  if(/review|meta-analysis/.test(s)) out.push('review')
  if(/case reports?|case-report/.test(s)) out.push('case')
  if(/clinical trial|randomized controlled trial/.test(s)) out.push('trial')
  if(out.includes('trial')||(!out.length&&!/editorial|comment|letter|correction|retraction/.test(s)&&/research-article|original article|journal article/.test(s))) out.push('research')
  return out
}

// Field-weighted BM25 with saturation, length normalization and corpus IDF.
// The 0–100 lexical index is a heuristic, not a probability.
export function bm25(list,terms) {
  if(!list.length) return list
  const patterns=groups(terms)
  const query=new Set(words(terms.join(' ')))
  const df=new Map()
  const docs=list.map(item=>{
    const title=words(item.title),body=words(item.abstract),extra=words(item.meta?.keywords)
    const tf=new Map(),positions=[]
    for(const [tokens,w] of [[title,3],[body,1],[extra,1.8]]) {
      for(const token of tokens) if(query.has(token)) tf.set(token,(tf.get(token)||0)+w)
    }
    const tokens=title.concat(body)
    tokens.forEach((v,i)=>{if(query.has(v)) positions.push(i)})
    for(const token of tf.keys()) df.set(token,(df.get(token)||0)+1)
    return {item,tf,len:tokens.length+extra.length,positions,tokens,title:' '+title.join(' ')+' ',text:' '+tokens.concat(extra).join(' ')+' '}
  })
  const avg=docs.reduce((s,d)=>s+d.len,0)/docs.length||1
  for(const d of docs) {
    let bm=0,coverage=0,headline=0
    for(const [t,n] of d.tf) {
      const freq=df.get(t)
      const idf=Math.log(1+(docs.length-freq+0.5)/(freq+0.5))
      bm+=idf*(n*2.2)/(n+1.2*(0.25+0.75*d.len/avg))
    }
    for(const parts of patterns) {
      coverage=Math.max(coverage,parts.filter(g=>g.some(x=>d.text.includes(' '+x+' '))).length/parts.length)
      headline=Math.max(headline,parts.filter(g=>g.some(x=>d.title.includes(' '+x+' '))).length/parts.length)
    }
    const close=d.positions.some((n,i,a)=>i&&n-a[i-1]<=8&&d.tokens[n]!==d.tokens[a[i-1]])
    const time=Date.parse(d.item.meta?.date)
    const fresh=Number.isFinite(time)?Math.exp(-Math.max(0,Date.now()-time)/94672800000):0
    d.item.lexical=Math.round(40*coverage+25*headline+25*bm/(bm+2)+(close?7:0)+3*fresh)
    d.item.bm=bm
  }
  return list.sort((a,b)=>b.lexical-a.lexical||b.bm-a.bm||(b.score||0)-(a.score||0))
}

export function excerpt(abstract,terms=[]) {
  const clean=(abstract||'').replace(/\s+/g,' ').trim()
  if(!clean) return ''
  const parts=clean.split(/(?<=[.!?])\s+(?=[\p{Lu}\d])|(?=\b(?:RESULTS?|CONCLUSIONS?|FINDINGS|INTERPRETATION)\s*:)/u)
    .map(x=>x.trim()).filter(x=>x.length>18).slice(0,32)
  if(!parts.length) return clean.slice(0,520)
  const query=new Set(words(terms.join(' ')))
  const vectors=parts.map(x=>new Set(words(x).filter(t=>t.length>3&&!/^(this|were|that|from|with|have|their|these|which|been|than|also|patients)$/.test(t))))
  const edges=vectors.map((v,i)=>vectors.map((u,j)=>{
    if(i===j) return 0
    let matches=0
    for(const t of v) if(u.has(t)) matches++
    return matches/Math.sqrt(v.size*u.size||1)
  }))
  const sums=edges.map(row=>row.reduce((a,b)=>a+b,0))
  let rank=parts.map(()=>1)
  for(let n=0;n<12;n++) rank=rank.map((_,i)=>0.15+0.85*edges.reduce((s,row,j)=>s+row[i]*rank[j]/(sums[j]||1),0))
  const scored=parts.map((s,i)=>({s,i,score:rank[i]+
    (/^(?:conclusions?|interpretation)\s*:/i.test(s)?10:/^(?:results?|findings)\s*:/i.test(s)?7:0)+
    Math.min(1,[...vectors[i]].filter(t=>query.has(t)).length*0.25)}))
  const chosen=scored.sort((a,b)=>b.score-a.score).slice(0,2).sort((a,b)=>a.i-b.i)
  const text=chosen.map(x=>x.s).join(' ')
  if(text.length<=520) return text
  const best=chosen.sort((a,b)=>b.score-a.score)[0].s
  return best.length>520?best.slice(0,519).replace(/\s+\S*$/,'')+'…':best
}

async function lookup(term) {
  const symbol=term.match(/^([A-Z][A-Z0-9-]{1,14})(?: gene)?$/)?.[1]
  if(symbol) {
    const r=await json('https://rest.genenames.org/fetch/symbol/'+symbol,undefined,{Accept:'application/json'},7000)
    const gene=r.response.docs.find(v=>v.status==='Approved'&&v.symbol===symbol)
    if(gene) return [gene.name,...[...gene.alias_symbol||[],...gene.prev_symbol||[]].map(s=>s+' gene')]
  }
  const params=new URLSearchParams({q:term,ontology:'mesh',exact:'true',rows:5})
  const data=await json('https://www.ebi.ac.uk/ols4/api/search?'+params,undefined,{},7000)
  const hit=data.response.docs.find(d=>/\/mesh\/D\d+$/.test(d.iri)&&[d.label,...d.related_synonyms||[],...d.synonym||[]].some(s=>norm(s)===norm(term)))
  if(!hit) return []
  const id=hit.iri.split('/').pop()
  const record=await json('https://id.nlm.nih.gov/mesh/lookup/details?descriptor='+id,undefined,{},7000)
  return [hit.label,...record.terms.map(v=>v.label).filter(t=>!/\b(adult|infantile|juvenile|type [iv]+[ab])\b/i.test(t))]
}

export async function expandTags(values,offset=0) {
  const atoms=[...new Set(values.flatMap(v=>v.split(/\s+\+\s+|\|/).map(x=>x.trim())))]
  const subset=atoms.slice(offset,offset+5)
  const found=await Promise.allSettled(subset.map(lookup))
  const table=new Map(subset.map((s,i)=>[s,found[i].value||[]]))
  const out=[]
  for(const row of values) {
    const parts=row.split(/\s+\+\s+/).map(s=>s.split('|').map(v=>v.trim()))
    const format=()=>parts.map(g=>g.join(' | ')).join(' + ')
    for(const g of parts) {
      for(const src of [...g]) {
        let added=0
        for(const candidate of table.get(src)||[]) {
          if(!candidate||candidate.length>85||/[,;|+"\[\]\\\n]/.test(candidate)||g.some(x=>norm(x)===norm(candidate))) continue
          g.push(candidate)
          if(format().length>200) g.pop()
          else if(++added===3) break
        }
      }
    }
    out.push(format())
  }
  return {values:tags(out.join(', ')),next:offset+5<atoms.length?offset+5:null,failed:found.filter(v=>v.status==='rejected').length}
}

export const options={
  type:['Тип статьи',{'Все типы':'','Исследования':'research','Обзоры литературы':'review','Клинические случаи':'case','Клинические испытания':'trial'}],
  lang:['Язык',{'Любой язык':'','Английский':'eng','Русский':'rus','Немецкий':'ger','Французский':'fre','Испанский':'spa'}],
  oa:['Открытый доступ',{'Любой доступ':false,'Только открытый':true}],
  subject:['Объект исследования',{'Все объекты':'','Люди':'human','Мыши':'mouse','Люди или мыши':'both','Свой вариант':'custom'}],
  strictMesh:['Определение объекта',{'Расширенный':false,'Строгий MeSH':true}],
  noPre:['Препринты',{'Включать':false,'Исключать':true}]
}
export const filterRows=[['Обязательные слова','Исключаемые слова'],['Тип статьи','Язык'],['Открытый доступ','Объект исследования'],['Определение объекта'],['Препринты','Источники'],['Категории arXiv'],['Порог релевантности'],['Сбросить фильтры'],['Применить фильтры','Отмена']]
export function describe(f={}) {
  const settings=Object.entries(options).filter(([k])=>k!=='subject'&&k!=='strictMesh'&&f[k]).map(([k,[,labels]])=>Object.keys(labels).find(v=>labels[v]===f[k]))
  const target=subject(f)
  if(target) settings.push('Объект исследования · '+(Array.isArray(target)?target.join(' ИЛИ '):Object.keys(options.subject[1]).find(k=>options.subject[1][k]===target)+(strictSubject(f)?' · Строгий MeSH':' · Расширенный')))
  if(f.must?.length) settings.push('Нужны все · '+f.must.join(', '))
  if(f.not?.length) settings.push('Исключить · '+f.not.join(', '))
  if(f.sources) settings.push('Источники · '+f.sources.map(i=>bases[i]).join(', '))
  if(f.arxiv?.length) settings.push('Категории arXiv · '+f.arxiv.join(', '))
  if(f.minimum) settings.push('Текстовое совпадение ≥ '+f.minimum+'/100')
  return settings.filter(Boolean).join('\n')||'Без ограничений'
}
export function phrases(s) {
  if(s==='Очистить') return []
  const parts=tags(s)
  if(parts.length>12||parts.join('').length>250||parts.some(x=>/[|+]/.test(x)||!norm(x))) throw Error('filters')
  return parts
}
