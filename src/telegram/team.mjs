import {diagnostic} from '../ai/intelligence.mjs'
import {looksLikeKey} from '../ai/providers.mjs'
import {one,all,run,sql,send,searchTags,next,ai,generatedTags,limitNotice} from '../core.mjs'
import {audit,rights as R,roleName,summary,redeem,live} from './access.mjs'
import {periods,range} from '../delivery/periods.mjs'
import {extraMenu} from './extras.mjs'
import {describe} from '../search/free.mjs'

const duration=86400000
const choose='Выбрать канал'
const buttons=new Map([['Предпросмотр',R.preview],['Опубликовать выпуск',R.publish],['Теги',R.tags],['Темы с ИИ',R.tags],['Фильтры',R.filters],['Расписание',R.schedule],['Размер выдачи',R.format],['Формат',R.format],['Иллюстрации',R.format],['Обзоры',R.format],['Пауза',R.pause],['Возобновить',R.pause]])
const gate='EXISTS(SELECT 1 FROM team_members WHERE feed=? AND actor=? AND revision=?)'
export async function team(env,u) {
  const m=u.message
  if(m?.chat?.type!=='private'||!m.from||m.chat.id!==m.from.id) return false
  const actor=m.from.id
  const raw=(m.text||'').trim()
  const v=['Лимит','Лимиты'].includes(raw)?'Размер выдачи':raw
  const sendTo=(text,keys)=>send(env.MANAGER_TOKEN,actor,text,keys)
  if(looksLikeKey(v)) return sendTo('Не отправляйте ключи в фабрику. Удалите сообщение и замените раскрытый ключ.')
  if(v==='/id') return sendTo('Ваш Telegram ID · '+actor+'\nПередайте этот номер владельцу канала.')
  const invite=v.match(/^\/start team_([0-9a-f]{32})$/)
  if(invite) return redeem(env,actor,invite[1])
  const clear=()=>run(env,'DELETE FROM team_sessions WHERE actor=?',actor)
  if(v.startsWith('/start')||v==='К фабрике') {await clear();return false}
  const join=' FROM team_members m JOIN feeds f ON f.id=m.feed JOIN bots b ON b.id=f.bot WHERE m.actor=?'
  if(v==='/team'||v===choose) {
    await clear()
    const rows=await all(env,'SELECT m.rights,m.feed,f.config'+join,actor)
    return sendTo(rows.length?'Доступные каналы · выберите канал.':'Нет доступных каналов. Откройте приглашение от владельца.',[...rows.map(r=>['Открыть · '+JSON.parse(r.config).title.slice(0,32)+' · '+r.feed]),['К фабрике']])
  }
  const open=v.match(/^Открыть · .* · (\d+\/-100\d+)$/u)
  const session=await one(env,'SELECT * FROM team_sessions WHERE actor=?',actor)
  if(!open&&!session) return false
  if(session?.last_update===u.update_id) return true
  const feed=open?.[1]||session.feed
  const r=await one(env,'SELECT f.*,m.feed,m.rights,m.revision,b.owner,json_extract(b.profile,\'$.key\') IS NOT NULL AS hasKey'+join+' AND m.feed=?',actor,feed)
  if(!r||(!open&&(session.revision!==r.revision||session.updated<Date.now()-duration))||!await live(env,r)) {
    await clear()
    return sendTo('Доступ не подтверждён. Откройте /team.',[['/team']])
  }
  const c=JSON.parse(r.config)
  const can=bit=>!!(r.rights&bit)
  const paid=can(R.ai)&&!!r.hasKey
  const usesAI=cfg=>!!(r.hasKey&&([1,2].includes(cfg.mode)||cfg.summary||(cfg.format==='separate'&&cfg.images)))
  const p=open?{}:JSON.parse(session.data)
  const reply=async(text,keys,data=p)=>{
    const saved=await run(env,'INSERT OR REPLACE INTO team_sessions(actor,feed,revision,data,updated,last_update) SELECT ?,?,?,?,?,? WHERE '+gate,actor,feed,r.revision,JSON.stringify(data),Date.now(),u.update_id,feed,actor,r.revision)
    if(!saved.meta.changes) return sendTo('Доступ изменился. Откройте /team.',[['/team']])
    return sendTo(text,keys)
  }
  const home=(note='')=>{
    const keys=[...buttons].filter(([key,bit])=>can(bit)&&(key!=='Темы с ИИ'||paid)&&key!==(r.due?'Возобновить':'Пауза')).map(([key])=>[key==='Темы с ИИ'?'Описание интересов (ИИ)':key==='Теги'?'Поисковые выражения':key])
    return reply([note,c.title+' · '+roleName(r.rights),summary(r.rights),r.rights===0?'Читайте выпуски в канале Telegram. Подписку оформляет владелец канала.':'',can(R.pause)||can(R.schedule)?(r.due?'Рассылка активна':'На паузе'):''].filter(Boolean).join('\n'),[...keys,[choose,'К фабрике']],{})
  }
  if(open||['Отмена','/cancel','/settings'].includes(v)) return home()
  if(!p.action) {
    const selected=v==='Описание интересов (ИИ)'?'Темы с ИИ':v==='Поисковые выражения'?'Теги':v
    if(!buttons.has(selected)||!can(buttons.get(selected))) return home('Действие недоступно.')
    p.action=selected
    p.version=r.version
  }
  if(['Лимит','Лимиты'].includes(p.action)) p.action='Размер выдачи'
  const action=p.action
  if(!buttons.has(action)||!can(buttons.get(action))) return home('Недостаточно прав.')
  if(p.version!==r.version||r.job||r.lease>Date.now()) return home('Лента занята или изменилась. Откройте действие заново.')
  const ask=(step,text,keys=[])=>{p.step=step;return reply(text,[...keys,['Отмена']])}
  const guard=[feed,r.version,feed,actor,r.revision]
  const where='id=? AND version=? AND job IS NULL AND '+gate
  const log=text=>sql(env,'INSERT INTO team_log(feed,actor,at,action) SELECT ?,?,?,? WHERE changes()=1',feed,actor,Date.now(),text.slice(0,320))
  const save=async(changeTime=false,reset=false)=>{
    if(!can(R.ai)&&usesAI(c)&&((r.due&&action!=='Пауза')||action==='Возобновить')) return home('Изменение затронет платную рассылку. Нужно разрешение «Платный ИИ» или отключение ИИ владельцем.')
    const due=action==='Пауза'?null:action==='Возобновить'||(changeTime&&r.due)?next(c.schedule):r.due
    const changes=[]
    if(reset) {
      for(const [table,extra] of [['papers'," AND state='new'"],['continuations',''],['search_keys','']]) changes.push(sql(env,'DELETE FROM '+table+' WHERE feed=?'+extra+' AND EXISTS(SELECT 1 FROM feeds WHERE '+where+')',feed,...guard))
    }
    const detail={Теги:c.tags.join(', '),Фильтры:describe(c.filters).replaceAll('\n',', '),Расписание:c.schedule+' · '+(c.every||1)+' дн.','Размер выдачи':c.limit,Формат:c.format,Иллюстрации:c.images,Обзоры:c.summary?'ИИ':c.extract?'выдержка':'нет'}[action]
    changes.push(sql(env,'UPDATE feeds SET config=?,due=?,last_ok=CASE WHEN ? THEN NULL ELSE last_ok END,version=version+1 WHERE '+where,JSON.stringify(c),due,reset?1:0,...guard),log(action+(detail!=null?' · '+detail:'')))
    const res=await env.DB.batch(changes)
    if(!res.at(-2).meta.changes) return home('Конфликт изменений. Откройте /team.')
    r.due=due
    return home('Сохранено · '+action)
  }
  if(action==='Фильтры') {
    const result=await extraMenu({p,c,value:v,respond:reply,save})
    return result??home()
  }
  if(action==='Темы с ИИ') {
    if(!paid) return home('Нужно разрешение на платный ИИ и подключённый ключ владельца.')
    if(!p.step) return ask('topic','Введите тему до 600 символов. Отправка запроса расходует платный API владельца. Пример · Как физическая активность связана с качеством сна?')
    if(p.step==='acceptTopic') {
      if(v!=='Принять') return home('Изменения отменены.')
      c.topics=p.topic
      c.tags=p.terms
      return save(false,true)
    }
    if(!v||v.length>600) return home('Введите от 1 до 600 символов.')
    const auth=await one(env,"SELECT b.profile FROM bots b JOIN feeds f ON f.bot=b.id JOIN team_members m ON f.id=m.feed WHERE m.feed=? AND m.actor=? AND m.revision=? AND (m.rights & 132)=132",feed,actor,r.revision)
    const aiProfile=JSON.parse(auth?.profile||'{}')
    if(!aiProfile.key) return home('Права или ключ изменились.')
    await audit(env,feed,actor,'Запрошена генерация тегов · ИИ').run()
    const omitted=[]
    const trace={service:aiProfile.provider}
    try {p.terms=generatedTags(await ai(env,r.bot,aiProfile,v,false,trace),v,omitted)}
    catch(error) {return home(diagnostic(error,trace)+'. Попробуйте ввести выражения вручную.')}
    p.topic=v
    return ask('acceptTopic','Заменить теги канала и пересобрать очередь?\n'+p.terms.join('\n')+limitNotice(omitted),[['Принять']])
  }
  if(action==='Теги') {
    const prompt=()=>ask('tags','Теги канала · '+c.tags.join(', ')+'\nПришлите весь список одним сообщением. Разделяйте выражения переносами строк, запятыми или точками с запятой. Очередь будет пересобрана.\n\nПример\nsleep quality + exercise\nsleep duration + physical activity')
    if(!p.step) return prompt()
    try {c.tags=searchTags(v)} catch {return prompt()}
    if(c.tags.some(x=>/^gaa$/i.test(x))) return prompt()
    delete c.topics
    return save(false,true)
  }
  if(action==='Расписание') {
    const prompt=()=>ask('time','Текущее расписание · '+c.schedule+'\nВведите интервал в часах или число дней, время и часовой пояс. Пример · 7 06:00 Europe/Moscow',[['12 ч'],['1 06:00 Europe/Moscow'],['7 06:00 Europe/Moscow']])
    if(!p.step) return prompt()
    const parts=v.match(/^(\d{1,3}) (\d\d:\d\d \S+)$/)
    if(parts&&(+parts[1]<1||+parts[1]>365)) return prompt()
    c.schedule=parts?.[2]||v
    c.every=parts?+parts[1]:1
    try {next(c.schedule)} catch {return prompt()}
    return save(true)
  }
  if(action==='Размер выдачи') {
    if(!p.step||!/^([1-9]|[12]\d|30)$/.test(v)) return ask('limit','Сейчас до '+c.limit+' статей. Введите число от 1 до 30.')
    c.limit=+v
    return save()
  }
  if(can(R.format)&&['Формат','Иллюстрации','Обзоры'].includes(action)) {
    const choices=action==='Формат'?['Единый дайджест','Каждая статья отдельно']:action==='Иллюстрации'?['Без изображений','Одно изображение','Два изображения']:['Без обзора','Выдержка без ИИ',...(paid?['Обзор ИИ']:[])]
    if(!p.step||!choices.includes(v)) return ask('format',action+' · выберите вариант.',choices.map(x=>[x]))
    if(action==='Формат') {c.format=choices.indexOf(v)?'separate':'digest';if(c.format==='digest') c.images=0}
    if(action==='Иллюстрации') {
      if(choices.indexOf(v)&&r.hasKey&&!paid) return home('При подключённом ключе рисунки требуют разрешения на платный ИИ.')
      c.images=choices.indexOf(v)
      if(c.images) c.format='separate'
    }
    if(action==='Обзоры') {c.summary=v==='Обзор ИИ';c.extract=v==='Выдержка без ИИ'}
    return save()
  }
  if(action==='Пауза'||action==='Возобновить') {
    if(v!=='Подтверждаю') return ask('pause',action+' · '+c.title+'?',[['Подтверждаю']])
    return save()
  }
  if(!['Предпросмотр','Опубликовать выпуск'].includes(action)) return home()
  const preview=action==='Предпросмотр'
  if(!p.step||p.step==='dates') {
    try {p.archive=range(v)} catch {return ask('dates','Выберите период или введите две даты YYYY-MM-DD YYYY-MM-DD.',periods.slice(0,-1).map(x=>[x]))}
    if(paid) return ask('ai','Использовать платный API владельца для этого выпуска?',[['Без ИИ'],['С ИИ']])
  }
  if(p.step==='ai') {
    if(!['Без ИИ','С ИИ'].includes(v)) return home()
    p.paid=paid&&v==='С ИИ'
  }
  const confirm=preview?'Получить лично':'Да, опубликовать'
  if(p.step!=='confirm'||v!==confirm) return ask('confirm',action+' · '+c.title+' · '+p.archive.start+' — '+p.archive.end+' · до '+c.limit+(p.paid?' · с расходами API':' · без ИИ')+(preview?'\nВыпуск придёт только вам.':'\nПосты увидят подписчики. Возможны повторы прошлых выпусков.'),[[confirm]])
  if(p.paid&&!paid) return home('Доступ к ИИ изменился.')
  const job={actor,revision:r.revision,preview,paid:!!p.paid,manual:true,restore:r.due,archive:p.archive,mode:p.paid?1:0,deadline:Date.now()+duration}
  const result=await env.DB.batch([sql(env,'UPDATE feeds SET due=?,job=?,version=version+1 WHERE '+where,Date.now(),JSON.stringify(job),...guard),log(action+' · '+p.archive.start+' — '+p.archive.end+(p.paid?' · ИИ':' · без ИИ'))])
  if(!result[0].meta.changes) return home('Запуск отменён. Откройте /team.')
  await env.JOBS.send({id:feed,version:r.version+1})
  return home('Сбор начат. Дождитесь сообщения о завершении.')
}
