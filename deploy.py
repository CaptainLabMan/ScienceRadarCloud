"""Deploy from macOS/Linux using a local Wrangler CLI. No server on the client."""
import base64
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import tempfile
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent
os.chdir(ROOT)
os.umask(0o077)
os.environ['NO_COLOR'] = '1'
private = ROOT / '.private'
config = private / 'wrangler.json'
keys = private / '.secrets.json'
state = private / '.deployment.json'
legacy = (keys, state, config, private / '.secrets.tmp', private / '.deployment.tmp',
          private / 'wrangler.tmp')
rules = ('/.private/', '/.secrets.*', '/.deployment.*', '/wrangler.json', '/wrangler.tmp',
         '/.wrangler/', '/.dev.vars*', '/.env*', '/node_modules', '/__pycache__/')


def command(*args, capture=False, optional=False, cwd=ROOT, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, stdout=subprocess.PIPE if capture else None)
    if result.returncode and not optional:
        if capture:
            print('Не удалось выполнить', Path(args[0]).name, args[1] if len(args)>1 else '')
        sys.exit('Ошибка команды. Исправьте причину и повторите python3 deploy.py.')
    return result.stdout if capture else result.returncode


def cli(*args, **kwargs):
    # Keep Wrangler project cache and logs beside the generated config.
    env = dict(os.environ, WRANGLER_LOG_PATH=str(private / 'wrangler.log'))
    return command(str(ROOT / 'node_modules/.bin/wrangler'), *args, cwd=private, env=env, **kwargs)


def write(path, data):
    with tempfile.NamedTemporaryFile(mode='w', dir=private, encoding='utf8', delete=False) as tmp:
        tmp_path = Path(tmp.name)
        try:
            json.dump(data, tmp, indent=2)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            tmp_path.replace(path)
        finally:
            tmp_path.unlink(missing_ok=True)


def initialize():
    if private.is_symlink() or (private.exists() and not private.is_dir()):
        sys.exit('Для .private нужен обычный каталог без символических ссылок.')
    ignore = ROOT / '.gitignore'
    if ignore.is_symlink() or (ignore.exists() and not ignore.is_file()):
        sys.exit('Проверьте .gitignore. Нужен обычный файл.')
    if shutil.which('git') and subprocess.run(
            ['git','rev-parse','--is-inside-work-tree'],stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL).returncode == 0:
        tracked = command('git','ls-files','--','.private','.secrets.*','.deployment.*',
                          'wrangler.json','wrangler.tmp','.wrangler','.env*','.dev.vars*',capture=True)
        if tracked.strip():
            sys.exit('Git уже отслеживает локальные настройки. Проверьте git ls-files и исключите их из индекса перед запуском.')
    old_rules = ignore.read_text(encoding='utf8').splitlines() if ignore.exists() else []
    missing = [line for line in rules if line not in old_rules]
    if missing:
        with ignore.open('a', encoding='utf8') as out:
            out.write('\n'+'\n'.join(missing)+'\n')
    private.mkdir(mode=0o700, exist_ok=True)
    private.chmod(0o700)
    inner = private / '.gitignore'
    if inner.is_symlink() or (inner.exists() and not inner.is_file()):
        sys.exit('Проверьте .private/.gitignore.')
    if not inner.exists():
        inner.write_text('*\n',encoding='utf8')
    moves = []
    for dest in legacy:
        src = ROOT / dest.name
        for path in (src,dest):
            if path.is_symlink() or (path.exists() and not path.is_file()):
                sys.exit('Неожиданный тип файла '+path.name+'. Перенос остановлен.')
        if src.exists():
            if dest.exists():
                sys.exit('Найдены две копии '+dest.name+' в корне и .private. Проверьте их перед переносом. Файлы сохранены.')
            moves.append((src,dest))
    cache = ROOT / '.wrangler'
    local_cache = private / '.wrangler'
    for path in (cache, local_cache):
        if path.is_symlink() or (path.exists() and not path.is_dir()):
            sys.exit('Проверьте каталог .wrangler перед запуском.')
    if cache.exists() and not local_cache.exists():
        cache.rename(local_cache)
    for src,dest in moves:
        src.chmod(0o600)
        src.rename(dest)
        print('Перенесён',src.name,'→ .private/')
    for path in legacy:
        if path.exists():
            path.chmod(0o600)
    if config.exists():
        data = json.loads(config.read_text(encoding='utf8'))
        if data.get('main') in ('worker.mjs','./worker.mjs','../worker.mjs'):
            data['main']='../src/worker.mjs'
            write(config,data)
    if not keys.exists() and any(path.exists() for path in legacy[1:]):
        sys.exit('Восстановите .private/.secrets.json из резервной копии. Новые ключи не создавались.')


def telegram(token, method, **params):
    req = urllib.request.Request('https://api.telegram.org/bot'+token+'/'+method,
        json.dumps(params).encode(), {'Content-Type':'application/json'})
    try:
        with urllib.request.urlopen(req,timeout=25) as response:
            return json.load(response)['result']
    except urllib.error.HTTPError as error:
        sys.exit(f'Telegram {method} HTTP {error.code}. Проверьте токен, режим управления и адрес Worker.')
    except (OSError,ValueError,KeyError):
        sys.exit('Проверьте доступ к api.telegram.org и повторите запуск.')


def main():
    if not (ROOT / 'src/worker.mjs').is_file():
        sys.exit('Поместите deploy.py в папку ScienceRadarCloud рядом с каталогом src.')
    if sys.argv[1:] not in ([],['--init-only']):
        sys.exit('Использование: python3 deploy.py [--init-only]')
    initialize()
    if sys.argv[1:]:
        print('Папка .private готова. Развёртывание не запускалось.')
        return
    if not shutil.which('node') or not shutil.which('npm'):
        sys.exit('Установите Node.js 24 LTS с npm, затем перезапустите Terminal.')
    if int(command('node','-p','process.versions.node.split(".")[0]',capture=True))<24:
        sys.exit('Нужен Node.js 24 или новее.')
    command('node','tests/test.mjs')
    if not Path('node_modules/.bin/wrangler').exists():
        command('npm','install','--no-fund','--no-audit')
    if not keys.exists():
        token=getpass.getpass('Вставьте токен отдельного управляющего бота из BotFather: ').strip()
        if not re.fullmatch(r'\d+:[\w-]{20,}',token):
            sys.exit('Неверный формат токена.')
        info=telegram(token,'getMe')
        if telegram(token,'getWebhookInfo').get('url'):
            sys.exit('У бота уже настроен webhook. Используйте отдельного нового бота.')
        write(keys,dict(MANAGER_TOKEN=token,HOOK_KEY=secrets.token_hex(32),
                        DATA_KEY=base64.b64encode(secrets.token_bytes(32)).decode()))
    credentials=json.loads(keys.read_text())
    token=credentials['MANAGER_TOKEN']
    info=telegram(token,'getMe')
    name='science-radar-'+str(info['id'])
    resource=name+'-db'
    queue=name+'-jobs'
    saved=json.loads(state.read_text()) if state.exists() else {}
    if saved.get('name',name)!=name:
        sys.exit('Токен принадлежит другому боту. Восстановите предыдущую конфигурацию.')
    current=telegram(token,'getWebhookInfo')['url']
    if current and current!=saved.get('url','')+'/bot/manager':
        sys.exit('Адрес webhook изменился. Проверьте подключение в Telegram.')
    if not info.get('can_manage_bots'):
        telegram(token,'setMySettings',can_manage_bots=True)
    # A previous deployment saved its URL before the local health check failed.
    if not current and saved.get('url') and saved.get('db') and saved.get('queue'):
        url = saved['url']
        if not re.fullmatch(r'https://' + re.escape(name) + r'\.[a-zA-Z0-9-]+\.workers\.dev', url):
            sys.exit('Проверьте сохранённый адрес Worker.')
        print('Worker уже развёрнут. Продолжаю с регистрации webhook.')
        return connect_manager(url, credentials, info)
    if not os.getenv('CLOUDFLARE_API_TOKEN') and not saved.get('login'):
        cli('login')
        saved.update(name=name,login=True)
        write(state,saved)
    if not saved.get('db'):
        def databases():
            return json.loads(cli('d1','list','--json',capture=True))
        items=databases()
        if not any(row['name']==resource for row in items):
            cli('d1','create',resource)
            items=databases()
        saved.update(name=name,db=next(row['uuid'] for row in items if row['name']==resource))
        write(state,saved)
    if not saved.get('queue'):
        if cli('queues','create',queue,optional=True):
            cli('queues','info',queue)
        saved['queue']=queue
        write(state,saved)
    write(config,dict(name=name,main='../src/worker.mjs',compatibility_date='2025-09-01',
        workers_dev=True,preview_urls=False,
        d1_databases=[dict(binding='DB',database_name=resource,database_id=saved['db'])],
        triggers=dict(crons=['* * * * *']),
        queues=dict(producers=[dict(binding='JOBS',queue=queue)],
                    consumers=[dict(queue=queue,max_batch_size=1,max_batch_timeout=1,max_retries=2,max_concurrency=1)])))
    cli('d1','execute',resource,'--remote','--file='+str(ROOT / 'db/schema.sql'),'--yes')
    output=cli('deploy','--secrets-file',str(keys),capture=True)
    urls=re.findall(r'https://[a-zA-Z0-9.-]+\.workers\.dev',output)
    url=next((x for x in urls if x.startswith('https://'+name+'.')),None)
    if not url:
        url=input('Скопируйте https://…workers.dev из Cloudflare → Workers & Pages → '+name+': ').strip().rstrip('/')
    if not re.fullmatch(r'https://'+re.escape(name)+r'\.[\w-]+\.workers\.dev',url):
        sys.exit('Неверный адрес Worker.')
    if saved.get('url',url)!=url:
        sys.exit('Адрес Worker изменился. Восстановите прежний поддомен перед обновлением.')
    saved['url']=url
    write(state,saved)
    connect_manager(url, credentials, info)


def connect_manager(url, credentials, info):
    token = credentials['MANAGER_TOKEN']
    print('Проверяю Worker:', url)
    try:
        with urllib.request.urlopen(url + '/health', timeout=8) as response:
            if response.read().strip() != b'Science Radar':
                sys.exit('Ответ /health не совпал с Science Radar. Проверьте адрес Worker.')
    except urllib.error.HTTPError as error:
        sys.exit(f'Worker /health вернул HTTP {error.code}. Проверьте состояние Worker в Cloudflare.')
    except OSError as error:
        reason = getattr(error, 'reason', error)
        if not isinstance(reason, (socket.gaierror, TimeoutError, ConnectionError)):
            sys.exit(f'Проверка /health завершилась ошибкой: {reason}')
        print(f'Локальная проверка /health недоступна ({reason}). Проверяю подключение через Telegram.')

    target = url + '/bot/manager'
    previous = telegram(token, 'getWebhookInfo')
    if previous.get('url') and previous['url'] != target:
        sys.exit('У бота обнаружен другой webhook. Проверьте настройки.')
    hook = hmac.new(credentials['HOOK_KEY'].encode(), b'manager', hashlib.sha256).hexdigest()
    started = int(time.time())
    if not telegram(token, 'setWebhook', url=target, secret_token=hook,
                    allowed_updates=['message', 'managed_bot'], max_connections=1):
        sys.exit('Telegram отклонил регистрацию webhook.')
    for attempt in range(5):
        status = telegram(token, 'getWebhookInfo')
        if status.get('url') != target:
            sys.exit('Telegram не подтвердил адрес webhook.')
        if status.get('last_error_date', 0) >= started:
            sys.exit('Webhook зарегистрирован. Ошибка доставки Telegram: ' +
                     status.get('last_error_message', 'причина не указана'))
        if not status.get('pending_update_count'):
            break
        if attempt < 4:
            time.sleep(2)
    print('Webhook зарегистрирован:', target)
    print('Ожидают доставки:', status.get('pending_update_count', 0))
    print('Проверьте ответ на /start: https://t.me/' + info['username'] + '?start=create')


if __name__=='__main__':
    main()
