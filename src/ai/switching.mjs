import {cloud,extraProviders} from './providers.mjs'

const names=['OpenAI','Anthropic',...extraProviders]
export const chain=p=>p.key?[{provider:p.provider,key:p.key},...(p.backups||[])]:[]
export function setProvider(p,provider,key,reserve=false) {
  const others=chain(p).filter(x=>x.provider!==provider)
  const list=reserve?[...others,{provider,key}]:[{provider,key},...others]
  p.provider=list[0].provider
  p.key=list[0].key
  p.backups=list.slice(1)
  p.autoAI=false
}
export async function statistics(env,id) {
  const day=new Date().toISOString().slice(0,10)
  const {results}=await env.DB.prepare('SELECT * FROM ai_usage WHERE bot=? AND day=? ORDER BY provider').bind(id,day).all()
  const lines=['ИИ · '+day+' UTC · личная лента и каналы']
  for(const r of results) {
    lines.push('\n'+r.provider+' · запросов '+r.calls+' · ошибок '+r.failures+' · резервных запросов '+r.backups,
      'Обзоров '+r.reviews+' · токены вход / выход '+r.input+' / '+r.output)
    if(r.unmetered) lines.push('Без данных о токенах · '+r.unmetered)
    if(r.provider===cloud&&!r.unmetered) lines.push('Ориентировочно осталось '+Math.max(0,10000-Math.ceil((26668*r.input+204805*r.output)/1e6))+' из 10 000 нейронов')
    if(r.provider==='Groq') lines.push('По бесплатному тарифу осталось до '+Math.max(0,100-r.calls)+' из 100 запросов')
  }
  if(!results.length) lines.push('Сегодня запросов не было.')
  lines.push('\nОценка только по этому боту. Проверки ключей, другие боты и внешние расходы не учтены. Точный остаток смотрите у провайдера.')
  return lines.join('\n')
}
export async function switchMenu({p,value,ask,respond}) {
  const list=chain(p)
  const active=list.map(x=>x.provider)
  const buttons=active.map(v=>[v])
  const show=(note='')=>{
    p.step='switchMenu'
    delete p.switchTarget
    return respond(note+'Основной · '+p.provider+'\nРезерв по порядку · '+(active.slice(1).join(' → ')||'нет')+'\nАвтопереключение · '+(p.autoAI?'вкл':'выкл')+'\n\nНастройки общие для личной ленты и каналов. При ручном выборе прежний основной станет первым резервным. После изменения состава или порядка подтвердите автопереключение заново.',
      [...(active.length<names.length?[['Добавить сервис']]:[]),...(active.length>1?[['Сделать основным','Удалить резерв'],[p.autoAI?'Выключить автопереключение':'Включить автопереключение']]:[]),['Настройки']])
  }
  if(!active.length) return ask('provider')
  if(value==='Назад к сервисам') return show()
  if(p.step==='switchMenu') {
    if(value==='Добавить сервис') {
      p.step='switchAdd'
      return respond('Выберите дополнительный сервис. Чтобы разрешить автоматическую отправку данных, отдельно включите автопереключение.',[...names.filter(x=>!active.includes(x)).map(x=>[x]),['Назад к сервисам']])
    }
    if(active.length<2) return show()
    if(value==='Выключить автопереключение') {p.autoAI=false;return show()}
    if(value==='Включить автопереключение') {
      p.step='switchConsent'
      return respond('При лимите ИИ бот передаст тот же запрос следующему доступному сервису. Возможны расходы по тарифу каждого сервиса. Резерв для встроенного веб-поиска · OpenAI и Anthropic.\n\n'+active.join(' → '),[['Разрешить переключение'],['Назад к сервисам']])
    }
    if(value==='Сделать основным'||value==='Удалить резерв') {
      p.step=value==='Сделать основным'?'switchPrimary':'switchDelete'
      return respond(value+' · выберите сервис',[...buttons.slice(1),['Назад к сервисам']])
    }
  }
  if(p.step==='switchConsent'&&value==='Разрешить переключение'&&active.length>1) p.autoAI=true
  if(p.step==='switchAdd'&&names.includes(value)&&!active.includes(value)) {
    p.candidate=value
    p.addReserve=true
    return ask('key')
  }
  const picked=list.slice(1).find(x=>x.provider===value)
  if(p.step==='switchPrimary'&&picked) setProvider(p,picked.provider,picked.key)
  if(p.step==='switchDelete'&&picked) {
    p.switchTarget=value
    p.step='switchConfirm'
    return respond('Удалить сохранённый ключ '+value+' из этого бота?',[['Удалить резервный ключ'],['Назад к сервисам']])
  }
  if(p.step==='switchConfirm'&&value==='Удалить резервный ключ') {
    p.backups=list.slice(1).filter(x=>x.provider!==p.switchTarget)
    p.autoAI=false
  }
  return show()
}
