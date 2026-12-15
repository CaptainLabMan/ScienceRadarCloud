import {all,ai,tg,send} from '../core.mjs'
const archive='https://pmc-oa-opendata.s3.amazonaws.com/'
const clean=s=>(s||'').replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim()
const clip=(s,n)=>s.length<=n?s:s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,'')+'…'

async function read(url) {
  const r=await fetch(url,{signal:AbortSignal.timeout(8500),redirect:'manual'})
  if(!r.ok || Number(r.headers.get('content-length'))>4000000) throw Error('PMC')
  const s=await r.text()
  if(s.length>4000000) throw Error('PMC')
  return s
}

export function extract(meta,xml) {
  const id=meta.pmcid
  if(!/^PMC\d+$/.test(id)||!meta.is_pmc_openaccess||meta.is_retracted||
     !['CC BY','CC0'].includes(meta.license_code)) return null
  const front=xml.match(/<article-meta\b[^>]*>([\s\S]*?)<\/article-meta>/)?.[1]||''
  const rights=front.match(/<permissions\b[^>]*>([\s\S]*?)<\/permissions>/)?.[1]||''
  const license=rights.match(/https?:\/\/creativecommons\.org\/(licenses\/by\/4\.0|publicdomain\/zero\/1\.0)\/?(?=["'<\s])/)?.[1]
  if(!license||license.startsWith('licenses')!==(meta.license_code==='CC BY')) return null
  const author=clean(front.match(/<surname\b[^>]*>(.*?)<\/surname>/s)?.[1])
  const copyright=clean(rights.match(/<copyright-statement\b[^>]*>(.*?)<\/copyright-statement>/s)?.[1])
  if(!author&&!copyright) return null
  const credit=[author&&author+(front.match(/<surname\b/g)?.length>1?' et al.':''),copyright,
    'https://pmc.ncbi.nlm.nih.gov/articles/'+id+'/',meta.license_code+' · https://creativecommons.org/'+license+'/'].filter(Boolean).join('\n')
  const files=new Map()
  for(const path of meta.media_urls||[]) {
    const name=path.split('?')[0].split('/').pop()
    if(/^[\w.-]+\.jpe?g$/i.test(name)) files.set(name.replace(/\.jpe?g$/i,''),name)
  }
  const items=[]
  const seen=new Set()
  for(const [block] of xml.matchAll(/<abstract\b[^>]*abstract-type="(?:graphical|graphical-abstract|toc)"[^>]*>[\s\S]*?<\/abstract>|<fig(?=[\s>])[^>]*>[\s\S]*?<\/fig>/gi)) {
    if(/<permissions|<attrib|<copyright|©|reprinted|adapted (?:from|with)|reproduced|courtesy|with permission|third.party|created (?:in|with) biorender/i.test(block)) continue
    const graphics=[...block.matchAll(/<graphic\s[^>]*\bxlink:href="([\w.-]+)"/gi)]
    if(graphics.length!==1) continue
    const file=files.get(graphics[0][1].replace(/\.jpe?g$/i,''))
    if(!file||seen.has(file)) continue
    seen.add(file)
    const graphical=/abstract-type="graphical(?:-abstract)?"|graphical abstract/i.test(block)
    const label=clean(block.match(/<label\b[^>]*>(.*?)<\/label>/s)?.[1]).replace(/[:.]+$/,'')
    const caption=clean(block.match(/<caption\b[^>]*>(.*?)<\/caption>/s)?.[1])
    const score=graphical?10:/mechanism|pedigree|splic|variant|schematic|pathway|gene structure/i.test(caption)?6:
      /plot|survival|effect|expression|result|comparison/i.test(caption)?4:/flowchart|recruitment/i.test(caption)?0:1
    items.push({url:archive+id+'.1/'+file,label,caption:clip(caption||(graphical?'Графическая аннотация':''),520),score})
  }
  return {credit,items:items.sort((a,b)=>b.score-a.score).slice(0,10)}
}

export async function illustrations(env,row,p,paper,limit) {
  const aliases=paper.aliases||(await all(env,'SELECT alias FROM aliases WHERE feed=? AND paper=?',row.id,paper.id)).map(x=>x.alias)
  const get=prefix=>aliases.find(x=>x.startsWith(prefix+':'))?.slice(prefix.length+1)
  let id=get('pmcid')
  const pmid=get('pmid')
  const doi=get('doi')
  if(!id && (pmid||doi)) {
    const params=new URLSearchParams({ids:pmid||doi,format:'json'})
    const info=JSON.parse(await read('https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?'+params))
    id=info.records?.[0]?.pmcid
  }
  if(!/^PMC\d+$/.test(id)) return null
  return loadFigures(id,pmid,aliases,env,row,p,paper,limit)
}

async function loadFigures(id,pmid,aliases,env,row,p,paper,limit) {
  const doi=aliases.find(a=>a.startsWith('doi:'))
  const base=archive+id+'.1/'+id+'.1'
  const meta=JSON.parse(await read(base+'.json'))
  if(meta.pmcid!==id||meta.version!==1||!['CC BY','CC0'].includes(meta.license_code)||meta.is_retracted||
    (pmid&&String(meta.pmid)!==pmid)||(doi&&meta.doi&&!aliases.includes('doi:'+meta.doi.toLowerCase()))) return null
  const data=extract(meta,await read(base+'.xml'))
  if(!data?.items.length) return null
  const {items,credit}=data
  const chosen=new Map()
  if(p.key && items.some(x=>x.caption && x.caption!=='Графическая аннотация')) {
    try {
      const content=JSON.stringify({title:paper.title,abstract:paper.abstract?.slice(0,3000),limit,
        figures:items.map(({caption},i)=>({index:i+1,caption}))})
      const answer=JSON.parse(await ai(env,row.bot,p,content,'figures'))
      for(const {index,caption} of answer) {
        if(!Number.isInteger(index)||!items[index-1]?.caption||typeof caption!=='string'||
          !/[а-яё]/i.test(caption)||/(?:рис(?:унок)?\.?|fig(?:ure)?\.?)\s*\d/i.test(caption)||/https?:|@|www\.|[\r\n]/i.test(caption)) continue
        chosen.set(index-1,{...items[index-1],caption:'ИИ · '+clean(caption)})
      }
    } catch { /* Keep original captions when AI is unavailable. */ }
  }
  items.forEach((v,i)=>{if(!chosen.has(i)) chosen.set(i,v)})
  return {credit,items:[...chosen.values()].slice(0,limit)}
}

async function upload(token,chat_id,items,caption) {
  const form=new FormData()
  form.set('chat_id',String(chat_id))
  const single=items.length===1
  if(single) form.set('caption',caption)
  else form.set('media',JSON.stringify(items.map((_,i)=>({
    type:'photo',media:'attach://file'+i,...(i?{}:{caption})
  }))))
  items.forEach((v,i)=>form.set(single?'photo':'file'+i,v.blob,'fig'+i+'.jpg'))
  const method=single?'sendPhoto':'sendMediaGroup'
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST',body:form,signal:AbortSignal.timeout(20000),redirect:'manual'
  })
  const result=await r.json()
  if(!r.ok||!result.ok) throw Object.assign(Error('Telegram'),{status:result.error_code||r.status,retry:result.parameters?.retry_after||60})
}

async function photo(item) {
  if(!item.url.startsWith(archive)) return null
  const r=await fetch(item.url,{signal:AbortSignal.timeout(8500),redirect:'manual'})
  if(!r.ok||Number(r.headers.get('content-length'))>9000000) return null
  const bytes=new Uint8Array(await r.arrayBuffer())
  if(bytes.length>9000000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255) return null
  return {...item,blob:new Blob([bytes],{type:'image/jpeg'})}
}

function fit(text,items,credit) {
  const [main,...review]=text.split('\nИИ · ')
  for(const size of [94,42,0]) {
    const lines=items.map(x=>[x.label,size?clip(x.caption,size):''].filter(Boolean).join(' · ')).filter(Boolean)
    const suffix='\n\n'+[...lines,credit].join('\n')
    let body=main
    const cap=1024-suffix.length
    if(body.length>cap && body.startsWith('Подборка статей · ')) body=body.split('\n\n').slice(1).join('\n\n')
    if(body.length>cap) {
      const i=body.lastIndexOf('\n')
      if(i<0||cap-(body.length-i)<45) continue
      body=clip(body.slice(0,i),cap-(body.length-i))+body.slice(i)
    }
    const room=cap-body.length
    if(review.length&&room<90&&size) continue
    return body+(review.length&&room>=30?clip('\nИИ · '+review.join(' '),room):'')+suffix
  }
  return null
}

export async function postArticle(token,chat_id,text,data,probe=false) {
  if(data?.items.length) {
    const items=(await Promise.all(data.items.map(x=>photo(x).catch(()=>null)))).filter(Boolean)
    const options=items.length===2?[items,[items[0]],[items[1]]]:items.length?[items]:[]
    let reason='Не удалось скачать JPEG из PMC.'
    for(const group of options) {
      const caption=fit(text,group,data.credit)
      if(!caption) {reason='Подпись с источником слишком длинная.';continue}
      try { return await upload(token,chat_id,group,caption) }
      catch(e) {
        if(e.status!==400) throw e
        reason='Telegram отклонил изображение.'
      }
    }
    if(probe) return send(token,chat_id,text+'\n'+reason)
  }
  return send(token,chat_id,text)
}

// Owner-only check. No AI, queue, history writes or channel delivery.
export async function checkFigures(token,owner,pmid,c) {
  const mode=c.format==='separate'&&c.images?'Лимит рисунков в ленте · '+c.images:'В ленте рисунки отключены. Выберите «Формат» → «Каждая статья отдельно» и количество.'
  let title='PMID '+pmid
  let id
  try {
    const query=new URLSearchParams({query:'EXT_ID:'+pmid+' AND SRC:MED',format:'json'})
    const record=JSON.parse(await read('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+query)).resultList.result[0]
    if(record?.pmid==pmid) {
      title+='\n'+clip(record.title||'',250)
      if(/^10\.\d+\/\S+$/i.test(record.doi)) title+='\nhttps://doi.org/'+record.doi
      id=record.pmcid
    }
  } catch {}
  if(!id) {
    try {
      const info=JSON.parse(await read('https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?ids='+pmid+'&format=json'))
      const rec=info.records?.[0]
      if(!rec) throw Error()
      id=rec.pmcid
      if(!id && !/not found in PMC/i.test(rec.errmsg||'')) throw Error()
    } catch {return send(token,owner,mode+'\n'+title+'\nНе удалось проверить PMID в PMC. Повторите позже.')}
  }
  const text='Проверка · '+mode+'\n'+title
  if(!/^PMC\d+$/.test(id)) return send(token,owner,text+'\nДля этого PMID не найдена запись в PMC. Бот не может получить рисунки из этого архива.')
  let data
  try {data=await loadFigures(id,pmid,[],null,null,{},null,c.images||1)}
  catch {return send(token,owner,text+'\n'+id+' · Не удалось загрузить файлы из архива PMC.')}
  if(!data) return send(token,owner,text+'\n'+id+' · Нет подходящих JPEG или не прошла проверка лицензии и метаданных.')
  return postArticle(token,owner,text,data,true)
}
