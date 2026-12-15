import {validGrant,live,audit} from '../telegram/access.mjs'
import {excerpt,bm25} from '../search/free.mjs'
import {scheduledOrder} from '../ai/intelligence.mjs'
import {illustrations,postArticle} from './figures.mjs'
import {searchConfig,one,all,run,next,ai,tokenFor,send,ownerCheck} from '../core.mjs'
import {following,watchStart} from './periods.mjs'
import {collect,search,finish,progress} from './more.mjs'
import {arxivId} from '../search/arxiv.mjs'
import {page,store,sources,retryDelay} from '../search/sources.mjs'
const date=t=>new Date(t).toISOString().slice(0,10)

export async function schedule(env) {
  const now=Date.now()
  if(new Date(now).getUTCMinutes()%15===0) await collect(env,now)
  const due=await all(env,'SELECT id,version FROM feeds WHERE due<=? AND lease<=? ORDER BY due LIMIT 15',now,now)
  if(due.length) await env.JOBS.sendBatch(due.map(body=>({body})))
}

async function deliver(env,row,c,job) {
  const user=await one(env,'SELECT owner,profile FROM bots WHERE id=?',row.bot)
  const p=job.actor&&!job.paid?{}:JSON.parse(user.profile)
  const token=await tokenFor(env,row.bot)
  const notify=text=>send(token,user.owner,text)
  if(job.archive && job.inflight) {
    job.left-=job.inflight
    delete job.inflight
    job.errors.push('доставка не подтверждена')
  }
  const fields="p.*,(SELECT substr(a.alias,7) FROM aliases a WHERE a.paper=p.id AND a.alias LIKE 'arxiv:%' LIMIT 1) AS arxiv"
  const pending=job.archive?job.picks.slice(c.limit-job.left):job.order?
    await all(env,"SELECT "+fields+" FROM json_each(?) j JOIN papers p ON p.id=j.value WHERE p.feed=? AND p.state='new' ORDER BY j.key LIMIT ?",JSON.stringify(job.order),row.id,job.left):await all(env,"SELECT "+fields+" FROM papers p WHERE feed=? AND state='new' ORDER BY created,id LIMIT ?",row.id,job.left)
  const offset=c.limit-job.left
  if(!pending.length) {
    if(job.window) return true
    if(job.errors.length) await notify('Неполная подборка · '+c.title+' · '+job.errors.join(', '))
    else if(job.manual && !offset) await notify(job.archive?'За выбранный период совпадений не найдено · '+c.title:'Новых статей пока нет · '+c.title)
    return true
  }
  job.total ??= offset+pending.length
  job.reviews ??= {}
  const period=job.archive?.seed?'PMID '+job.archive.seed:(job.archive?job.start+' — ':'')+job.end+' UTC'
  let text='Подборка статей · '+period+' · Статей в выпуске: '+job.total
  const rows=[]
  const first=pending[0]
  const mediaTask=c.format==='separate' && [1,2].includes(c.images)
    ? illustrations(env,row,p,first,c.images).catch(()=>null) : null
  if(c.summary && p.key) {
    const todo=pending.filter(v=>v.abstract && !Object.hasOwn(job.reviews,v.id)).slice(0,3)
    await Promise.all(todo.map(async paper=>{
      try {job.reviews[paper.id]=(await ai(env,row.bot,p,paper.abstract,true)).slice(0,490)}
      catch(error) {
        job.reviews[paper.id]=''
        const issue=error.status===429?'Лимит ИИ, часть статей без обзора':'Обзоры ИИ'
        if(!job.errors.includes(issue)) job.errors.push(issue)
      }
    }))
    if(todo.length && job.total>3) await progress(env,row,job,'Подборка статей · подготовка обзоров '+Math.min(job.total,offset+Object.keys(job.reviews).length)+'/'+job.total)
  }
  const media=await mediaTask
  for(const paper of pending) {
    const number=(job.window?.count||0)+offset+rows.length+1
    let entry='\n\n'+number+'. '+paper.title.slice(0,580)+'\n'+paper.source+' · '+paper.url
    const arxiv=arxivId(paper.url)||paper.arxiv||paper.aliases?.find(x=>x.startsWith('arxiv:'))?.slice(6)
    if(arxiv) entry+='\nPDF · https://arxiv.org/pdf/'+arxiv
    if(rows.length && text.length+entry.length>4096) break
    if(c.extract && paper.abstract) entry+='\nИз аннотации · '+excerpt(paper.abstract,c.tags)
    else if(c.summary && p.key && paper.abstract) {
      if(!Object.hasOwn(job.reviews,paper.id)) return false
      if(job.reviews[paper.id]) entry+='\nИИ · '+job.reviews[paper.id]
    }
    if(rows.length && text.length+entry.length>4096) break
    text+=entry
    rows.push(paper)
    if(c.format==='separate') break
  }
  if(c.channel && !await ownerCheck(token,row.bot,user.owner,c.channel)) {
    await run(env,'UPDATE feeds SET due=NULL,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',row.id,row.version)
    await notify('Публикации остановлены. Проверьте владельца и права бота в канале '+c.title)
    return 'stopped'
  }
  const ids=rows.map(r=>r.id)
  const update=state=>{
    if(job.archive) {
      if(state==='sending') job.inflight=rows.length
      else delete job.inflight
      return run(env,'UPDATE feeds SET job=? WHERE id=? AND version=?',JSON.stringify(job),row.id,row.version)
    }
    return run(env,'UPDATE papers SET state=?'+(state==='sent'?",title='',url='',source='',abstract=''":'')+' WHERE id IN ('+ids.map(()=>'?').join(',')+
    ') AND EXISTS(SELECT 1 FROM feeds WHERE id=? AND version=?)',state,...ids,row.id,row.version)
  }
  if(job.actor&&!await validGrant(env,row.id,job)) {
    await cancelTeamJob(env,row,job)
    return 'stopped'
  }
  if(!(await update('sending')).meta.changes) return 'stopped'
  try { await postArticle(job.preview?env.MANAGER_TOKEN:token,job.preview?job.actor:c.channel||user.owner,text,media) }
  catch(error) {
    if(error.status>=400 && error.status<500) await update('new')
    else {
      delete job.inflight
      job.left-=rows.length
      job.errors.push('доставка не подтверждена')
    }
    if(job.preview&&[400,403].includes(error.status)) {await cancelTeamJob(env,row,job);return 'stopped'}
    if(error.status===403 || error.status===400) {
      await run(env,'UPDATE feeds SET due=NULL,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',row.id,row.version)
      if(c.channel) await notify('Telegram отклонил публикацию. Рассылка остановлена · '+c.title)
      return 'stopped'
    }
    if(error.status && error.status<500) throw error
    return false
  }
  if(job.archive) delete job.inflight
  else {
    await update('sent')
    await run(env,'DELETE FROM article_features WHERE paper IN ('+ids.map(()=>'?').join(',')+") AND paper IN (SELECT id FROM papers WHERE state='sent' AND feed=?)",...ids,row.id)
  }
  for(const id of ids) delete job.reviews[id]
  job.left-=rows.length
  job.justSent=true
  return false
}

async function cancelTeamJob(env,row,job) {
  const change=await run(env,'UPDATE feeds SET due=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',job.restore,row.id,row.version)
  if(change.meta.changes) await audit(env,row.id,job.actor,'Задача остановлена · права или доставка недоступны').run()
}

export async function processJob(env,{id,version}) {
  const now=Date.now()
  const row=await one(env,'UPDATE feeds SET lease=? WHERE id=? AND version=? AND lease<=? AND due<=? RETURNING *',
    now+180000,id,version,now,now)
  if(!row) return
  const c=searchConfig(row.config)
  const old=JSON.parse(row.job||'{}')
  if(old.manual&&old.deadline&&old.deadline<=now) {
    await run(env,'UPDATE feeds SET due=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',old.restore,id,version)
    return
  }
  if(old.actor) {
    const bot=await one(env,'SELECT owner FROM bots WHERE id=?',row.bot)
    if(!await validGrant(env,id,old)||!await live(env,{...row,feed:id,owner:bot.owner})) return cancelTeamJob(env,row,old)
    if(!old.paid) {
      c.mode=0
      if(c.summary) c.extract=true
      c.summary=false
      old.mode=0
    }
  }
  const job=old.stage===undefined?{...old,start:old.archive?.start||watchStart(c,row.last_ok,now),end:old.archive?.end||date(now),pages:0,picks:[],
    stage:0,cursor:0,errors:[],left:c.limit,sourceCount:sources.length}:old
  // Stage 4 meant delivery before the fifth source existed.
  if(job.stage===4&&!job.sourceCount) job.stage=sources.length
  job.sourceCount=sources.length
  job.originalDue??=row.due
  if(job.archive && job.stage>=3) {
    job.stage=sources.length
    job.picks.forEach((v,i)=>{v.id=i+1})
  }
  job.justSent=false
  let done=false
  try {
    if(job.stage<sources.length) {
      if(job.archive) {
        await search(env,row,c,job)
      } else {
        let result
        try {
          result=job.pendingPage||await page({...job,filters:c.filters},c.tags,env,row.bot)
        } catch(e) {
          if(e.gate) job.blocked=(job.blocked||0)+1
          else job.attempt=(job.attempt||0)+1
          job.delay=retryDelay(e,job.attempt,job.blocked)
          if(!job.delay) {
            job.errors.push(sources[job.stage])
            job.stage++
            job.pages=job.skip=job.cursor=job.attempt=job.blocked=0
          }
        }
        if(result) {
          job.attempt=job.blocked=0
          if(!job.pendingPage&&c.filters?.minimum) result.rows=bm25(result.rows,c.tags).filter(v=>v.lexical>=c.filters.minimum)
          for(const item of result.rows.slice(job.skip||0,(job.skip||0)+6)) await store(env,id,item)
          job.skip=(job.skip||0)+6
          // A D1 write batch handles six records. Keep the remaining two
          // from a PubMed / Europe PMC page instead of fetching it twice.
          if(job.stage<2&&job.skip<result.rows.length) {
            job.pendingPage={rows:result.rows.slice(job.skip),next:result.next}
            job.skip=0
          } else if(job.skip>=result.rows.length) {
            delete job.pendingPage
            job.skip=0
            job.cursor=result.next||0
            if(!job.cursor) job.stage++
          }
        }
      }
    } else if(!job.archive && !job.order && job.left===c.limit) {
      await scheduledOrder(env,row,c,job)
    } else {
      done=await deliver(env,row,c,job)
      if(done==='stopped') return
    }
    job.failures=0
  } catch(error) {
    console.warn('stage',job.stage,error.status||error.name)
    job.failures=(job.failures||0)+1
    if(job.actor&&job.failures>=3) return cancelTeamJob(env,row,job)
    if(job.manual && job.failures>=3 && error.status!==403) {
      await run(env,'UPDATE feeds SET due=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',job.restore,id,version)
      const user=await one(env,'SELECT owner FROM bots WHERE id=?',row.bot)
      await send(await tokenFor(env,row.bot),user.owner,'Не удалось завершить подборку · '+c.title)
      return
    }
    if(job.stage>=sources.length && job.failures>=3) {
      await run(env,'UPDATE feeds SET due=NULL,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',id,version)
      const user=await one(env,'SELECT owner FROM bots WHERE id=?',row.bot)
      await send(await tokenFor(env,row.bot),user.owner,'Ошибка доставки. Лента на паузе · '+c.title)
      return
    }
    if(job.failures<3) {
      const delay=Math.min(1800,30*job.failures)
      await run(env,'UPDATE feeds SET lease=?,job=? WHERE id=? AND version=?',now+delay*1000,JSON.stringify(job),id,version)
      return
    }
    job.errors.push(job.archive&&job.stage===2?'Препринты Europe PMC':sources[job.stage])
    job.stage++
    job.pages=0
    job.skip=job.cursor=job.failures=0
  }
  if(done) {
    const scheduled=job.manual?job.restore:following(c,job.originalDue,Date.now(),next)
    const last=job.more||job.archive||job.errors.some(e=>sources.includes(e))?row.last_ok:Date.parse(job.end)
    if(job.actor) {
      const completed=await run(env,'UPDATE feeds SET due=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',job.restore,id,version)
      if(completed.meta.changes&&await validGrant(env,id,job)) {
        const issues=[...job.errors,...Object.keys(job.window?.issues||{}).map(i=>['PubMed','Europe PMC','Препринты','arXiv'][i])]
        const report=(job.preview?'Предпросмотр':'Выпуск')+' · '+c.title+' · завершено · статей '+(c.limit-job.left)+(issues.length?' · замечания · '+issues.join(', '):'')
        await audit(env,id,job.actor,report).run()
        await send(env.MANAGER_TOKEN,job.actor,report).catch(()=>{})
      }
      return
    }
    if(job.archive&&!job.window) {
      await run(env,'UPDATE feeds SET due=?,last_ok=?,job=NULL,lease=0,version=version+1 WHERE id=? AND version=?',scheduled,last,id,version)
    } else await finish(env,row,c,{...job,nextDue:scheduled,last})
  } else {
    const delay=job.delay||0
    delete job.delay
    const change=await run(env,'UPDATE feeds SET job=?,due=?,lease=0,version=version+1 WHERE id=? AND version=?',
      JSON.stringify(job),delay?Date.now()+delay*1000:row.due,id,version)
    if(change.meta.changes) await env.JOBS.send({id,version:version+1},{delaySeconds:delay||(job.manual && !(job.justSent && c.format==='separate')?0:1)})
  }
}
