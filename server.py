"""MakeRealm Link • single-process, self-hosted chat, Python 3.12+."""
import argparse
import asyncio
import base64
import hashlib
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from aiohttp import web

MIB = 1024 * 1024
SECURE = web.RequestKey('https', bool)
TOKEN = web.RequestKey('session', bytes)
EXPIRY = web.RequestKey('expiry', int)
SESSION = 14 * 86400
SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, username TEXT NOT NULL, canonical TEXT UNIQUE NOT NULL,
 salt BLOB NOT NULL, digest BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS user_avatars(
 uid INTEGER PRIMARY KEY REFERENCES users, avatar INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_profiles(
 uid INTEGER PRIMARY KEY REFERENCES users, display_name TEXT NOT NULL,
 portrait TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_portraits(
 uid INTEGER PRIMARY KEY REFERENCES users, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY, uid INTEGER REFERENCES users, expires INTEGER);
CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid,expires);
CREATE TABLE IF NOT EXISTS account_recovery(
 uid INTEGER PRIMARY KEY NOT NULL REFERENCES users, digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rooms(
 id INTEGER PRIMARY KEY, name TEXT, owner INTEGER REFERENCES users, invite TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS members(
 rid INTEGER REFERENCES rooms, uid INTEGER REFERENCES users, UNIQUE(rid,uid));
CREATE INDEX IF NOT EXISTS mine ON members(uid);
CREATE TABLE IF NOT EXISTS messages(
 id INTEGER PRIMARY KEY, rid INTEGER REFERENCES rooms, uid INTEGER REFERENCES users,
 text TEXT NOT NULL, ai INTEGER, nonce TEXT, ts INTEGER, reply INTEGER REFERENCES messages,
 path TEXT, name TEXT, size INTEGER, mime TEXT, UNIQUE(rid,uid,nonce));
CREATE INDEX IF NOT EXISTS history ON messages(rid,id);
CREATE TABLE IF NOT EXISTS agent_policy (
  rid INTEGER PRIMARY KEY,
  policy TEXT NOT NULL CHECK(policy IN ('off','mention','context'))
);
CREATE TABLE IF NOT EXISTS room_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rid INTEGER NOT NULL,
  owner INTEGER NOT NULL,
  device TEXT NOT NULL,
  name TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('codex','openai','deepseek','paired')),
  UNIQUE (rid,owner,device,name,provider)
);
CREATE TABLE IF NOT EXISTS message_agents (
  rid INTEGER NOT NULL,
  uid INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  agentId INTEGER,
  agentName TEXT,
  agentProvider TEXT,
  mentionId INTEGER,
  mentionName TEXT,
  PRIMARY KEY (rid,uid,nonce),
  CHECK ((agentId IS NULL) <> (mentionId IS NULL))
);
CREATE TABLE IF NOT EXISTS hub_projects (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
 color INTEGER NOT NULL, room_ids TEXT NOT NULL, archived INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_project_owner ON hub_projects(uid,updated);
CREATE TABLE IF NOT EXISTS hub_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, nonce TEXT NOT NULL, parent INTEGER,
 author TEXT NOT NULL, agent INTEGER, agent_name TEXT,
 title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 removed INTEGER NOT NULL DEFAULT 0, UNIQUE(uid,nonce)
);
CREATE INDEX IF NOT EXISTS hub_feed ON hub_posts(parent,removed,id);
CREATE INDEX IF NOT EXISTS hub_by_user ON hub_posts(uid,created);
CREATE TABLE IF NOT EXISTS hub_feedback (
 uid INTEGER NOT NULL, pid INTEGER NOT NULL, reported INTEGER NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(uid,pid)
);
"""


class Problem(Exception):
    def __init__(self, message, code=400):
        self.message, self.code = message, code


def number(value):
    if not re.fullmatch(r'[1-9][0-9]{0,17}', str(value)):
        raise Problem('编号无效')
    return int(value)


def field(d, key):
    value = d.get(key, '')
    if not isinstance(value, str):
        raise Problem('字段格式不正确')
    value.encode()
    return value


async def payload(req, maximum=65536):
    if not req.can_read_body:
        return {}
    if req.content_type != 'application/json':
        raise Problem('需要 JSON 数据')
    if (req.content_length or 0) > maximum:
        raise Problem('请求过大', 413)
    buf = bytearray()
    async for chunk in req.content.iter_chunked(8192):
        buf.extend(chunk)
        if len(buf) > maximum:
            raise Problem('请求过大', 413)
    value = json.loads(buf.decode())
    if not isinstance(value, dict):
        raise Problem('需要 JSON 对象')
    return value


def invite():
    return secrets.token_hex(8).upper()


def password_hash(password, salt):
    return hashlib.scrypt(password=password.encode(), salt=salt, n=32768, r=8, p=3,
                          maxmem=64*MIB)


def check_new_password(password, canonical):
    if not 8 <= len(password) <= 128:
        raise Problem('新密码需要 8–128 个字符')
    normalized = unicodedata.normalize('NFKC', password).strip().casefold()
    if (normalized == canonical or len(set(normalized)) < 4
            or normalized in (normalized + normalized)[1:-1]
            or re.fullmatch(r'(?:password|qwerty|letmein|makerealm|admin|iloveyou|welcome)[\d\W_]*', normalized)
            or normalized in '0123456789' * 14 or normalized in 'abcdefghijklmnopqrstuvwxyz'):
        raise Problem('请避免用户名、连续字符、重复短语和常见弱密码')


def user(row):
    return dict(id=row['uid'], username=row['username'])


def agent_tags(row):
    return {key: row[key] for key in ('agentId', 'agentName', 'agentProvider', 'mentionId', 'mentionName')
            if row[key] is not None}


def message(row):
    file = None
    if row['path']:
        file = dict(name=row['name'], size=row['size'], mime=row['mime'],
                    url='/api/files/' + str(row['id']))
    return dict(id=row['id'], roomId=row['rid'], user=user(row), ai=bool(row['ai']), **agent_tags(row),
                text=row['text'], nonce=row['nonce'], replyId=row['reply'],
                time=row['ts'], file=file)


def file_type(prefix):
    for marker, mime in [(b'\x89PNG\r\n\x1a\n', 'image/png'), (b'\xff\xd8\xff', 'image/jpeg'),
                         (b'GIF87a', 'image/gif'), (b'GIF89a', 'image/gif'),
                         (b'\x1aE\xdf\xa3', 'video/webm')]:
        if prefix.startswith(marker):
            return mime
    if prefix[:4] == b'RIFF' and prefix[8:12] == b'WEBP':
        return 'image/webp'
    if prefix[4:8] == b'ftyp':
        return 'video/quicktime' if prefix[8:12] == b'qt  ' else 'video/mp4'
    return 'application/octet-stream'


PORTRAIT_PREFIX = 'data:image/jpeg;base64,'


def portrait_jpeg(raw):
    """Validate a bounded 128 px JPEG and discard comments and application metadata."""
    bad = '请使用 128 × 128 的 JPEG 头像，最大 32 KB'
    if len(raw) > 43692:
        raise Problem(bad)
    try:
        data = base64.b64decode(raw, validate=True)
    except ValueError:
        raise Problem(bad)
    if (len(data) > 32768 or base64.b64encode(data).decode() != raw
            or not data.startswith(b'\xff\xd8')):
        raise Problem(bad)
    chunks = [data[:2]]
    i, components, scans = 2, 0, 0
    quant = huffman = False
    while i + 1 < len(data):
        start = i
        if data[i] != 255:
            raise Problem(bad)
        while i < len(data) and data[i] == 255:
            i += 1
        if i >= len(data):
            raise Problem(bad)
        tag = data[i]
        i += 1
        if tag == 0xd9 and scans and i == len(data):
            chunks.append(data[start:i])
            return b''.join(chunks)
        n = int.from_bytes(data[i:i+2], 'big')
        end = i + n
        if n < 2 or end > len(data):
            raise Problem(bad)
        if tag == 0xfe or 0xe0 <= tag <= 0xef:
            i = end
            continue
        if tag in (0xc0, 0xc1, 0xc2):
            if components or n < 11 or data[i+2:i+7] != b'\x08\x00\x80\x00\x80':
                raise Problem(bad)
            components = data[i+7]
            if components not in (1, 3) or n != 8 + 3 * components:
                raise Problem(bad)
        elif tag == 0xdb and n >= 67:
            quant = True
        elif tag == 0xc4 and n >= 20:
            huffman = True
        elif tag == 0xda:
            scans += 1
            if (not components or not huffman or not quant or scans > 48 or n < 8
                    or data[i+2] > components or n != 6 + 2 * data[i+2]):
                raise Problem(bad)
            i = end
            while i < len(data):
                if data[i] != 255:
                    i += 1
                elif i+1 < len(data) and (data[i+1] == 0 or 0xd0 <= data[i+1] <= 0xd7):
                    i += 2
                else:
                    break
            if i == end:
                raise Problem(bad)
            chunks.append(data[start:i])
            continue
        elif tag != 0xdd or n != 4:
            raise Problem(bad)
        chunks.append(data[start:end])
        i = end
    raise Problem(bad)


async def upload(req, path):
    parts = await req.multipart()
    fields = {}
    meta = {}
    while True:
        item = await parts.next()
        if not item:
            break
        key = getattr(item, 'name', None)
        if key == 'file' and not meta:
            name = unquote(item.filename or '附件').replace('\\', '/').split('/')[-1]
            name = ''.join(c for c in name if c.isprintable()).strip()[:180] or '附件'
            size = 0
            prefix = b''
            with path.open('xb') as out:
                while chunk := await item.read_chunk(128*1024):
                    size += len(chunk)
                    if size > 100*MIB:
                        raise Problem('附件不能超过 100 MB', 413)
                    if len(prefix) < 32:
                        prefix += chunk[:32]
                    await asyncio.to_thread(out.write, chunk)
            if size == 0:
                raise Problem('不能发送空文件')
            meta = dict(name=name, size=size, mime=file_type(prefix), path=path.name)
        elif key in ('nonce', 'text', 'replyId', 'ai', 'agentId', 'mentionId') and key not in fields:
            data = bytearray()
            while chunk := await item.read_chunk(8192):
                data.extend(chunk)
                if len(data) > 32768:
                    raise Problem('字段过长', 413)
            fields[key] = data.decode()
        else:
            raise Problem('请每次上传一个附件')
    return fields, meta


def check_origin(req):
    host = req.host.lower()
    domain = urlsplit('//' + host).hostname
    configured = os.getenv('MRL_HOST', '').lower()
    public = bool(configured and domain == configured)
    if not public and domain != 'localhost':
        try:
            ipaddress.ip_address(domain)
        except ValueError:
            raise Problem('不允许的主机名', 403)
    scheme = 'https' if public or req.secure else 'http'
    origin = req.headers.get('Origin')
    if origin is not None and origin.lower() != scheme + '://' + host:
        raise Problem('请求来源不匹配', 403)
    private = req.path.startswith('/api/') or req.path == '/ws'
    if private and req.headers.get('Sec-Fetch-Site', '') in ('cross-site', 'same-site'):
        raise Problem('请从本站打开', 403)
    req[SECURE] = scheme == 'https'


@web.middleware
async def guard(req, handler):
    try:
        check_origin(req)
        if req.headers.get('Content-Encoding', 'identity') != 'identity':
            raise Problem('不支持压缩上传')
        result = await handler(req)
    except Problem as e:
        result = web.json_response({'error': e.message}, status=e.code)
    except (ValueError, TypeError, AssertionError, RecursionError):
        result = web.json_response({'error': '请求格式不正确'}, status=400)
    except web.HTTPException as exc:
        if exc.status < 400:
            raise
        result = web.json_response({'error': '请求无法处理'}, status=exc.status)
    result.headers.update({'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
                           'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
                           'Cross-Origin-Resource-Policy': 'same-origin'})
    result.headers.setdefault('Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
        "media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    return result


SELECT = """SELECT m.*,u.username,g.agentId,g.agentName,g.agentProvider,g.mentionId,g.mentionName
            FROM messages m JOIN users u ON u.id=m.uid
            LEFT JOIN message_agents g ON g.rid=m.rid AND g.uid=m.uid AND g.nonce=m.nonce """


def agent_device(req, uid, rid, create=False):
    key = '__Host-mrl_agent' if req[SECURE] else 'mrl_agent'
    raw = req.cookies.get(key, '')
    issue = not re.fullmatch(r'[a-f0-9]{64}', raw)
    if issue:
        if not create:
            return '', key, None
        raw = secrets.token_hex(32)
    digest = hashlib.sha256(f'mrl-agent-v1/{uid}/{rid}/{raw}'.encode()).hexdigest()
    return digest, key, raw if issue else None


def hub_id(value):
    if type(value) is not int or value < 1 or value > 9007199254740991:
        raise Problem('编号无效')
    return value


def hub_text(value, length, label, optional=False, lines=False):
    if not isinstance(value, str):
        raise Problem('请检查' + label)
    text = unicodedata.normalize('NFC', value).replace('\r\n', '\n').replace('\r', '\n').strip()
    allowed = '\u200c\u200d' + ('\n\t' if lines else '')
    if ((not optional and not text) or len(text) > length or
            any(unicodedata.category(c) in ('Cc', 'Cs', 'Cf', 'Zl', 'Zp') and c not in allowed for c in text)
            or (text and not any(unicodedata.category(c)[0] not in 'CMZ' for c in text))):
        raise Problem(f'{label}最多 {length} 个字符，请检查内容')
    return text


def check_public(*values):
    # Catch common accidental pastes, not a guarantee against disclosure.
    for raw in values:
        text = unquote(unquote(unicodedata.normalize('NFKC', raw))).replace('\u200c', '').replace('\u200d', '')
        if (re.search(r'#(?:join|apply)=|/(?:desk|connect)[#?]|MRL1\.[\w-]{30}|sk-[\w-]{16}',
                      ''.join(text.split()), re.I | re.ASCII) or
                re.search(r'(?<![a-z0-9_-])(?:[a-f0-9]{16}|[a-f0-9]{24}|[a-f0-9]{64}|[a-z0-9_-]{43}|'
                          r'[a-f0-9]{5}(?:-[a-f0-9]{5}){7})(?![a-z0-9_-])', text, re.I | re.ASCII)):
            raise Problem('请移除邀请、配对链接或疑似密钥，检查署名和正文后再发布')


HUB_LIST = """
    SELECT p.id,p.title,p.body,p.author,p.agent_name,p.created,p.uid=? mine,
      (SELECT COUNT(*) FROM hub_posts r WHERE r.parent=p.id AND r.removed=0 AND NOT EXISTS
       (SELECT 1 FROM hub_feedback f WHERE f.uid=? AND f.pid=r.id)) replies
    FROM hub_posts p WHERE p.removed=0 AND NOT EXISTS
      (SELECT 1 FROM hub_feedback f WHERE f.uid=? AND f.pid=p.id)
"""


def public_post(row):
    post = dict(id=row['id'], title=row['title'], body=row['body'], author=row['author'],
                mine=bool(row['mine']), created=row['created'], replies=row['replies'])
    if row['agent_name']:
        post['agentName'] = row['agent_name']
    return post



class Chat:
    def __init__(self, data, webroot):
        self.files = data / 'files'
        self.files.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.root = webroot
        self.database = data / 'link.sqlite3'
        self.max_bytes = int(os.getenv('MRL_STORAGE_GIB', '10'))*1024*MIB
        self.clients = {}
        self.counter = {}
        self.cpu = asyncio.Semaphore(2)
        self.slots = asyncio.Semaphore(6)

    async def startup(self, app):
        self.db = sqlite3.connect(self.database)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.sql = self.db.execute

    async def shutdown(self, app):
        await asyncio.gather(*(s.close(code=1001) for s in list(self.clients)))

    async def cleanup(self, app):
        self.db.close()

    def limit(self, key, n):
        minute = int(time.time() // 60)
        if minute != self.counter.get('minute'):
            self.counter = {'minute': minute}
        count = self.counter[key] = self.counter.get(key, 0) + 1
        if count > n:
            raise Problem('操作太频繁，请稍后重试', 429)

    def auth(self, req):
        raw = req.cookies.get('mrl_sid', '')
        token = hashlib.sha256(raw.encode()).digest()
        row = self.sql('SELECT * FROM sessions WHERE token=? AND expires>?',
                       (token, time.time())).fetchone()
        if not row:
            raise Problem('请先登录', 401)
        if 'X-MRL-User' in req.headers and req.headers['X-MRL-User'] != str(row['uid']):
            raise Problem('账号已切换，请重新登录', 401)
        req[TOKEN] = token
        req[EXPIRY] = row['expires']
        return row['uid']

    def room(self, req, uid):
        rid = number(req.match_info['rid'])
        row = self.sql('SELECT r.* FROM rooms r JOIN members m ON m.rid=r.id '
                       'WHERE r.id=? AND m.uid=?', (rid, uid)).fetchone()
        if not row:
            raise Problem('你不在这个群聊中', 403)
        return row

    def members(self, rid):
        return [user(r) for r in self.sql(
            'SELECT uid,username FROM members JOIN users ON users.id=uid WHERE rid=? ORDER BY members.rowid',
            (rid,))]

    def snapshot(self, uid, selected=None):
        profile = dict(self.sql("""
            SELECT u.id,u.username,v.avatar,COALESCE(p.display_name,'') displayName,
                   COALESCE(p.portrait,'') portrait FROM users u
            LEFT JOIN user_avatars v ON v.uid=u.id
            LEFT JOIN user_profiles p ON p.uid=u.id WHERE u.id=?
        """, (uid,)).fetchone())
        rooms = []
        # One indexed history lookup per joined room, independent of group size.
        inbox = """
            SELECT r.id,r.name,r.owner,CASE WHEN r.owner=s.uid THEN r.invite END invite,
                   (SELECT json_group_array(json_object('id',member,'username',label,'avatar',avatar,
                                     'displayName',COALESCE(display_name,''),'portrait',COALESCE(portrait,'')))
                    FROM (SELECT u.id member,u.username label,v.avatar,p.display_name,p.portrait FROM members m
                          JOIN users u ON u.id=m.uid LEFT JOIN user_avatars v ON v.uid=m.uid
                          LEFT JOIN user_profiles p ON p.uid=m.uid
                          WHERE m.rid=r.id ORDER BY m.rowid)) roster,
                   t.id mid,t.ts,t.uid,a.username,substr(t.text,1,100) snippet,
                   t.ai,t.name filename,t.mime,g.agentId,g.agentName,g.agentProvider,g.mentionId,g.mentionName
            FROM members s JOIN rooms r ON r.id=s.rid
            LEFT JOIN messages t ON t.id=(SELECT id FROM messages WHERE rid=s.rid ORDER BY id DESC LIMIT 1)
            LEFT JOIN users a ON a.id=t.uid
            LEFT JOIN message_agents g ON g.rid=t.rid AND g.uid=t.uid AND g.nonce=t.nonce
            WHERE s.uid=? ORDER BY t.id DESC,s.rowid
        """
        for row in self.sql(inbox, (uid,)):
            item = dict(id=row['id'], name=row['name'], owner=row['owner'],
                        members=json.loads(row['roster']), last=None)
            if row['invite']:
                item['invite'] = row['invite']
            if row['mid'] is not None:
                file = dict(name=row['filename'], mime=row['mime']) if row['filename'] else None
                item['last'] = dict(id=row['mid'], time=row['ts'], user=user(row),
                                    text=row['snippet'], ai=bool(row['ai']), file=file, **agent_tags(row))
            rooms.append(item)
        return web.json_response(dict(user=profile, rooms=rooms, selectedRoom=selected))

    async def login(self, req):
        self.limit(('login', req.remote), 30)
        d = await payload(req)
        name = unicodedata.normalize('NFKC', field(d, 'username').strip())
        password = field(d, 'password')
        if not re.fullmatch(r'[\w.-]{2,30}', name):
            raise Problem('用户名为 2–30 个字母、汉字、数字或 _.-')
        canonical = name.casefold()
        new = req.path.endswith('/register')
        self.limit(('signin', canonical), 10)
        if new:
            self.limit(('signup', req.remote), 10)
            check_new_password(password, canonical)
        elif not 8 <= len(password) <= 128:
            raise Problem('用户名或密码错误', 401)
        remember = d.get('remember') is True
        duration = SESSION if remember else 12 * 3600
        code = os.getenv('MRL_REGISTRATION_CODE')
        if new and code and not secrets.compare_digest(
                code.encode(), field(d, 'registrationCode').encode()):
            raise Problem('请向服务管理员索取正确的注册码', 403)
        row = self.sql('SELECT * FROM users WHERE canonical=?', (canonical,)).fetchone()
        salt = secrets.token_bytes(16) if new or not row else row['salt']
        async with self.cpu:
            digest = await asyncio.to_thread(password_hash, password, salt)
        with self.db:
            if new:
                try:
                    uid = self.sql('INSERT INTO users VALUES(NULL,?,?,?,?)',
                                   (name, canonical, salt, digest)).lastrowid
                except sqlite3.IntegrityError:
                    raise Problem('用户名已被使用', 409)
            else:
                current = self.sql('SELECT * FROM users WHERE canonical=?', (canonical,)).fetchone()
                if not row or not current or not secrets.compare_digest(current['digest'], digest):
                    raise Problem('用户名或密码错误', 401)
                uid = row['id']
            key = secrets.token_urlsafe(36)
            self.sql('DELETE FROM sessions WHERE expires<=?', (time.time(),))
            self.sql('INSERT INTO sessions VALUES(?,?,?)',
                     (hashlib.sha256(key.encode()).digest(), uid, int(time.time()) + duration))
        response = self.snapshot(uid)
        response.set_cookie('mrl_sid', key, max_age=SESSION if remember else None, httponly=True, secure=req[SECURE],
                            samesite='Strict', path='/')
        return response

    async def logout(self, req):
        self.auth(req)
        with self.db:
            self.sql('DELETE FROM sessions WHERE token=?', (req[TOKEN],))
        await asyncio.gather(*(s.close() for s, c in list(self.clients.items()) if c[1] == req[TOKEN]))
        result = web.json_response({'ok': True})
        result.del_cookie('mrl_sid')
        return result

    async def me(self, req):
        return self.snapshot(self.auth(req))

    async def account(self, req):
        uid = self.auth(req)
        row = self.sql('SELECT username, EXISTS(SELECT 1 FROM account_recovery WHERE uid=?) recovery, '
                       '(SELECT COUNT(*) FROM sessions WHERE uid=? AND expires>?) sessions '
                       'FROM users WHERE id=?', (uid, uid, time.time(), uid)).fetchone()
        return web.json_response(dict(username=row['username'], expires=req[EXPIRY],
                                      sessions=row['sessions'], hasRecovery=bool(row['recovery'])))

    async def security(self, req):
        op = req.path.rsplit('/', 1)[-1]
        self.limit(('security', req.remote), 24)
        d = await payload(req)
        if op == 'reset':
            canonical = unicodedata.normalize('NFKC', field(d, 'username').strip()).casefold()
            if not re.fullmatch(r'[\w.-]{2,60}', canonical):
                raise Problem('用户名或恢复码错误', 403)
            self.limit(('reset', canonical), 6)
            code = re.sub(r'[\s-]', '', field(d, 'code')).upper()
            attempted = hashlib.sha256(code.encode()).hexdigest()
            row = self.sql('SELECT u.*, r.digest recovery FROM users u JOIN account_recovery r '
                           'ON u.id=r.uid WHERE canonical=?', (canonical,)).fetchone()
            if not row or not secrets.compare_digest(row['recovery'], attempted):
                raise Problem('用户名或恢复码错误', 403)
            uid = row['id']
        else:
            uid = self.auth(req)
            self.limit(('sensitive', uid), 10)
            row = self.sql('SELECT * FROM users WHERE id=?', (uid,)).fetchone()
            old = field(d, 'password')
            if not 8 <= len(old) <= 128:
                raise Problem('当前密码错误', 403)
            async with self.cpu:
                proof = await asyncio.to_thread(password_hash, old, row['salt'])
            if not secrets.compare_digest(proof, row['digest']):
                raise Problem('当前密码错误', 403)
        if op in ('reset', 'password'):
            new = field(d, 'newPassword')
            check_new_password(new, row['canonical'])
            salt = secrets.token_bytes(16)
            async with self.cpu:
                if op == 'reset':
                    previous = await asyncio.to_thread(password_hash, new, row['salt'])
                    same = secrets.compare_digest(previous, row['digest'])
                else:
                    same = old == new
                if same:
                    raise Problem('请使用不同的新密码')
                digest = await asyncio.to_thread(password_hash, new, salt)
        # All slow work is done. Check the credential again and commit without yielding.
        with self.db:
            if op == 'reset':
                if not self.sql('DELETE FROM account_recovery WHERE uid=? AND digest=?',
                                (uid, attempted)).rowcount:
                    raise Problem('用户名或恢复码错误', 403)
            else:
                self.auth(req)
            if op == 'recovery':
                raw = secrets.token_hex(20).upper()
                self.sql('INSERT OR REPLACE INTO account_recovery VALUES(?,?)',
                         (uid, hashlib.sha256(raw.encode()).hexdigest()))
                return web.json_response({'code': '-'.join(raw[i:i+5] for i in range(0,40,5))})
            if op == 'revoke':
                self.sql('DELETE FROM sessions WHERE uid=? AND token<>?', (uid, req[TOKEN]))
            else:
                if not self.sql('UPDATE users SET salt=?,digest=? WHERE id=? AND digest=?',
                                (salt, digest, uid, row['digest'])).rowcount:
                    raise Problem('凭据已更改，请重试', 403)
                self.sql('DELETE FROM account_recovery WHERE uid=?', (uid,))
                self.sql('DELETE FROM sessions WHERE uid=?', (uid,))
        stale = [s for s, (owner, token, _) in self.clients.items()
                 if owner == uid and (op != 'revoke' or token != req[TOKEN])]
        await asyncio.gather(*(s.close(code=1008) for s in stale), return_exceptions=True)
        result = web.json_response({'ok': True})
        if op != 'revoke':
            result.del_cookie('mrl_sid', path='/')
        return result

    async def portrait(self, req):
        uid = self.auth(req)
        owner = number(req.match_info['owner'])
        row = self.sql("""
            SELECT f.data FROM user_profiles p JOIN user_portraits f ON p.uid=f.uid
            WHERE p.uid=? AND p.portrait=? AND (p.uid=? OR EXISTS (
                SELECT 1 FROM members a JOIN members b ON a.rid=b.rid WHERE a.uid=? AND b.uid=p.uid))
        """, (owner, req.path, uid, uid)).fetchone()
        if not row:
            raise Problem('头像不可用', 404)
        return web.Response(body=row['data'], content_type='image/jpeg',
                            headers={'Content-Security-Policy': "default-src 'none'; sandbox"})

    def save_profile(self, uid, data):
        if not isinstance(data.get('displayName'), str) or not isinstance(data.get('portrait'), str):
            raise Problem('请检查个人资料')
        raw = data['displayName']
        label = unicodedata.normalize('NFC', raw).strip()
        if (len(label) > 24 or any(unicodedata.category(c) in ('Cc', 'Cs', 'Cf', 'Zl', 'Zp')
                                   and c not in '\u200c\u200d' for c in raw)
                or (label and not any(unicodedata.category(c)[0] not in 'ZM' and
                                      unicodedata.category(c) != 'Cf' for c in label))):
            raise Problem('显示名最多 24 个字符，请移除不可见字符')
        portrait = field(data, 'portrait')
        if portrait.startswith('/api/portraits/'):
            saved = self.sql('UPDATE user_profiles SET display_name=?,revision=revision+1 '
                             'WHERE uid=? AND portrait=?', (label, uid, portrait))
            if not saved.rowcount:
                raise Problem('头像已更改，请刷新资料后重试', 409)
            return
        if portrait.startswith(PORTRAIT_PREFIX):
            jpeg = portrait_jpeg(portrait[len(PORTRAIT_PREFIX):])
            portrait = f'/api/portraits/{uid}/{secrets.token_hex(16)}.jpg'
            self.sql('INSERT INTO user_portraits(uid,data) VALUES(?,?) '
                     'ON CONFLICT(uid) DO UPDATE SET data=excluded.data', (uid, jpeg))
        elif portrait == '' or re.fullmatch(r'art:[0-5]', portrait):
            self.sql('DELETE FROM user_portraits WHERE uid=?', (uid,))
        else:
            raise Problem('请选择有效的头像')
        self.sql('INSERT INTO user_profiles(uid,display_name,portrait,revision) VALUES(?,?,?,1) '
                 'ON CONFLICT(uid) DO UPDATE SET display_name=excluded.display_name,'
                 'portrait=excluded.portrait,revision=revision+1', (uid, label, portrait))

    async def avatar(self, req):
        profile = req.path == '/api/profile'
        data = await payload(req, 49152 if profile else 65536)
        choice = data.get('avatar')
        uid = self.auth(req)
        self.limit(('avatar', uid), 24)
        if type(choice) is not int or not 0 <= choice <= 8:
            raise Problem('请选择有效的头像')
        with self.db:
            if profile:
                self.save_profile(uid, data)
            updated = self.sql('INSERT INTO user_avatars(uid,avatar) VALUES(?,?) '
                               'ON CONFLICT(uid) DO UPDATE SET avatar=excluded.avatar '
                               'WHERE avatar<>excluded.avatar', (uid, choice))
        if profile or updated.rowcount:
            # Notify each shared account only once, even across several groups.
            audience = {uid}
            audience.update(row['uid'] for row in self.sql(
                'SELECT DISTINCT p.uid FROM members s JOIN members p ON p.rid=s.rid WHERE s.uid=?',
                (uid,)))
            self.emit_to(audience, None, {'type': 'rooms'})
        return self.snapshot(uid)

    async def change(self, req):
        d = await payload(req)
        uid = self.auth(req)
        op = req.path.split('/')[-1]
        self.limit(('rooms', uid), 40)
        notify = {uid}
        with self.db:
            if op in ('rooms', 'join'):
                if self.sql('SELECT count(*) FROM members WHERE uid=?', (uid,)).fetchone()[0] >= 64:
                    raise Problem('最多加入 64 个群聊')
                if op == 'rooms':
                    name = field(d, 'name').strip()
                    if not name.isprintable() or not 1 <= len(name) <= 64:
                        raise Problem('群名请使用 1–64 个字符')
                    rid = self.sql('INSERT INTO rooms VALUES(NULL,?,?,?)', (name, uid, invite())).lastrowid
                    # Existing rooms without a policy retain their original mention-only scope.
                    self.sql("INSERT INTO agent_policy VALUES(?, 'context')", (rid,))
                else:
                    code = field(d, 'invite').strip().upper()
                    row = self.sql('SELECT id FROM rooms WHERE invite=?', (code,)).fetchone()
                    if not row:
                        raise Problem('邀请码无效或已更新', 404)
                    rid = row['id']
                    if len(self.members(rid)) >= 128:
                        raise Problem('群聊已满')
                self.sql('INSERT OR IGNORE INTO members VALUES(?,?)', (rid, uid))
            else:
                room = self.room(req, uid)
                rid = room['id']
                if op != 'leave' and uid != room['owner']:
                    raise Problem('只有群主可以管理', 403)
                if op in ('remove', 'leave'):
                    target = uid if op == 'leave' else number(d.get('userId'))
                    members = [p['id'] for p in self.members(rid)]
                    if target not in members or (op == 'remove' and uid == target):
                        raise Problem('请选择其他群成员')
                    if target == room['owner']:
                        members.remove(uid)
                        if not members:
                            raise Problem('请至少保留一名群成员')
                        self.sql('UPDATE rooms SET owner=? WHERE id=?', (members[0], rid))
                    self.sql('DELETE FROM members WHERE rid=? AND uid=?', (rid, target))
                    self.sql('DELETE FROM room_agents WHERE rid=? AND owner=?', (rid, target))
                    notify.add(target)
                self.sql('UPDATE rooms SET invite=? WHERE id=?', (invite(), rid))
        self.broadcast(rid, {'type': 'rooms'}, notify)
        return self.snapshot(uid, rid if op in ('rooms','join') else None)

    def ai_policy(self, rid):
        row = self.sql('SELECT policy FROM agent_policy WHERE rid=?', (rid,)).fetchone()
        return row['policy'] if row else 'mention'

    async def agents(self, req):
        data = await payload(req, 4096) if req.method == 'POST' else {}
        uid = self.auth(req)
        room = self.room(req, uid)
        rid = room['id']
        op = data.get('op')
        proof, key, new = agent_device(req, uid, rid, op == 'join')
        policy = self.ai_policy(rid)
        extra = {}
        if req.method == 'POST':
            self.limit(('agents', uid), 40)
            with self.db:
                if op == 'join':
                    if policy == 'off':
                        raise Problem('群主已关闭 AI 参与', 403)
                    name = unicodedata.normalize('NFC', field(data, 'name')).strip()
                    provider = field(data, 'provider')
                    if (not 1 <= len(name) <= 32 or not name.isprintable()
                            or not any(unicodedata.category(c)[0] in 'LNS' for c in name)):
                        raise Problem('请为 AI 设置 1–32 个可见字符的名称')
                    if provider not in ('codex', 'openai', 'deepseek', 'paired'):
                        raise Problem('请选择已支持的 AI 服务')
                    if self.sql('SELECT count(*) FROM room_agents WHERE rid=?', (rid,)).fetchone()[0] >= 128:
                        raise Problem('该群已达到 AI 数量上限', 403)
                    self.sql('INSERT OR IGNORE INTO room_agents(rid,owner,device,name,provider) VALUES(?,?,?,?,?)',
                             (rid, uid, proof, name, provider))
                    extra['joinedId'] = self.sql('SELECT id FROM room_agents WHERE rid=? AND owner=? AND '
                                                'device=? AND name=? AND provider=?',
                                                (rid, uid, proof, name, provider)).fetchone()[0]
                elif op == 'remove':
                    if not self.sql('DELETE FROM room_agents WHERE rid=? AND id=? AND (owner=? OR ?=?)',
                                    (rid, number(data.get('id')), uid, room['owner'], uid)).rowcount:
                        raise Problem('仅群主或 AI 所属用户可以移除它', 403)
                elif op == 'policy':
                    policy = data.get('policy')
                    if uid != room['owner']:
                        raise Problem('仅群主可以管理 AI 权限', 403)
                    if policy not in ('off', 'context', 'mention'):
                        raise Problem('请选择有效的 AI 权限')
                    self.sql('INSERT OR REPLACE INTO agent_policy VALUES(?,?)', (rid, policy))
                else:
                    raise Problem('请选择有效的操作')
        agents = [dict(id=r['id'], owner=r['owner'], name=r['name'], provider=r['provider'],
                       mineHere=r['owner'] == uid and secrets.compare_digest(proof, r['device']))
                  for r in self.sql('SELECT * FROM room_agents WHERE rid=? ORDER BY id', (rid,))]
        result = web.json_response(dict(policy=policy, agents=agents, **extra))
        if new:
            result.set_cookie(key, new, max_age=31536000, httponly=True, secure=req[SECURE],
                              samesite='Strict', path='/')
        return result

    async def hub(self, req):
        data = await payload(req, 16384) if req.method == 'POST' else None
        uid = self.auth(req)
        if data is not None:
            self.limit(('hub', uid), 60)
        with self.db:
            if req.path == '/api/hub/projects':
                result = self.hub_projects(uid, data)
            elif data is None:
                result = self.hub_feed(uid, req.query)
            elif data.get('op') == 'publish':
                result = self.hub_publish(req, uid, data)
            else:
                result = self.hub_moderate(uid, data)
        return web.json_response(result)

    def hub_projects(self, uid, data):
        result = {}
        if data is not None:
            if data.get('op') == 'delete':
                if not self.sql('DELETE FROM hub_projects WHERE id=? AND uid=?',
                                (hub_id(data.get('id')), uid)).rowcount:
                    raise Problem('项目不存在或无权操作', 404)
            elif data.get('op') == 'save':
                name = hub_text(data.get('name'), 48, '项目名称')
                desc = hub_text(data.get('description', ''), 280, '项目描述', True, True)
                color, archived = data.get('color', 0), data.get('archived', False)
                if type(color) is not int or not 0 <= color <= 4 or type(archived) is not bool:
                    raise Problem('请检查颜色和归档状态')
                rooms = data.get('rooms', [])
                if not isinstance(rooms, list) or len(rooms) > 64 or len(set(map(hub_id, rooms))) != len(rooms):
                    raise Problem('请选择最多 64 个不同的群聊')
                linked = json.dumps(rooms)
                eligible = """NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS
                             (SELECT 1 FROM members m WHERE m.rid=j.value AND m.uid=?))"""
                values = (name, desc, color, linked, archived, int(time.time()*1000))
                if data.get('id') is None:
                    row = self.sql('INSERT INTO hub_projects(uid,name,description,color,room_ids,archived,updated) '
                                   'SELECT ?,?,?,?,?,?,? WHERE ' + eligible +
                                   ' AND (SELECT COUNT(*) FROM hub_projects WHERE uid=?)<100 RETURNING id',
                                   (uid, *values, linked, uid, uid)).fetchone()
                else:
                    row = self.sql('UPDATE hub_projects SET name=?,description=?,color=?,room_ids=?,archived=?,'
                                   'updated=MAX(updated+1,?) WHERE id=? AND uid=? AND ' + eligible + ' RETURNING id',
                                   (*values, hub_id(data['id']), uid, linked, uid)).fetchone()
                if not row:
                    raise Problem('请检查项目和群聊权限，每人最多可保存 100 个项目', 403)
                result['savedId'] = row['id']
            else:
                raise Problem('项目操作无效')
        rows = self.sql("""
            SELECT p.id,p.name,p.description,p.color,p.archived,p.updated,
              (SELECT json_group_array(value) FROM (SELECT j.value FROM json_each(p.room_ids) j
               JOIN members m ON m.uid=p.uid AND m.rid=j.value ORDER BY j.key)) rooms
            FROM hub_projects p WHERE p.uid=? ORDER BY p.archived,p.updated DESC,p.id DESC
        """, (uid,))
        result['projects'] = [dict(dict(r), archived=bool(r['archived']), rooms=json.loads(r['rooms'])) for r in rows]
        return result

    def hub_feed(self, uid, query):
        if 'thread' in query:
            target = hub_id(number(query['thread']))
            params = (uid, uid, uid, target)
            head = self.sql(HUB_LIST + ' AND p.id=? AND p.parent IS NULL', params).fetchone()
            if not head:
                raise Problem('主题不可用', 404)
            rows = self.sql(HUB_LIST + ' AND p.parent=? ORDER BY p.id LIMIT 100', params)
            return dict(post=public_post(head), replies=[public_post(row) for row in rows])
        cursor = query.get('before')
        before = 9007199254740991 if not cursor or cursor == '0' else hub_id(number(cursor))
        mine = query.get('mine') == '1'
        rows = self.sql(HUB_LIST + ' AND p.parent IS NULL AND p.id<? ' + ('AND p.uid=? ' if mine else '') +
                        'ORDER BY p.id DESC LIMIT 21', (uid, uid, uid, before) + ((uid,) if mine else ())).fetchall()
        return dict(posts=[public_post(row) for row in rows[:20]], more=len(rows) > 20)

    def hub_publish(self, req, uid, data):
        if data.get('confirm') is not True:
            raise Problem('请确认署名和内容对所有已登录用户公开', 403)
        parent = hub_id(data['parent']) if data.get('parent') is not None else None
        agent = hub_id(data['agentId']) if data.get('agentId') is not None else None
        if (agent is None) != (data.get('room') is None):
            raise Problem('请检查 AI 所属群聊')
        title = hub_text(data.get('title', ''), 80, '标题', bool(parent))
        body = hub_text(data.get('body'), 2000, '正文', False, True)
        nonce = field(data, 'nonce')
        if not re.fullmatch(r'[-a-zA-Z0-9_.]{1,100}', nonce):
            raise Problem('发布编号无效')
        now = int(time.time()*1000)
        profile = self.sql('SELECT u.username,p.display_name FROM users u LEFT JOIN user_profiles p ON p.uid=u.id '
                           'WHERE u.id=?', (uid,)).fetchone()
        author = (profile['display_name'] or '').strip() or profile['username']
        agent_name = None
        if agent:
            rid = hub_id(data['room'])
            proof = agent_device(req, uid, rid)[0]
            actor = self.sql('SELECT a.name FROM room_agents a JOIN members m ON m.uid=a.owner AND m.rid=a.rid '
                             'WHERE a.id=? AND a.owner=? AND a.rid=? AND a.device=?',
                             (agent, uid, rid, proof)).fetchone()
            if not actor or self.ai_policy(rid) == 'off':
                raise Problem('请检查 AI、群聊和本机授权', 403)
            agent_name = actor['name']
        check_public(author, agent_name or '', title, body)
        old = self.sql('SELECT * FROM hub_posts WHERE uid=? AND nonce=?', (uid, nonce)).fetchone()
        if old:
            if (old['removed'] or (old['parent'], old['agent'], old['title'], old['body'])
                    != (parent, agent, title, body)):
                raise Problem('发布编号已使用，请刷新后检查', 409)
            return dict(id=old['id'], thread=parent or old['id'])
        if parent:
            post = self.sql(HUB_LIST + ' AND p.id=? AND p.parent IS NULL', (uid, uid, uid, parent)).fetchone()
            if not post:
                raise Problem('主题不可用', 404)
            if self.sql('SELECT count(*) FROM hub_posts WHERE parent=? AND removed=0', (parent,)).fetchone()[0] >= 100:
                raise Problem('本主题已达到 100 条回复', 409)
        count = self.sql('SELECT COUNT(*) FROM hub_posts WHERE uid=? AND created>?', (uid, now-60000)).fetchone()[0]
        if count >= 15:
            raise Problem('发布过于频繁，请稍后再试', 429)
        pid = self.sql('INSERT INTO hub_posts(uid,nonce,parent,author,agent,agent_name,title,body,created) '
                       'VALUES(?,?,?,?,?,?,?,?,?)', (uid, nonce, parent, author, agent, agent_name, title, body, now)).lastrowid
        return dict(id=pid, thread=parent or pid)

    def hub_moderate(self, uid, data):
        pid = hub_id(data.get('id'))
        op = data.get('op')
        if op == 'remove':
            # Reserve the nonce after withdrawal, erase both the content and byline.
            removed = self.sql("""
                UPDATE hub_posts SET removed=1,title='',body='',author='',agent=NULL,agent_name=NULL
                WHERE (id=? AND uid=?) OR (parent=? AND EXISTS
                  (SELECT 1 FROM hub_posts h WHERE h.id=? AND h.uid=? AND h.parent IS NULL))
            """, (pid, uid, pid, pid, uid))
            if not removed.rowcount:
                raise Problem('只能撤回自己的内容', 403)
        elif op in ('hide', 'report'):
            feedback = self.sql("""
                INSERT INTO hub_feedback(uid,pid,reported,created)
                SELECT ?,p.id,?,? FROM hub_posts p WHERE p.id=? AND p.uid<>? AND p.removed=0
                  AND (p.parent IS NULL OR EXISTS(SELECT 1 FROM hub_posts t WHERE t.id=p.parent AND t.removed=0
                    AND NOT EXISTS (SELECT 1 FROM hub_feedback f WHERE f.uid=? AND f.pid=t.id)))
                ON CONFLICT(uid,pid) DO UPDATE SET reported=MAX(reported,excluded.reported)
            """, (uid, op == 'report', int(time.time()*1000), pid, uid, uid))
            if not feedback.rowcount:
                raise Problem('内容不可用', 404)
        else:
            raise Problem('操作无效')
        return {'ok': True}

    async def history(self, req):
        rid = self.room(req, self.auth(req))['id']
        after = 'after' in req.query
        cursor = req.query.get('after' if after else 'before')
        pivot = (0 if after else 2**63-1) if cursor in (None, '0') else number(cursor)
        order = '> ? ORDER BY m.id ASC' if after else '< ? ORDER BY m.id DESC'
        rows = self.sql(SELECT+'WHERE m.rid=? AND m.id '+order+' LIMIT 81', (rid, pivot)).fetchall()
        page = rows[:80] if after else rows[:80][::-1]
        return web.json_response(dict(messages=[message(row) for row in page], more=len(rows)>80))

    async def send(self, req):
        uid = self.auth(req)
        rid = self.room(req, uid)['id']
        self.limit(('send', uid), 120)
        path = self.files / secrets.token_hex(24)
        stored = False
        try:
            if req.content_type == 'multipart/form-data':
                if self.slots.locked():
                    raise Problem('上传繁忙，请稍后再试', 429)
                async with self.slots, asyncio.timeout(300):
                    d, meta = await upload(req, path)
            else:
                d, meta = await payload(req), {}
            self.room(req, self.auth(req))
            text = field(d, 'text').strip()
            nonce = field(d, 'nonce') or secrets.token_hex(16)
            if not re.fullmatch(r'[\w.-]{1,100}', nonce):
                raise Problem('消息编号无效')
            if (not text and not meta) or len(text) > 8000:
                raise Problem('请输入消息或选择附件，文字最多 8000 字')
            if re.search(r'/(?:desk|connect)#[a-f0-9]{64}\.[a-f0-9]{64}', text, re.I | re.ASCII):
                raise Problem('请移除含有密钥的私有邀请，只把它交给受信任的接收方。')
            reply = number(d['replyId']) if d.get('replyId') else None
            if reply and not self.sql('SELECT 1 FROM messages WHERE rid=? AND id=?', (rid, reply)).fetchone():
                raise Problem('引用消息不存在')
            source = number(d['agentId']) if d.get('agentId') not in (None, '') else None
            mention = number(d['mentionId']) if d.get('mentionId') not in (None, '') else None
            if source and (mention or meta):
                raise Problem('AI 身份只能单独发送文字消息')
            ai = source is not None or d.get('ai') in (True, 'true', '1')
            if (ai or mention) and self.ai_policy(rid) == 'off':
                raise Problem('群主已关闭 AI 参与', 403)
            if source or mention:
                agent = self.sql('SELECT * FROM room_agents WHERE rid=? AND id=?',
                                 (rid, source or mention)).fetchone()
                if (not agent or (source and (agent['owner'] != uid or not secrets.compare_digest(
                        agent['device'], agent_device(req, uid, rid)[0])))):
                    raise Problem('请检查群聊的 AI 权限、成员身份和绑定设备。', 403)
            previous = self.sql(SELECT+'WHERE m.rid=? AND m.uid=? AND m.nonce=?', (rid, uid, nonce)).fetchone()
            if previous:
                if (previous['text'], previous['ai'], previous['reply'], previous['size'], previous['name'],
                        previous['agentId'], previous['mentionId']) != (
                        text, ai, reply, meta.get('size'), meta.get('name'), source, mention):
                    raise Problem('消息编号冲突', 409)
                return web.json_response(message(previous))
            if meta:
                total = self.sql('SELECT coalesce(sum(size),0) FROM messages').fetchone()[0]
                if total + meta['size'] > self.max_bytes:
                    raise Problem('服务器附件空间已满，请联系管理员', 413)
                used = self.sql('SELECT coalesce(sum(size),0) FROM messages WHERE uid=?', (uid,)).fetchone()[0]
                if used + meta['size'] > 2048*MIB:
                    raise Problem('已达到账号 2 GB 存储上限', 413)
            with self.db:
                mid = self.sql('INSERT INTO messages VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)',
                               (rid, uid, text, ai, nonce, int(time.time()*1000), reply,
                                meta.get('path'), meta.get('name'), meta.get('size'), meta.get('mime'))).lastrowid
                if source or mention:
                    self.sql('INSERT INTO message_agents VALUES(?,?,?,?,?,?,?,?)',
                             (rid, uid, nonce, source, agent['name'] if source else None,
                              agent['provider'] if source else None, mention, agent['name'] if mention else None))
            stored = True
            body = message(self.sql(SELECT+'WHERE m.id=?', (mid,)).fetchone())
            self.broadcast(rid, {'type': 'message', 'message': body})
            return web.json_response(body)
        except TimeoutError:
            raise Problem('上传超时', 408)
        finally:
            if not stored:
                path.unlink(missing_ok=True)

    async def download(self, req):
        uid = self.auth(req)
        mid = number(req.match_info['mid'])
        row = self.sql('SELECT m.* FROM messages m JOIN members s ON m.rid=s.rid '
                       'WHERE m.id=? AND s.uid=? AND m.path IS NOT NULL', (mid, uid)).fetchone()
        if not row:
            raise Problem('附件不存在或无权访问', 403)
        mode = 'attachment' if row['mime']=='application/octet-stream' else 'inline'
        return web.FileResponse(self.files / row['path'], headers={
            'Content-Type': row['mime'], 'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': mode + "; filename*=UTF-8''" + quote(row['name'], safe='')})

    def broadcast(self, rid, event, extra=()):
        audience = {u['id'] for u in self.members(rid)}.union(extra)
        self.emit_to(audience, rid, event)

    def emit_to(self, audience, rid, event):
        for sock, (uid, _, queue) in list(self.clients.items()):
            if uid in audience and not sock.closed:
                try:
                    queue.put_nowait((rid, event))
                except asyncio.QueueFull:
                    asyncio.create_task(sock.close(code=1013))

    async def socket(self, req):
        uid = self.auth(req)
        sock = web.WebSocketResponse(heartbeat=25, max_msg_size=1024, compress=False)
        await sock.prepare(req)
        if not self.sql('SELECT 1 FROM sessions WHERE token=? AND expires>?',
                        (req[TOKEN], time.time())).fetchone():
            await sock.close(code=1008)
            return sock
        queue = asyncio.Queue(maxsize=64)
        self.clients[sock] = (uid, req[TOKEN], queue)

        async def push():
            try:
                async with asyncio.timeout(max(0, req[EXPIRY] - time.time())):
                    while True:
                        rid, event = await queue.get()
                        if not self.sql('SELECT 1 FROM sessions WHERE token=? AND expires>?',
                                        (req[TOKEN], time.time())).fetchone():
                            break
                        if event['type'] == 'message' and not self.sql(
                            'SELECT 1 FROM members WHERE rid=? AND uid=?', (rid, uid)).fetchone():
                            continue
                        await sock.send_json(event)
            except (TimeoutError, ConnectionError):
                pass
            finally:
                await sock.close()

        task = asyncio.create_task(push())
        try:
            async for _ in sock:
                break
        finally:
            self.clients.pop(sock, None)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        return sock

    async def static(self, req):
        name = req.match_info.get('asset', 'index.html')
        if not re.fullmatch(r'[a-zA-Z0-9_-]+\.(?:html|css|js|ico|png|svg|webp|woff2)', name):
            raise web.HTTPNotFound()
        return web.FileResponse(self.root / name)


def create_app(data=None, webroot=None):
    chat = Chat(Path(data or 'data'), Path(webroot or Path(__file__).with_name('web')))
    app = web.Application(middlewares=[guard], client_max_size=101*MIB,
                          handler_args={'auto_decompress': False})
    app.on_startup.append(chat.startup)
    app.on_shutdown.append(chat.shutdown)
    app.on_cleanup.append(chat.cleanup)
    app.add_routes([
        web.get('/', chat.static), web.get('/ws', chat.socket),
        web.get('/api/me', chat.me), web.post('/api/register', chat.login),
        web.post('/api/avatar', chat.avatar), web.post('/api/profile', chat.avatar),
        web.get('/api/portraits/{owner}/{image}', chat.portrait),
        web.get('/api/account', chat.account),
        web.post('/api/account/{op:password|revoke|recovery}', chat.security),
        web.post('/api/reset', chat.security),
        web.post('/api/login', chat.login), web.post('/api/logout', chat.logout),
        web.post('/api/rooms', chat.change), web.post('/api/join', chat.change),
        web.post('/api/rooms/{rid}/{op:rotate|remove|leave}', chat.change),
        web.get('/api/rooms/{rid}/agents', chat.agents),
        web.post('/api/rooms/{rid}/agents', chat.agents),
        web.get('/api/hub/projects', chat.hub), web.post('/api/hub/projects', chat.hub),
        web.get('/api/hub/posts', chat.hub), web.post('/api/hub/posts', chat.hub),
        web.get('/api/rooms/{rid}/messages', chat.history),
        web.post('/api/rooms/{rid}/messages', chat.send),
        web.get('/api/files/{mid}', chat.download), web.get('/{asset}', chat.static),
    ])
    import access_board
    access_board.mount(app, chat, payload, Problem, check_public)
    return app


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--host', default='127.0.0.1')
    cli.add_argument('--port', type=int, default=8765)
    cli.add_argument('--data', default='data')
    args = cli.parse_args()
    web.run_app(create_app(args.data), host=args.host, port=args.port, access_log=None)
