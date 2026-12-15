import {one,all,run,sql,tg,send,hookSecret,tokenFor,ownerCheck} from '../core.mjs'
const labels=['Предпросмотр','Публикация','Темы и теги','Фильтры','Расписание','Оформление и размер выдачи','Пауза и запуск','Платный ИИ']
export const rights={preview:1,publish:2,tags:4,filters:8,schedule:16,format:32,pause:64,ai:128}
const roles=new Map([['Администратор',127],['Редактор',3],['Читатель',0]])
export const roleName=n=>[...roles].find(([,v])=>v===n)?.[0]||'Свои права'
export const summary=n=>labels.filter((_,i)=>n&(1<<i)).join(', ')||'Только чтение в Telegram'
export const audit=(env,feed,actor,text)=>sql(env,'INSERT INTO team_log(feed,actor,at,action) VALUES(?,?,?,?)',feed,actor,Date.now(),text.slice(0,320))
export const when=t=>new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC'
const day=86400000
const menu=[['Добавить пользователя'],['Список пользователей','Приглашения'],['История действий'],['К меню канала']]
const back=['Управление доступом','К меню канала']
const pick=[...Array.from(roles.keys(),k=>[k]),['Свои права'],back]
export async function accessMenu({env,row,p,value,respond,owner}) {
  const feed=row.id
  const screen=(step,text,buttons=menu)=>{
    p.step='access'
    p.acl.step=step
    return respond(text,buttons)
  }
  const home=(note='')=>{
    p.acl={feed}
    return screen('home',note+'Управление доступом · '+JSON.parse(row.config).title+'\nПрава действуют только в Science Radar. Управление доступом и ключами остаётся у владельца. Платный ИИ по умолчанию выключен.')
  }
  if(value==='Управление доступом'||p.acl?.feed!==feed) return home()
  const a=p.acl
  const members=async(pending=false)=>{
    const rows=await all(env,pending?'SELECT actor,rights,expires FROM team_invites WHERE feed=? AND expires>? ORDER BY actor':'SELECT actor,rights FROM team_members WHERE feed=? ORDER BY actor',feed,...(pending?[Date.now()]:[]))
    if(!rows.length) return home(pending?'Активных приглашений нет.\n':'Участников нет.\n')
    a.pending=pending
    return screen('list',pending?'Выберите приглашение для отмены.':'Выберите участника для изменения прав.',[...rows.map(r=>[roleName(r.rights)+' · '+r.actor]),back])
  }
  if(a.step==='home') {
    if(value==='Добавить пользователя') return screen('id','Пришлите числовой Telegram ID сотрудника. Он может узнать его командой /id в фабрике ботов. Ссылка будет действовать 24 часа только для него.',[back])
    if(value==='Список пользователей'||value==='Приглашения') return members(value==='Приглашения')
    if(value==='История действий') {
      const rows=await all(env,'SELECT actor,at,action FROM team_log WHERE feed=? ORDER BY id DESC LIMIT 20',feed)
      return screen('home','Последние действия · UTC\n'+(rows.map(r=>when(r.at)+' · '+r.actor+' · '+r.action).join('\n').slice(0,3900)||'Записей пока нет.'))
    }
  }
  if(a.step==='id') {
    if(!/^[1-9]\d{0,15}$/.test(value)||!Number.isSafeInteger(+value)||+value===owner) return screen('id','Нужен числовой ID другого пользователя.',[back])
    a.actor=+value
    if(await one(env,'SELECT 1 FROM team_members WHERE feed=? AND actor=?',feed,a.actor)) return home('Участник уже добавлен. Откройте список пользователей.\n')
    return screen('role','Выберите роль для '+a.actor+'. Администратор управляет выпусками и настройками. Редактор просматривает и публикует. Читатель не управляет каналом.',pick)
  }
  if(a.step==='list') {
    a.actor=Number(value.match(/ · (\d+)$/)?.[1])
    if(!a.actor) return home()
    const r=await one(env,a.pending?'SELECT * FROM team_invites WHERE feed=? AND actor=?':'SELECT * FROM team_members WHERE feed=? AND actor=?',feed,a.actor)
    if(!r) return home('Запись уже недоступна.\n')
    a.rights=r.rights
    a.revision=r.revision||r.digest
    return screen('edit',a.actor+' · '+roleName(r.rights)+'\n'+summary(r.rights)+(a.pending?'\nДо '+when(r.expires):''),a.pending?[['Отменить приглашение'],back]:[['Изменить права'],['Отозвать доступ'],back])
  }
  if(a.step==='edit') {
    if(value==='Изменить права'&&!a.pending) return screen('role','Выберите роль или измените отдельные права.',pick)
    if(value===(a.pending?'Отменить приглашение':'Отозвать доступ')) return screen('revoke','Подтвердите отзыв для '+a.actor+'.',[['Да, отозвать'],back])
  }
  if(a.step==='revoke'&&value==='Да, отозвать') {
    const removed=await run(env,a.pending?'DELETE FROM team_invites WHERE feed=? AND actor=? AND digest=?':'DELETE FROM team_members WHERE feed=? AND actor=? AND revision=?',feed,a.actor,a.revision)
    if(!removed.meta.changes) return home('Данные изменились. Проверьте текущий список.\n')
    await env.DB.batch([audit(env,feed,owner,(a.pending?'Отменено приглашение ':'Отозван доступ ')+a.actor),sql(env,'DELETE FROM team_sessions WHERE actor=? AND feed=?',a.actor,feed)])
    return home('Доступ отозван · '+a.actor+'\n')
  }
  const customize=()=>screen('custom','Измените права для '+a.actor+'. Платный ИИ разрешает расходовать средства владельца при разрешённых действиях.',[...labels.map((v,i)=>[(a.rights&(1<<i)?'✅ ':'▫️ ')+v]),['Проверить права'],back])
  const confirm=()=>screen('confirm',a.actor+' · '+roleName(a.rights)+'\n'+summary(a.rights)+'\n'+(a.rights&128?'Разрешены расходы на API владельца.':'Платный ИИ недоступен.')+(a.rights===0?'\nПодписка на канал оформляется отдельно в Telegram.':''),[['Свои права'],[a.revision?'Сохранить права':'Создать приглашение'],back])
  if(['role','confirm'].includes(a.step)&&value==='Свои права') {a.rights??=0;return customize()}
  if(a.step==='role'&&roles.has(value)) {a.rights=roles.get(value);return confirm()}
  if(a.step==='custom') {
    if(value==='Проверить права') return confirm()
    const i=labels.indexOf(value.replace(/^(✅ |▫️ )/,''))
    if(i>=0) a.rights^=1<<i
    return customize()
  }
  if(a.step==='confirm'&&a.revision&&value==='Сохранить права') {
    const changed=await run(env,'UPDATE team_members SET rights=?,revision=? WHERE feed=? AND actor=? AND revision=?',a.rights,crypto.randomUUID(),feed,a.actor,a.revision)
    if(!changed.meta.changes) return home('Откройте список заново.\n')
    await env.DB.batch([audit(env,feed,owner,'Изменены права '+a.actor+' · '+summary(a.rights)),sql(env,'DELETE FROM team_sessions WHERE actor=? AND feed=?',a.actor,feed)])
    return home('Права сохранены. Сотруднику нужно снова открыть /team.\n')
  }
  if(a.step==='confirm'&&!a.revision&&value==='Создать приглашение') {
    const name=(await tg(env.MANAGER_TOKEN,'getMe')).username
    const code=crypto.randomUUID().replaceAll('-','')
    const digest=await hookSecret(env,'team:'+code)
    const expires=Date.now()+day
    await env.DB.batch([sql(env,'INSERT OR REPLACE INTO team_invites(feed,actor,rights,digest,expires) VALUES(?,?,?,?,?)',feed,a.actor,a.rights,digest,expires),audit(env,feed,owner,'Приглашение '+a.actor+' · '+summary(a.rights))])
    return home('Одноразовая ссылка для '+a.actor+' до '+when(expires)+'\nhttps://t.me/'+name+'?start=team_'+code+'\nПерешлите ссылку сотруднику.\n\n')
  }
  return home()
}

export async function redeem(env,actor,code) {
  const digest=await hookSecret(env,'team:'+code)
  const r=await one(env,'SELECT i.*,f.bot,f.config,b.owner FROM team_invites i JOIN feeds f ON f.id=i.feed JOIN bots b ON b.id=f.bot WHERE i.actor=? AND i.digest=? AND i.expires>?',actor,digest,Date.now())
  const deny=()=>send(env.MANAGER_TOKEN,actor,'Приглашение недоступно для этого аккаунта или уже использовано. Чтобы открыть доступные каналы, отправьте /team.')
  if(!r||!await live(env,r)) return deny()
  const result=await env.DB.batch([
    sql(env,'INSERT OR IGNORE INTO team_members(feed,actor,rights,revision) SELECT feed,actor,rights,? FROM team_invites WHERE actor=? AND digest=? AND expires>?',crypto.randomUUID(),actor,digest,Date.now()),
    sql(env,'DELETE FROM team_invites WHERE actor=? AND digest=?',actor,digest)
  ])
  if(!result[0].meta.changes) return deny()
  await env.DB.batch([audit(env,r.feed,actor,'Приглашение принято · '+summary(r.rights)),sql(env,'DELETE FROM team_sessions WHERE actor=?',actor)])
  return send(env.MANAGER_TOKEN,actor,'Доступ получен · '+JSON.parse(r.config).title+'\n'+summary(r.rights)+'\nДля входа нажмите /team.',[['/team']])
}
export async function live(env,r) {
  const ch=JSON.parse(r.config).channel
  if(!ch||r.feed!==r.bot+'/'+ch) return false
  try {return !!await ownerCheck(await tokenFor(env,r.bot),r.bot,r.owner,ch)} catch {return false}
}
export async function validGrant(env,feed,job) {
  const grant=await one(env,'SELECT rights FROM team_members WHERE feed=? AND actor=? AND revision=?',feed,job.actor,job.revision)
  return !!(grant && (grant.rights&(job.preview?1:2)) && (!job.paid||(grant.rights&128)))
}
