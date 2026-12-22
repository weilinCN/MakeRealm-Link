"""Signed Windows updates. This module never launches an installer or reads app credentials."""
from __future__ import annotations

import base64
from collections.abc import Callable
import ctypes
from dataclasses import dataclass
import hashlib
import http.client
import json
from pathlib import Path
import queue
import re
import socket
import ssl
import stat
import struct
import tempfile
import threading
import time
import unicodedata
from urllib import parse, request

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils


CURRENT = '2.15.4'
_HOST = 'raw.githubusercontent.com'
_ROOT = '/weilinCN/MakeRealm-Link/main/download/'
_FEED = 'windows-update.json'
_SETUP = 'MakeRealmLink-Setup.exe'
_MAX_FEED = 16 * 1024
_MAX_SETUP = 128 * 1024 * 1024
_CHUNK = 128 * 1024
_CHECK_SECONDS, _DOWNLOAD_SECONDS = 25, 240
# Published CNG EccPublicBlob, fixed here rather than fetched from the update server.
_PUBLIC = base64.b64decode(
    'RUNTMSAAAADdNrRwMxFMGrIRm/mFNoXBQPmJNkm14bII9Q9MEgkdin13Mp4v6BQE4qw439EfGOrvCeheqkkdobHQ5OUSkUMj'
)
_NETWORK = '无法连接更新服务，请检查网络后重试。'
_TIMEOUT = '更新请求超时，请稍后重试。'
_INVALID = '更新信息格式不正确，请稍后重试。'
_INCOMPLETE = '更新文件不完整或不匹配，请重新检查更新。'
_SIGNATURE = '更新签名未通过验证，已停止更新。'
_VERSION = '安装包版本与更新信息不符，已停止更新。'
_DISK = '无法保存更新文件，请检查磁盘空间和目录权限。'


class UpdateError(RuntimeError):
    """Only fixed, user-facing messages are returned to the desktop."""


class UpdateCancelled(UpdateError):
    def __init__(self):
        super().__init__('已取消下载。')


@dataclass(frozen=True, slots=True)
class Release:
    version: str
    size: int
    notes: tuple[str, ...]
    sha256: str
    newer: bool


def _verify(digest, signature):
    """Signatures emitted by build/sign-preview.ps1 are P1363 r||s, not DER."""
    if len(signature) != 64 or len(_PUBLIC) != 72 or _PUBLIC[:8] != b'ECS1 \x00\x00\x00':
        raise UpdateError(_SIGNATURE)
    try:
        key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), b'\x04' + _PUBLIC[8:])
        der = utils.encode_dss_signature(int.from_bytes(signature[:32], 'big'),
                                         int.from_bytes(signature[32:], 'big'))
        key.verify(der, digest, ec.ECDSA(utils.Prehashed(hashes.SHA256())))
    except (ValueError, InvalidSignature):
        raise UpdateError(_SIGNATURE) from None


def _version(s):
    if not isinstance(s, str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}', s):
        raise UpdateError(_INVALID)
    parts = tuple(map(int, s.split('.')))
    if max(parts) > 65535:
        raise UpdateError(_INVALID)
    return parts


def _unique(pairs):
    obj = dict(pairs)
    if len(pairs) != len(obj):
        raise UpdateError(_INVALID)
    return obj


def _parse(body, signature):
    if not 0 < len(body) <= _MAX_FEED:
        raise UpdateError(_INVALID)
    _verify(hashlib.sha256(body).digest(), signature)
    try:
        data = json.loads(body.decode('utf-8'), object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise UpdateError(_INVALID) from None
    if (not isinstance(data, dict) or set(data) != {'product', 'platform', 'version', 'size', 'sha256', 'notes'}
            or data['product'] != 'MakeRealmLink' or data['platform'] != 'windows-x64'
            or type(data['size']) is not int or not 0 < data['size'] <= _MAX_SETUP
            or not isinstance(data['sha256'], str) or not re.fullmatch('[a-f0-9]{64}', data['sha256'])
            or not isinstance(data['notes'], list) or not 1 <= len(data['notes']) <= 12):
        raise UpdateError(_INVALID)
    for note in data['notes']:
        if (not isinstance(note, str) or not note.strip() or len(note) > 240
                or any(unicodedata.category(c) in ('Cc', 'Cf', 'Cs', 'Zl', 'Zp') for c in note)):
            raise UpdateError(_INVALID)
    newer = _version(data['version']) > _version(CURRENT)
    return Release(data['version'], data['size'], tuple(data['notes']), data['sha256'], newer)


def _connection():
    # Match the desktop's credential-free local CONNECT route, if configured.
    # HTTPS still authenticates the fixed GitHub hostname. No cookies or netrc.
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    tls.load_default_certs()
    try:
        settings = request.getproxies()
        proxy = parse.urlsplit(settings.get('https', ''))
        if (proxy.scheme == 'http' and proxy.hostname in ('localhost', '127.0.0.1', '::1')
                and proxy.port and not request.proxy_bypass_environment(_HOST, settings)
                and proxy.username is None and proxy.path in ('', '/') and not proxy.query and not proxy.fragment):
            host = '127.0.0.1' if proxy.hostname == 'localhost' else proxy.hostname
            conn = http.client.HTTPSConnection(host, proxy.port, timeout=10, context=tls)
            conn.set_tunnel(_HOST, 443)
            return conn
    except (OSError, ValueError):
        pass
    return http.client.HTTPSConnection(_HOST, 443, timeout=10, context=tls)


def _check(deadline, cancelled):
    if cancelled():
        raise UpdateCancelled()
    if time.monotonic() >= deadline:
        raise UpdateError(_TIMEOUT)


def _read_body(response, limit, exact, stop, send):
    if response.status == 404:
        raise UpdateError('暂时找不到更新文件，请稍后重试。')
    if response.status != 200:  # Includes redirects and partial content.
        raise UpdateError(_NETWORK)
    length = response.getheader('Content-Length')
    encoding = response.getheader('Transfer-Encoding', '').lower()
    if (response.getheader('Content-Encoding', 'identity').lower() != 'identity'
            or response.getheader('Content-Range') or encoding not in ('', 'chunked')):
        raise UpdateError(_INCOMPLETE)
    if length is not None:
        if encoding or not re.fullmatch('[0-9]{1,10}', length):
            raise UpdateError(_INCOMPLETE)
        length = int(length)
        if not 0 < length <= limit or (exact and length != limit):
            raise UpdateError(_INCOMPLETE)
    count = 0
    while not stop.is_set():
        piece = response.read1(min(_CHUNK, limit + 1 - count))
        if not piece:
            break
        count += len(piece)
        if count > limit:
            raise UpdateError(_INCOMPLETE)
        send(piece)
    if not count or (exact and count != limit) or (length and length != count):
        raise UpdateError(_INCOMPLETE)


def _receive(name, limit, deadline, cancelled, write):
    """Bound the full transfer including DNS and trickling responses, not just idle sockets.

    Only the caller touches files, progress and cancellation callbacks. A blocked
    OS resolver cannot hold these up or write to a file after cancellation.
    """
    if name not in (_FEED, _FEED + '.sig', _SETUP, _SETUP + '.sig'):
        raise UpdateError(_INVALID)
    _check(deadline, cancelled)
    inbox = queue.Queue(maxsize=4)
    stop = threading.Event()
    active = None

    def send(item):
        while not stop.is_set():
            try:
                inbox.put(item, timeout=.1)
                return
            except queue.Full:
                pass

    def read():
        nonlocal active
        conn = None
        try:
            conn = _connection()
            conn.set_debuglevel(0)
            conn.connect()
            active = conn.sock
            if stop.is_set():
                return
            conn.request('GET', _ROOT + name, headers={
                'User-Agent': 'MakeRealm-Link-Updater', 'Accept-Encoding': 'identity',
                'Cache-Control': 'no-cache',
            })
            with conn.getresponse() as response:
                _read_body(response, limit, name != _FEED, stop, send)
            send(None)
        except UpdateError as exc:
            send(exc)
        except TimeoutError:
            send(UpdateError(_TIMEOUT))
        except Exception:
            # Do not return raw Python/network exceptions to the user.
            send(UpdateError(_NETWORK))
        finally:
            if conn:
                conn.close()

    threading.Thread(target=read, name='Link update download', daemon=True).start()
    try:
        while True:
            _check(deadline, cancelled)
            try:
                item = inbox.get(timeout=.1)
            except queue.Empty:
                continue
            _check(deadline, cancelled)
            if item is None:
                return
            if isinstance(item, UpdateError):
                raise item
            write(item)
    finally:
        stop.set()
        if active is not None:
            try:
                active.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _bytes(name, limit, deadline, cancelled=lambda: False):
    data = bytearray()
    _receive(name, limit, deadline, cancelled, data.extend)
    return bytes(data)


def get_release() -> Release:
    deadline = time.monotonic() + _CHECK_SECONDS
    body = _bytes(_FEED, _MAX_FEED, deadline)
    signature = _bytes(_FEED + '.sig', 64, deadline)
    return _parse(body, signature)


def _check_pe(path, version):
    # Read the language-independent VS_FIXEDFILEINFO without executing the file.
    # Only use the system DLL, never a DLL alongside the downloaded installer.
    if not hasattr(ctypes, 'WinDLL'):
        raise UpdateError('此更新仅支持 Windows。')
    dll = ctypes.WinDLL('version.dll', winmode=0x800)
    ptr, uint, filename = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_wchar_p
    size = dll.GetFileVersionInfoSizeW
    size.argtypes, size.restype = [filename, ptr], uint
    info = dll.GetFileVersionInfoW
    info.argtypes, info.restype = [filename, uint, uint, ptr], ctypes.c_int
    query = dll.VerQueryValueW
    query.argtypes, query.restype = [ptr, filename, ctypes.POINTER(ptr), ctypes.POINTER(uint)], ctypes.c_int
    name = str(path.absolute())
    n = size(name, None)
    if not 52 <= n <= 1024 * 1024:
        raise UpdateError(_VERSION)
    data = ctypes.create_string_buffer(n)
    start, length = ptr(), uint()
    if (not info(name, 0, n, data)
            or not query(data, '\\', ctypes.byref(start), ctypes.byref(length))
            or not start.value or length.value < 52):
        raise UpdateError(_VERSION)
    offset = start.value - ctypes.addressof(data)
    if not 0 <= offset <= n - 52:
        raise UpdateError(_VERSION)
    fixed = struct.unpack_from('<13I', data, offset)
    major, minor, patch = _version(version)
    expected = (major << 16 | minor, patch << 16)
    if fixed[0] != 0xFEEF04BD or fixed[9] != 1 or fixed[2:4] != expected or fixed[4:6] != expected:
        raise UpdateError(_VERSION)


def _validate(release):
    if (not isinstance(release, Release) or type(release.size) is not int
            or not 0 < release.size <= _MAX_SETUP or not isinstance(release.sha256, str)
            or not re.fullmatch('[a-f0-9]{64}', release.sha256)):
        raise UpdateError(_INVALID)
    if _version(release.version) < _version(CURRENT):
        raise UpdateError('此版本低于当前版本，已停止更新。')


def _regular(path, size):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_size != size
            or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise UpdateError(_INCOMPLETE)


def _verify_file(release, path, signature):
    _regular(path, release.size)
    digest = hashlib.sha256()
    remaining = release.size
    with path.open('rb') as file:
        while block := file.read(min(_CHUNK, remaining + 1)):
            remaining -= len(block)
            if remaining < 0:
                raise UpdateError(_INCOMPLETE)
            digest.update(block)
    if remaining or digest.hexdigest() != release.sha256:
        raise UpdateError(_INCOMPLETE)
    _verify(digest.digest(), signature)
    _check_pe(path, release.version)


def verify_installer(release: Release, path: Path) -> None:
    """Recheck the exact installer and detached signature on disk immediately before use."""
    _validate(release)
    try:
        sidecar = path.with_name(path.name + '.sig')
        _regular(sidecar, 64)
        with sidecar.open('rb') as file:
            signature = file.read(65)
        _verify_file(release, path, signature)
    except OSError:
        raise UpdateError('无法读取安装包，请重新下载。') from None


def fetch_installer(release: Release, directory: Path, progress: Callable[[int, int], None],
                    cancelled: Callable[[], bool]) -> Path:
    """Download into a caller-owned temporary directory. Keep the .sig until launch."""
    _validate(release)
    deadline = time.monotonic() + _DOWNLOAD_SECONDS
    _check(deadline, cancelled)
    progress(0, release.size)
    signature = _bytes(_SETUP + '.sig', 64, deadline, cancelled)
    created = []
    try:
        with tempfile.NamedTemporaryFile(dir=directory, prefix='MakeRealmLink-Setup-',
                                         suffix='.part', delete=False) as stream:
            partial = Path(stream.name)
            created.append(partial)

            def receive(chunk):
                stream.write(chunk)
                progress(stream.tell(), release.size)

            _receive(_SETUP, release.size, deadline, cancelled, receive)
        _check(deadline, cancelled)
        _verify_file(release, partial, signature)
        result = partial.with_suffix('.exe')
        sidecar = result.with_name(result.name + '.sig')
        with sidecar.open('xb') as file:
            created.append(sidecar)
            file.write(signature)
        _check(deadline, cancelled)
        partial.rename(result)
        created.clear()
        return result
    except OSError:
        raise UpdateError(_DISK) from None
    finally:
        for path in created:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass  # The caller also owns and removes this private temp directory.
