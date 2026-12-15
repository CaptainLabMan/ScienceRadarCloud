import {categories} from '../search/arxiv.mjs'
import {disabledReason,options,filterRows,describe,phrases,expandTags} from '../search/free.mjs'
import {suggestedTerms} from '../search/pubmed.mjs'
import {tags} from '../core.mjs'
const cancel=[['Отмена']]
const actions=new Map([['Похожие статьи','similar'],['Более новые похожие','newer'],['Цитирующие статьи','cited']])
export async function extraMenu({p,c,value,respond,save}) {
  const ask=(step,text,buttons=[])=>{
    p.step=step
    return respond(text,[...buttons,...cancel])
  }
  const customSubject=()=>ask('customSubject','Введите до 12 названий или синонимов с новой строки, через запятую или точку с запятой. Достаточно одного совпадения в названии, аннотации, ключевых словах или MeSH. Лучше вводить по-английски.\n\nПример\nzebrafish, Danio rerio')
  const arxivMenu=()=>ask('arxivFilter','Категории arXiv · по умолчанию все. Укажите до 12 кодов через запятую. Подходит любое совпадение, включая дополнительные категории.\n\nq-bio.GN — геномика и сплайсинг\nq-bio.BM — биомолекулы\nq-bio.QM — количественные методы\nq-bio.MN — молекулярные сети\ncs.LG, stat.ML — машинное обучение\ncs.AI — искусственный интеллект\n\nПример\nq-bio.GN, cs.LG\n\nДругие коды — https://arxiv.org/category_taxonomy. Проверьте регистр и написание. Для поиска только в arXiv выберите источник 5.',[['Все категории'],['q-bio.GN','q-bio.QM'],['q-bio.BM','q-bio.MN'],['cs.LG','cs.AI','stat.ML']])
  const filters=()=>{
    p.step='filters'
    const f=p.filters
    const why=disabledReason(f,4,true)
    const note=why?'\n⏸ arXiv · '+why:''
    return respond('Фильтры · '+c.title+'\n'+describe(p.filters)+note+'\n\nСтрогие фильтры пропускают записи без нужной отметки. При изменении фильтров очередь неотправленных статей будет собрана заново.',filterRows)
  }
  if(value==='Фильтры'&&!p.step) {
    p.filters={...c.filters}
    return filters()
  }
  if(p.step==='filters') {
    if(value==='Применить фильтры') {
      const changed=JSON.stringify(c.filters||{})!==JSON.stringify(p.filters)
      c.filters=p.filters
      delete p.filters
      return save(false,changed)
    }
    if(value==='Сбросить фильтры') {p.filters={};return filters()}
    if(value==='Обязательные слова'||value==='Исключаемые слова') {
      p.field=value==='Обязательные слова'?'must':'not'
      return ask('phraseFilter',value+' · до 12 фраз с новой строки, через запятую или точку с запятой. Ищу в заголовке и аннотации. '+(p.field==='must'?'Нужны все фразы.\nПример\nsleep quality, exercise':'Достаточно одной для исключения.\nПример\nshift work, jet lag'),[['Очистить']])
    }
    if(value==='Категории arXiv') return arxivMenu()
    if(value==='Источники') return ask('baseFilter','Отправьте номера через запятую. Например 1, 2.\n1. PubMed\n2. Europe PMC\n3. bioRxiv\n4. medRxiv\n5. arXiv\nПри разовом поиске bioRxiv и medRxiv доступны через Europe PMC. arXiv запрашивается отдельно.',[['Все источники']])
    if(value==='Порог релевантности') return ask('threshold','Минимальное текстовое совпадение от 0 до 100. Это условная оценка. Высокий порог может скрыть нужные статьи. 0 отключает фильтр.',[['0','30','50','70']])
    const key=Object.keys(options).find(k=>options[k][0]===value)
    if(key) {
      p.field=key
      const prompt=key==='subject'?'Объект исследования\n\n«Люди или мыши» включает исследования на людях, на мышах и на обеих группах. Достаточно одного совпадения. Метод выбирается в разделе «Определение объекта». «Свой вариант» ищет по словам.':
        key==='strictMesh'?'Для вариантов «Люди», «Мыши» и «Люди или мыши».\n\nРасширенный · по умолчанию. Учитывает MeSH, название, аннотацию и ключевые слова, включая препринты. Возможны случайные упоминания.\n\nСтрогий MeSH · только рубрики базы. Работы без разметки и источники препринтов исключаются.':value
      return ask('enumFilter',prompt,Object.keys(options[key][1]).map(v=>[v]))
    }
    return filters()
  }
  if(p.step==='customSubject') {
    let terms
    try {terms=phrases(value)} catch {return customSubject()}
    if(!terms.length) return customSubject()
    delete p.filters.human
    p.filters.subject=terms
    return filters()
  }
  if(p.step==='enumFilter') {
    if(p.field==='human') {
      p.field='subject'
      if(value==='Только люди (MeSH)') value='Люди'
    }
    if(p.field==='subject'&&value==='Люди и мыши') value='Люди или мыши'
    const labels=options[p.field][1]
    if(Object.hasOwn(labels,value)) {
      if(p.field==='subject') {
        if(labels[value]==='custom') return customSubject()
        delete p.filters.human
      }
      if(labels[value]) p.filters[p.field]=labels[value]
      else delete p.filters[p.field]
    }
    return filters()
  }
  if(p.step==='phraseFilter') {
    try {p.filters[p.field]=phrases(value)}
    catch {return ask('phraseFilter','Введите до 12 слов или фраз с новой строки, через запятую или точку с запятой, без операторов. Пример · sleep quality, exercise',[['Очистить']])}
    return filters()
  }
  if(p.step==='threshold') {
    if(!/^(?:\d{1,2}|100)$/.test(value)) return ask('threshold','Нужно число от 0 до 100.')
    p.filters.minimum=Number(value)
    return filters()
  }
  if(p.step==='arxivFilter') {
    if(value==='Все категории') delete p.filters.arxiv
    else {
      try {p.filters.arxiv=categories(value)} catch {return arxivMenu()}
    }
    return filters()
  }
  if(p.step==='baseFilter') {
    if(value==='Все источники') delete p.filters.sources
    else {
      if(!/^[1-5](?:\s*,\s*[1-5])*$/.test(value)) return ask('baseFilter','Введите номера от 1 до 5 через запятую. Пример · 1, 2',[['Все источники']])
      p.filters.sources=[...new Set(value.split(',').map(v=>Number(v)-1))]
    }
    return filters()
  }

  if(!p.step&&value==='Синонимы') {
    p.atoms=c.tags
    p.additions=c.tags
    p.skip=0
    p.step='dictionary'
  }
  if(p.step==='dictionary') {
    if(value==='Сохранить синонимы') {
      const changed=c.tags.join()!==p.additions.join()
      c.tags=p.additions
      delete p.additions
      delete p.atoms
      delete p.skip
      return save(false,changed)
    }
    if(p.skip!==null) {
      try {
        const r=await expandTags(p.atoms,p.skip)
        const rows=p.additions.map((before,i)=>{
          const extra=r.values[i].split(' + ')
          return before.split(/\s+\+\s+/).map((part,k)=>[...new Set([...part.split('|'),...(extra[k]||'').split('|')].map(x=>x.trim()).filter(Boolean))].join(' | ')).join(' + ')
        })
        p.additions=tags(rows.join(', '))
        p.skip=r.next
        p.notice=r.failed?'Часть справочников не ответила. Исходные фразы сохранены.':''
      } catch {
        return ask('dictionary','Расширение не помещается в лимит тегов. Сократите длинные условия через «Теги».')
      }
    }
    const changed=p.additions.join()!==c.tags.join()
    return ask('dictionary','HGNC и MeSH · '+(changed?'Проверьте расширенный запрос. Сохранение заменит теги и пересоберёт очередь.':'Новых синонимов пока нет.')+'\n'+p.additions.join('\n')+'\n'+p.notice,
      [...(p.skip!==null?[['Проверить ещё 5 терминов']]:[]),...(changed?[['Сохранить синонимы']]:[])])
  }

  const match=value.match(/^(?:\/similar\s+|PMID\s*:?\s*|https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,9})\/?(?:\?.*)?$/i)
  if((!p.step||p.step==='period'||p.step==='first')&&['По PMID','/similar'].includes(value))
    return ask('pmid','Пришлите PMID или ссылку на PubMed. Например 34530085.')
  if(p.step==='pmid'||((!p.step||p.step==='period'||p.step==='first')&&match)) {
    if(!match) return ask('pmid','Пример · https://pubmed.ncbi.nlm.nih.gov/34530085/')
    p.seed=match[1]
    return ask('links','PMID '+p.seed+' · Поиск по связям PubMed. Учитываются фильтры ленты, кроме выбора источников. Поиск без ИИ. Настройки обзоров и иллюстраций сохраняются.',[...Array.from(actions.keys(),k=>[k]),['Добавить теги статьи']])
  }
  if(p.step==='links') {
    if(value==='Добавить теги статьи') {
      let list=[]
      try {list=await suggestedTerms(p.seed)} catch {}
      if(!list.length) return ask('links','Не удалось получить авторские ключевые слова и главные рубрики MeSH.',Array.from(actions.keys(),k=>[k]))
      p.wordList=list
      return ask('pickWords','Выберите номера через запятую. Теги добавятся как самостоятельные темы поиска, очередь будет пересобрана.\n'+list.map((x,i)=>(i+1)+'. '+x).join('\n'))
    }
    if(!actions.has(value)) return ask('links','Выберите действие.',Array.from(actions.keys(),k=>[k]))
    p.window={seed:p.seed,kind:actions.get(value),title:value}
    p.once=0
    p.step='linkReady'
    return null
  }
  if(p.step==='pickWords') {
    try {
      if(!/^\d+(?:\s*,\s*\d+)*$/.test(value)) throw Error()
      const chosen=value.split(',').map(n=>p.wordList[Number(n)-1])
      if(chosen.some(x=>!x)) throw Error()
      c.tags=tags([...c.tags,...chosen].join(', '))
    } catch {return ask('pickWords','Проверьте номера и лимит тегов. Например 1, 2.')}
    delete p.wordList
    delete p.seed
    return save(false,true)
  }
  return null
}
