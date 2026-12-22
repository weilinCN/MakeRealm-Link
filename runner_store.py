"""One local profile per process. Only the pairing, cursor and model ID are persisted."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from win_protect import protect_bytes


class ProfileError(RuntimeError):
    pass


class Profile:
    def __init__(self, root=None, name='default', *, portable=None):
        if not isinstance(name, str) or not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,31}', name):
            raise ProfileError('档案名只允许 1 至 32 位小写英文字母、数字、下划线或短横线。')
        if root is None:
            root = (Path(os.environ['LOCALAPPDATA']) / 'MakeRealmLink' / 'Responders'
                    if os.name == 'nt' else Path.home() / '.makerealm-link' / 'responders')
        root = Path(root)
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = root / ('link-' + name + '.bin')
        self._scope = b'MakeRealm Link/Responder/v1/' + name.encode('ascii')
        self._portable = os.name != 'nt' if portable is None else portable
        self.auto_restore = False
        self._key = self._salt = None
        self._lock = None

    def acquire(self):
        if self._lock:
            return self
        target = self.path.with_suffix('.lock')
        if target.is_symlink() or self.path.is_symlink():
            raise ProfileError('无法使用此档案目录。')
        f = target.open('a+b')
        try:
            if os.name == 'nt':
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            raise ProfileError('此应答器已经打开，请切回原窗口或选择其他档案。') from None
        self._lock = f
        return self

    def close(self):
        if self._lock:
            self._lock.close()
            self._lock = None
        self._key = self._salt = None

    def _require_lock(self):
        if not self._lock or self.path.is_symlink():
            raise ProfileError('无法独占本机档案。')

    @property
    def exists(self):
        return self.path.is_file()

    @property
    def needs_password(self):
        return self._portable and self._key is None

    def unlock(self, password):
        self._require_lock()
        if not self._portable:
            return
        if not isinstance(password, str) or len(password) < 10:
            raise ProfileError('请使用至少 10 位的本机档案口令。')
        if self.exists:
            with self.path.open('rb') as handle:
                header = handle.read(20)
            if len(header) != 20 or header[:4] != b'MRL1':
                raise ProfileError('此设备无法读取该配对。')
            self._salt = header[4:]
        else:
            self._salt = os.urandom(16)
        self._key = hashlib.scrypt(password.encode('utf8'), salt=self._salt,
                                   n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)

        if self.exists:
            self.read()  # Verify the passphrase before a later write can replace anything.

    def probe(self):
        self._require_lock()
        try:
            if self._portable:
                if self.needs_password:
                    raise ProfileError('请先解锁本机档案。')
            else:
                b = protect_bytes(b'check', self._scope, True)
                if protect_bytes(b, self._scope, False) != b'check':
                    raise OSError
            with tempfile.NamedTemporaryFile(dir=self.path.parent):
                pass
        except OSError:
            raise ProfileError('无法在这台电脑上安全保存授权。请关闭「保持连接」并重新生成邀请。') from None

    def read(self):
        self._require_lock()
        self.auto_restore = False
        try:
            with self.path.open('rb') as f:
                raw = f.read(16385)
            if not 32 < len(raw) <= 16384:
                raise ValueError
            if not self._portable and raw[:4] == b'MRW1':
                body = protect_bytes(raw[4:], self._scope, False)
            elif self._portable and self._key and raw[:4] == b'MRL1' and raw[4:20] == self._salt:
                body = AESGCM(self._key).decrypt(raw[20:32], raw[32:], self._scope)
            else:
                raise ValueError
            data = json.loads(body)
            consent = data.pop('desktopAutoRestore', False) if not self._portable else False
            if not isinstance(data, dict) or set(data) != {'provider', 'model', 'length', 'grant'}:
                raise ValueError
            if not all(isinstance(data[k], str) for k in ('provider', 'model', 'length')):
                raise ValueError
            if not isinstance(data['grant'], dict) or data['grant'].get('responder') != 'runner':
                raise ValueError
            self.auto_restore = consent is True
            return data
        except Exception:
            self._key = None
            raise ProfileError('无法解锁这份配对。请检查当前系统用户、档案和口令。') from None

    def write(self, grant, *, provider, model, length):
        self._require_lock()
        if grant is None:
            self.auto_restore = False
            self.path.unlink(missing_ok=True)
            return
        if grant.get('persistent') is not True or grant.get('responder') != 'runner':
            raise ProfileError('只允许保存本机长期授权。')
        fields = ('responder', 'persistent', 'version', 'replyMode', 'pass', 'secret',
                  'floor', 'cursor', 'lastTask', 'paused', 'revoking')
        record = dict(provider=provider, model=model, length=length,
                      grant={k: grant[k] for k in fields})
        if self.auto_restore and not self._portable and not grant['revoking']:
            record['desktopAutoRestore'] = True
        body = json.dumps(record).encode('utf8')
        if self._portable:
            if self.needs_password:
                raise ProfileError('请先解锁档案。')
            nonce = os.urandom(12)
            blob = b'MRL1' + self._salt + nonce + AESGCM(self._key).encrypt(nonce, body, self._scope)
        else:
            blob = b'MRW1' + protect_bytes(body, self._scope, True)
        if len(blob) > 16384:
            raise ProfileError('授权记录过大。')
        temp = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as f:
                temp = Path(f.name)
                f.write(blob)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp, self.path)
        finally:
            if temp:
                temp.unlink(missing_ok=True)
