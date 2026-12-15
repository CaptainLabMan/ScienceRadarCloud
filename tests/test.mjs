import {expand} from '../src/ai/intelligence.mjs'
import {webService} from '../src/ai/discovery.mjs'
import {diagnostic} from '../src/ai/intelligence.mjs'
import {deepReport} from '../src/delivery/more.mjs'
import {ncbiClient} from '../src/search/ncbi.mjs'
import {breakdown,counts} from '../src/delivery/more.mjs'
import {arxivId,parseAtom} from '../src/search/arxiv.mjs'
import {bm25,excerpt,accepts,expandTags,describe,enabled} from '../src/search/free.mjs'
import {paper,europeRecord} from '../src/search/sources.mjs'
import {identifiers,score} from '../src/ai/intelligence.mjs'
import {ai} from '../src/core.mjs'
import {collect} from '../src/delivery/more.mjs'
import {range,watchStart,following} from '../src/delivery/periods.mjs'
import {rankBatch,page} from '../src/search/sources.mjs'
import {extract,postArticle,illustrations,checkFigures} from '../src/delivery/figures.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import worker from '../src/worker.mjs'
import {matcher,searchExpression} from '../src/search/sources.mjs'
import {searchConfig,tags as splitTags,generatedTags,gaaGene,gaaRepeat,next,secret,hookSecret} from '../src/core.mjs'
import {processJob,schedule} from '../src/delivery/jobs.mjs'

// The deployment compatibility date rejects redirect error in workerd.
for(const name of ['../src/search/ncbi','../src/search/arxiv','../src/delivery/figures','../src/ai/intelligence']) {
  const code=readFileSync(new URL(name+'.mjs',import.meta.url),'utf8')
  assert.doesNotMatch(code,/redirect\s*:\s*['"]error['"]/)
  assert.match(code,/redirect\s*:\s*['"]manual['"]/)
}
const db=new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../db/schema.sql',import.meta.url),'utf8'))
const queue=[],sent=[]
const env={
  HOOK_KEY:'test',DATA_KEY:btoa('a'.repeat(32)),MANAGER_TOKEN:'test',
  JOBS:{send:async x=>queue.push(x),sendBatch:async list=>queue.push(...list.map(x=>x.body))},
  DB:{
    prepare(query) {
      const stmt=db.prepare(query)
      return {bind(...args){ return {
        first:()=>stmt.get(...args),
        all:()=>({results:stmt.all(...args)}),
        run:()=>({meta:stmt.run(...args)})
      }}}
    },
    batch(stmts){
      db.exec('BEGIN')
      try {const results=stmts.map(stmt=>stmt.run());db.exec('COMMIT');return results}
      catch(e){db.exec('ROLLBACK');throw e}
    }
  }
}
const prompts=[]
let rateLimited=false
let role='creator',count=0,modelCalls=0
const original=globalThis.fetch
const blankArxiv=()=>new Response('<feed><opensearch:totalResults>0</opensearch:totalResults></feed>')
// Simulate elapsed time between separate queue deliveries.
const advanceGate=()=>db.exec('DELETE FROM arxiv_gate; DELETE FROM ncbi_gate')
const response=data=>new Response(JSON.stringify(data))
globalThis.fetch=async (url,options={})=>{
  const params=JSON.parse(options.body||'{}')
  if(url.includes('telegram.org')) {
    let result=true
    if(url.endsWith('getMe')) result={username:'ExampleBot'}
    if(url.endsWith('getManagedBotToken')) result='fake'
    if(url.endsWith('sendMessage')) sent.push(params)
    if(url.endsWith('getChat')) result={id:-100201,type:'channel',title:'Рассылка'}
    if(url.endsWith('getChatMember')) result=params.user_id===7?{status:role}:{can_post_messages:true}
    return response({ok:true,result})
  }
  if(url.includes('openai.com')) {
    modelCalls++
    prompts.push(params.messages)
    if(rateLimited) return new Response('{}',{status:429,headers:{'retry-after':'90'}})
    if(params.messages[1].content.includes('сплайсинг GAA')) {
      return response({choices:[{message:{content:'GAA, GAA gene, Pompe disease, splicing, GAA + Pompe disease + splice site'}}]})
    }
    if(params.messages[1].content==='Краббе') return response({choices:[{message:{content:'GALC, GALC gene'}}]})
    return response({choices:[{message:{content:params.messages[0].content.startsWith('Translate')?'ARSA, MLD, ARSA gene, metachromatic leukodystrophy':'Краткий обзор. Результат.'}}]})
  }
  if(url.includes('export.arxiv.org')) return blankArxiv()
  if(url.includes('esearch')) return response({esearchresult:{count:'1',idlist:['123']}})
  if(url.includes('efetch')) return new Response('<PubmedArticle><PMID>123</PMID><ArticleTitle>ARSA test</ArticleTitle><AbstractText>science</AbstractText><ArticleId IdType="doi">10.1/abc</ArticleId></PubmedArticle>')
  if(url.includes('ebi.ac.uk')) return response({resultList:{result:[{id:'123',source:'MED',title:'ARSA study',doi:'10.1/ABC'}]}})
  if(url.includes('biorxiv.org')) return response({messages:[{status:'ok',total:1}],collection:[{title:'ARSA gene preprint',doi:'10.1/pre'}]})
  throw Error('unexpected service')
}
async function event(id,update) {
  const request=new Request('https://pilot.workers.dev/bot/'+id,{method:'POST',
    headers:{'X-Telegram-Bot-Api-Secret-Token':await hookSecret(env,id)},
    body:JSON.stringify({update_id:++count,...update})})
  assert.equal((await worker.fetch(request,env)).status,200)
}
const say=(text,owner=7)=>event('42',{message:{chat:{id:owner,type:'private'},from:{id:owner},text,message_id:1}})
async function drain() {
  let n=0
  while(queue.length) {
    assert.ok(++n<80)
    advanceGate()
    await processJob(env,queue.shift())
  }
}
try {
  assert.equal((await worker.fetch(new Request('https://example.org/bot/manager'),env)).status,403)
  const cipher=await secret(env,42,'demo')
  assert.equal(await secret(env,42,cipher,true),'demo')
  await assert.rejects(secret(env,43,cipher,true))
  assert.equal(next('06:00 Europe/Moscow',Date.UTC(2026,1,1)),Date.UTC(2026,1,1,3))
  await event('manager',{managed_bot:{user:{id:7},bot:{id:42,username:'PersonalBot'}}})
  const size=sent.length
  await say('/start',9)
  assert.equal(sent.length,size)
  await say('/start setup')
  assert.match(sent.at(-1).text,/Добро пожаловать.*sleep quality \+ exercise.*\/help/s)
  assert.deepEqual(sent.at(-1).reply_markup.keyboard.flat(),['OpenAI','Anthropic','Gemini','Groq','Cloudflare Workers AI','Без ИИ'])
  await say('/start')
  assert.doesNotMatch(sent.at(-1).text,/Добро пожаловать/)
  await say('/help',9)
  assert.equal(sent.length,size+2)
  await say('/help')
  assert.match(sent.at(-1).text,/Добро пожаловать/)
  assert.equal(sent.at(-1).reply_markup,undefined)
  console.log('OK · welcome once, owner-only help, keep onboarding buttons')
  for(const s of ['OpenAI','sk-'+'x'.repeat(26),'Описать интересы','Отмена','Описать интересы','МЛД','Принять','06:00 Europe/Moscow','5','Единый дайджест','Да','Стандартный','Пропустить']) await say(s)
  async function regular(ids) {
    for(const id of ids) db.prepare('UPDATE feeds SET due=1 WHERE id=?').run(id)
    await schedule(env)
  }
  await regular(['42'])
  assert.ok(sent.some(m=>m.text.includes('Ищу статьи о связи физической активности')))
  assert.equal(queue.length,1)
  await drain()
  assert.equal(modelCalls,2)
  assert.equal(db.prepare("SELECT count(*) n FROM papers WHERE state='sent'").get().n,2)
  assert.ok(sent.some(m=>m.text.includes('Краткий обзор')))
  await regular(['42'])
  await drain()
  assert.equal(modelCalls,2)
  {
    const saved=globalThis.fetch
    const requests=[]
    globalThis.fetch=async url=>{
      requests.push(new URL(url).searchParams)
      return response({esearchresult:{count:'0',idlist:[]},resultList:{result:[]}})
    }
    const dates={start:'2020-01-01',end:'2023-12-31',cursor:0}
    for(const stage of [0,1,2]) await page({...dates,stage,archive:dates},['GAA gene'])
    for(const stage of [0,1]) await page({...dates,stage},['GAA gene'])
    assert.ok(requests[0].get('term').includes('2020/01/01:2023/12/31[dp]'))
    assert.equal(requests[0].get('sort'),'relevance')
    assert.equal(requests[0].get('retmax'),'50')
    assert.equal(requests[1].get('pageSize'),'50')
    assert.ok(requests[1].get('query').includes('FIRST_PDATE:[2020-01-01 TO 2023-12-31]'))
    assert.ok(requests[2].get('query').includes('SRC:PPR'))
    assert.ok(requests[3].get('term').endsWith('[crdt]'))
    assert.ok(requests[4].get('query').includes('FIRST_IDATE'))
    globalThis.fetch=saved
  }
  const anchor=Date.UTC(2026,11,14,3)
  assert.deepEqual(range('7 дней',anchor),{start:'2026-12-08',end:'2026-12-14'})
  assert.equal(range('3 года',anchor).start,'2023-12-15')
  assert.equal(range('Месяц',Date.UTC(2024,2,31)).start,'2024-03-01')
  assert.throws(()=>range('2025-02-29 2026-01-01',anchor))
  assert.throws(()=>range('2026-01-01 2025-01-01',anchor))
  for(const v of ['Расписание','Раз в неделю','06:00 Europe/Moscow']) await say(v)
  const current=()=>db.prepare("SELECT config,due,last_ok FROM feeds WHERE id='42'").get()
  const before=current()
  const weekly=JSON.parse(before.config)
  assert.equal(weekly.every,7)
  assert.equal(following(weekly,anchor,anchor+1000,next),Date.UTC(2026,11,21,3))
  assert.equal(following({schedule:'06:00 Europe/Amsterdam',every:7},Date.UTC(2026,2,25,5),Date.UTC(2026,2,25,6),next),Date.UTC(2026,3,1,4))
  assert.equal(watchStart(weekly,null,anchor),'2026-12-07')
  assert.equal(watchStart(weekly,anchor-86400000,anchor),'2026-12-07')
  assert.equal(watchStart(weekly,Date.UTC(2026,11,1),anchor),'2026-11-30')
  const ranking={pages:0}
  rankBatch(ranking,[{title:'Other',abstract:'ARSA',aliases:['a']},{title:'ARSA variants',abstract:'',aliases:['b']}],['ARSA'],5)
  assert.equal(ranking.picks[0].title,'ARSA variants')
  for(const v of ['Подборка сейчас','Свой период','2020-01-01 2023-12-31','Стандартный']) await say(v)
  assert.equal(queue.length,1)
  await drain()
  assert.match(sent.at(-1).text,/2020-01-01 — 2023-12-31/)
  assert.match(sent.at(-1).text,/ARSA test/)
  assert.deepEqual(current(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM papers').get().n,2)
  await say('/now')
  await say('5 лет')
  await say('Стандартный')
  await drain()
  assert.match(sent.at(-1).text,/ARSA test/)
  assert.deepEqual(current(),before)
  console.log('OK · independent manual searches, relevance, calendar, weekly coverage, DST')
  for(const s of ['Каналы','Подключить канал','@test','Лимит','1','Возобновить']) await say(s)
  db.exec('UPDATE feeds SET due=1 WHERE id LIKE '+"'42/%'")
  await schedule(env)
  await drain()
  const posted=sent.filter(m=>m.chat_id===-100201)
  assert.equal(posted.length,1)
  assert.ok(!posted[0].reply_markup)
  for(const s of ['Формат','Каждая статья отдельно','Два изображения']) await say(s)
  assert.equal(JSON.parse(db.prepare("SELECT config FROM feeds WHERE id='42/-100201'").get().config).images,2)
  assert.equal(JSON.parse(db.prepare("SELECT config FROM feeds WHERE id='42'").get().config).format,'digest')
  await say('К меню канала')
  assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Настройки канала'))
  await say('Опубликовать выпуск')
  await say('7 дней')
  await say('Стандартный')
  assert.equal(queue.length,0)
  assert.match(sent.at(-1).text,/Опубликовать в/)
  await say('Отмена')
  await say('Настройки канала')
  assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Отключить канал'))
  role='administrator'
  db.exec("UPDATE feeds SET due=1 WHERE id='42/-100201'")
  await schedule(env)
  await drain()
  assert.equal(sent.filter(m=>m.chat_id===-100201).length,1)
  assert.equal(db.prepare("SELECT due FROM feeds WHERE id='42/-100201'").get().due,null)
  for(const s of ['Личная лента','Удалить данные','Удалить']) await say(s)
  assert.equal(db.prepare('SELECT count(*) n FROM papers').get().n,0)
  const callsBefore=modelCalls
  for(const s of ['/start','Вручную без ИИ']) await say(s)
  assert.match(sent.at(-1).text,/Пример.*sleep quality/s)
  await say('ARSA, GALC')
  assert.match(sent.at(-1).text,/Europe.Moscow/)
  await say('6 ч')
  await say('2')
  await say('Единый дайджест')
  await say('Без обзора')
  assert.match(sent.at(-1).text,/первую подборку/)
  await say('Пропустить')
  assert.deepEqual(sent.at(-1).reply_markup.keyboard.flat(),['Подборка сейчас','Настройки','Каналы'])
  await say('Настройки')
  assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Расписание'))
  assert.ok(!sent.at(-1).reply_markup.keyboard.flat().includes('Каналы'))
  assert.equal(sent.at(-1).text.split('ARSA').length,2)
  assert.deepEqual(sent.at(-1).reply_markup.keyboard[0],['Поисковые выражения'])
  await say('Поисковые выражения')
  assert.match(sent.at(-1).text,/Текущие теги/)
  await say('Krabbe disease')
  for(const s of ['Удалить данные','Удалить','/start','Anthropic','sk-ant-'+'x'.repeat(26)]) await say(s)
  assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Ввести теги'))
  await say('Ввести теги')
  assert.match(sent.at(-1).text,/Пример.*sleep quality/s)
  for(const s of ['ARSA; GALC','12 ч','3','Единый дайджест','Да','Стандартный','Пропустить']) await say(s)
  assert.equal(modelCalls,callsBefore)
  const config=JSON.parse(db.prepare("SELECT config FROM feeds WHERE id='42'").get().config)
  assert.deepEqual(config.tags,['ARSA','GALC'])
  assert.equal(config.summary,true)
  assert.ok(db.prepare("SELECT due FROM feeds WHERE id='42'").get().due)
  async function sample(size,length,abstract='') {
    const before=sent.length
    const insert=db.prepare("INSERT INTO papers(feed,created,title,source,url,abstract) VALUES('42',?,?,'PubMed','https://example.org',?)")
    for(let i=1;i<=size;i++) insert.run(i,'Study '+i+' '+'а'.repeat(length),abstract)
    const job=JSON.stringify({stage:4,end:'2026-12-14',left:size,errors:[],manual:true,restore:1})
    db.prepare("UPDATE feeds SET due=1, job=? WHERE id='42'").run(job)
    await schedule(env)
    await drain()
    return sent.slice(before).map(m=>m.text)
  }
  await say('Лимит')
  await say('10')
  const compact=await sample(10,30)
  assert.equal(compact.length,1)
  assert.match(compact[0],/Статей в выпуске: 10/)
  assert.match(compact[0],/10\. Study 10 /)
  const long=await sample(10,550)
  assert.equal(long.length,2)
  assert.ok(long.every(s=>s.length<=4096))
  assert.deepEqual([...long.join('').matchAll(/(\d+)\. Study /g)].map(m=>Number(m[1])),[1,2,3,4,5,6,7,8,9,10])
  await say('Формат')
  await say('Каждая статья отдельно')
  await say('Без изображений')
  assert.equal((await sample(10,40)).length,10)
  await say('Формат')
  await say('Единый дайджест')
  for(const s of ['Ключ и провайдер','OpenAI','sk-'+'x'.repeat(26)]) await say(s)
  { const stub=globalThis.fetch
  const fixture={pmcid:'PMC987',version:1,is_pmc_openaccess:true,license_code:'CC BY',media_urls:['a.jpg','b.jpg','c.jpg']}
  const xml='<article-meta><surname>Test</surname><permissions><license xlink:href="https://creativecommons.org/licenses/by/4.0/"/></permissions></article-meta>'+
    '<fig><caption>Pedigree</caption><graphic xlink:href="a"/></fig>'+
    '<fig><label>Figure 4</label><caption>Results</caption><graphic xlink:href="b.jpg"/></fig>'+
    '<fig><caption>Adapted from another author</caption><graphic xlink:href="c.jpg"/></fig>'
  const data=extract(fixture,xml)
  assert.equal(data.items.length,2)
  assert.equal(data.items[0].label,'')
  assert.equal(data.items[1].label,'Figure 4')
  assert.equal(extract({...fixture,license_code:'CC BY-NC-ND'},xml),null)
  assert.equal(extract({...fixture,is_retracted:true},xml),null)
  assert.equal(extract(fixture,xml.replace('by/','by-nc/')),null)
  const calls=[]
  let status=200
  globalThis.fetch=async (url,options)=>{
    if(url.endsWith('.json')) return response(fixture)
    if(url.endsWith('.xml')) return new Response(xml)
    if(url.includes('openai.com')) return response({choices:[{message:{content:'[{"index":2,"caption":"Результаты"}]'}}]})
    if(url.endsWith('.jpg')) return new Response(new Uint8Array([255,216,255,1]))
    if(url.includes('ebi.ac.uk')) return response({resultList:{result:[{pmid:'43177870',doi:'10.1080/19420862.2026.2773817'}]}})
    if(url.includes('idconv')) return response({records:[{status:'error',errmsg:'Identifier not found in PMC'}]})
    if(options.body instanceof FormData) {
      const fields=Object.fromEntries(options.body)
      if(fields.media) {
        fields.media=JSON.parse(fields.media)
        assert.equal(fields.media[1].media,'attach://file1')
        assert.equal(fields.file1.type,'image/jpeg')
      }
      calls.push(fields)
    } else calls.push(JSON.parse(options.body))
    if(status!==200&&!url.endsWith('sendMessage')) return new Response('{}',{status})
    return response({ok:true,result:true})
  }
  const profile=JSON.parse(db.prepare("SELECT profile FROM bots WHERE id='42'").get().profile)
  const paper=db.prepare("SELECT * FROM papers WHERE feed='42' LIMIT 1").get()
  db.prepare("INSERT INTO aliases VALUES ('42','pmcid:PMC987',?)").run(paper.id)
  const selected=await illustrations(env,{id:'42',bot:'42'},profile,paper,1)
  await postArticle('fake',7,'Article',selected)
  assert.equal(calls.at(-1).photo.type,'image/jpeg')
  assert.match(calls.at(-1).caption,/Figure 4 · ИИ · Результаты/)
  await postArticle('fake',7,'Article\nИИ · '+'я'.repeat(1000),data)
  assert.equal(calls.at(-1).media.length,2)
  assert.ok(calls.at(-1).media[0].caption.length<=1024)
  assert.match(calls.at(-1).media[0].caption,/CC BY/)
  status=400
  await postArticle('fake',7,'Fallback',data)
  assert.equal(calls.at(-1).text,'Fallback')
  status=500
  const n=calls.length
  await assert.rejects(postArticle('fake',7,'No duplicate',data))
  assert.equal(calls.length,n+1)
  status=200
  await checkFigures('fake',7,'43177870',{format:'separate',images:2})
  assert.match(calls.at(-1).text,/не найдена запись в PMC/)
  assert.match(calls.at(-1).text,/2773817/)
  assert.equal(calls.at(-1).chat_id,7)
  globalThis.fetch=stub }
  console.log('OK · figures, missing labels, licenses, AI captions, albums, fallback, channel isolation')
  const beforeReviews=modelCalls
  assert.equal((await sample(10,20,'summary')).length,1)
  assert.equal(modelCalls-beforeReviews,10)
  // Two independent users can happen to submit the same key.
  const second=text=>event('88',{message:{chat:{id:99,type:'private'},from:{id:99},text,message_id:7}})
  const profile=id=>JSON.parse(db.prepare('SELECT profile FROM bots WHERE id=?').get(id).profile)
  const feed=id=>JSON.parse(db.prepare('SELECT config FROM feeds WHERE id=?').get(id).config)
  const shared='sk-'+'x'.repeat(26)
  await event('manager',{managed_bot:{user:{id:99},bot:{id:88,username:'SecondBot'}}})
  const start=sent.length
  for(const s of ['/start','OpenAI',shared,'Описать интересы','Краббе','Принять','12 ч','5','Единый дайджест','Да','Стандартный','Пропустить']) await second(s)
  assert.deepEqual(feed('88').tags,['GALC gene'])
  assert.deepEqual(feed('42').tags,['ARSA','GALC'])
  assert.equal(feed('42').limit,10)
  assert.equal(feed('88').limit,5)
  assert.notEqual(profile('42').key,profile('88').key)
  assert.equal(await secret(env,'88',profile('88').key,true),shared)
  await assert.rejects(secret(env,'42',profile('88').key,true))
  assert.ok(sent.slice(start).every(m=>m.chat_id===99 && !m.text.includes(shared)))
  assert.deepEqual(prompts.at(-1).slice(1),[{role:'user',content:'Краббе'}])
  const calls=modelCalls
  await second('/settings')
  assert.deepEqual(sent.at(-1).reply_markup.keyboard[0],['Описание интересов (ИИ)','Поисковые выражения'])
  await Promise.all([say('Темы'),second('Описание интересов (ИИ)')])
  await Promise.all([say('МЛД'),second('Краббе')])
  assert.equal(modelCalls,calls+2)
  assert.deepEqual(profile('42').suggested,['ARSA gene','metachromatic leukodystrophy'])
  assert.deepEqual(profile('88').suggested,['GALC gene'])
  await Promise.all([say('Принять'),second('Принять')])
  await regular(['42','88'])
  await drain()
  for(const id of ['42','88']) {
    assert.equal(db.prepare("SELECT count(*) n FROM aliases WHERE feed=? AND alias='pmid:123'").get(id).n,1)
  }
  assert.ok(sent.some(m=>m.chat_id===99 && m.text.includes('ARSA test')))
  const beforeLimit=modelCalls
  rateLimited=true
  await say('Темы')
  await say('Тест лимита')
  rateLimited=false
  await second('Темы')
  await second('Краббе')
  assert.equal(modelCalls,beforeLimit+1)
  assert.match(sent.at(-1).text,/OpenAI.*HTTP 429/)
  assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Отмена'))
  assert.match(sent.at(-1).text,/Введите до 40 тегов/)
  assert.equal(db.prepare('SELECT count(*) n FROM ai_cooldowns').get().n,1)
  for(const text of ['/cancel','Ключ и провайдер','OpenAI','sk-'+'z'.repeat(26),'Темы','МЛД']) await say(text)
  assert.equal(modelCalls,beforeLimit+2)
  const saved=profile('88').key
  for(const text of ['/cancel','Удалить данные','Удалить']) await say(text)
  assert.equal(profile('88').key,saved)
  assert.deepEqual(feed('88').tags,['GALC gene'])
  assert.equal(db.prepare("SELECT count(*) n FROM aliases WHERE feed='88' AND alias='pmid:123'").get().n,1)
  // Check disease and repeat contexts, including titles from PMIDs 34530085 and 22691228.
  const pompe={title:'Genetic analysis of 76 Spanish Pompe disease patients: Identification of 12 novel pathogenic GAA variants and functional characterization of splicing variants.'}
  const fxn={title:'Complete FXN deletion in a patient with Friedreich’s ataxia.',abstract:'GAA repeat expansion in FXN'}
  assert.ok(matcher(gaaGene)(pompe))
  assert.ok(!matcher(gaaGene)(fxn))
  assert.ok(matcher(gaaRepeat)(fxn))
  assert.ok(!matcher(gaaRepeat)(pompe))
  assert.ok(!matcher(gaaGene)({title:'Guanidinoacetic acid (GAA) supplementation'}))
  assert.ok(matcher(gaaGene)({title:'GAA',abstract:'Deficiency of acid α-glucosidase'}))
  assert.ok(!matcher(['GAA + Pompe disease + splicing'])({title:'GAA in Pompe disease'}))
  assert.ok(matcher(['GAA + Pompe disease + splicing'])(pompe))
  assert.deepEqual(generatedTags('GAA, gene, GAA repeat, GAA gene, GAA + Pompe disease','ген GAA'),['GAA gene','GAA + Pompe disease'])
  assert.deepEqual(generatedTags('GAA, GAA gene, GAA repeat + FXN','экспансия GAA при атаксии Фридрейха'),['GAA repeat + FXN'])
  assert.throws(()=>generatedTags('ARSA, MLD','МЛД'))
  const rules=['GAA gene','GAA + Pompe disease']
  assert.equal(searchExpression(rules,0),'"GAA gene"[tiab] OR ("GAA"[tiab] AND "Pompe disease"[tiab])')
  assert.equal(searchExpression(rules,1),'TITLE_ABS:"GAA gene" OR (TITLE_ABS:"GAA" AND TITLE_ABS:"Pompe disease")')
  for(const text of ['/cancel','Теги','GAA, GALC gene','Ген GAA','Принять']) await second(text)
  assert.deepEqual(feed('88').tags,['GALC gene',...gaaGene])
  for(const text of ['Темы','GAA','Повтор GAA','Принять']) await second(text)
  assert.deepEqual(feed('88').tags,gaaRepeat)
  console.log('OK · contextual phrases, ambiguous symbol clarification, gene and repeat specificity')
  db.exec('DELETE FROM ai_cooldowns')
  const alternatives=splitTags('sleep quality + walking, sleep duration + exercise; daily steps\nphysical activity')
  assert.equal(alternatives.length,4)
  assert.ok(matcher(alternatives)({title:'Daily steps'}))
  assert.ok(matcher(alternatives)({title:'Sleep quality',abstract:'Walking'}))
  assert.ok(!matcher(alternatives)({title:'Sleep quality'}))
  assert.ok(matcher(['sleep quality + exercise | walking'])({title:'Sleep quality and walking'}))
  assert.deepEqual(generatedTags('["rare disease","gene discovery"]','rare'),['rare disease','gene discovery'])
  assert.deepEqual(generatedTags('1. "rare disease"\n2. "gene discovery"','rare'),['rare disease','gene discovery'])
  assert.deepEqual(generatedTags('Поиск генов:\n- gene discovery\n- variant annotation + базы данных','генетика'),['gene discovery'])
  assert.throws(()=>generatedTags('Только русский текст','генетика'),/tagLanguage/)
  assert.throws(()=>generatedTags('a'.repeat(201),'rare'),/tagLength/)
  {
    const original=globalThis.fetch
    const savedFeed=feed('88')
    const topic='Редкие болезни\nТеги: rare disease, gene discovery'
    const long='rare disease + '+ 'a'.repeat(200)
    const skipped=[]
    assert.deepEqual(generatedTags(long+', gene discovery, Gene Discovery','rare',skipped),['Gene Discovery'])
    assert.deepEqual(skipped,[long])
    const full=Array.from({length:6},(_,i)=>String(i)+'a'.repeat(199))
    assert.deepEqual(generatedTags([...full,'rare disease'].join(', '),'rare'),[...full.slice(0,5),'rare disease'])
    const many=Array.from({length:45},(_,i)=>'gene discovery '+i)
    let attempts=0
    globalThis.fetch=(url,options)=>{
      if(!url.includes('api.openai.com')) return original(url,options)
      attempts++
      return response({choices:[{message:{content:many.join(', ')}}]})
    }
    await second('Описание интересов (ИИ)')
    await second(topic)
    assert.equal(profile('88').step,'confirm')
    assert.deepEqual(profile('88').suggested,many.slice(0,40))
    assert.match(sent.at(-1).text,/Не вошло.*· 5.*gene discovery 40/s)
    assert.equal(attempts,1)
    assert.deepEqual(feed('88'),savedFeed)
    await second('Отмена')
    globalThis.fetch=(url,options)=>url.includes('api.openai.com')?new Response('{}',{status:503}):original(url,options)
    await second('Темы')
    await second(topic)
    assert.match(sent.at(-1).text,/OpenAI.*HTTP 503/)
    assert.equal(profile('88').step,'tagRetry')
    await second('Отмена')
    assert.equal(profile('88').pending,undefined)
    assert.equal(profile('88').step,undefined)
    assert.deepEqual(feed('88'),savedFeed)
    await second('Темы')
    await second(topic)
    await second('Мои теги без ИИ')
    assert.deepEqual(profile('88').suggested,['rare disease','gene discovery'])
    await second('Отмена')
    await second('Темы')
    await second(topic)
    globalThis.fetch=original
    await second('Повторить запрос ИИ')
    assert.equal(profile('88').step,'confirm')
    assert.equal(prompts.at(-1)[1].content,topic)
    await second('Отмена')
    assert.deepEqual(feed('88'),savedFeed)
    assert.throws(()=>generatedTags(topic,'Редкие болезни'),/tagLanguage/)
    const combined='Ищу статьи о редких болезнях, диагностике.\n\nТеги: rare disease, gene discovery'
    const bad={...savedFeed,topics:combined,tags:splitTags(combined)}
    const setFeed=config=>db.prepare('UPDATE feeds SET config=? WHERE id=?').run(JSON.stringify(config),'88')
    assert.deepEqual(searchConfig(JSON.stringify(bad)).tags,['rare disease','gene discovery'])
    assert.deepEqual(searchConfig(JSON.stringify(savedFeed)),savedFeed)
    setFeed(bad)
    await second('/settings')
    assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Исправить теги'))
    await second('Исправить теги')
    assert.deepEqual(profile('88').suggested,['rare disease','gene discovery'])
    await second('Принять')
    assert.deepEqual(feed('88').tags,['rare disease','gene discovery'])
    assert.equal(feed('88').topics,combined.split('\n')[0])
    assert.doesNotMatch(sent.at(-1).text,/Исправить теги|Теги · Ищу/)
    await second('Теги')
    await second('Я ищу исследования')
    assert.equal(profile('88').step,'tags')
    await second(combined)
    assert.equal(profile('88').step,'confirm')
    assert.deepEqual(profile('88').suggested,['rare disease','gene discovery'])
    await second('Отмена')
    setFeed(savedFeed)
    console.log('OK · tag retry, provider errors, cancellation and original hints')
  }
  await second('Темы')
  assert.match(sent.at(-1).text,/2000/)
  await second('А'.repeat(2001))
  assert.match(sent.at(-1).text,/2001.*2000.*на 1 симв/)
  await second('Теги: RNA')
  assert.match(sent.at(-1).text,/Перед строкой/)
  await second('Исследования\nТеги: [RNA]')
  assert.match(sent.at(-1).text,/Проверьте строку/)
  assert.equal(profile('88').step,'topics')
  const longTopic='Ищу статьи о сплайсинге. '.repeat(79)+'\nТеги: RNA'
  await second(longTopic.padEnd(1999,' ')+'A')
  assert.match(sent.at(-1).text,/Поисковые выражения.*хотя бы одна строка.*«Принять»/s)
  assert.equal(profile('88').pending.length,2000)
  await second('/cancel')
  await second('Темы')
  await second('Интересует сплайсинг GAA при болезни Помпе.\nТеги: GAA, minigene, RNA sequencing')
  assert.match(sent.at(-1).text,/не вошли дословно: RNA sequencing/)
  const mixed=profile('88').suggested
  assert.ok(matcher(mixed)(pompe))
  assert.ok(matcher(mixed)({title:'GAA gene',abstract:'A minigene study'}))
  assert.ok(!matcher(mixed)({title:'Pompe disease and GAA gene therapy'}))
  assert.ok(!matcher(mixed)(fxn))
  assert.ok(!matcher(mixed)({title:'Unrelated RNA splicing'}))
  for(const stage of [0,1]) {
    const query=searchExpression(mixed,stage)
    assert.ok(query.includes(' AND ') && query.includes(' OR ') && !query.includes('|'))
  }
  await second('Добавить теги')
  assert.match(sent.at(-1).text,/строку/)
  await second('Pompe disease + RNA sequencing\nGAA gene + minigene; Pompe disease + exercise')
  assert.ok(profile('88').suggested.includes('GAA gene + minigene'))
  await second('Принять')
  assert.ok(matcher(feed('88').tags)({title:'RNA sequencing in Pompe disease'}))
  assert.ok(matcher(feed('88').tags)(pompe))
  for(const s of ['/start','Вручную без ИИ','ARSA','Раз в неделю','06:00 Europe/Moscow','5','Единый дайджест','Без обзора','3 года']) await say(s)
  assert.equal(queue.length,1)
  await drain()
  assert.match(sent.at(-1).text,/ARSA test/)
  assert.equal(current().last_ok,null)
  assert.ok(current().due)
  await say('Пауза')
  await say('Главное меню')
  await say('Подборка сейчас')
  await say('Год')
  await drain()
  assert.equal(current().due,null)
  await say('Настройки')
  await say('Расписание')
  await say('Другой интервал')
  await say('5')
  await say('07:30 Europe/Moscow')
  assert.equal(JSON.parse(current().config).every,5)
  assert.equal(current().due,null)
  // Real webhook handlers, mock upstream pages. Repeated IDs span pages and sources.
  {
    const saved=globalThis.fetch
    const edits=[]
    const cursors=[]
    let overlapped=0,active=0
    globalThis.fetch=async (url,options={})=>{
      if(url.includes('telegram.org')) {
        const params=JSON.parse(options.body||'{}')
        if(url.endsWith('getWebhookInfo')) return response({ok:true,result:{url:'https://pilot.workers.dev/bot/42',allowed_updates:['message']}})
        if(url.endsWith('setWebhook')) assert.ok(params.allowed_updates.includes('callback_query'))
        if(url.endsWith('editMessageText')) edits.push(params.text)
        if(url.endsWith('sendMessage')) {
          sent.push(params)
          return response({ok:true,result:{message_id:sent.length}})
        }
        return saved(url,options)
      }
      active++
      overlapped=Math.max(overlapped,active)
      await new Promise(resolve=>setTimeout(resolve,15))
      active--
      if(url.includes('export.arxiv.org')) return blankArxiv()
      if(url.includes('esearch')) return response({esearchresult:{count:'0',idlist:[]}})
      const query=new URL(url).searchParams
      const mark=query.get('cursorMark')
      const pre=query.get('query').includes('SRC:PPR')
      if(!pre) cursors.push(mark)
      const ids=pre?[1,2]:mark==='*'?Array.from({length:15},(_,i)=>i+1):[1,5,14,15,16,17,18,19,20,21,22,23]
      return response({resultList:{result:ids.map(i=>({title:'Paper '+i,source:pre?'PPR':'MED',id:String(i),doi:'10.1234/'+i,abstractText:'Test'}))},nextCursorMark:!pre&&mark==='*'?'second':null})
    }
    const callback=(data,owner=7)=>event('42',{callback_query:{id:'cb'+count,from:{id:owner},message:{message_id:23,chat:{type:'private',id:owner}},data}})
    const button=()=>sent.at(-1).reply_markup?.inline_keyboard?.[0][0]
    const results=from=>sent.slice(from).filter(m=>m.text.startsWith('Подборка статей · ')&&m.text.includes('Статей в выпуске')).flatMap(m=>[...m.text.matchAll(/Paper (\d+)\n/g)].map(x=>Number(x[1])))
    for(const text of ['Лимит','10','Главное меню']) await say(text)
    const begin=sent.length
    await say('/now')
    await say('Год')
    await drain()
    assert.ok(overlapped>=3)
    assert.ok(edits.some(x=>x.includes('Сбор завершён')))
    assert.equal(button().text,'Показать ещё')
    assert.equal(results(begin).length,10)
    const key1=button().callback_data
    await callback(key1,99)
    assert.equal(queue.length,0)
    await Promise.all([callback(key1),callback(key1)])
    assert.equal(queue.length,1)
    await drain()
    const key2=button().callback_data
    assert.notEqual(key1,key2)
    assert.equal(results(begin).length,20)
    await callback(key1)
    assert.equal(queue.length,0)
    await callback(key2)
    await drain()
    assert.equal(button(),undefined)
    assert.equal(results(begin).length,23)
    assert.equal(new Set(results(begin)).size,23)
    assert.deepEqual(cursors,['*','second'])
    assert.equal(current().due,null)
    const cache=()=>db.prepare("SELECT count(*) n FROM continuations WHERE feed='42'").get().n
    const seen=()=>db.prepare("SELECT count(*) n FROM search_keys WHERE feed='42'").get().n
    assert.equal(cache()+seen(),0)
    await say('/now')
    await say('Месяц')
    await drain()
    const stale=button().callback_data
    assert.ok(cache()&&seen())
    await collect(env,Date.now()+86400001)
    assert.equal(cache()+seen(),0)
    await callback(stale)
    assert.equal(queue.length,0)
    assert.equal(db.prepare("SELECT count(*) n FROM papers WHERE state='sent' AND abstract<>''").get().n,0)
    // Simulate timed queue delivery without waiting for wall-clock delays.
    {
      const normal=globalThis.fetch
      const enqueue=env.JOBS.send
      let calls=0,broken=true,empty=false
      const waits=[]
      env.JOBS.send=async (task,opts)=>{
        if(opts?.delaySeconds>1) waits.push(opts.delaySeconds)
        await enqueue(task)
      }
      const flush=async()=>{
        for(let i=0;queue.length;i++) {
          assert.ok(i<60)
          db.prepare("UPDATE feeds SET due=1 WHERE id='42' AND job IS NOT NULL").run()
          advanceGate()
          await processJob(env,queue.shift())
        }
      }
      globalThis.fetch=async (url,options)=>{
        if(url.includes('esearch')) {
          calls++
          if(broken) throw new DOMException('timeout','TimeoutError')
          if(calls===1) return new Response('',{status:429,headers:{'retry-after':'7'}})
        }
        if(empty&&url.includes('europepmc')) return response({resultList:{result:[]}})
        return normal(url,options)
      }
      const start=sent.length
      const pages=cursors.length
      await say('/now');await say('Год');await flush()
      assert.equal(calls,3)
      assert.deepEqual(waits,[3,10])
      assert.equal(cursors.length,pages+1)
      assert.match(sent.at(-1).text,/PubMed — истекло время ожидания/)
      assert.match(sent.at(-1).text,/Europe PMC — 15/)
      const repeat=sent.at(-1).reply_markup.inline_keyboard[1][0].callback_data
      assert.equal(results(start).length,10)
      await callback(repeat,99)
      assert.equal(queue.length,0)
      broken=false
      await callback(repeat);await flush()
      assert.equal(calls,4)
      assert.equal(new Set(results(start)).size,20)
      await callback(repeat)
      assert.equal(queue.length,0)
      empty=true;calls=0
      await say('/now');await say('Год');await flush()
      assert.equal(calls,2)
      assert.equal(waits.at(-1),7)
      assert.match(edits.at(-1),/Сбор завершён.*[\s\S]*PubMed — 0/)
      broken=true
      await say('/now');await say('Год');await flush()
      assert.match(button().text,/Повторить поиск/)
      assert.match(sent.at(-1).text,/В этом выпуске · 0/)
      broken=false
      await callback(button().callback_data);await flush()
      assert.equal(cache()+seen(),0)
      assert.equal(current().due,null)
      globalThis.fetch=normal
      env.JOBS.send=enqueue
      console.log('OK · timeout, 429, partial and empty reports, selective retry, pagination, owner and cleanup')
    }
    role='creator'
    for(const text of ['Каналы','Подключить канал','@test']) await say(text)
    const cid='42/-100201'
    for(let i=0;i<13;i++) db.prepare("INSERT INTO papers(feed,created,title,source,url,abstract) VALUES(?,?,?,'Mock','https://example.org','private abstract')").run(cid,i,'Planned '+i)
    db.prepare('UPDATE feeds SET due=1,job=? WHERE id=?').run(JSON.stringify({stage:4,end:'2026-12-14',left:10,errors:[]}),cid)
    await schedule(env)
    await drain()
    const pending=()=>db.prepare("SELECT count(*) n FROM papers WHERE feed=? AND state='new'").get(cid).n
    assert.equal(pending(),3)
    assert.equal(sent.at(-1).chat_id,7)
    const btn=button()
    assert.equal(btn.text,'Показать ещё')
    await callback(btn.callback_data)
    assert.equal(queue.length,0)
    assert.equal(button().text,'Да, опубликовать')
    await callback(button().callback_data)
    await drain()
    assert.equal(pending(),0)
    assert.equal(sent.at(-1).chat_id,-100201)
    assert.ok(sent.filter(x=>x.chat_id===-100201).every(x=>!x.reply_markup))
    console.log('OK · scheduled continuation, channel owner confirmation, clean public posts')
    globalThis.fetch=saved
    console.log('OK · parallel queries, progress, pages 10+10+3, owner, stale click, double tap, cleanup')
  }
  {
    const saved=globalThis.fetch
    const base=()=>JSON.parse(db.prepare("SELECT config FROM feeds WHERE id='42'").get().config)
    const sampleRecord={id:'12345',pmid:'12345',pmcid:'PMC12345',source:'MED',title:'Relevant clinical finding',abstractText:'Quantitative study',firstPublicationDate:'2022-05-01',doi:'10.1234/verified'}
    let web=0,rank=0,refine=0,body=0,fail=false,anthropic=0
    const messages=[]
    globalThis.fetch=async (url,options={})=>{
      const q=JSON.parse(options.body||'{}')
      if(url.includes('telegram.org')) return saved(url,options)
      if(url.includes('export.arxiv.org')) return blankArxiv()
      if(url.includes('esearch')) return response({esearchresult:{count:'0',idlist:[]}})
      if(url.endsWith('/fullTextXML')) {
        body++
        return new Response('<article><body><sec><p>ARSA additional supporting observations in open full text. This passage is present only in the article body.</p></sec></body></article>')
      }
      if(url.includes('ebi.ac.uk')) {
        const query=new URL(url).searchParams.get('query')
        assert.match(query,/FIRST_PDATE/)
        const extra=query.includes('EXT_ID:12345')||query.includes('arylsulfatase A')
        const rows=extra?[sampleRecord,{...sampleRecord,id:'99999',title:'Out of range',firstPublicationDate:'2001-01-01'}]:
          query.includes('SRC:PPR')?[]:[{...sampleRecord,id:'555',pmid:'555',pmcid:null,doi:'10.1234/misc',title:'ARSA minor mention'}]
        return response({resultList:{result:rows}})
      }
      if(url.endsWith('/responses')) {
        web++
        assert.equal(q.tools[0].type,'web_search')
        assert.equal(q.max_tool_calls,2)
        assert.equal(q.store,false)
        return response({output:[{type:'web_search_call',action:{sources:[{url:'https://pubmed.ncbi.nlm.nih.gov/12345/'}]}}]})
      }
      if(url.includes('anthropic.com')&&q.tools) {
        anthropic++
        assert.equal(q.tools[0].max_uses,2)
        return response({content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:'https://pubmed.ncbi.nlm.nih.gov/12345/'}]}]})
      }
      const payload=JSON.parse(q.messages.at(-1).content)
      messages.push(payload)
      let content
      if(payload.papers) {
        rank++
        content=fail?'[180]':JSON.stringify(payload.papers.map(v=>v.title.includes('Relevant')?99:12))
      } else {
        refine++
        content='["arylsulfatase A"]'
      }
      return response({choices:[{message:{content}}],content:[{type:'text',text:content}]})
    }
    assert.deepEqual(identifiers(['https://evil.org/12345/','https://pubmed.ncbi.nlm.nih.gov.evil.org/12345/']),[])
    assert.equal(identifiers(['https://doi.org/10.1000/test','https://pmc.ncbi.nlm.nih.gov/articles/PMC222/']).length,2)
    for(const text of ['Личная лента','Настройки','Ключ и провайдер','OpenAI','sk-'+'t'.repeat(26),'Лимит','1','Режим поиска','Интеллектуальный']) await say(text)
    assert.equal(base().mode,1)
    const add=db.prepare("INSERT INTO papers(feed,created,title,source,url,abstract) VALUES('42',?,?,'PubMed','https://example.org','Study')")
    add.run(1,'Minor'); add.run(2,'Relevant')
    db.prepare("UPDATE feeds SET due=1, job=? WHERE id='42'").run(JSON.stringify({stage:4,left:1,errors:[],end:'2023-12-31'}))
    await schedule(env);await drain()
    assert.equal(db.prepare("SELECT title FROM papers WHERE feed='42' AND state='new'").get().title,'Minor')
    assert.equal(web,0)
    const beforeRank=rank
    const manual=async mode=>{
      for(const v of ['/now','Свой период','2020-01-01 2023-12-31',mode]) await say(v)
      await drain()
    }
    await manual('Стандартный (без ИИ)')
    assert.equal(rank,beforeRank)
    await manual('Интеллектуальный (ИИ для отбора)')
    assert.ok(rank>beforeRank)
    assert.equal(web,0)
    const start=sent.length
    await manual('Глубокий (ИИ для поиска и отбора)')
    assert.equal(base().mode,1)
    assert.equal(web,1)
    assert.equal(refine,1)
    assert.equal(body,1)
    assert.ok(messages.some(p=>p.papers?.some(x=>x.passages?.includes('additional supporting'))))
    assert.ok(sent.slice(start).some(v=>v.text.includes('Relevant clinical finding')))
    assert.ok(!sent.slice(start).some(v=>v.text.includes('Out of range')))
    const data=sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data
    await event('42',{callback_query:{id:'deep',from:{id:7},message:{message_id:4,chat:{type:'private',id:7}},data}})
    await drain()
    assert.match(sent.at(-1).text,/ARSA minor mention/)
    assert.equal(web,1);assert.equal(refine,1)
    fail=true
    const fallback=sent.length
    await manual('Интеллектуальный')
    assert.ok(sent.slice(fallback).some(v=>v.text.includes('базовая сортировка')&&v.text.includes('OpenAI · неверное число или формат оценок')))
    assert.match(deepReport({webEnabled:false,rankFailed:true}),/не подключён.*\n.*пропущен/)
    assert.match(deepReport({webEnabled:true,verified:3,read:2}),/базе · 3.*\n.*PMC · 2/)
    assert.equal(diagnostic({status:429,message:'secret'},{service:'Groq'}),'Groq · лимит запросов или квоты (HTTP 429)')
    assert.doesNotMatch(diagnostic(new Error('secret'),{service:'Gemini'}),/secret/)
    assert.ok(sent.slice(fallback).some(v=>v.text.includes('ARSA minor mention')))
    fail=false
    const p={provider:'Anthropic',key:await secret(env,'42','sk-ant-'+'k'.repeat(26))}
    const urls=await ai(env,'42',p,'{}','web')
    assert.equal(anthropic,1);assert.equal(identifiers(urls).length,1)
    const test=[{title:'Relevant'}]
    await score(env,{bot:'42'},base(),p,test)
    assert.equal(test[0].relevance,99)
    const clicks=async (...actions)=>{for(const t of actions) await say(t)}
    await clicks('/settings','Режим поиска')
    assert.deepEqual(sent.at(-1).reply_markup.keyboard.flat(),['Стандартный (без ИИ)','Интеллектуальный (ИИ для отбора)','Глубокий (ИИ для поиска и отбора)','Отмена'])
    await clicks('Глубокий поиск')
    assert.equal(base().mode,1)
    assert.match(sent.at(-1).text,/расходуют квоту/)
    await clicks('Назад к режимам','Глубокий (ИИ для поиска и отбора)','Включить по расписанию')
    assert.equal(base().mode,2)
    assert.match(sent.at(-1).text,/По расписанию · Глубокий \(ИИ для поиска и отбора\)/)
    const deepTask={stage:5,sourceCount:5,start:'2022-01-01',end:'2022-12-31',left:1,errors:[]}
    const runDeep=async()=>{
      db.prepare("UPDATE feeds SET due=1, job=? WHERE id='42'").run(JSON.stringify(deepTask))
      await schedule(env);await drain()
      assert.equal(db.prepare("SELECT job FROM feeds WHERE id='42'").get().job,null)
    }
    const before=[web,refine,body]
    const from=sent.length
    await runDeep()
    assert.deepEqual([web,refine,body],before.map(n=>n+1))
    assert.ok(sent.slice(from).some(v=>v.text.includes('Relevant clinical finding')))
    assert.equal(db.prepare("SELECT count(*) n FROM aliases WHERE feed='42' AND alias='pmid:12345'").get().n,1)
    const more=sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data
    await event('42',{callback_query:{id:'nextdeep',from:{id:7},message:{message_id:5,chat:{type:'private',id:7}},data:more}})
    await drain()
    assert.deepEqual([web,refine,body],before.map(n=>n+1))
    await runDeep()
    assert.equal(sent.slice(from).filter(v=>v.text.includes('Relevant clinical finding')).length,1)
    assert.ok(!sent.slice(from).some(v=>v.text.includes('Out of range')))
    assert.equal(web,before[0]+2)
    const normal=globalThis.fetch
    globalThis.fetch=(url,options)=>url.includes('api.openai.com')?new Response('{}',{status:429}):normal(url,options)
    add.run(3,'Fallback after quota')
    await runDeep()
    assert.ok(sent.slice(from).some(v=>v.text.includes('Fallback after quota')))
    assert.ok(db.prepare("SELECT due FROM feeds WHERE id='42'").get().due>Date.now())
    db.exec('DELETE FROM ai_cooldowns')
    await clicks('/settings','Режим поиска','Интеллектуальный')
    console.log('OK · scheduled deep confirmation, expansion, PMC, history, pagination and quota fallback')
    globalThis.fetch=saved
    console.log('OK · three search modes, archives, real identifiers only, web limits, passages, provider fallback, continuation')
  }
  {
    const saved=globalThis.fetch
    const sample={id:'111',source:'MED',title:'GAA and exon skipping',abstractText:'Study of Pompe disease.',language:'eng',isOpenAccess:'Y',pubTypeList:{pubType:['Clinical Trial']},meshHeadingList:{meshHeading:[{descriptorName:'Humans'}]}}
    const item=europeRecord(sample)
    assert.ok(accepts(item,{must:['GAA','Pompe disease'],not:['cancer'],human:true,oa:true,lang:'eng',type:'trial',sources:[1]}))
    for(const f of [{not:['GAA']},{must:['Krabbe']},{lang:'rus'},{type:'case'},{sources:[0]}]) assert.ok(!accepts(item,f))
    assert.ok(!accepts(europeRecord({...sample,source:'PPR'}),{noPre:true}))
    assert.ok(!accepts(europeRecord({...sample,meshHeadingList:null}),{human:true}))
    const specimen=(...labels)=>europeRecord({...sample,meshHeadingList:{meshHeading:labels.map(descriptorName=>({descriptorName}))}})
    for(const [record,h,m] of [[item,true,false],[specimen('Mice, Inbred C57BL'),false,true],[specimen('Humans','Mice'),true,true],[specimen('Animals','Rats'),false,false]]) {
      assert.equal(accepts(record,{subject:'human'}),h)
      assert.equal(accepts(record,{subject:'mouse'}),m)
      for(const strictMesh of [false,true]) assert.equal(accepts(record,{subject:'both',strictMesh}),h||m)
      assert.ok(accepts(record,{}))
    }
    assert.match(describe({human:true}),/Объект исследования · Люди/)
    assert.equal(enabled({subject:'both',strictMesh:true},2,true),false)
    for(const i of [2,3,4]) assert.ok(enabled({subject:'human'},i,true))
    assert.ok(accepts({title:'Children with rare disorders'},{subject:'human'}))
    assert.ok(accepts({abstract:'12 patients'},{human:true}))
    assert.ok(!accepts({abstract:'12 patients'},{subject:'human',strictMesh:true}))
    assert.ok(accepts({abstract:'28 patients and murine models'},{subject:'both'}))
    assert.ok(accepts({title:'Analysis',meta:{keywords:'Mus musculus'}},{subject:'mouse'}))
    assert.ok(!accepts({abstract:'non-human primates'},{subject:'human'}))
    assert.ok(accepts({abstract:'Patients with a rare disease'},{subject:'both'}))
    assert.ok(accepts({title:'Modelling disease in mice'},{subject:'both'}))
    assert.ok(!accepts({title:'Analysis in zebrafish'},{subject:'both'}))
    assert.ok(!accepts({abstract:'Patients with a rare disease'},{subject:'both',strictMesh:true}))
    for(const title of ['zebrafish study','rat study']) assert.ok(accepts({title},{subject:['rat','zebrafish']}))
    assert.ok(!accepts({title:'mouse study'},{subject:['rat','zebrafish']}))
    const sampleReport={totals:[72,18,0,0],count:77,buffer:[],issues:{0:{reason:'HTTP 429'},1:{reason:'тайм-аут'}}}
    const details=breakdown(sampleReport,{subject:'human',strictMesh:true})
    for(const name of ['bioRxiv','medRxiv','arXiv']) assert.ok(details.includes('⏸ '+name+' — строгий MeSH · Люди'))
    assert.match(breakdown(sampleReport,{subject:'human'}),/✅ arXiv — 0/)
    assert.deepEqual(counts(sampleReport,17).map(s=>Number(s.split(' · ')[1])),[90,77,60,17,0])
    assert.match(breakdown({...sampleReport,servers:[5,9,2]},{}),/bioRxiv .* — 5[\s\S]*medRxiv .* — 9/)
    assert.match(breakdown(sampleReport,{sources:[0]}),/⏸ Europe PMC — не выбран/)
    assert.match(breakdown(sampleReport,{noPre:true}),/⏸ arXiv — препринты исключены/)
    const custom={subject:['zebrafish','Danio rerio']}
    assert.ok(enabled(custom,3))
    assert.ok(accepts({title:'Study in DANIO rerio'},custom))
    assert.ok(accepts({abstract:'Zebrafish.'},custom))
    assert.ok(accepts(specimen('Zebrafish'),custom))
    assert.ok(!accepts({title:'zebrafishes'},custom))
    const sorted=bm25([{title:'Other study',abstract:'One ARSA mention'},{title:'ARSA splicing',abstract:'An ARSA splicing study'}],['ARSA + splicing'])
    assert.equal(sorted[0].title,'ARSA splicing')
    assert.ok(sorted[0].lexical>sorted[1].lexical&&sorted[0].lexical<=100)
    const result='RESULTS: ARSA was measured in this cohort. CONCLUSIONS: These results need validation.'
    assert.equal(excerpt('BACKGROUND: Some background material. '+result),result)
    assert.equal(excerpt(''),'')
    const plainText='One short introduction sentence. The main finding concerns splicing. The second finding also concerns splicing.'
    assert.ok(excerpt(plainText,['splicing']).includes('splicing'))
    let aiCalls=0
    const links=[]
    globalThis.fetch=async (url,opt={})=>{
      if(url.includes('telegram.org')) return saved(url,opt)
      if(url.includes('openai.com')||url.includes('anthropic.com')) {aiCalls++;throw Error('paid')}
      if(url.includes('genenames.org')) return response({response:{docs:[{symbol:'ARSA',status:'Approved',name:'arylsulfatase A',alias_symbol:['ASA']}]}})
      if(url.includes('ols4/')) return response({response:{docs:[{iri:'http://id.nlm.nih.gov/mesh/D006009',label:'Glycogen Storage Disease Type II',related_synonyms:['Pompe Disease']}]}})
      if(url.includes('lookup/details')) return response({terms:[{label:'Glycogen Storage Disease Type II'},{label:'Acid Maltase Deficiency'}]})
      if(url.includes('elink.fcgi')) {
        const name=new URL(url).searchParams.get('linkname')
        links.push(name)
        return response({linksets:[{linksetdbs:[{linkname:name,links:['111','222','333','222']}]}]})
      }
      if(url.includes('efetch.fcgi')) {
        const ids=new URL(url).searchParams.get('id').split(',')
        return new Response(ids.map(id=>'<PubmedArticle><DescriptorName>Humans</DescriptorName><DescriptorName>Mice</DescriptorName><PMID>'+id+'</PMID><ArticleTitle>ARSA study '+id+'</ArticleTitle><PubDate><Year>'+({111:2022,222:2024,333:2018})[id]+'</Year></PubDate><AbstractText NlmCategory="RESULTS">Splicing &#x3b2; was measured independently.</AbstractText><AbstractText NlmCategory="CONCLUSIONS">These results need validation.</AbstractText></PubmedArticle>').join(''))
      }
      if(url.includes('ebi.ac.uk')) return response({resultList:{result:[{...sample,keywordList:{keyword:['lysosomal storage disease']}}]}})
      throw Error(url)
    }
    const expanded=await expandTags(['ARSA gene + Pompe disease'])
    assert.match(expanded.values[0],/arylsulfatase A .* \+ Pompe disease \| Glycogen Storage Disease Type II/)
    assert.equal((await page({seed:'111',kind:'cited',stage:0,cursor:0},[])).rows.length,2)
    assert.ok(links.includes('pubmed_pubmed_citedin'))
    assert.equal((await page({seed:'111',kind:'cited',stage:0,cursor:0,filters:{subject:'both'}},[])).rows.length,2)
    const newer=await page({seed:'111',kind:'newer',stage:0,cursor:0},[])
    assert.deepEqual(newer.rows.map(x=>x.title),['ARSA study 222'])
    assert.match(newer.rows[0].abstract,/RESULTS: Splicing β/)
    const cfg=()=>JSON.parse(current().config)
    for(const t of ['Личная лента','Настройки','Ключ и провайдер','Вручную без ИИ','Теги','ARSA gene','Синонимы']) await say(t)
    assert.match(sent.at(-1).text,/arylsulfatase A/)
    assert.deepEqual(cfg().tags,['ARSA gene'])
    await say('Сохранить синонимы')
    assert.match(cfg().tags[0],/ASA gene/)
    for(const t of ['Фильтры','Обязательные слова','splicing','Исключаемые слова','cancer, oncology','Тип статьи','Исследования','Источники','1, 2','Порог релевантности','30','Применить фильтры']) await say(t)
    assert.equal(cfg().filters.type,'research')
    assert.equal(cfg().filters.minimum,30)
    assert.deepEqual(cfg().filters.sources,[0,1])
    assert.deepEqual(cfg().filters.not,['cancer','oncology'])
    for(const t of ['Фильтры','Объект исследования']) await say(t)
    assert.deepEqual(sent.at(-1).reply_markup.keyboard.flat(),['Все объекты','Люди','Мыши','Люди или мыши','Свой вариант','Отмена'])
    for(const t of ['Люди и мыши','Применить фильтры']) await say(t)
    assert.equal(cfg().filters.subject,'both')
    assert.match(describe(cfg().filters),/Люди или мыши · Расширенный/)
    for(const t of ['Фильтры','Объект исследования','Люди или мыши','Применить фильтры']) await say(t)
    assert.equal(cfg().filters.subject,'both')
    for(const t of ['Фильтры','Определение объекта','Строгий MeSH','Применить фильтры']) await say(t)
    assert.ok(cfg().filters.strictMesh)
    for(const t of ['Фильтры','Определение объекта','Расширенный','Применить фильтры']) await say(t)
    assert.ok(!cfg().filters.strictMesh)
    for(const t of ['Фильтры','Объект исследования','Свой вариант',',,,']) await say(t)
    assert.match(sent.at(-1).text,/Danio rerio/)
    for(const t of ['zebrafish, Danio rerio','Применить фильтры']) await say(t)
    assert.deepEqual(cfg().filters.subject,custom.subject)
    for(const t of ['Фильтры','Объект исследования','Все объекты','Применить фильтры']) await say(t)
    assert.equal(cfg().filters.subject,undefined)
    assert.equal(cfg().filters.type,'research')
    console.log('OK · research subjects, legacy Humans, mouse strains, both, custom, reset')
    for(const t of ['Фильтры','Сбросить фильтры','Применить фильтры','Обзоры','Выдержка без ИИ','Главное меню','https://pubmed.ncbi.nlm.nih.gov/111/','Похожие статьи']) await say(t)
    assert.equal(queue.length,1)
    await drain()
    assert.ok(sent.some(x=>x.text.includes('Из аннотации · RESULTS: Splicing β')))
    assert.equal(cfg().extract,true)
    assert.ok(!cfg().summary)
    for(const t of ['/similar 111','Добавить теги статьи','1']) await say(t)
    assert.ok(cfg().tags.includes('lysosomal storage disease'))
    assert.equal(aiCalls,0)
    globalThis.fetch=saved
    console.log('OK · BM25, TextRank, original excerpts, HGNC/MeSH preview, filters, ELink, citations, PMID, no paid calls')
  }
  {
    const saved=globalThis.fetch
    const base={stage:4,cursor:0,start:'2021-01-01',end:'2023-12-31',archive:true,filters:{arxiv:['q-bio.GN'],sources:[4]}}
    const q=['ARSA gene | MLD + splicing']
    const entry=(id='2205.12345v1',title='ARSA gene splicing &amp; MLD',date='2022-05-01',cat='q-bio.GN')=>
      `<entry><id>http://arxiv.org/abs/${id}</id><updated>2024-01-01T00:00:00Z</updated>
      <published>${date}T12:15:00Z</published><title>${title}</title>
      <summary>RESULTS: We observed a change in splicing in the study.</summary>
      <category term="cs.LG"/><arxiv:primary_category term="${cat}"/>
      <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.1234/${id.split('v')[0]}</arxiv:doi></entry>`
    const feed=(rows,n=rows.length)=>'<feed><opensearch:totalResults>'+n+'</opensearch:totalResults>'+rows.join('')+'</feed>'
    assert.equal(arxivId('https://arxiv.org/pdf/q-bio/0601001v2.pdf'),'q-bio/0601001')
    assert.equal(arxivId('https://arxiv.org.example/abs/2205.12345'),undefined)
    assert.throws(()=>parseAtom('<feed></feed>',base,paper))
    const xml=feed([entry(),entry('2205.12345v3','Changed title'),entry('2205.12346','Other','2022-05-01','cs.AI'),entry('2101.12345','Old','2020-12-31')],6)
    const result=parseAtom(xml,base,paper)
    assert.equal(result.next,4)
    assert.equal(result.rows.length,2)
    assert.equal(result.rows[0].title,'ARSA gene splicing & MLD')
    assert.ok(result.rows[0].aliases.includes('doi:10.1234/2205.12345'))
    assert.equal(result.rows[0].meta.date,'2022-05-01')
    const batch={pages:0,picks:[]}
    rankBatch(batch,result.rows,q)
    rankBatch(batch,[paper('Europe PMC','Published article','https://example.org','Text','10.1234/2205.12345')],q)
    assert.equal(batch.picks.length,1)
    assert.ok(batch.picks[0].aliases.includes('arxiv:2205.12345'))
    for(const filters of [{noPre:true},{human:true,strictMesh:true},{subject:'both',strictMesh:true},{sources:[1,3]},{type:'trial'},{lang:'eng'}]) assert.ok(!enabled(filters,4,true))
    const requests=[]
    let contents=xml
    globalThis.fetch=async (url,opt)=>{
      if(url.includes('telegram.org')) return saved(url,opt)
      if(!url.startsWith('https://export.arxiv.org/api/query?')) throw Error('unexpected service '+url)
      requests.push(new URL(url).searchParams)
      return new Response(contents)
    }
    advanceGate()
    const pair=await Promise.allSettled([page(base,q,env),page(base,q,env)])
    assert.equal(pair.filter(x=>x.reason?.gate).length,1)
    assert.equal(pair.find(x=>x.value).value.rows.length,2)
    assert.equal(requests.length,1)
    assert.equal(requests[0].get('sortBy'),'relevance')
    const expr=requests[0].get('search_query')
    for(const part of ['ti:"ARSA gene"','abs:"MLD"','cat:q-bio.GN','submittedDate:[202101010000 TO 202312312359]']) assert.ok(expr.includes(part))
    await assert.rejects(page(base,q,env),e=>e.gate&&e.retry>=3)
    const cfg=()=>JSON.parse(current().config)
    for(const t of ['Настройки','Фильтры','Источники','5','Категории arXiv','q-bio.GN, cs.LG','Применить фильтры']) await say(t)
    assert.deepEqual(cfg().filters.sources,[4])
    assert.deepEqual(cfg().filters.arxiv,['q-bio.GN','cs.LG'])
    contents=feed([entry(),entry('2205.12345v3','Changed title'),entry('2205.12346','ARSA gene splicing')])
    const start=sent.length
    for(const t of ['Лимит','1','Главное меню','/now','Свой период','2021-01-01 2023-12-31']) await say(t)
    await drain()
    const next=sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data
    await event('42',{callback_query:{id:'arxiv',from:{id:7},message:{message_id:4,chat:{type:'private',id:7}},data:next}})
    await drain()
    const posts=sent.slice(start).filter(x=>x.text.includes('PDF · https://arxiv.org/pdf/'))
    assert.equal(posts.length,2)
    assert.ok(posts.every(x=>x.text.includes('Из аннотации')&&x.text.includes('https://arxiv.org/abs/')))
    assert.equal(posts.filter(x=>x.text.includes('/abs/2205.12345')).length,1)
    const today=new Date().toISOString().slice(0,10)
    const runFeed=async (id,title)=>{
      contents=feed([entry(id,title,today)])
      db.prepare("UPDATE feeds SET due=1 WHERE id='42'").run()
      await schedule(env);await drain()
      assert.equal(requests.at(-1).get('sortBy'),'submittedDate')
    }
    const before=sent.length
    await runFeed('2212.12345v1','First version ARSA')
    await runFeed('2212.12345v2','Second version ARSA')
    assert.equal(sent.slice(before).filter(x=>x.text.includes('/pdf/2212.12345')).length,1)
    // A failed source must not abort the current batch or disable the next run.
    {
      const fixture=globalThis.fetch
      let failures=0,slow=false
      const config={...cfg(),limit:5,filters:{sources:[0,4]}}
      const configure=value=>db.prepare("UPDATE feeds SET config=? WHERE id='42'").run(JSON.stringify(value))
      const previous=cfg()
      configure(config)
      contents=feed([entry('2205.88888','ARSA remaining hit',today)])
      globalThis.fetch=async (url,opt)=>{
        if(url.includes('esearch')) {
          failures++
          return slow?new Response('',{status:429,headers:{'retry-after':'120'}}):new Response('',{status:503})
        }
        return fixture(url,opt)
      }
      const flush=async()=>{
        for(let i=0;queue.length;i++) {
          assert.ok(i<40)
          advanceGate()
          db.prepare("UPDATE feeds SET due=1 WHERE id='42' AND job IS NOT NULL").run()
          await processJob(env,queue.shift())
        }
      }
      const from=sent.length
      await regular(['42']);await flush()
      assert.equal(failures,3)
      assert.ok(sent.slice(from).some(m=>m.text.includes('/pdf/2205.88888')))
      assert.ok(sent.slice(from).some(m=>m.text.includes('Неполная подборка')&&m.text.includes('PubMed')))
      assert.ok(current().due)
      slow=true
      const recent=sent.length
      await say('/now');await say('7 дней');await flush()
      assert.equal(failures,4)
      assert.ok(sent.slice(recent).some(m=>m.text.includes('/pdf/2205.88888')))
      assert.match(sent.at(-1).text,/HTTP 429/)
      assert.deepEqual(cfg().filters.sources,[0,4])
      configure(previous)
      globalThis.fetch=fixture
      console.log('OK · scheduled 503 isolated after 3 requests, manual 429 skipped, other results preserved')
    }
    const standardFetch=globalThis.fetch
    let scored=0,webCalls=0
    globalThis.fetch=async (url,opt)=>{
      if(url.includes('openai.com')) {
        const payload=JSON.parse(opt.body)
        if(url.endsWith('/responses')) {
          webCalls++
          assert.deepEqual(payload.tools[0].filters.allowed_domains,['arxiv.org'])
          return response({output:[{type:'web_search_call',action:{sources:[{url:'https://arxiv.org/pdf/2205.12345v1'}]}}]})
        }
        const items=JSON.parse(payload.messages.at(-1).content).papers
        if(items) scored++
        return response({choices:[{message:{content:items?JSON.stringify(items.map(()=>80)):'["splicing"]'}}]})
      }
      return standardFetch(url,opt)
    }
    contents=feed([entry()])
    for(const t of ['Настройки','Ключ и провайдер','OpenAI','sk-'+'v'.repeat(26),'Главное меню']) await say(t)
    for(const mode of ['Интеллектуальный','Глубокий поиск']) {
      const n=sent.length
      for(const t of ['/now','Свой период','2021-01-01 2023-12-31',mode]) await say(t)
      await drain()
      assert.equal(sent.slice(n).filter(x=>x.text.includes('/pdf/2205.12345')).length,1)
    }
    assert.equal(webCalls,1)
    assert.equal(scored,2)
    assert.ok(requests.some(r=>r.get('id_list')==='2205.12345'))
    assert.match(requests.at(-1).get('search_query'),/ti:"splicing"/)
    globalThis.fetch=saved
    console.log('OK · arXiv Atom, queries, D1 gate, filters, versions, DOI, PDF, TextRank, more, scheduled')
  }
  {
    const cid='42/-100201'
    const channel=()=>db.prepare('SELECT * FROM feeds WHERE id=?').get(cid)
    const personalBefore=JSON.stringify(current())
    const manager=(text,actor=90)=>event('manager',{message:{from:{id:actor},chat:{id:actor,type:'private'},message_id:1,text}})
    const ownerSteps=async(...values)=>{for(const t of values) await say(t)}
    const steps=async(...values)=>{for(const t of values) await manager(t)}
    const latest=()=>sent.at(-1)
    const join=async()=>{
      await manager('/team')
      const options=latest().reply_markup.keyboard.flat()
      assert.equal(options.length,2)
      assert.ok(options[0].endsWith(cid))
      await manager(options[0])
    }
    await ownerSteps('Личная лента','Каналы','Канал Рассылка -100201','Управление доступом')
    assert.match(latest().text,/Управление доступом/)
    await manager('/id')
    assert.match(latest().text,/90/)
    const invite=async (id,role)=>{
      await ownerSteps('Управление доступом','Добавить пользователя',String(id),role,'Создать приглашение')
      return '/start '+latest().text.match(/start=(team_[a-f0-9]+)/)[1]
    }
    const invitation=await invite(90,'Редактор')
    await manager(invitation,91)
    assert.match(latest().text,/недоступно/)
    await manager(invitation)
    assert.match(latest().text,/Доступ получен/)
    await manager(invitation)
    assert.match(latest().text,/недоступно/)
    await join()
    const originalConfig=channel().config
    const c=JSON.parse(originalConfig)
    c.summary=true;c.images=0;c.format='digest';c.filters={sources:[0]};c.tags=['ARSA']
    db.prepare('UPDATE feeds SET config=?,due=NULL WHERE id=?').run(JSON.stringify(c),cid)
    const savedConfig=channel().config
    for(const text of ['Теги','Фильтры','Расписание','Удалить данные','Управление доступом','Ключ и провайдер','Отключить канал']) {
      await manager(text)
      assert.match(latest().text,/недоступно/)
    }
    assert.equal(channel().config,savedConfig)
    const before=modelCalls
    const start=sent.length
    await steps('Предпросмотр','7 дней','Получить лично')
    await drain()
    assert.ok(sent.slice(start).some(x=>x.chat_id===90&&x.text.includes('ARSA test')))
    assert.ok(!sent.slice(start).some(x=>x.chat_id===-100201))
    await steps('Опубликовать выпуск','7 дней')
    assert.equal(queue.length,0)
    await manager('Да, опубликовать')
    await drain()
    assert.equal(sent.slice(start).filter(x=>x.chat_id===-100201).length,1)
    assert.equal(modelCalls,before)
    await ownerSteps('Список пользователей','Редактор · 90','Изменить права','Администратор','Сохранить права')
    await join()
    await steps('Лимит','4','Теги','ARSA gene + splicing','Фильтры','Источники','1, 5','Применить фильтры','Расписание','7 06:00 Europe/Moscow')
    const edited=JSON.parse(channel().config)
    assert.equal(edited.limit,4)
    assert.equal(edited.every,7)
    assert.deepEqual(edited.filters.sources,[0,4])
    assert.deepEqual(edited.tags,['ARSA gene + splicing'])
    assert.equal(channel().due,null)
    const deepOnly={...edited,summary:false,mode:2}
    db.prepare('UPDATE feeds SET config=? WHERE id=?').run(JSON.stringify(deepOnly),cid)
    await steps('Возобновить','Подтверждаю')
    db.prepare('UPDATE feeds SET config=? WHERE id=?').run(JSON.stringify(edited),cid)
    assert.equal(channel().due,null)
    assert.match(latest().text,/платную/)
    await ownerSteps('Список пользователей','Администратор · 90','Изменить права','Свои права','▫️ Платный ИИ','Проверить права','Сохранить права')
    await join()
    await steps('Возобновить','Подтверждаю')
    assert.ok(channel().due)
    const due=channel().due
    await steps('Опубликовать выпуск','7 дней','С ИИ','Да, опубликовать')
    assert.equal(queue.length,1)
    await ownerSteps('Список пользователей','Свои права · 90','Отозвать доступ','Да, отозвать')
    await drain()
    assert.equal(channel().job,null)
    assert.equal(channel().due,due)
    assert.equal(modelCalls,before)
    assert.equal(sent.slice(start).filter(x=>x.chat_id===-100201).length,1)
    await manager('/team')
    assert.match(latest().text,/Нет доступных/)
    await say('История действий')
    assert.match(latest().text,/Отозван доступ 90/)
    assert.match(latest().text,/90 · Размер выдачи · 4/)
    assert.equal(JSON.stringify(current()),personalBefore)
    const reader=await invite(90,'Читатель')
    await manager(reader)
    await join()
    await manager('Опубликовать выпуск')
    assert.match(latest().text,/недоступно/)
    role='administrator'
    await manager('Предпросмотр')
    assert.match(latest().text,/Доступ не подтверждён/)
    role='creator'
    await ownerSteps('Управление доступом','Список пользователей','Читатель · 90','Изменить права','Свои права','▫️ Темы и теги','▫️ Фильтры','Проверить права','Сохранить права')
    await join()
    assert.deepEqual(latest().reply_markup.keyboard.flat(),['Поисковые выражения','Фильтры','Выбрать канал','К фабрике'])
    for(const action of ['Опубликовать выпуск','Темы с ИИ','Описание интересов (ИИ)','Возобновить','Лимит']) {
      await manager(action)
      assert.match(latest().text,/недоступно|разрешение/)
    }
    await ownerSteps('К меню канала','Пауза')
    await steps('Поисковые выражения','GALC gene','Фильтры','Язык','Английский','Применить фильтры')
    assert.deepEqual(JSON.parse(channel().config).tags,['GALC gene'])
    assert.equal(JSON.parse(channel().config).filters.lang,'eng')
    assert.equal(modelCalls,before)
    const cancelled=await invite(92,'Редактор')
    await ownerSteps('Приглашения','Редактор · 92','Отменить приглашение','Да, отозвать')
    await manager(cancelled,92)
    assert.match(latest().text,/недоступно/)
    const expired=await invite(91,'Администратор')
    await collect(env,Date.now()+86400001)
    await manager(expired,91)
    assert.match(latest().text,/недоступно/)
    await ownerSteps('К меню канала','Отключить канал','Отключить')
    for(const table of ['team_members','team_invites','team_sessions','team_log']) assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE feed=?').get(cid).n,0)
    console.log('OK · team invites, identity, roles, payment gate, private preview, public posts, revocation in flight, audit, cleanup')
  }
  {
    const saved=globalThis.fetch
    const channelId='42/-100901'
    const noKeyConfig={title:'Batch',channel:-100901,tags:['ARSA'],schedule:'06:00 Europe/Moscow',limit:8,format:'digest',filters:{sources:[0]}}
    db.prepare('INSERT INTO feeds(id,bot,config,due) VALUES(?,?,?,?)').run(channelId,'42',JSON.stringify(noKeyConfig),1)
    let searched=0,fetched=0
    const ids=Array.from({length:8},(_,i)=>String(500+i))
    globalThis.fetch=async (url,opt)=>{
      if(url.includes('esearch')) {searched++;return response({esearchresult:{count:'8',idlist:ids}})}
      if(url.includes('efetch')) {fetched++;return new Response(ids.map(id=>'<PubmedArticle><PMID>'+id+'</PMID><ArticleTitle>ARSA '+id+'</ArticleTitle></PubmedArticle>').join(''))}
      return saved(url,opt)
    }
    await regular([channelId]);await drain()
    assert.equal(searched,1);assert.equal(fetched,1)
    assert.equal(db.prepare("SELECT count(*) n FROM papers WHERE feed=? AND state='sent'").get(channelId).n,8)
    db.prepare('DELETE FROM feeds WHERE id=?').run(channelId)
    globalThis.fetch=saved
    const raw1='1234567890abcdef'.repeat(2)+'1234'
    const raw2='abcdef1234567890'.repeat(2)+'abcd'
    let probe=0
    const calls=[]
    const start=sent.length
    const profile=id=>JSON.parse(db.prepare('SELECT profile FROM bots WHERE id=?').get(id).profile)
    const aiKey=profile('42').key
    const gate=bucket=>db.prepare('SELECT * FROM ncbi_gate WHERE bucket=?').get(bucket)
    globalThis.fetch=async (url,opt={})=>{
      if(!url.includes('eutils.ncbi.nlm.nih.gov')) return saved(url,opt)
      const args=new URLSearchParams(opt.body||new URL(url).search)
      assert.equal(opt.redirect,'manual')
      assert.ok(!url.includes('api_key'))
      const key=args.get('api_key')
      if(key) assert.equal(opt.method,'POST')
      calls.push({url,key,params:args})
      if(args.get('term')==='1[uid]') {
        if(key===raw1 && ++probe===1) return new Response('temporary',{status:503})
        if(key==='y'.repeat(36)) return new Response(key,{status:429,headers:{'retry-after':'23'}})
      }
      if(key==='x'.repeat(36)) return new Response('invalid',{status:400})
      if(url.includes('efetch')) return new Response('<PubmedArticle><PMID>202</PMID><ArticleTitle>ARSA test</ArticleTitle></PubmedArticle>')
      if(url.includes('elink')) return response({linksets:[{linksetdbs:[{linkname:'pubmed_pubmed',links:['202']}]}]})
      return response({esearchresult:{count:'1',idlist:args.get('retmax')==='0'?[]:['202']}})
    }
    await say('/settings')
    assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Ключ NCBI'))
    for(const text of ['Ключ NCBI','Добавить ключ NCBI',raw1]) await say(text)
    assert.match(sent.at(-1).text,/проверен и сохранён/)
    assert.equal(profile('42').key,aiKey)
    const cipher=profile('42').ncbiKey
    assert.notEqual(cipher,raw1)
    assert.equal(await secret(env,'ncbi:42',cipher,true),raw1)
    await assert.rejects(secret(env,'ncbi:88',cipher,true))
    await say('Заменить ключ NCBI');await say('x'.repeat(36))
    assert.equal(probe,2)
    assert.match(sent.at(-1).text,/HTTP 400/)
    await say('Заменить ключ NCBI');await say('y'.repeat(36))
    assert.match(sent.at(-1).text,/HTTP 429.*23 с/)
    assert.ok(!sent.at(-1).text.includes('y'.repeat(36)))
    assert.equal(profile('42').ncbiKey,cipher)
    const job={stage:0,archive:true,start:'2025-01-01',end:'2025-12-31',cursor:0}
    await page(job,['ARSA'],env,'42')
    assert.equal(calls.at(-2).params.get('retmax'),'50')
    assert.deepEqual(calls.slice(-2).map(x=>x.key),[raw1,raw1])
    await page({...job,seed:'111',kind:'similar'},[],env,'42')
    assert.deepEqual(calls.slice(-2).map(x=>x.key),[raw1,raw1])
    const b1=await hookSecret(env,'ncbi:'+raw1)
    const b2=await hookSecret(env,'ncbi:'+raw2)
    assert.ok(gate(b1))
    db.prepare('UPDATE ncbi_gate SET blocked_ms=? WHERE bucket=?').run(Date.now()+60000,b1)
    await assert.rejects(page(job,['ARSA'],env,'42'),e=>e.status===429)
    const other=await ncbiClient(env,'88',raw2)
    await other('esearch',{term:'ARSA'})
    assert.ok(gate(b2))
    assert.equal(calls.at(-1).key,raw2)
    await say('Заменить ключ NCBI');await say(raw2)
    assert.equal(await secret(env,'ncbi:42',profile('42').ncbiKey,true),raw2)
    await say('Настройки');await say('Ключ и провайдер');await say('Вручную без ИИ')
    assert.ok(profile('42').ncbiKey)
    await say('Ключ NCBI');await say('Удалить ключ NCBI');await say('Да, удалить ключ NCBI')
    assert.equal(profile('42').ncbiKey,undefined)
    assert.equal(profile('42').key,undefined)
    await page(job,['ARSA'],env,'42')
    assert.equal(calls.at(-1).key,null)
    for(const secretText of [raw1,raw2]) {
      assert.ok(!JSON.stringify(sent.slice(start)).includes(secretText))
      for(const table of ['feeds','bots','ncbi_gate','team_log']) assert.ok(!JSON.stringify(db.prepare('SELECT * FROM '+table).all()).includes(secretText))
    }
    globalThis.fetch=saved
    for(const [provider,credential,host] of [
      ['Gemini','AQ.'+'a'.repeat(48),'generativelanguage.googleapis.com'],
      ['Groq','gsk_'+'b'.repeat(48),'api.groq.com'],
      ['Cloudflare Workers AI','f'.repeat(32)+' '+'c'.repeat(40),'api.cloudflare.com']
    ]) {
      let count=0,fail=true
      globalThis.fetch=async (url,opt)=>{
        if(url.startsWith('https://api.telegram.org/')) return saved(url,opt)
        const token=credential.split(' ').at(-1)
        assert.equal(new URL(url).hostname,host)
        assert.equal(opt.headers.Authorization,'Bearer '+token)
        assert.equal(opt.redirect,'manual')
        assert.ok(!url.includes(token)&&!opt.body.includes(token))
        count++
        if(fail) return new Response('fail',{status:429})
        return response(provider==='Cloudflare Workers AI'?{result:{response:'OK'}}:{choices:[{message:{content:'OK'}}]})
      }
      const before=profile('42').key
      for(const v of ['/settings','Ключ и провайдер',provider,credential]) await say(v)
      assert.equal(profile('42').key,before)
      assert.match(sent.at(-1).text,/квота/)
      fail=false
      await say(credential)
      const active=profile('42')
      assert.equal(active.provider,provider)
      assert.equal(await secret(env,'42',active.key,true),credential)
      assert.ok(!JSON.stringify(active).includes(credential))
      for(const op of [false,true,'rank','figures','refine']) assert.equal(await ai(env,'42',active,op==='rank'?JSON.stringify({papers:[{abstract:'test'}]}):'test',op),'OK')
      assert.deepEqual(await ai(env,'42',active,'test','web'),[])
      assert.equal(count,7)
      assert.ok(!JSON.stringify(sent.slice(start)).includes(credential))
      globalThis.fetch=saved
    }
    await say('/settings')
    assert.ok(sent.at(-1).reply_markup.keyboard.flat().includes('Размер выдачи'))
    for(const v of ['Сервисы ИИ','Сделать основным','Gemini']) await say(v)
    assert.equal(profile('42').provider,'Gemini')
    assert.equal(profile('42').autoAI,false)
    const hosts=[]
    let status=429
    globalThis.fetch=async (url,opt)=>{
      if(url.includes('telegram.org')) return saved(url,opt)
      const host=new URL(url).hostname
      hosts.push(host)
      if(host.includes('googleapis')&&status) return new Response('{}',{status})
      if(host==='api.cloudflare.com') return new Response('{}',{status:429})
      return response({usage:{prompt_tokens:120,completion_tokens:10},choices:[{message:{content:'yes'}}]})
    }
    await assert.rejects(ai(env,'42',profile('42'),'test',true),e=>e.status===429)
    assert.equal(hosts.length,1)
    await say('Включить автопереключение')
    assert.ok(!profile('42').autoAI)
    await say('Разрешить переключение')
    assert.equal(await ai(env,'42',profile('42'),'test',true),'yes')
    assert.deepEqual(hosts,['generativelanguage.googleapis.com','api.cloudflare.com','api.groq.com'])
    assert.equal(profile('42').provider,'Gemini')
    db.exec('DELETE FROM ai_cooldowns')
    status=503
    await assert.rejects(ai(env,'42',profile('42'),'test',true),e=>e.status===503)
    assert.equal(hosts.length,4)
    status=0
    assert.equal(await ai(env,'42',profile('42'),'test',true),'yes')
    assert.equal(hosts.at(-1),'generativelanguage.googleapis.com')
    const stat=db.prepare("SELECT * FROM ai_usage WHERE bot='42' AND provider='Groq'").get()
    assert.equal(stat.backups,1)
    assert.equal(stat.input,120)
    assert.equal(stat.output,10)
    await say('Настройки');await say('Статистика ИИ')
    assert.match(sent.at(-1).text,/резервных запросов 1/)
    for(const v of ['Настройки','Сервисы ИИ','Удалить резерв','Groq','Удалить резервный ключ']) await say(v)
    assert.equal(profile('42').backups.length,1)
    assert.ok(!profile('42').autoAI)
    for(const v of ['Добавить сервис','Groq','gsk_'+'d'.repeat(48)]) await say(v)
    assert.equal(profile('42').backups.length,2)
    assert.equal(profile('42').provider,'Gemini')
    const setWeb=async (...vs)=>{for(const v of ['/settings','Веб-поиск',...vs]) await say(v)}
    const tv='tvly-test-'+'X'.repeat(28)
    let native=0,external=0,rejected=false,cfRank=0,cfRefine=0
    const publication={id:'1976',pmid:'1976',source:'MED',title:'ARSA discovery',abstractText:'ARSA study',firstPublicationDate:'2025-03-01'}
    globalThis.fetch=async (url,opt)=>{
      if(url.includes('telegram.org')) return saved(url,opt)
      const req=JSON.parse(opt?.body||'{}')
      if(url==='https://api.tavily.com/search'){
        external++
        assert.equal(opt.headers.Authorization,'Bearer '+tv)
        assert.equal(opt.redirect,'manual')
        assert.equal(req.search_depth,'basic')
        assert.equal(req.auto_parameters,false)
        assert.equal(req.query,'ARSA')
        if(rejected) return new Response('private response',{status:503})
        return response({results:[{url:'https://pubmed.ncbi.nlm.nih.gov/1976/'},{url:'https://malicious.test/'}]})
      }
      if(url.includes('www.ebi.ac.uk')){
        const query=new URL(url).searchParams.get('query')
        return response({resultList:{result:query.includes('EXT_ID:1976')?[publication,{...publication,pmid:'2001',id:'2001',title:'unverified'}]:[]}})
      }
      if(url.includes('api.cloudflare.com')){
        const fields=req.response_format.json_schema.properties
        if(fields.tags) {
          assert.equal(fields.tags.items.type,'string')
          assert.match(req.messages[0].content,/tags array/)
          return response({result:{response:{tags:['Вот список выражений','gene discovery','variant annotation + software']}}})
        }
        if(fields.scores) {
          cfRank++
          assert.equal(fields.scores.minItems,1)
          return response({success:true,result:{response:{scores:[93]}}})
        }
        assert.ok(fields.queries)
        cfRefine++
        return response({response:{queries:['ARSA gene']}})
      }
      if(url.includes('api.groq.com')&&req.tools) {
        native++
        assert.equal(req.tools[0].type,'browser_search')
        assert.equal(req.tool_choice,'required')
        return response({choices:[{message:{content:'https://pubmed.ncbi.nlm.nih.gov/1976/\nhttps://not-a-source.test/12'}}]})
      }
      assert.ok(url.includes('googleapis')||url.includes('api.groq.com'))
      return response({choices:[{message:{content:'["ARSA gene"]'}}]})
    }
    const runWeb=async()=>{
      const job={start:'2025-01-01',end:'2025-12-31',window:{buffer:[]},errors:[]}
      await expand(env,{bot:'42'},{tags:['ARSA'],filters:{sources:[1]}},job)
      return job
    }
    assert.equal(webService(profile('42')),'')
    await setWeb('Подключить Tavily',tv)
    assert.ok(!JSON.stringify(profile('42')).includes(tv))
    assert.ok(!JSON.stringify(sent.slice(start)).includes(tv))
    const result=await runWeb()
    assert.equal(result.window.verified,1)
    assert.equal(result.window.buffer.length,1)
    assert.equal(result.window.webService,'Tavily')
    rejected=true
    const degraded=await runWeb()
    assert.match(degraded.errors.join(' '),/Tavily · HTTP 503/)
    assert.equal(degraded.errors.length,1)
    rejected=false
    const switchTo=async name=>{for(const v of ['Настройки','Сервисы ИИ','Сделать основным',name]) await say(v)}
    await switchTo('Groq')
    assert.equal(webService(profile('42')),'')
    await setWeb('Включить Groq Search','Разрешить Groq Search')
    assert.equal((await runWeb()).window.verified,1)
    assert.equal(native,1)
    await switchTo('Cloudflare Workers AI')
    await say('/settings')
    await say('Описание интересов (ИИ)')
    await say('Ищу статьи о генетике')
    assert.equal(profile('42').step,'confirm',sent.at(-1).text)
    assert.deepEqual(profile('42').suggested,['gene discovery','variant annotation + software'])
    assert.match(sent.at(-1).text,/Пропущено строк.*1/)
    await say('Отмена')
    const cf=await runWeb()
    assert.equal(cf.window.verified,1)
    assert.equal(cf.errors.length,0)
    await score(env,{bot:'42'},{tags:['ARSA']},profile('42'),cf.window.buffer)
    assert.equal(cf.window.buffer[0].relevance,93)
    assert.deepEqual([external,cfRank,cfRefine],[3,1,1])
    await setWeb('Отключить Tavily')
    assert.equal(profile('42').tavilyKey,undefined)
    assert.equal(webService(profile('42')),'')
    console.log('OK · Groq browser search, Tavily opt-in, source verification, 503 isolation, Cloudflare JSON scoring and refinement')
    for(const v of ['Настройки','Ключ и провайдер','Без ИИ']) await say(v)
    assert.ok(!profile('42').backups&&!profile('42').key)
    globalThis.fetch=saved
    console.log('OK · manual selection, opt-in failover only on 429, primary recovery, stats, deletion')
    console.log('OK · Gemini, Groq, Workers AI, credential isolation, quota errors and web guard')
    console.log('OK · key validation, encryption, key isolation, POST ESearch/EFetch/ELink, cooldown, replacement, deletion')
  }
  for(const [provider,key] of [['OpenAI','sk-'+'o'.repeat(32)],['Anthropic','sk-ant-'+'a'.repeat(32)],['Groq','gsk_'+'g'.repeat(32)],['Gemini','AIza'+'m'.repeat(32)],['Cloudflare Workers AI','f'.repeat(32)+' '+'t'.repeat(40)]]) {
    const p={provider,key:await secret(env,'42',key)}
    let mode='json',requests=[]
    const savedFetch=globalThis.fetch
    globalThis.fetch=async(url,opt)=>{
      const req=JSON.parse(opt.body)
      requests.push(req)
      if(mode==='denied') return new Response('response_format unsupported',{status:403})
      if(mode==='bad') return new Response('invalid request',{status:400})
      if(mode==='fallback'&&requests.length===1) return new Response('json_schema is not supported',{status:400})
      const content=mode==='json'?'{"tags":["sleep quality",null,"walking + sleep","invalid [term]"]}':'sleep quality'
      return response(provider==='Anthropic'?{content:[{type:'text',text:content}]}:provider==='Cloudflare Workers AI'?{result:{response:content}}:{choices:[{message:{content}}]})
    }
    const result=await ai(env,'42',p,'Сон')
    const req=requests[0]
    const schema=provider==='Anthropic'?req.output_config.format.schema:provider==='Cloudflare Workers AI'?req.response_format.json_schema:req.response_format.json_schema.schema
    assert.deepEqual(schema.required,['tags'])
    assert.equal(schema.additionalProperties,false)
    const omitted=[]
    assert.deepEqual(generatedTags(result,'Сон',omitted),['sleep quality','walking + sleep'])
    assert.equal(omitted.invalid,2)
    mode='fallback';requests=[]
    assert.equal(await ai(env,'42',p,'Сон'),'sleep quality')
    assert.equal(requests.length,2)
    assert.ok(!requests[1].response_format&&!requests[1].output_config)
    for(mode of ['denied','bad']){
      requests=[]
      await assert.rejects(ai(env,'42',p,'Сон'))
      assert.equal(requests.length,1)
    }
    globalThis.fetch=savedFetch
  }
  console.log('OK · five tag schemas, partial validity and format fallback')
  console.log('OK · combined interests and hints, synonym groups, preview and manual expansion')
  console.log('OK · duplicate API keys, parallel requests, independent history, 429, rotation and deletion')
  console.log('OK · webhook, encryption, onboarding, search, summaries, deduplication, schedule, private channels, deletion')
} finally {
  globalThis.fetch=original
  db.close()
}
