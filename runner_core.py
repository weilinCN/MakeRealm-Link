"""One opt-in group responder. No URL, account, model, tool, or storage access here.

The host supplies bounded send(op, body), isolated answer(text), notify(event,
metadata), and encrypted store(grant_or_none) callbacks. Only the model callback
runs outside the relay thread. A Runner represents exactly one invitation.
"""
from __future__ import annotations

import base64
import os
import re
import threading
import time
from dataclasses import dataclass

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


VERSION = '1.1'
_ERROR_COOLDOWN = 6.0
_ORIGIN = 'https://makerealm-link.pristinechant1.chatgpt.site/connect#'
_KEY = re.compile(r'[a-f0-9]{64}')
_LINK = re.compile(re.escape(_ORIGIN) + r'([a-f0-9]{64})\.([a-f0-9]{64})\.(mention|self)(\.keep)?')
_PRIVATE = re.compile(r'/(?:connect|desk)#[a-f0-9]{64}\.[a-f0-9]{64}|#(?:join|apply)=[^\s]{8,}', re.I)


def parse_invitation(text):
    """Accept one whole link, either alone or as its own line in Link's prompt."""
    if isinstance(text, str):
        links = [line.strip() for line in text.splitlines() if '/connect#' in line]
        match = len(links) == 1 and _LINK.fullmatch(links[0])
        if match:
            invite, secret, mode, keep = match.groups()
            return dict(invite=invite, secret=secret, replyMode=mode, persistent=bool(keep))
    raise ValueError('请粘贴一份来自官方站点、已允许自动回复的新邀请。')


def _key(value):
    return isinstance(value, str) and _KEY.fullmatch(value) is not None


def _integer(value, minimum=0):
    return type(value) is int and minimum <= value < 2**53


def _now():
    return time.time_ns() // 1_000_000


def _text(value, limit):
    if (not isinstance(value, str) or not value.strip() or len(value) > limit
            or len(value.encode('utf-16-le')) > 2 * limit or _PRIVATE.search(value)):
        raise ValueError('无法处理本次文字。')
    return value.strip()


def _encrypt(secret, answer):
    # WebCrypto PairWire: 12-byte IV followed by ciphertext and a 16-byte tag.
    iv = os.urandom(12)
    payload = _text(answer, 4000).encode('utf8')
    return base64.b64encode(iv + AESGCM(bytes.fromhex(secret)).encrypt(iv, payload, None)).decode('ascii')


def _decrypt(secret, box):
    if not isinstance(box, str) or not 40 <= len(box) <= 44000:
        raise ValueError('无法读取提问。')
    raw = base64.b64decode(box, validate=True)
    if not 28 < len(raw) <= 32998:
        raise ValueError('无法读取提问。')
    payload = AESGCM(bytes.fromhex(secret)).decrypt(raw[:12], raw[12:], None)
    return _text(payload.decode('utf-8-sig'), 8000)


class _Retry(Exception):
    """No transport exception details reach the UI."""


class _ClaimUncertain(Exception):
    """No verified response. The one-use ticket may already have been consumed."""


class _Ended(Exception):
    """Relay reports removal or expiry."""


class _Invalid(Exception):
    """Unexpected permissions, source or protocol."""


class _Skipped(Exception):
    """The relay has definitively rejected this answer."""


@dataclass(repr=False)
class _Work:
    task: str
    source: int
    box: str
    deadline: int
    generation: int
    result: str | None = None
    finished: bool = False
    sent: bool = False


class Runner:
    def __init__(self, send, answer, notify, store, *, engine='agent', interval=3.0):
        if engine not in ('agent', 'local', 'cloud'):
            raise ValueError('请选择有效的应答方式。')
        # The host derives this from its trusted provider on every start or
        # restore. Invitations and grants cannot select a different engine.
        self._engine = engine
        self._send, self._answer, self._notify, self._store = send, answer, notify, store
        self._interval = min(10., max(.01, float(interval)))
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._thread = self._worker = self._work = None
        self._last = self._last_saved = None
        self._generation = 0
        self._paused = self._stop = self._close = False
        self._accepted = self._accept_started = False
        self._error_until = None
        self._grant = {}
        self._seen = set()
        self._expires = 0

    @property
    def running(self):
        return self._thread is not None and self._thread.is_alive()

    def start(self, text, *, consent=False):
        if consent is not True:
            raise ValueError('请先阅读并明确接受本次协作规范与授权范围。')
        self._launch(parse_invitation(text), False)

    def restore(self, grant):
        # Browser credentials and partial/incomplete records are not grants.
        if not (isinstance(grant, dict) and grant.get('responder') == 'runner'
                and grant.get('persistent') is True and grant.get('version') == VERSION
                and grant.get('replyMode') in ('mention', 'self')
                and _key(grant.get('pass')) and _key(grant.get('secret'))
                and _integer(grant.get('floor')) and _integer(grant.get('cursor'), grant['floor'])
                and (grant.get('lastTask') == '' or _key(grant.get('lastTask')))
                and type(grant.get('paused')) is bool and type(grant.get('revoking')) is bool):
            raise ValueError('本机授权不可用，请生成新邀请并重新确认。')
        fields = ('responder', 'persistent', 'version', 'replyMode', 'pass', 'secret',
                  'floor', 'cursor', 'lastTask', 'paused', 'revoking')
        self._launch({name: grant[name] for name in fields}, True)

    def _launch(self, data, restoring):
        with self._lock:
            if self._thread:
                raise ValueError('请结束旧连接并为新邀请创建单独会话。')
            self._grant = data
            self._accepted = restoring
            if restoring:
                self._last_saved = data.copy()
                self._paused, self._stop = data['paused'], data['revoking']
                if data['lastTask']:
                    self._seen.add(data['lastTask'])
            self._thread = threading.Thread(target=self._watch, name='LinkRelay', daemon=True)
            self._thread.start()

    def _control(self, *, pause=None, stop=False, close=False):
        with self._lock:
            if self._stop or self._close:
                if not close:
                    return
            if pause is not None:
                if pause == self._paused:
                    return
                self._paused = pause
            self._stop |= stop
            self._close |= close
            self._generation += 1
        self._wake.set()

    def pause(self):
        self._control(pause=True)

    def resume(self):
        self._control(pause=False)

    def stop(self):
        """Revoke. A persistent revocation pending offline is retried on restore."""
        self._control(stop=True)

    def close(self):
        """Exit without revoking an approved long-term grant."""
        self._control(close=True)

    def join(self, timeout=None):
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(timeout)
        return not self.running

    def _emit(self, event, message, **extra):
        if self._last == (event, message):
            return
        self._last = event, message
        try:
            self._notify(event, dict(message=message, replyMode=self._grant['replyMode'],
                                     persistent=self._grant['persistent'], expires=self._expires, **extra))
        except Exception:
            pass

    def _save(self):
        g = self._grant
        if not self._accepted or not g['persistent']:
            return
        g.update(paused=self._paused, revoking=self._stop)
        if g != self._last_saved:
            self._store(g.copy())
            self._last_saved = g.copy()

    def _post(self, op, **params):
        if self._engine != 'agent' and op in ('claim', 'accept', 'check'):
            params['engine'] = self._engine
        try:
            data = self._send(op, params)
        except Exception as exc:
            status = getattr(exc, 'status', 0)
            if status in (401, 403, 410):
                raise _Ended from None
            if op == 'answer' and status == 409:
                raise _Skipped from None
            if op == 'claim' and (not status or status == 429 or status >= 500):
                raise _ClaimUncertain from None
            if op == 'claim' or status in (400, 404, 405, 409, 413, 422):
                raise _Invalid from None
            raise _Retry from None
        if not isinstance(data, dict):
            raise _Invalid
        if data.get('phase') == 'ended':
            raise _Ended
        return data

    def _validate(self, d, approved=True):
        g = self._grant
        if (d.get('responder') != 'runner' or d.get('replyMode') != g['replyMode']
                or d.get('engine', 'agent') != self._engine
                or d.get('persistent') is not g['persistent'] or not _integer(d.get('expires'), 1)
                or approved and d.get('version') != VERSION):
            raise _Invalid
        if d['expires'] <= _now():
            raise _Ended
        self._expires = d['expires']

    def _claim(self):
        g = self._grant
        d = self._post('claim', invite=g.pop('invite'), responder='runner')
        self._validate(d, False)
        code = d.get('code')
        if not (_key(d.get('pass')) and isinstance(code, str) and re.fullmatch('[0-9]{6}', code)):
            raise _Invalid
        g.update({'pass': d['pass'], 'responder': 'runner', 'version': VERSION})
        if not self._close and not self._stop:
            self._emit('code', '请让邀请方核对六位配对码。', code=code)

    def _accept(self):
        g = self._grant
        self._accept_started = True
        d = self._post('accept', **{k: g[k] for k in ('pass', 'version', 'replyMode', 'persistent', 'responder')})
        self._validate(d)
        if d.get('ok') is not True or not _integer(d.get('floor')):
            raise _Invalid
        g.update(floor=d['floor'], cursor=d['floor'], lastTask='')
        self._accepted = True
        self._save()
        self._wake.set()

    def _allowed(self, work):
        return (self._generation == work.generation and not (self._close or self._stop or self._paused)
                and self._accepted and self._work is work and _now() < min(self._expires, work.deadline))

    def _generate(self, work, question, secret):
        try:
            if self._allowed(work):
                result = self._answer(question)
                if self._allowed(work):
                    work.result = _encrypt(secret, result)
        except Exception:
            pass  # The adapter may include secrets or model input in an exception.
        finally:
            work.finished = True
            self._wake.set()

    def _failed_task(self):
        self._work = None
        # Keep the error visible for at least two normal heartbeats after
        # the first successful report. The owner can release this task early.
        self._error_until = 0
        self._wake.set()
        self._emit('error', '这条提问无法安全处理，已跳过。')

    def _question(self, d, generation, completed):
        g = self._grant
        source, task, box, deadline = (d.get(k) for k in ('sourceId', 'task', 'box', 'deadline'))
        now = _now()
        if not (_integer(source, g['floor'] + 1) and _key(task)
                and _integer(deadline, now + 1) and deadline <= now + 95000
                and isinstance(box, str)):
            self._failed_task()
            return
        work = self._work
        if work and work.task == task:
            if (work.source != source or work.box != box or work.deadline != deadline
                    or not self._allowed(work)):
                self._failed_task()
                return
            # A check started before generation finished is only a heartbeat.
            # Re-check the identical task *after* the answer is available.
            if work is not completed:
                return
            if not work.result:
                self._failed_task()
                return
            if not self._allowed(work):
                return
            work.sent = True
            try:
                result = self._post('answer', **{'pass': g['pass'], 'task': task, 'box': work.result})
            except _Skipped:
                self._failed_task()
                return
            if result.get('ok') is not True:
                raise _Invalid
            self._work = None
            self._emit('answered', '回复已提交。是否发回群聊请以群内记录为准。')
            return
        self._work = None
        if source <= g['cursor'] or task in self._seen:
            return
        if self._worker and self._worker.is_alive():
            return  # Never start a second model while a cancelled call is winding down.
        try:
            question = _decrypt(g['secret'], box)
        except Exception:
            self._failed_task()
            return
        # Reserve before calling the model. A process restart may skip an
        # interrupted answer, but cannot generate it a second time.
        self._seen.add(task)
        g.update(cursor=source, lastTask=task)
        self._save()
        self._work = work = _Work(task, source, box, deadline, generation)
        if not self._allowed(work):
            return
        self._emit('working', '正在生成本次点名的回复。')
        self._worker = threading.Thread(target=self._generate, args=(work, question, g['secret']),
                                        name='LinkAnswer', daemon=True)
        self._worker.start()

    def _poll(self):
        g, generation = self._grant, self._generation
        if self._expires and self._expires <= _now():
            raise _Ended
        if self._work and not self._allowed(self._work):
            self._work = None
        self._save()
        if self._error_until and time.monotonic() >= self._error_until:
            self._error_until = None
        state = ('paused' if self._paused or not self._accepted else 'error' if self._error_until is not None
                 else 'working' if self._work else 'ready')
        completed = self._work if self._work and self._work.finished else None
        d = self._check(state)
        phase = d.get('phase')
        if self._generation != generation or self._stop or self._close:
            return
        if self._paused:
            self._emit('paused', '已暂停自动回复。')
            return
        if phase == 'waiting' and not self._accepted:
            return
        if not self._accepted:
            # Retry acceptance only after an ambiguous network failure during
            # our own explicit acceptance. A restored grant never calls accept.
            if phase != 'protocol' and not (self._accept_started and phase in ('ready', 'question', 'answered')):
                raise _Invalid
            self._accept()
            return
        if not _integer(d.get('floor')) or d['floor'] != g['floor']:
            raise _Invalid
        if phase not in ('paused', 'ready', 'question', 'answered'):
            raise _Invalid
        if state == 'error':
            if not self._error_until:
                self._error_until = time.monotonic() + _ERROR_COOLDOWN
            return
        if phase == 'paused' or d.get('ownerOnline') is not True:
            self._work = None
            self._emit('waiting_owner', '等待邀请方登录并保持在线。')
            return
        if phase == 'question':
            if state not in ('ready', 'working') or d.get('runnerState') != state:
                self._work = None
                return
            self._question(d, generation, completed)
        else:
            if phase == 'answered' and _integer(d.get('sourceId'), g['floor'] + 1):
                if self._work and self._work.sent and d['sourceId'] == self._work.source:
                    self._emit('answered', '回复已提交。是否发回群聊请以群内记录为准。')
                if d['sourceId'] > g['cursor']:
                    g.update(cursor=d['sourceId'])
                    self._save()
            self._work = None
            if phase == 'ready':
                self._emit('ready', '已连接，正在等待授权范围内的点名。')

    def _check(self, state):
        data = self._post('check', **{'pass': self._grant['pass'], 'runnerState': state, 'responder': 'runner'})
        self._validate(data, data.get('phase') != 'waiting')
        return data

    def _exit(self):
        g = self._grant
        self._work = None
        if 'pass' not in g:
            return True
        if not self._stop and self._accepted and g['persistent']:
            self._save()
            try:
                self._check('paused')
            except _Retry:
                pass
            return True
        self._emit('revoking', '正在撤销连接。')
        self._save()
        d = self._post('stop', **{'pass': g['pass']})
        if d.get('ok') is not True:
            raise _Retry
        raise _Ended

    def _watch(self):
        event, message = 'closed', '应答器已退出。'
        clear = False
        try:
            self._emit('connecting', '正在核对本次授权。')
            if not self._accepted and not (self._stop or self._close):
                self._claim()
            failures = 0
            while True:
                self._wake.clear()
                delay = self._interval
                try:
                    if self._stop or self._close:
                        if self._exit():
                            break
                    else:
                        self._poll()
                    failures = 0
                except _Retry:
                    if self._close:
                        self._save()
                        message = '已在本机停止，暂未确认服务端状态。'
                        break
                    failures = min(failures + 1, 5)
                    delay = min(20, self._interval * 2**failures)
                    self._emit('retry', '暂时无法联网，将重试撤销。' if self._stop else '暂时无法同步，正在重试。')
                self._wake.wait(delay)
        except _Ended:
            clear = True
            event, message = 'ended', '连接已结束或过期。'
        except _ClaimUncertain:
            event, message = 'error', '未能确认申请。请检查网络和邀请方页面，若邀请已使用，请生成新邀请。'
        except _Invalid:
            clear = True
            event, message = 'error', '邀请无效或授权已变化。请核对后重新连接。'
        except Exception:
            event, message = 'error', '应答器已停止，请检查本机授权存储与网络。'
        finally:
            self._work = None
            if clear and self._last_saved is not None:
                try:
                    self._store(None)
                except Exception:
                    event, message = 'error', '连接已停止，但未能清除本机记录。'
            self._emit(event, message)
            self._grant.clear()
            self._last_saved = None
            self._seen.clear()
