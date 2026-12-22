"""Opt-in applications for the ordinary rooms served by the Python edition."""
import re
import secrets
import unicodedata

from aiohttp import web

SCHEMA = """
CREATE TABLE IF NOT EXISTS room_access (
 rid INTEGER PRIMARY KEY, owner INTEGER NOT NULL, code TEXT NOT NULL UNIQUE,
 description TEXT NOT NULL, listed INTEGER NOT NULL CHECK(listed IN (0,1))
);
CREATE INDEX IF NOT EXISTS room_access_list ON room_access(listed,rid);
CREATE TABLE IF NOT EXISTS join_requests (
 rid INTEGER NOT NULL, uid INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
 updated INTEGER NOT NULL, unread INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(rid,uid)
);
CREATE INDEX IF NOT EXISTS request_inbox ON join_requests(rid,status,updated);
CREATE INDEX IF NOT EXISTS request_outbox ON join_requests(uid,unread,updated);
CREATE TRIGGER IF NOT EXISTS access_owner_changed AFTER UPDATE OF owner ON rooms
WHEN NEW.owner <> OLD.owner BEGIN
 DELETE FROM room_access WHERE rid=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS access_closed AFTER DELETE ON room_access BEGIN
 UPDATE join_requests SET status='closed',updated=unixepoch(),unread=1
 WHERE rid=OLD.rid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_added AFTER INSERT ON members BEGIN
 UPDATE join_requests SET status='approved',updated=unixepoch(),unread=1
 WHERE rid=NEW.rid AND uid=NEW.uid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_left AFTER DELETE ON members BEGIN
 UPDATE join_requests SET status='left',updated=unixepoch(),unread=0
 WHERE rid=OLD.rid AND uid=OLD.uid AND status='approved';
END;
"""

OPEN = "FROM room_access a JOIN rooms r ON r.id=a.rid AND r.owner=a.owner"
CARD = f"""SELECT r.id,r.name,a.description,
 (SELECT count(*) FROM members WHERE rid=r.id) members,
 CASE WHEN EXISTS(SELECT 1 FROM members WHERE rid=r.id AND uid=?) THEN 'joined'
 ELSE coalesce((SELECT status FROM join_requests WHERE rid=r.id AND uid=?),'') END status
 {OPEN} WHERE """
INBOX = """FROM join_requests j JOIN room_access a ON j.rid=a.rid
 JOIN rooms r ON r.id=a.rid AND r.owner=a.owner
 WHERE r.owner=? AND j.status='pending' """


def mount(app, chat, payload, Problem, check_public):
    ready = False

    def text(value, length):
        if (not isinstance(value, str) or len(value.strip()) > length
                or any(unicodedata.category(c) in ('Cc', 'Cs', 'Zl', 'Zp')
                       or '\u202a' <= c <= '\u202e' or '\u2066' <= c <= '\u2069' for c in value)):
            raise Problem(f'请使用不超过 {length} 个字的单行文字')
        return value.strip()

    def identifier(value):
        if type(value) is not int or not 0 < value < 2**53:
            raise Problem('群聊编号无效')
        return value

    def all_rows(query, *params):
        return [dict(row) for row in chat.sql(query, params)]

    def board(uid, full):
        groups = all_rows(CARD+"a.listed=1 ORDER BY r.id DESC LIMIT 128", uid, uid)
        reviewing = chat.sql("SELECT count(*) "+INBOX, (uid,)).fetchone()[0]
        decisions = chat.sql("SELECT count(*) FROM join_requests WHERE uid=? AND unread=1", (uid,)).fetchone()[0]
        result = dict(groups=groups, reviewing=reviewing, decisions=decisions, pending=reviewing+decisions)
        if full:
            result['owned'] = all_rows("""SELECT r.id,r.name,a.code,a.description,a.listed
                FROM rooms r LEFT JOIN room_access a ON a.rid=r.id AND a.owner=r.owner
                WHERE r.owner=? ORDER BY r.id DESC""", uid)
            result['incoming'] = all_rows("""SELECT j.token,j.rid,r.name,j.note,j.updated,
                (SELECT username FROM users WHERE id=j.uid) username,
                (SELECT display_name FROM user_profiles WHERE uid=j.uid) displayName """
                + INBOX + " ORDER BY j.updated LIMIT 128", uid)
            result['submitted'] = all_rows("""SELECT token,rid,name,status,updated,note,unread
                FROM join_requests WHERE uid=? ORDER BY unread DESC,updated DESC LIMIT 128""", uid)
        return result

    def change(op, d, uid):
        sql = chat.sql
        if op == 'settings':
            rid = identifier(d.get('id'))
            enabled, listed = d.get('enabled'), d.get('listed')
            if type(enabled) is not bool or type(listed) is not bool or (listed and not enabled):
                raise Problem('请确认开放范围')
            description = text(d.get('description', ''), 140)
            room = sql("SELECT name FROM rooms WHERE id=? AND owner=?", (rid, uid)).fetchone()
            if not room:
                raise Problem('仅普通群的群主可更改申请设置', 403)
            if not enabled:
                sql("DELETE FROM room_access WHERE rid=? AND owner=?", (rid, uid))
                return {'ok': True}
            check_public(room['name'], description)
            code = 'A-' + secrets.token_hex(10).upper()
            row = sql("""INSERT INTO room_access(rid,owner,code,description,listed) VALUES(?,?,?,?,?)
                ON CONFLICT(rid) DO UPDATE SET description=excluded.description,listed=excluded.listed,
                code=CASE WHEN ?=1 OR owner<>excluded.owner THEN excluded.code ELSE code END,
                owner=excluded.owner RETURNING code""",
                (rid, uid, code, description, listed, int(d.get('rotate') is True))).fetchone()
            return dict(ok=True, code=row[0])
        if op in ('lookup', 'apply'):
            code = d.get('code')
            if isinstance(code, str) and code:
                key, match = code.strip().upper(), 'a.code=?'
                if not re.fullmatch(r'A-[A-F0-9]{20}', key):
                    raise Problem('请检查申请码或联系群主。', 404)
            else:
                key, match = identifier(d.get('id')), 'a.listed=1 AND r.id=?'
            row = sql(CARD+match, (uid, uid, key)).fetchone()
            if not row:
                raise Problem('未找到开放的群，请检查申请码或联系群主。', 404)
            if op == 'lookup':
                return dict(row)
            rid = row['id']
            if row['status'] in ('joined', 'pending'):
                raise Problem('你已加入或已提交申请。', 409)
            if (row['members'] >= 128 or sql("SELECT count(*) FROM members WHERE uid=?", (uid,)).fetchone()[0] >= 64
                    or sql("SELECT count(*) FROM join_requests WHERE uid=? AND status='pending'", (uid,)).fetchone()[0] >= 32
                    or sql("SELECT count(*) FROM join_requests WHERE rid=? AND status='pending'", (rid,)).fetchone()[0] >= 128):
                raise Problem('群人数或待处理的申请过多，请稍后重试。', 409)
            note = text(d.get('note', ''), 180)
            check_public(note)
            sql("""INSERT INTO join_requests(rid,uid,token,name,note,status,updated,unread)
                VALUES(?,?,?,?,?,'pending',unixepoch(),0) ON CONFLICT(rid,uid) DO UPDATE SET
                token=excluded.token,note=excluded.note,name=excluded.name,status='pending',
                updated=unixepoch(),unread=0""",
                (rid, uid, secrets.token_hex(16), row['name'], note))
            return {'ok': True}
        token = d.get('token')
        if not isinstance(token, str) or not re.fullmatch('[0-9a-f]{32}', token):
            raise Problem('申请记录无效')
        if op == 'seen':
            sql("UPDATE join_requests SET unread=0 WHERE uid=? AND token=? AND unread=1", (uid, token))
        elif op == 'withdraw':
            if not sql("""UPDATE join_requests SET status='withdrawn',updated=unixepoch(),unread=0
                    WHERE token=? AND uid=? AND status='pending'""", (token, uid)).rowcount:
                raise Problem('申请状态已改变，请刷新', 409)
        elif op == 'review' and type(d.get('accept')) is bool:
            row = sql("SELECT j.rid,j.uid "+INBOX+" AND j.token=?", (uid, token)).fetchone()
            if not row:
                raise Problem('申请状态已改变或没有审核权限。', 409)
            if d['accept']:
                if not sql("""INSERT OR IGNORE INTO members(rid,uid) SELECT ?,?
                        WHERE (SELECT count(*) FROM members WHERE uid=?)<64
                        AND (SELECT count(*) FROM members WHERE rid=?)<128""",
                        (row['rid'], row['uid'], row['uid'], row['rid'])).rowcount:
                    raise Problem('成员人数已达上限或已经加入。', 409)
                return dict(ok=True, joined=row['rid'])
            sql("UPDATE join_requests SET status='rejected',updated=unixepoch(),unread=1 WHERE token=?", (token,))
        else:
            raise Problem('没有此操作', 404)
        return {'ok': True}

    async def handle(req):
        nonlocal ready
        op = req.match_info['op']
        data = await payload(req, 8192) if req.method == 'POST' else None
        uid = chat.auth(req)
        if not ready:
            chat.db.executescript(SCHEMA)
            ready = True
        if req.method == 'GET' and op in ('summary', 'board'):
            return web.json_response(board(uid, op == 'board'))
        if data is None or op not in ('lookup', 'settings', 'apply', 'withdraw', 'review', 'seen'):
            raise Problem('没有此操作', 404)
        chat.limit(('requests', uid, op), {'apply': 12, 'seen': 180}.get(op, 48))
        with chat.db:
            chat.sql('BEGIN IMMEDIATE')
            result = change(op, data, uid)
        rid = result.pop('joined', None)
        if rid:
            chat.broadcast(rid, {'type': 'rooms'})
        return web.json_response(result)

    app.router.add_get('/api/access/{op}', handle)
    app.router.add_post('/api/access/{op}', handle)
