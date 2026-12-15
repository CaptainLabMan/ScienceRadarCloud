const day=86400000
const iso=t=>new Date(t).toISOString().slice(0,10)
export const periods=['3 дня','7 дней','Месяц','3 месяца','Год','3 года','5 лет','Свой период']
export function range(value,now=Date.now()) {
  const end=iso(now)
  if(value==='3 дня') return {start:iso(now-2*day),end}
  if(value==='7 дней') return {start:iso(now-6*day),end}
  const months=new Map([['Месяц',1],['3 месяца',3],['Год',12],['3 года',36],['5 лет',60]]).get(value)
  if(months) {
    const d=new Date(now), y=d.getUTCFullYear(),m=d.getUTCMonth()-months
    const n=Math.min(d.getUTCDate(),new Date(Date.UTC(y,m+1,0)).getUTCDate())
    return {start:iso(Date.UTC(y,m,n)+day),end}
  }
  const pair=value.match(/^(\d{4}-\d\d-\d\d)\s+(\d{4}-\d\d-\d\d)$/)
  if(!pair||pair[1]>pair[2]||pair[2]>end||pair[1]<'1000-01-01'||
    pair.slice(1).some(x=>!Number.isFinite(Date.parse(x))||iso(x)!==x)) throw Error('range')
  return {start:pair[1],end:pair[2]}
}

export const intervals=new Map([['Каждый день',1],['Каждые 2 дня',2],['Каждые 3 дня',3],['Раз в неделю',7]])
export function frequency(n) {
  return [...intervals].find(([,v])=>v===n)?.[0]||'Интервал в днях · '+n
}

export function watchStart(c,last,now) {
  const days=c.schedule.endsWith(' ч')?Math.ceil(parseInt(c.schedule)/24):(c.every||1)
  return iso(Math.min(now-days*day,last?last-day:now-2*day))
}

// Anchor to the scheduled local date, including across daylight saving changes.
export function following(c,due,now,next) {
  if(!(c.every>1)||c.schedule.endsWith(' ч')||!due||due<now-366*day) return next(c.schedule,now)
  const [clock,zone]=c.schedule.split(' ')
  const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
  const start=Date.parse(fmt.format(due)+'T'+clock+':00Z')
  const time=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
  for(let i=1;i<=370;i++) {
    const target=start+i*c.every*day
    let guess=target
    for(let n=0;n<3;n++) {
      const wall=Date.parse(fmt.format(guess)+'T'+time.format(guess)+':00Z')
      if(wall===target) break
      guess+=target-wall
    }
    if(guess>now) return guess
  }
  return next(c.schedule,now)
}
