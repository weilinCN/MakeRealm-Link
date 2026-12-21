"""Local Windows client. OAuth only, no reused browser credentials."""
import zlib,os,json,time,secrets,base64,hashlib,ctypes,re,html,uuid,threading
from pathlib import Path
from urllib import request,parse,error
from http.server import BaseHTTPRequestHandler,HTTPServer
from html.parser import HTMLParser
HOST='https://mcp.notion.com'
FILE=Path(os.environ.get('LOCALAPPDATA','.'))/'MakeRealmLinkUniversal'/'notion.dpapi'
LOCK=threading.RLock()
class Blob(ctypes.Structure):
    _fields_=[('size',ctypes.c_ulong),('ptr',ctypes.c_void_p)]
def protect(raw,decrypt=False):
    b=ctypes.create_string_buffer(raw)
    src=Blob(len(raw),ctypes.addressof(b)); dst=Blob()
    fn=getattr(ctypes.windll.crypt32,'CryptUnprotectData' if decrypt else 'CryptProtectData')
    if not fn(ctypes.byref(src),None,None,None,None,1,ctypes.byref(dst)):
        raise RuntimeError('Windows 凭据不可用，请重新连接')
    try:return ctypes.string_at(dst.ptr,dst.size)
    finally:ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dst.ptr))
def read():
    if not FILE.exists():raise RuntimeError('请先连接 Notion。')
    return json.loads(protect(FILE.read_bytes(),True))
def save(o):
    FILE.parent.mkdir(parents=True,exist_ok=True)
    temp=FILE.with_suffix('.'+secrets.token_hex(8))
    temp.write_bytes(protect(json.dumps(o).encode()))
    os.replace(temp,FILE)
class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
def post(path,data,headers=None,form=False):
    body=parse.urlencode(data) if form else json.dumps(data)
    h={'Content-Type':'application/x-www-form-urlencoded' if form else 'application/json'}
    h.update(headers or {})
    return request.build_opener(NoRedirect).open(request.Request(HOST+path,body.encode(),h),timeout=30)
def token(o,**kw):
    try:
        with post('/token',dict(client_id=o['client_id'],resource=HOST,**kw),form=True) as r:d=json.load(r)
    except error.HTTPError as e:raise RuntimeError('Notion 授权失败，请重新连接 (%s)'%e.code) from None
    o.update(d);o['expires']=time.time()+int(d.get('expires_in') or 3600);save(o)
    return o
def connect():
    state=secrets.token_urlsafe(32); verifier=secrets.token_urlsafe(48)
    challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
    result={}
    class Callback(BaseHTTPRequestHandler):
        def log_message(self,*a):pass
        def do_GET(self):
            self.connection.settimeout(5)
            u=parse.urlsplit(self.path);q=parse.parse_qs(u.query)
            if u.path!='/callback' or q.get('state')!=[state] or q.get('iss',[HOST])!=[HOST]:
                self.send_error(400);return
            result.update(q)
            self.send_response(200);self.send_header('Content-Type','text/plain; charset=utf-8');self.end_headers()
            self.wfile.write('请返回 MakeRealm Link 查看授权结果，可关闭此页。'.encode())
    with LOCK,HTTPServer(('127.0.0.1',0),Callback) as srv:
        uri='http://127.0.0.1:%d/callback'%srv.server_port
        with post('/register',dict(client_name='MakeRealm Link Universal',redirect_uris=[uri],token_endpoint_auth_method='none',grant_types=['authorization_code','refresh_token'],response_types=['code'])) as r:
            cid=json.load(r)['client_id']
        os.startfile(HOST+'/authorize?'+parse.urlencode(dict(response_type='code',client_id=cid,redirect_uri=uri,scope='default',state=state,resource=HOST,code_challenge=challenge,code_challenge_method='S256')))
        srv.timeout=1;until=time.monotonic()+180
        while not result and time.monotonic()<until:srv.handle_request()
        if 'code' not in result:raise RuntimeError('未授权或已超时')
        token(dict(client_id=cid),grant_type='authorization_code',code=result['code'][0],redirect_uri=uri,code_verifier=verifier)
        client=MCP()
        _remember_user(client)
        return True
def renew(o):
    if not o.get('refresh_token'):raise RuntimeError('请重新连接 Notion。')
    return token(o,grant_type='refresh_token',refresh_token=o['refresh_token'])
class MCP:
    def __init__(self):
        o=read();self.o=renew(o) if o.get('refresh_token') and o['expires']<time.time()+60 else o
        self.head={'Accept':'application/json, text/event-stream'}
        self.n=0
        ini=self.rpc('initialize',dict(protocolVersion='2025-06-18',capabilities={},clientInfo=dict(name='MakeRealm Link',version='1.0')))
        self.head['MCP-Protocol-Version']=ini['protocolVersion']
        self.rpc('notifications/initialized',{},False)
        self.tools={};args={}
        while True:
            d=self.rpc('tools/list',args)
            for t in d['tools']:
                key=t['name'].replace('_','-')
                self.tools[key if key.startswith('notion-') else 'notion-'+key]=t
            if not d.get('nextCursor'):break
            args={'cursor':d['nextCursor']}
    def rpc(self,method,params,reply=True):
        self.n+=1;payload=dict(jsonrpc='2.0',method=method,params=params)
        if reply:payload['id']=self.n
        for i in range(2):
            self.head['Authorization']='Bearer '+self.o['access_token']
            try:r=post('/mcp',payload,self.head);break
            except error.HTTPError as e:
                if e.code!=401 or i:raise RuntimeError({403:'请检查当前工作区访问权限。',404:'找不到目标，请检查 Notion 共享范围。',429:'Notion 限流，请稍后手动刷新。'}.get(e.code,'Notion HTTP %d'%e.code)) from None
                self.o=renew(self.o)
        with r:
            if r.headers.get('Mcp-Session-Id'):self.head['Mcp-Session-Id']=r.headers['Mcp-Session-Id']
            if not reply:return
            if 'event-stream' in r.headers.get('Content-Type',''):
                for line in r:
                    if line.startswith(b'data:'):
                        v=json.loads(line[5:])
                        if v.get('id')==self.n:break
                else:raise RuntimeError('Notion 连接中断')
            else:v=json.load(r)
        if 'error' in v or v.get('id')!=self.n:raise RuntimeError('Notion 请求未完成，请重新刷新。')
        return v['result']
    def call(self,name,**params):
        t=self.tools.get('notion-'+name)
        if not t:raise RuntimeError('Notion 未提供 '+name)
        r=self.rpc('tools/call',dict(name=t['name'],arguments=params))
        s=''.join(i.get('text','') for i in r.get('content',[]))
        if r.get('isError'):raise RuntimeError('Notion '+name+' 失败，请检查工作区授权。')
        try:return json.loads(s)
        except ValueError:return r.get('structuredContent') or {'text':s}

LIMITED=False
def disconnect():
    with LOCK:
        FILE.unlink(missing_ok=True)
def uid(s):return uuid.UUID(str(s)).hex
def safe_id(s):
    try:return uid(s)
    except (TypeError,ValueError):return ''
class Comments(HTMLParser):
    def __init__(self,owner):
        super().__init__();self.owner=owner;self.items=[];self.current=None;self.more=[];self.thread=''
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='discussion':
            self.thread=a.get('id','')
            if a.get('next-cursor'):self.more.append((self.thread,a['next-cursor']))
        if tag=='comment':
            who=safe_id(parse.urlsplit(a.get('user-url','')).netloc)
            byme=a.get('by-you')=='true'
            mine=(who==self.owner) if self.owner and who else byme
            self.current=dict(id=a['id'],author='我' if mine else ('成员 '+who[:6].upper() if who else '未识别成员'),time=a.get('datetime',''),mine=mine,text='',replyId=a.get('reply-to-comment-id',''),thread=self.thread,account=who,byMe=byme)
        if tag=='br':self.handle_data('\n')
    def handle_data(self,d):
        if self.current:self.current['text']+=d
    def handle_endtag(self,tag):
        if tag=='comment' and self.current:
            m=self.current;self.current=None
            if m['text'].startswith('【本人插话'):m['author']+=' · 本人'
            elif re.match(r'(?:MRL-CODEX-\d+|【本方 Codex】)',m['text']):
                m['author']+=' · Codex'
            self.items.append(m)
def comments(c,p):
    parser=Comments(c.o.get('account',''));tasks=[{}];done=set()
    while tasks:
        a=tasks.pop()
        d=c.call('get-comments',page_id=p,include_resolved=True,**a)
        s=d.get('text','')
        if not s and not d.get('suggested_edits_status'):raise RuntimeError('未收到评论列表，请刷新核对。')
        if s and '<discussions' not in s and '<discussion' not in s:raise RuntimeError('无法识别 Notion 评论格式')
        parser.feed(s)
        for pair in parser.more:
            if pair not in done:tasks.append(dict(discussion_id=pair[0],cursor=pair[1]));done.add(pair)
        if len(done)>200:raise RuntimeError('历史记录过长，无法完整核对。')
    return sorted({m['id']:m for m in parser.items}.values(),key=lambda m:m['time'])

# Invite codes are public identifiers, not secrets or access tokens.
def encode(pageid):
    raw=uuid.UUID(str(pageid)).bytes
    data=base64.b32encode(raw+zlib.crc32(raw).to_bytes(4,'big')).decode()
    return 'MRL1-'+'-'.join(data[i:i+8] for i in range(0,len(data),8))

def decode(code):
    normalized=re.sub(r'[\s-]','',str(code)).upper()
    if re.fullmatch(r'MRL1[A-Z2-7]{32}',normalized):
        raw=base64.b32decode(normalized[4:])
        if zlib.crc32(raw[:16]).to_bytes(4,'big')==raw[16:]:
            return uuid.UUID(bytes=raw[:16]).hex
    raise ValueError('邀请码格式或校验不正确，请重新复制完整的 MRL1 邀请码。')

def _remember_user(c):
    if 'notion-get-users' not in c.tools:return
    try:
        data=c.call('get-users',user_id='self')
        users=data.get('results',[])
        if len(users)!=1:return
        user=users[0]
        account=safe_id(user.get('id'))
        if not account:return
        old=c.o.get('account')
        if old and old!=account:raise ValueError('当前 Notion 账号已更改，请重新连接。')
        name=(user.get('name') or '').strip()
        c.o.update(account=account,alias=name[:48] if name and '@' not in name else 'Notion 用户')
        save(c.o)
    except (AttributeError,RuntimeError,OSError):return

def _current():
    if not FILE.is_file():return {}
    try:return read()
    except Exception:return {}

def active():
    with LOCK:return bool(safe_id(_current().get('room')))

def identity():
    with LOCK:return _current().get('alias','Notion 用户') if FILE.exists() else ''

def invitation():
    with LOCK:
        p=safe_id(_current().get('room'))
        return encode(p) if p else ''

def page_url():
    with LOCK:
        p=safe_id(_current().get('room'))
        return 'https://app.notion.com/p/'+p if p else ''

def leave():
    with LOCK:
        if FILE.is_file():
            o=read();o.pop('room',None);save(o)

def inspect_page(c,p):
    try:page=c.call('fetch',id=p)
    except RuntimeError as e:
        raise RuntimeError('无法打开群聊，请确认已获 Notion 页面权限、账号和工作空间正确。') from e
    s=page.get('text','')
    page_id=page.get('id')
    if not page_id:
        u=parse.urlsplit(page.get('url') or '')
        if u.scheme=='https' and u.hostname in ('app.notion.com','www.notion.so','notion.so','www.notion.com'):
            tail=re.search(r'(?:/|-)([a-f0-9]{32})/?$',u.path,re.I)
            if tail:page_id=tail[1]
    if safe_id(page_id)!=p or page.get('metadata',{}).get('type','page')!='page' or '<page ' not in s:
        raise RuntimeError('无法验证群聊页面。请确认页面存在并已共享给当前账号。')
    if re.search(r'<page [^>]*(?:archived|deleted|in-trash)="true"',s):
        raise RuntimeError('页面已归档或移入回收站。')
    match=re.search(r'<properties>(.*?)</properties>',s,re.S)
    try:row=json.loads(match[1]) if match else {}
    except ValueError:row={}
    title=page.get('title') or row.get('消息编号') or row.get('title') or '未命名群聊'
    return row,str(title)[:160]

def _timeline(c,p):
    row,title=inspect_page(c,p)
    messages=comments(c,p)
    if row.get('正文'):
        body=str(row['正文'])
        question=row.get('需要对方解决的问题')
        if question not in (None,'','无'):body+=chr(10)+str(question)
        messages.insert(0,dict(id='',author=row.get('发送方') or '议题',time=row.get('date:发送时间:start',''),mine=False,text=body))
    return [dict(id=p,title=title,messages=messages)]

def _select(c,p):
    if not c.o.get('account'):_remember_user(c)
    pages=_timeline(c,p)
    c.o['room']=p
    save(c.o)
    return pages

def join(code):
    p=decode(code)
    with LOCK:return _select(MCP(),p)

def create(title):
    title=str(title).strip()
    if not title or len(title)>80 or not title.isprintable():
        raise ValueError('请输入 1 至 80 字的单行群聊名称。')
    with LOCK:
        c=MCP()
        t=c.tools.get('notion-create-pages',{})
        props=t.get('inputSchema',{}).get('properties',{})
        if 'creation_mode' not in props:
            raise RuntimeError('当前连接不支持明确创建私人草稿，未创建群聊。')
        try:
            result=c.call('create-pages',creation_mode='draft',pages=[dict(properties=dict(title=title))])
            page=result['pages'][0]
            p=uid(page['id'])
        except Exception as e:
            raise RuntimeError('无法确认创建结果，先在 Notion 私人页面中检查，避免重复。') from e
        try:return _select(c,p)
        except Exception as e:
            raise RuntimeError('已创建私人页面，请稍后使用邀请码加入：'+encode(p)) from e

def refresh():
    with LOCK:
        p=safe_id(read().get('room'))
        if not p:raise ValueError('请先创建或加入一个共享群聊。')
        return _timeline(MCP(),p)

def send(pageId,replyId,text,nonce=None):
    if not isinstance(text,str) or not 0<len(text.strip())<=1500:raise ValueError('每次请输入 1 至 1500 字。')
    p=uid(pageId)
    nonce=nonce or secrets.token_hex(12)
    if not re.fullmatch('[a-zA-Z0-9_-]{1,80}',nonce):raise ValueError('无效发送编号。')
    marker='【本人插话 · MRL-HUMAN-'+nonce+'】'
    body=marker+'\n'+text.strip().replace('\r\n','\n')
    with LOCK:
        if not p or p!=safe_id(read().get('room')):raise ValueError('本机已切换群聊，请先刷新。')
        c=MCP()
        inspect_page(c,p)
        ms=comments(c,p)
        args={'page_id':p}
        if replyId:
            if replyId not in [m['id'] for m in ms]:raise ValueError('回复目标已变化，请刷新。')
            args['reply_to_comment_id']=replyId
        def existing(items):
            for m in items:
                if m['mine'] and m['text'].startswith(marker):
                    if m['text'].strip()!=body or m['replyId']!=(replyId or ''):raise RuntimeError('消息编号已存在，请先刷新核对。')
                    return m
        prior=existing(ms)
        if prior:return prior
        tool=c.tools.get('notion-create-comment')
        if not tool:raise RuntimeError('当前授权没有评论发送工具。')
        schema=tool['inputSchema'].get('properties',{})
        if 'rich_text' in schema or not schema:args['rich_text']=[dict(type='text',text=dict(content=body))]
        elif 'markdown' in schema:args['markdown']=re.sub(r'([\\*_<>{}\[\]()~\x60])',r'\\\1',body)
        else:raise RuntimeError('不支持当前评论接口。')
        try:c.call('create-comment',**args)
        except Exception:pass # A lost response may still have committed. Never replay a write.
        for delay in (0,1,2):
            if delay:time.sleep(delay)
            try:found=existing(comments(c,p))
            except Exception:break
            if found:return found
        raise RuntimeError('发送未确认，请先刷新核对，避免重复。')
