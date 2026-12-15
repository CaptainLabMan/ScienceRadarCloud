import {webMenu,webService} from './ai/discovery.mjs'
import {switchMenu,setProvider,statistics} from './ai/switching.mjs'
import {cloud,extraProviders,generate,instructions,looksLikeKey,validKey} from './ai/providers.mjs'
import {ncbiSettings} from './search/ncbi.mjs'
import {team} from './telegram/team.mjs'
import {accessMenu,audit} from './telegram/access.mjs'
import {extraMenu} from './telegram/extras.mjs'
import {describe} from './search/free.mjs'
import {modes,modeIndex,diagnostic} from './ai/intelligence.mjs'
import {continueFeed} from './delivery/more.mjs'
import {periods,range,intervals,frequency} from './delivery/periods.mjs'
import {checkFigures} from './delivery/figures.mjs'
import {searchTags,replayedTags,searchConfig,one,all,run,sql,secret,hookSecret,tg,tokenFor,send,ai,tags,generatedTags,fitSuggestions,limitNotice,parseInterests,gaaContext,contextualGaa,gaaGene,gaaRepeat,next,ownerCheck} from './core.mjs'
import {schedule,processJob} from './delivery/jobs.mjs'

const link=(text,url)=>({inline_keyboard:[[{text,url}]]})
async function manage(env,u,origin) {
  const token=env.MANAGER_TOKEN
  const event=u.managed_bot
  let owner,child
  if(event) {
    owner=event.user.id
    child=event.bot
    const id=String(child.id)
    await env.DB.batch([
      sql(env,'DELETE FROM bots WHERE id=? AND owner<>?',id,owner),
      sql(env,'INSERT INTO bots(id,owner,username) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username',
        id,owner,child.username)])
    await tg(token,'setManagedBotAccessSettings',{user_id:child.id,is_access_restricted:true,added_user_ids:[]})
    const personal=await tokenFor(env,id)
    await tg(personal,'setWebhook',{url:origin+'/bot/'+id,secret_token:await hookSecret(env,id),
      allowed_updates:['message','callback_query'],max_connections:1})
  } else {
    if(u.message?.chat.type!=='private') return
    if(await team(env,u)!==false) return
    owner=u.message.chat.id
    child=await one(env,'SELECT username FROM bots WHERE owner=? LIMIT 1',owner)
  }
  if(child) return send(token,owner,'Откройте личного бота и нажмите «Старт». Для работы с чужими каналами используйте /team. Ваш Telegram ID — /id.',
    link('Открыть бота','https://t.me/'+child.username+'?start=setup'))
  const me=await tg(token,'getMe')
  const url='https://t.me/newbot/'+me.username+'/Radar'+crypto.randomUUID().slice(0,8)+'Bot?name=Science+Radar'
  return send(token,owner,'🔬 Science Radar ищет научные статьи по вашим темам. Получайте подборки в личном чате или публикуйте их в своём канале.\n\nДля работы с чужими каналами используйте /team. Ваш Telegram ID — /id.\n\nНачать можно бесплатно, без ключа ИИ. Нажмите «Создать бота», подтвердите создание в Telegram и откройте личного бота.',link('Создать бота',url))
}

const welcome=`🔬 Добро пожаловать в Science Radar!

Я ищу статьи в PubMed и Europe PMC, а также препринты bioRxiv, medRxiv и arXiv. Получайте подборки по расписанию или нажмите «Подборка сейчас» и выберите период.

🔎 Как задать тему

«Без ИИ» — бесплатно. Личный ключ NCBI для PubMed можно добавить позже в настройках. Введите до 40 тегов на английском. Я ищу их в названиях и аннотациях.

sleep quality + exercise
sleep duration + physical activity

Пишите по одному выражению на строку или разделяйте их запятыми или точками с запятой. Знак + с пробелами означает, что в статье должны встретиться оба выражения.

OpenAI, Anthropic, Gemini, Groq или Cloudflare Workers AI — опишите тему своими словами. Например, «Ищу статьи о связи физической активности с качеством сна». ИИ предложит теги и по желанию подготовит обзоры. Лимиты и оплата зависят от тарифа. Не отправляйте данные пациентов.

📅 Пример настройки

Раз в неделю, 06:00 Europe/Moscow, до 10 статей. Выберите дайджест или отдельные посты с рисунками, если они доступны. Остальные статьи откроет кнопка «Показать ещё».

📌 Что важно знать

• В рассылке я исключаю повторы. Разовый поиск может показать статьи из прошлых выпусков.
• Кнопка «Каналы» позволяет подключить свой канал. Владелец может дать сотрудникам отдельные права.
• Не присылайте личные данные пациентов. Выводы ИИ сверяйте с оригиналом статьи.

/settings — настройки · /help — эта памятка`

const imageOptions=['Без изображений','Одно изображение','Два изображения']
const mainMenu=[['Подборка сейчас'],['Настройки','Каналы']]
const channelMenu=[['Опубликовать выпуск'],['Настройки канала','Управление доступом'],['Каналы','Личная лента']]
function controls(channel,key,active) {
  return [key?['Описание интересов (ИИ)','Поисковые выражения']:['Поисковые выражения'],['Режим поиска','Фильтры'],['Синонимы','По PMID'],['Расписание','Размер выдачи'],['Формат','Иллюстрации'],
    channel?['Обзоры']:['Обзоры','Ключ и провайдер'],[active?'Пауза':'Возобновить'],
    ...(channel?[]:[['Ключ NCBI','Веб-поиск'],['Сервисы ИИ','Статистика ИИ']]),
    channel?['Управление доступом','Отключить канал']:['Удалить данные'],[channel?'К меню канала':'Главное меню']]
}
const modeButtons=[...modes.map(m=>[m]),['Отмена']]
const modeHelp=(scheduled,p)=>[
  scheduled?'Поиск по расписанию':'Как искать в этот раз?',
  'Стандартный · поиск по тегам и сортировка без расхода квоты ИИ.',
  'Интеллектуальный · ИИ оценивает соответствие теме по заголовкам и аннотациям.'+(scheduled?' До 60 статей за выпуск.':''),
  'Глубокий · ИИ также уточняет запрос и анализирует доступные фрагменты до четырёх статей PMC. Обычно расходует больше квоты.'+(webService(p)?' Веб-поиск · '+webService(p)+'. Запрос может передаваться поисковым системам.':' Без веб-поиска. Подключение · Настройки → Веб-поиск.'),
  'В режимах с ИИ тема и материалы передаются провайдеру. Обзоры и подписи к рисункам могут расходовать квоту отдельно в любом режиме.'
].join('\n\n')
const topicLimit=2000
const prompts={

  provider:['Выберите основной сервис для личной ленты и каналов. Gemini, Groq и Cloudflare предлагают ограниченные бесплатные квоты. Проверьте тариф перед подключением. Ключ другого сервиса сохранится в резерве. Выбор «Без ИИ» удалит все ключи ИИ.',[['OpenAI','Anthropic'],['Gemini','Groq'],[cloud],['Без ИИ']]],
  key:['Введите отдельный ключ с лимитом расходов. Он пройдёт через Telegram и сервер. Бот попробует удалить сообщение. Ключ хранится зашифрованным. Оператор сервиса может его расшифровать. /cancel — отмена.'],
  method:['Как настроить поиск? Можно ввести готовые теги и использовать ИИ только для обзоров.',[['Описать интересы','Ввести теги']]],
  topics:['Опишите интересы своими словами. По желанию после «Теги:» перечислите уточнения с новой строки, через запятую или точку с запятой. Отправьте всё одним сообщением до '+topicLimit+' символов. ИИ предложит варианты поиска.\n\nПример\nИщу статьи о связи физической активности с качеством сна.\nТеги:\nsleep quality\nphysical activity'],
  append:['Отправьте дополнительные варианты одним сообщением. Пишите по одному выражению на строку или разделяйте их запятыми или точками с запятой. Каждый вариант расширяет поиск.\n\nПример\nsleep quality + walking\nsleep duration + exercise'],
  tags:['Поиск по заголовку и аннотации. Введите до 40 тегов на английском одним сообщением. Пишите по одному выражению на строку или разделяйте их запятыми или точками с запятой. Знак + с пробелами требует оба выражения в заголовке или аннотации.\n\nПример\nsleep quality + exercise\nsleep duration + physical activity'],
  schedule:['Как часто присылать выпуск? Можно сразу ввести время ежедневного выпуска, например 06:00 Europe/Moscow, или интервал 1–168 ч.',[['Каждый день','Раз в неделю'],['Каждые 2 дня','Каждые 3 дня'],['Другой интервал','Отмена']]],
  interval:['Введите количество дней от 1 до 365, например 5. Для почасового интервала напишите 12 ч.',[['6 ч','12 ч'],['Отмена']]],
  clock:['Во сколько начинать поиск? Укажите время и часовой пояс. Первый запуск в ближайшее указанное время, затем с выбранной частотой.',[['06:00 Europe/Moscow','06:00 Europe/Amsterdam'],['Отмена']]],
  period:['За какой период подобрать статьи? По дате публикации (UTC), сначала самые релевантные. Статьи из прошлых выпусков могут повторяться.',[[periods[0]],[periods[1],periods[2],periods[3]],[periods[4],periods[5],periods[6]],[periods[7],'По PMID'],['Отмена']]],
  dates:['Введите две даты по UTC включительно. Пример за 2020–2023 годы\n2020-01-01 2023-12-31',[['Отмена']]],
  limit:['Сколько статей присылать за один раз? Введите число от 1 до 30, например 5.',[['3','5','10']]],
  format:['Как присылать статьи? Длинный дайджест делится между статьями.',[['Единый дайджест'],['Каждая статья отдельно']]],
  images:['Сколько рисунков из PMC добавлять к каждой статье? Если доступно меньше, придёт только то, что есть. При подключённом ключе выбор и перевод подписей расходуют API даже при выключенных обзорах.',imageOptions.map(x=>[x])],
  erase:['Удалить все настройки, ключ и историю, включая каналы?',[['Удалить','Отмена']]],
  detach:['Отключить канал и удалить историю этой ленты?',[['Отключить','Отмена']]]
}

async function personal(env,id,u,ctx) {
  function dispatch(task) {
    // Start interactive search immediately. The persisted due job is also recoverable by cron.
    if(ctx?.waitUntil) return ctx.waitUntil(processJob(env,task))
    return env.JOBS.send(task)
  }
  if(u.callback_query || u.message?.text?.startsWith('/more ') || u.message?.text?.startsWith('/retry ')) return continueFeed(env,id,u,dispatch)
  const m=u.message
  if(m?.chat.type!=='private' || m.chat.id!==m.from.id) return
  const bot=await one(env,'SELECT * FROM bots WHERE id=? AND owner=?',id,m.from.id)
  if(!bot || bot.last_update===u.update_id) return
  const token=await tokenFor(env,id)
  const owner=bot.owner
  const p=JSON.parse(bot.profile)
  if(p.provider==='Вручную без ИИ') p.provider='Без ИИ'
  const raw=(m.text||'').trim()
  let value=['Лимит','Лимиты'].includes(raw)?'Размер выдачи':raw==='Вручную без ИИ'?'Без ИИ':raw
  const topicSteps=['topics','tagRetry','tags','confirm','append','gaa','method']
  const cancelTopic=['Отмена','/cancel'].includes(value)&&topicSteps.includes(p.step)&&p.step!=='method'
  const respond=async(text,buttons=[])=>{
    if(topicSteps.includes(p.step)&&Array.isArray(buttons)&&!buttons.flat().includes('Отмена')) buttons=[...buttons,['Отмена']]
    await run(env,'UPDATE bots SET profile=?,last_update=? WHERE id=? AND owner=?',JSON.stringify(p),u.update_id,id,owner)
    return send(token,owner,text,buttons)
  }
  const ask=step=>{
    p.step=step
    if(step==='key'&&extraProviders.includes(p.candidate)) return respond(instructions[p.candidate]+'\n\nБот проверит доступ коротким запросом за счёт вашей квоты. Не отправляйте данные пациентов. '+prompts.key[0])
    if(step==='mode'||step==='once') return respond(modeHelp(step==='mode',p),modeButtons)
    return respond(...prompts[step])
  }
  if(value==='/help') return respond(welcome,null)
  if(looksLikeKey(value)||(['key','webToken'].includes(p.step)&&!['/cancel','Отмена','/start','/settings','Настройки'].includes(value))) {
    try { await tg(token,'deleteMessage',{chat_id:owner,message_id:m.message_id}) }
    catch { await send(token,owner,'Удалите сообщение с ключом вручную.') }
    if(/^tvly-/i.test(value)&&p.step!=='webToken') return respond('Откройте Настройки → Веб-поиск → Подключить Tavily.')
    if(!['key','webToken'].includes(p.step)) return respond('Откройте «Ключ и провайдер» через /settings.')
  }
  if(value.startsWith('/start') || ['/settings','/cancel','Отмена','Личная лента','Главное меню','К меню канала','Настройки','Настройки канала'].includes(value)) {
    delete p.step
    delete p.addReserve
    delete p.candidate
    delete p.switchTarget
    delete p.acl
    if(!['Отмена','К меню канала','Настройки канала'].includes(value)) delete p.selected
    for(const k of ['filters','field','atoms','additions','skip','notice','seed','wordList']) delete p[k]
    delete p.every
    delete p.window
    delete p.once
    delete p.draft
    delete p.suggested
    delete p.pending
    delete p.ambiguous
    delete p.omitted
  }
  if(value==='Каналы' && !p.step && await one(env,'SELECT id FROM feeds WHERE id=?',id)) {
    const feeds=await all(env,'SELECT id,config FROM feeds WHERE bot=? AND id<>?',id,id)
    p.step='channels'
    const choices=feeds.map(f=>['Канал '+JSON.parse(f.config).title.slice(0,38)+' '+f.id.split('/')[1]])
    return respond('Выберите канал. Делегировать права можно через «Управление доступом».',[['Подключить канал'],...choices,['Личная лента']])
  }
  if(p.step==='channels') {
    if(value==='Подключить канал') {
      p.step='attach'
      const button={text:'Выбрать мой канал',request_chat:{request_id:17,chat_is_channel:true,chat_is_created:true,bot_is_member:true}}
      return respond('Создайте канал в Telegram и добавьте этого бота администратором с правом публикации. Выберите канал или пришлите @username.',
        [[button],['Личная лента']])
    }
    const key=value.match(/ (-100\d+)$/)?.[1]
    if(!key) return respond('Вернитесь в меню через /settings.')
    p.selected=Number(key)
    delete p.step
  }
  if(p.step==='attach') {
    let chat
    try { chat=await ownerCheck(token,id,owner,m.chat_shared?.chat_id||value) } catch {}
    if(!chat) return respond('Нужны права владельца канала и право публикации у бота. Повторите выбор или /cancel.')
    const personal=await one(env,'SELECT config FROM feeds WHERE id=?',id)
    const copy={...searchConfig(personal.config),channel:chat.id,title:chat.title}
    await run(env,'INSERT OR IGNORE INTO feeds(id,bot,config) VALUES(?,?,?)',id+'/'+chat.id,id,JSON.stringify(copy))
    p.selected=chat.id
    delete p.step
  }
  const scope=p.selected?id+'/'+p.selected:id
  const row=await one(env,'SELECT * FROM feeds WHERE id=? AND bot=?',scope,id)
  const menu=p.selected?channelMenu:mainMenu
  if(p.selected && p.step==='detach' && value==='Отключить') {
    await run(env,'DELETE FROM feeds WHERE id=?',scope)
    delete p.selected
    delete p.step
    return respond('Канал отключён.',mainMenu)
  }
  if(p.selected && value==='Отключить канал') return ask('detach')
  if(p.selected) {
    let allowed
    try { allowed=row && await ownerCheck(token,id,owner,p.selected) } catch {}
    if(!allowed) {
      await run(env,'UPDATE feeds SET due=NULL,job=NULL,version=version+1,lease=0 WHERE id=?',scope)
      return respond('Права не подтверждены. Рассылка остановлена.',[['Отключить канал','Личная лента']])
    }
  }
  if(p.selected && (value==='Управление доступом'||p.step==='access')) {
    return accessMenu({env,row,p,value,respond,owner})
  }
  const c=row?JSON.parse(row.config):(p.draft||{title:'Личная лента',summary:false})
  if(row && !p.step && /^\/figures(?:\s|$)/.test(value)) {
    const input=value.match(/^\/figures(?:\s+(?:https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,9})\/?)?$/)
    if(!input) return respond('Пример команды /figures 43177870',menu)
    await run(env,'UPDATE bots SET last_update=? WHERE id=? AND owner=?',u.update_id,id,owner)
    return checkFigures(token,owner,input[1]||'36923373',c)
  }
  const home=()=>respond(c.title+' · '+(row.job?'идёт сбор':row.due?'рассылка активна':'на паузе'),menu)
  const settings=async()=>{
    delete p.step
    const current=await one(env,'SELECT due,job FROM feeds WHERE id=?',scope)
    const status=current.job?'собирается':current.due?'активна':'на паузе'
    const due=current.job?(JSON.parse(current.job).restore||null):current.due
    const zone=c.schedule.split(' ')[1]
    const upcoming=due?'Следующий запуск · '+new Intl.DateTimeFormat('ru-RU',{timeZone:zone==='ч'?'UTC':zone,dateStyle:'short',timeStyle:'short'}).format(due)+' '+(zone==='ч'?'UTC':zone):''
    const repair=replayedTags(c)
    const buttons=controls(p.selected,p.key,current.due||current.job)
    if(repair) buttons.unshift(['Исправить теги'])
    const topic=Array.from((c.topics||'').split(/(?:^|\n)\s*(?:теги|тэги|tags)\s*:/i)[0].trim())
    return respond([c.title+' · '+status,upcoming,p.key && topic.length>0 && 'Тема · '+topic.slice(0,600).join('')+(topic.length>600?'…':''),
      repair && 'В теги попало описание. Для новых запросов используются только теги ниже. Нажмите «Исправить теги», чтобы проверить и сохранить список.',
      'Теги · '+(repair?.extra||c.tags).join(', '),(c.schedule.endsWith(' ч')?'':frequency(c.every||1)+' · ')+c.schedule+' · до '+c.limit+' статей',
      c.format==='separate'?'Каждая статья отдельно · '+imageOptions[c.images||0]:'Единый дайджест',
      'По расписанию · '+modes[p.key&&[1,2].includes(c.mode)?c.mode:0],
      'Фильтры · '+describe(c.filters),!p.selected&&('PubMed · '+(p.ncbiKey?'с ключом NCBI':'без ключа NCBI')),p.provider+(p.autoAI?' · авторезерв включён':'')+' · обзоры '+(c.extract?'выдержка':c.summary&&p.key?'ИИ':'выкл')].filter(Boolean).join('\n'),buttons)
  }
  const save=async(changeTime=false,reset=false)=>{
    const due=(!row || (changeTime && row.due))?next(c.schedule):row.due
    const statements=[]
    if(reset) statements.push(sql(env,'DELETE FROM continuations WHERE feed=?',scope),sql(env,'DELETE FROM search_keys WHERE feed=?',scope))
    if(reset) statements.push(sql(env,"DELETE FROM papers WHERE feed=? AND state='new'",scope))
    statements.push(sql(env,'INSERT INTO feeds(id,bot,config,due) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,due=excluded.due,version=version+1,lease=0,job=NULL,last_ok=CASE WHEN ? THEN NULL ELSE last_ok END',
      scope,id,JSON.stringify(c),due,reset?1:0))
    if(c.channel) {
      const keys={tags:'теги',topics:'тема',filters:'фильтры',schedule:'время',every:'интервал',format:'формат',limit:'размер выдачи',mode:'режим',images:'рисунки',extract:'выдержка',summary:'обзоры'}
      const old=JSON.parse(row.config)
      const diff=Object.keys(keys).filter(k=>JSON.stringify(old[k])!==JSON.stringify(c[k])).map(k=>keys[k])
      if(diff.length) statements.push(audit(env,scope,owner,'Изменены настройки · '+diff.join(', ')))
    }
    await env.DB.batch(statements)
    delete p.draft
    if(!row) {
      p.step='first'
      return respond('Личная лента настроена. За какой период собрать первую подборку сейчас? Можно выбрать несколько лет или ввести свои даты. Расписание уже включено. Разовый поиск не меняет историю рассылки.',[...prompts.period[1].slice(0,-1),['Пропустить']])
    }
    return settings()
  }
  const advance=step=>{
    p.draft=c
    return ask(step)
  }
  if(!row && !p.step) {
    if(cancelTopic && p.key) return ask('method')
    if(p.welcomed) return ask('provider')
    p.welcomed=true
    p.step='provider'
    return respond(welcome+'\n\nС чего начнём? Выберите вариант ниже.',prompts.provider[1])
  }
  if(row && !p.step && (value.startsWith('/start')||['Главное меню','К меню канала','Личная лента','Отмена','/cancel'].includes(value))) return home()
  if(row && !p.step && ['/settings','Настройки','Настройки канала'].includes(value)) return settings()
  if(row&&!p.selected&&((!p.step&&value==='Ключ NCBI')||p.step?.startsWith('ncbi'))) {
    return ncbiSettings({env,id,p,value,respond,token,owner,m})
  }
  if(row&&!p.selected&&((!p.step&&value==='Веб-поиск')||p.step?.startsWith('web'))) return webMenu({env,id,p,value,respond,secret})
  if(row&&!p.selected&&!p.step&&value==='Статистика ИИ') return respond(await statistics(env,id),[['Настройки']])
  if(row?.job && !['Пауза','Настройки','Настройки канала','/settings','/cancel','Личная лента'].includes(value))
    return respond('Идёт сбор. Чтобы остановить его, нажмите «Пауза».',menu)
  if(row&&!p.selected&&((!p.step&&value==='Сервисы ИИ')||p.step?.startsWith('switch'))) return switchMenu({p,value,ask,respond})
  if(row) {
    const handled=await extraMenu({p,c,value,respond,save})
    if(handled!==null) return handled
  }
  const summaryMenu=()=>{
    p.step='summary'
    return respond('Как показывать аннотацию? Выдержка — 1–2 исходных предложения без оплаты и перевода. Обзор ИИ расходует API.',[['Выдержка без ИИ'],...(p.key?[['Обзор ИИ']]:[]),['Без обзора'],['Отмена']])
  }
  if(p.step==='erase' && value==='Удалить') {
    await env.DB.batch([sql(env,'DELETE FROM ai_usage WHERE bot=?',id),sql(env,'DELETE FROM feeds WHERE bot=?',id),
      sql(env,"UPDATE bots SET profile='{}',last_update=? WHERE id=?",u.update_id,id)])
    return send(token,owner,'Данные удалены. Новая настройка через /start.',[])
  }
  if(p.step==='provider') {
    if(value==='Без ИИ') {
      delete p.key
      delete p.tavilyKey
      delete p.groqWeb
      delete p.backups
      delete p.autoAI
      p.provider=value
      c.summary=false
      c.mode=0
      return row?save():advance('tags')
    }
    if(!['OpenAI','Anthropic',...extraProviders].includes(value)) return ask('provider')
    p.candidate=value
    return ask('key')
  }
  if(p.step==='key') {
    if(!validKey(p.candidate,value)) return ask('key')
    if(extraProviders.includes(p.candidate)) {
      try {await generate(p.candidate,value,[{role:'user',content:'Reply only OK.'}],true)}
      catch(e) {
        const problem=e.status===429?'Исчерпана квота или превышен лимит запросов.':e.status?'Сервис вернул HTTP '+e.status+'.':'Не получен ответ модели.'
        return respond(problem+' Ключ не сохранён. Проверьте доступ и повторите ввод или нажмите /cancel.')
      }
    }
    const adding=p.addReserve
    setProvider(p,p.candidate,await secret(env,id,value),adding)
    delete p.candidate
    delete p.addReserve
    if(adding) return switchMenu({p,value:'Назад к сервисам',ask,respond})
    return row?settings():advance('method')
  }
  if(p.step==='method') {
    if(value==='Ввести теги') return advance('tags')
    if(value==='Описать интересы') return advance('topics')
    return ask('method')
  }
  const preview=(words,omitted=[],extraCount=0)=>{
    const requested=parseInterests(p.pending||'').extra
    const included=words.flatMap(word=>word.split(/\s+\+\s+|\|/)).map(t=>t.trim().toLowerCase())
    const missing=requested.filter(term=>!included.some(t=>t===term.toLowerCase() ||
      t.split(/\s+/).includes(term.toLowerCase())))
    const note=missing.length?'\n\nПроверьте подсказки, которые не вошли дословно: '+missing.join(', '):''
    p.suggested=words
    p.step='confirm'
    const combined=words.filter(w=>/\s\+\s/.test(w)).length
    const intro=[
      'Поисковые выражения · '+words.length,
      'Это предложения для вашей ленты. Изменения ещё не сохранены.',
      'Статья подходит по теме, если совпадает хотя бы одна строка. Перенос строки, запятая и точка с запятой означают «ИЛИ».',
      combined?'Знак + означает «И». В одной статье нужны все части такой строки. Они могут быть в заголовке или аннотации.':'',
      words.some(w=>w.includes('|'))?'Знак | означает «ИЛИ» внутри условия. Из каждой группы достаточно одного варианта.':'',
      combined===words.length?'Во всех строках есть +. Для более широкого поиска добавьте отдельную фразу без плюса.':''
    ].filter(Boolean).join('\n')
    return respond(intro+'\n\n'+
      words.join('\n')+note+limitNotice(omitted,extraCount)+'\n\n«Принять» — использовать весь список. «Добавить теги» — расширить его. «Изменить» — ввести список заново. «Отмена» — выйти без изменений.',[['Принять','Добавить теги'],['Изменить']])
  }
  if(row && !p.step && value==='Исправить теги') {
    if(!replayedTags(c)) return settings()
    value=c.topics
    p.step='tags'
  }
  if(p.step==='tagRetry') {
    if(value==='Повторить запрос ИИ') {
      value=p.pending
      p.step='topics'
    } else if(value==='Подсказки для GAA' && gaaContext(p.pending)) {
      return preview(contextualGaa(p.pending,gaaContext(p.pending)))
    } else if(value==='Мои теги без ИИ') {
      const {extra}=parseInterests(p.pending)
      try { searchTags(extra.join(', ')) } catch { return advance('tags') }
      if(extra.some(t=>/^GAA$/i.test(t))) {
        p.ambiguous=extra.filter(t=>!/^GAA$/i.test(t))
        p.step='gaa'
        return respond('Уточните значение GAA.',[['Ген GAA','Повтор GAA'],['Уточнить вручную']])
      }
      if(extra.length) return preview(extra)
      return advance('tags')
    } else if(value==='Изменить описание') {
      delete p.pending
      return advance('topics')
    } else if(value==='Ввести теги') return advance('tags')
    else p.step='tags'
  }
  if(p.step==='gaa') {
    if(value==='Уточнить вручную') {
      delete p.ambiguous
      delete p.omitted
      return advance('tags')
    }
    const choices={'Ген GAA':gaaGene,'Повтор GAA':gaaRepeat}
    if(!Object.hasOwn(choices,value)) return respond('Выберите значение GAA.',[['Ген GAA','Повтор GAA'],['Уточнить вручную']])
    try {
      const omitted=p.omitted?.examples||[]
      omitted.language=p.omitted?.language
      omitted.invalid=p.omitted?.invalid
      const previous=p.omitted?.count||0
      const context=contextualGaa(p.pending||'',choices[value])
      const proposed=p.omitted?fitSuggestions([...context,...p.ambiguous],omitted):tags([...p.ambiguous,...context].join(', '))
      delete p.omitted
      delete p.ambiguous
      return preview(proposed,omitted,Math.max(0,previous-3))
    } catch { return advance('tags') }
  }
  if(p.step==='confirm' && value==='Добавить теги') return ask('append')
  if((p.step==='topics' && /^GAA$/i.test(value)) || ['tags','append'].includes(p.step)) {
    let entered,combined=false
    try {
      const parsed=parseInterests(value)
      combined=parsed.topic!==value
      const list=combined?parsed.extra.join(', '):value
      searchTags(list)
      entered=searchTags(p.step==='append'?[...p.suggested,list].join(', '):list)
      if(combined && parsed.topic && p.step==='tags') {
        if(Array.from(value).length>topicLimit) return respond('Сократите сообщение до 2000 символов.')
        p.pending=value
      }
    } catch {
      return respond('Если есть описание, начните новую строку со слова «Теги» и двоеточия.\n\n'+prompts.tags[0])
    }
    if(entered.some(t=>/^GAA$/i.test(t))) {
      p.ambiguous=entered.filter(t=>!/^GAA$/i.test(t))
      p.step='gaa'
      return respond('Что означает GAA в вашем запросе? Для других значений введите уточняющую фразу.',
        [['Ген GAA','Повтор GAA'],['Уточнить вручную']])
    }
    if(combined || p.step==='append') return preview(entered)
  }
  if(p.step==='topics') {
    const length=Array.from(value).length
    if(length>topicLimit) return respond('Длина сообщения вместе с тегами — '+length+' символов. Максимум — '+topicLimit+'. Сократите текст минимум на '+(length-topicLimit)+' симв. и отправьте заново.')
    let input
    try { input=parseInterests(value) } catch {
      return respond('Проверьте строку «Теги». Допускается до 40 условий по 200 символов, всего до 1100 символов. Уберите двойные кавычки, квадратные скобки и обратные косые черты. Проверьте, что по обе стороны операторов + и | есть слова. Отправьте описание и теги ещё раз.')
    }
    if(!input.topic) return respond('Перед строкой «Теги» напишите, какие статьи вы ищете. Отправьте описание и теги одним текстовым сообщением.')
    p.pending=value
    if(p.key) {
      const known=gaaContext(input.topic)
      const hasGaa=input.extra.some(t=>/^GAA$/i.test(t))
      const context=hasGaa && known ? contextualGaa(input.topic,known) : []
      const trace={service:p.provider}
      const omitted=[]
      try {
        const answer=await ai(env,id,p,value,false,trace)
        p.suggested=generatedTags(answer,input.topic,omitted,context)
      } catch(error) {
        const reason=diagnostic(error,trace)
        p.step='tagRetry'
        const options=[['Повторить запрос ИИ','Изменить описание'],['Ввести теги']]
        if(context.length) options.push(['Подсказки для GAA'])
        if(input.extra.length) options.push(['Мои теги без ИИ'])
        return respond(reason+'.\n\nОписание сохранено до отмены. Повторный запрос может расходовать квоту ИИ. Можно прислать готовые теги или выйти без сохранения изменений.\n\n'+prompts.tags[0],options)
      }
      if(hasGaa && !known) {
        p.omitted={invalid:omitted.invalid,language:omitted.language,examples:omitted.slice(0,3).map(t=>t.slice(0,121)),count:omitted.length}
        p.ambiguous=p.suggested.filter(t=>!(/\bGAA\b/i.test(t)))
        p.step='gaa'
        return respond('Уточните значение GAA.',[['Ген GAA','Повтор GAA'],['Уточнить вручную']])
      }
      return preview(p.suggested,omitted)
    }
    return advance('tags')
  }
  if(p.step==='confirm' && value!=='Принять') return advance('tags')
  if(['confirm','tags'].includes(p.step)) {
    try { c.tags=searchTags(p.step==='confirm'?p.suggested.join(', '):value) } catch { return ask('tags') }
    if(p.pending) c.topics=parseInterests(p.pending).topic
    else delete c.topics
    delete p.pending
    delete p.suggested
    return row?save(false,true):advance('schedule')
  }
  if(['schedule','interval','clock'].includes(p.step)) {
    if(p.step==='schedule' && value==='Другой интервал') return ask('interval')
    if(p.step!=='clock' && (intervals.has(value)||/^\d{1,3}$/.test(value))) {
      const n=intervals.get(value)||Number(value)
      if(n<1||n>365) return ask('interval')
      p.every=n
      return ask('clock')
    }
    if(p.step==='clock' && value.endsWith(' ч')) return ask('clock')
    try { next(value) } catch { return ask(p.step) }
    c.every=p.step==='clock'?p.every:1
    delete p.every
    c.schedule=value
    return row?save(true):advance('limit')
  }
  if(p.step==='limit') {
    if(!/^([1-9]|[12]\d|30)$/.test(value)) return ask('limit')
    c.limit=Number(value)
    return row?save():advance('format')
  }
  if(p.step==='format') {
    if(!['Единый дайджест','Каждая статья отдельно'].includes(value)) return ask('format')
    c.format=value==='Каждая статья отдельно'?'separate':'digest'
    if(c.format==='separate') return advance('images')
    c.images=0
    return row?save():summaryMenu()
  }
  if(p.step==='images') {
    if(!imageOptions.includes(value)) return ask('images')
    c.format='separate'
    c.images=imageOptions.indexOf(value)
    return row?save():summaryMenu()
  }
  if(p.step==='summary') {
    if(!['Выдержка без ИИ','Без обзора','Нет',...(p.key?['Обзор ИИ','Да']:[])].includes(value)) return summaryMenu()
    c.summary=['Да','Обзор ИИ'].includes(value)
    c.extract=value==='Выдержка без ИИ'
    return row||!p.key?save():advance('mode')
  }
  if(p.step==='confirmDeep') {
    if(value!=='Включить по расписанию'||!p.key) return ask('mode')
    c.mode=2
    return save()
  }
  if(p.step==='mode') {
    if(modeIndex(value)<0) return ask('mode')
    if(modeIndex(value)===2&&p.key) {
      p.step='confirmDeep'
      return respond(modes[2]+' · по расписанию · '+c.title+'\n\nПри каждом запуске ИИ уточнит запрос, оценит до 60 кандидатов и при наличии прочитает фрагменты до четырёх статей PMC. Веб-поиск · '+(webService(p)||'выключен')+'. При подключении запросы могут передаваться поисковым системам. Эти операции требуют больше времени и расходуют квоту API, возможны списания. При недоступности ИИ бот отправит доступные результаты с базовой сортировкой. Обзоры включаются отдельно.',[['Включить по расписанию'],['Назад к режимам']])
    }
    c.mode=p.key?modeIndex(value):0
    return save()
  }
  if(!row) return ask('provider')
  if(value==='Пауза'||value==='Возобновить') {
    await run(env,'UPDATE feeds SET due=?,lease=0,job=NULL,version=version+1 WHERE id=?',
      value==='Пауза'?null:next(c.schedule),scope)
    if(c.channel) await audit(env,scope,owner,value).run()
    return settings()
  }
  if(!p.step && (p.selected?value==='Опубликовать выпуск':['Подборка сейчас','/now'].includes(value))) {
    delete p.window
    return ask('period')
  }
  if(p.step==='first' && value==='Пропустить') {delete p.step; return home()}
  if(p.step==='first') p.step='period'
  if(['period','dates','once','publish','linkReady'].includes(p.step)) {
    if(['period','dates'].includes(p.step)) {
      if(value==='Свой период') return ask('dates')
      try {p.window=range(value)} catch {return ask(p.step)}
      p.once=0
      if(p.key) return ask('once')
    } else if(p.step==='once') {
      if(modeIndex(value)<0) return ask('once')
      p.once=modeIndex(value)
    }
    const mode=p.key?(p.once||0):0
    const label=p.window.seed?p.window.title+' · PMID '+p.window.seed:modes[mode]+' · '+p.window.start+' — '+p.window.end+' UTC'
    if(p.selected && (p.step!=='publish'||value!=='Да, опубликовать')) {
      p.step='publish'
      return respond('Опубликовать в «'+c.title+'»? Период · '+label+' · до '+c.limit+' статей. Возможны повторы прошлых выпусков.',[['Да, опубликовать','Отмена']])
    }
    const archive=p.window
    delete p.seed
    delete p.once
    delete p.window
    delete p.step
    const job=JSON.stringify({manual:true,restore:row.due,archive,mode,deadline:Date.now()+86400000})
    const queued=await one(env,'UPDATE feeds SET due=?,job=?,version=version+1 WHERE id=? AND job IS NULL AND lease<=? AND version=? RETURNING id,version',
      Date.now(),job,scope,Date.now(),row.version)
    if(!queued) return respond('Лента уже занята. Повторите после окончания сбора.',menu)
    await env.DB.batch([sql(env,"DELETE FROM continuations WHERE feed=? AND kind='manual'",scope),sql(env,'DELETE FROM search_keys WHERE feed=?',scope)])
    try {
      if(c.channel) await audit(env,scope,owner,'Публикация · '+label).run()
      const status=await respond('Подборка статей · '+label+' · до '+c.limit+' статей.\n'+(archive.seed?'Запрашиваю связи PubMed…':'Проверяю научные базы…'),menu)
      if(status?.message_id) await run(env,'UPDATE feeds SET job=? WHERE id=? AND version=? AND lease=0',JSON.stringify({...JSON.parse(job),message:status.message_id}),scope,queued.version)
    } finally {await dispatch(queued)}
    return
  }
  if(value==='Режим поиска') return p.key?ask('mode'):respond('Сейчас включён стандартный поиск. Для двух режимов с ИИ подключите ключ в личной ленте через «Ключ и провайдер».',controls(p.selected,p.key,row.due))
  if(value==='Иллюстрации') return c.format==='separate'?ask('images'):
    respond('Сначала выберите «Формат» → «Каждая статья отдельно».',controls(p.selected,p.key,row.due))
  if(value==='Описание интересов (ИИ)') value='Темы'
  if(value==='Поисковые выражения') value='Теги'
  const actions={'Темы':p.key?'topics':'tags','Теги':'tags','Расписание':'schedule','Размер выдачи':'limit','Формат':'format'}
  if(!p.selected) Object.assign(actions,{'Ключ и провайдер':'provider','Удалить данные':'erase'})
  if(value==='Обзоры') return summaryMenu()
  if(value==='Теги' || (value==='Темы' && !p.key)) {
    p.step='tags'
    return respond('Текущие теги\n'+c.tags.join(', ')+'\n\nПришлите весь новый список. '+prompts.tags[0])
  }
  if(Object.hasOwn(actions,value)) return ask(actions[value])
  return home()
}

export default {
  async fetch(req,env,ctx) {
    const url=new URL(req.url)
    if(url.pathname==='/health') return new Response('Science Radar')
    const id=url.pathname.match(/^\/bot\/(manager|\d+)$/)?.[1]
    if(!id || req.method!=='POST' || req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==await hookSecret(env,id))
      return new Response('Forbidden',{status:403})
    try {
      const u=await req.json()
      if(id==='manager') await manage(env,u,url.origin)
      else await personal(env,id,u,ctx)
    } catch(e) {
      console.warn('webhook',e.status||e.name)
      if(![400,403].includes(e.status)) return new Response('Retry',{status:503})
    }
    return new Response('ok')
  },
  scheduled(event,env,ctx) {ctx.waitUntil(schedule(env))},
  async queue(batch,env) {
    for(const message of batch.messages) await processJob(env,message.body)
  }
}
