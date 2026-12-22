"""In-memory HTTPS peer, ephemeral signing fixture and public build artifacts. Never runs setup."""
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import ssl
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

try:
    import update_feed as feed
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec, utils
except ModuleNotFoundError as exc:
    if exc.name != 'cryptography':
        raise
    feed = None


FEED = 'windows-update.json'
SETUP = 'MakeRealmLink-Setup.exe'
ROOT = '/weilinCN/MakeRealm-Link/main/download/'
HOST = 'raw.githubusercontent.com'
PUBLIC = '8744aaa8a6435441e44cd15d32f90c4d239c33e61c2462999b92b6ee53f192e5'


class Response(io.BytesIO):
    def __init__(self, body, status=200, headers=None):
        super().__init__(body)
        self.status = status
        self.headers = {'Content-Length': str(len(body))} if headers is None else headers

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


@unittest.skipUnless(feed, 'Desktop crypto package required')
class UpdateFlow(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.key = ec.generate_private_key(ec.SECP256R1())
        public = self.key.public_key().public_numbers()
        blob = b'ECS1 \x00\x00\x00' + public.x.to_bytes(32, 'big') + public.y.to_bytes(32, 'big')
        self.enterContext(patch.object(feed, '_PUBLIC', blob))
        self.enterContext(patch.object(feed, 'CURRENT', '2.15.0'))
        self.payload = b'MZ' + b'fixture only ' * 24001
        self.meta = dict(product='MakeRealmLink', platform='windows-x64', version='2.16.0',
                         size=len(self.payload), sha256=hashlib.sha256(self.payload).hexdigest(),
                         notes=['更清晰的标题栏', '改进托盘体验'])
        self.body = json.dumps(self.meta, ensure_ascii=False).encode()
        self.data = {FEED: self.body, FEED + '.sig': self.sign(self.body),
                     SETUP: self.payload, SETUP + '.sig': self.sign(self.payload)}
        self.requests = []
        self.calls = []
        self.pe = self.enterContext(patch.object(feed, '_check_pe'))
        self.connect = self.enterContext(patch.object(feed, '_connection', side_effect=self.connection))

    def sign(self, body):
        sig = self.key.sign(body, ec.ECDSA(hashes.SHA256()))
        return b''.join(n.to_bytes(32, 'big') for n in utils.decode_dss_signature(sig))

    def connection(self):
        conn = Mock()

        def get(method, path, *, headers):
            self.requests.append((method, path, headers))
            value = self.data[path.removeprefix(ROOT)]
            conn.getresponse.return_value = Response(value) if isinstance(value, bytes) else value
        conn.request.side_effect = get
        return conn

    def fetch(self, release, cancel=lambda: False):
        def progress(count, size):
            self.calls.append((count, size))
        return feed.fetch_installer(release, self.root, progress, cancel)

    def test_manual_check_download_and_offline_revalidation(self):
        release = feed.get_release()
        self.assertEqual(release, feed.Release('2.16.0', len(self.payload), tuple(self.meta['notes']),
                                               self.meta['sha256'], True))
        self.assertEqual(len(self.requests), 2)
        self.assertFalse(any(self.root.iterdir()))
        path = self.fetch(release)
        self.assertEqual(path.suffix, '.exe')
        self.assertEqual(path.parent, self.root)
        self.assertEqual(path.read_bytes(), self.payload)
        self.assertEqual(Path(str(path) + '.sig').read_bytes(), self.data[SETUP + '.sig'])
        self.assertEqual(self.calls[0], (0, release.size))
        self.assertEqual(self.calls[-1], (release.size, release.size))
        self.assertEqual(sorted(set(self.calls)), self.calls)
        self.assertGreater(len(self.calls), 2)
        self.assertIsNone(feed.verify_installer(release, path))
        self.pe.assert_called_with(path, release.version)
        self.assertEqual(self.pe.call_count, 2)
        self.assertEqual([p for _, p, _ in self.requests],
                         [ROOT + n for n in (FEED, FEED + '.sig', SETUP + '.sig', SETUP)])
        for method, _, headers in self.requests:
            self.assertEqual(method, 'GET')
            self.assertEqual(headers, {'Accept-Encoding': 'identity', 'User-Agent': 'MakeRealm-Link-Updater',
                                       'Cache-Control': 'no-cache'})
        self.assertNotEqual(path, self.fetch(release))

    def test_no_lexical_version_comparison_or_downgrade(self):
        for version, newer in [('2.9.10', False), ('2.15.0', False), ('2.15.1', True), ('10.0.0', True)]:
            raw = json.dumps(dict(self.meta, version=version)).encode()
            release = feed._parse(raw, self.sign(raw))
            self.assertIs(release.newer, newer)
            if version == '2.9.10':
                with self.assertRaises(feed.UpdateError):
                    self.fetch(release)
                self.connect.assert_not_called()

    def test_signed_schema_is_closed_and_plain_text(self):
        bad = [dict(url='https://example.invalid'), dict(args=[]), dict(product='Other'),
               dict(platform='linux'), dict(size=True), dict(size=0), dict(size=feed._MAX_SETUP+1),
               dict(size=2.5), dict(sha256='F'*64), dict(sha256='a'*63), dict(sha256=None)]
        bad += [dict(notes=x) for x in [[], [''], [None], 'text', ['x\n'], ['x\u202e'], ['x'*241], ['a']*13]]
        bad += [dict(version=x) for x in ['2.16', '2.16.1.0', '2.15.01', '2.16.1+build',
                                           '2.65536.0', 'v2.17.0', '2.15.１', True]]
        inputs = [json.dumps({**self.meta, **row}).encode() for row in bad]
        inputs.extend([b'[]', b'null', b'{}', b'\xff', b'{"size":1,' + self.body[1:]])
        for raw in inputs:
            with self.subTest(raw=raw[:55]), self.assertRaises(feed.UpdateError):
                feed._parse(raw, self.sign(raw))

    def test_verify_manifest_before_parsing(self):
        self.data[FEED] = self.body + b' '
        with patch.object(feed.json, 'loads') as parse, self.assertRaisesRegex(feed.UpdateError, '签名'):
            feed.get_release()
        parse.assert_not_called()
        with patch.object(feed, '_PUBLIC', b''), self.assertRaises(feed.UpdateError):
            feed._parse(self.body, self.sign(self.body))

    def test_invalid_http_never_redirects_or_accepts_truncation(self):
        for status, headers, content in [
                (302, {'Location': 'https://example.invalid'}, b''),
                (404, {}, b''), (206, {}, self.body), (200, {'Content-Range': 'bytes 0-1/3'}, self.body),
                (200, {'Content-Length': '99999'}, self.body), (200, {'Content-Length': '8'}, self.body),
                (200, {'Content-Length': '8, 8'}, self.body), (200, {'Content-Encoding': 'gzip'}, self.body),
                (200, {'Transfer-Encoding': 'chunked', 'Content-Length': '9'}, self.body),
                (200, {}, b'x'*(feed._MAX_FEED+1))]:
            self.requests.clear()
            self.data[FEED] = Response(content, status=status, headers=headers)
            with self.subTest(status=status, headers=headers), self.assertRaises(feed.UpdateError):
                feed.get_release()
            self.assertEqual(len(self.requests), 1)
        with self.assertRaises(feed.UpdateError):
            feed._bytes('other', 100, float('inf'))
        self.assertEqual(len(self.requests), 1)

    def test_actual_chunked_http_decoder(self):
        # Exercise CPython's HTTPResponse.read1 path without a listening socket.
        for name in (FEED, FEED+'.sig', SETUP, SETUP+'.sig'):
            body = self.data[name]
            chunks = [body[i:i+8192] for i in range(0, len(body), 8192)]
            raw = b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'
            raw += b''.join(b'%x\r\n%s\r\n' % (len(c), c) for c in chunks) + b'0\r\n\r\n'
            sock = Mock()
            sock.makefile.return_value = io.BytesIO(raw)
            response = http.client.HTTPResponse(sock)
            response.begin()
            self.data[name] = response
        release = feed.get_release()
        self.assertEqual(self.fetch(release).read_bytes(), self.payload)

    def test_download_rejects_incomplete_and_wrong_files_without_residue(self):
        release = feed.get_release()
        sentry = self.root / 'other'
        sentry.write_bytes(b'keep')
        for name, replacement in [(SETUP + '.sig', b'x'*63), (SETUP + '.sig', self.sign(b'wrong')),
                                  (SETUP, self.payload[:-1]), (SETUP, b'!' + self.payload[1:]),
                                  (SETUP, Response(self.payload+b'x', headers={})),
                                  (SETUP, Response(self.payload[:-1], headers={'Transfer-Encoding': 'chunked'}))]:
            with self.subTest(name=name), patch.dict(self.data, {name: replacement}):
                with self.assertRaises(feed.UpdateError):
                    self.fetch(release)
                self.assertEqual(list(self.root.iterdir()), [sentry])
        self.pe.assert_not_called()
        self.pe.side_effect = feed.UpdateError('不匹配')
        with self.assertRaises(feed.UpdateError):
            self.fetch(release)
        self.assertEqual(list(self.root.iterdir()), [sentry])

    def test_recheck_fails_if_package_or_signature_changed(self):
        release = feed.get_release()
        path = self.fetch(release)
        sidecar = Path(str(path) + '.sig')
        for target in (path, sidecar):
            good = target.read_bytes()
            target.write_bytes(bytes([good[0] ^ 1]) + good[1:])
            with self.assertRaises(feed.UpdateError):
                feed.verify_installer(release, path)
            target.unlink()
            with self.assertRaises(feed.UpdateError):
                feed.verify_installer(release, path)
            target.write_bytes(good)

    def test_cancel_before_request_during_transfer_and_during_verification(self):
        release = feed.get_release()
        for cancel in (lambda: True, lambda: self.calls and self.calls[-1][0] > 0, lambda: self.pe.called):
            self.calls.clear()
            with self.assertRaises(feed.UpdateCancelled):
                self.fetch(release, cancel)
            self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.pe.call_count, 1)

    def test_cancel_while_waiting_for_first_bytes(self):
        release = feed.get_release()
        blocked, unblock = threading.Event(), threading.Event()
        body = Response(self.payload)

        def slow_read(n):
            blocked.set()
            unblock.wait(2)
            return body.read(n)
        body.read1 = slow_read
        self.data[SETUP] = body
        try:
            with self.assertRaises(feed.UpdateCancelled):
                self.fetch(release, blocked.is_set)
        finally:
            unblock.set()
        self.assertEqual(self.calls, [(0, release.size)])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_rename_failure_cleans_both_files(self):
        release = feed.get_release()
        with patch.object(Path, 'rename', side_effect=OSError('private path')), \
                self.assertRaises(feed.UpdateError) as exc:
            self.fetch(release)
        self.assertNotIn('private path', str(exc.exception))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_bounded_wait_includes_blocked_connection(self):
        unblock, finished = threading.Event(), threading.Event()
        conn = Mock()
        conn.connect.side_effect = lambda: unblock.wait(2)
        conn.close.side_effect = finished.set
        self.connect.side_effect = lambda: conn
        try:
            with patch.object(feed, '_CHECK_SECONDS', .03), self.assertRaisesRegex(feed.UpdateError, '超时'):
                feed.get_release()
        finally:
            unblock.set()
        self.assertTrue(finished.wait(1))
        conn.request.assert_not_called()

    def test_errors_are_safe_for_display(self):
        self.connect.side_effect = OSError('untrusted detail')
        with self.assertRaises(feed.UpdateError) as exc:
            feed.get_release()
        self.assertNotIn('untrusted', str(exc.exception))


@unittest.skipUnless(feed, 'Desktop crypto package required')
class PublishedFormat(unittest.TestCase):
    def test_authenticate_fixed_tls_host_without_credentials(self):
        for route, use_proxy in [('http://127.0.0.1:1234', True), ('http://user:secret@127.0.0.1:1234', False),
                                 ('http://example.invalid:1234', False), ('', False)]:
            with patch.object(feed.request, 'getproxies', return_value={'https': route}), \
                    patch.object(feed.http.client, 'HTTPSConnection') as make:
                conn = feed._connection()
                host = ('127.0.0.1', 1234) if use_proxy else (HOST, 443)
                self.assertEqual(make.call_args.args, host)
                context = make.call_args.kwargs['context']
                self.assertTrue(context.check_hostname)
                self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
                if use_proxy:
                    conn.set_tunnel.assert_called_once_with(HOST, 443)
                else:
                    conn.set_tunnel.assert_not_called()

    def test_pinned_real_cng_signature_and_pe(self):
        folder = Path(__file__).resolve().parents[1] / 'download'
        path = folder / SETUP
        self.assertEqual(hashlib.sha256(feed._PUBLIC).hexdigest(), PUBLIC)
        self.assertEqual((folder / (SETUP + '.pub')).read_bytes(), feed._PUBLIC)
        signature = (folder / (SETUP + '.sig')).read_bytes()
        digest = hashlib.sha256(path.read_bytes())
        feed._verify(digest.digest(), signature)
        if (folder / FEED).is_file():
            release = feed._parse((folder / FEED).read_bytes(), (folder / (FEED + '.sig')).read_bytes())
            self.assertEqual(release.sha256, digest.hexdigest())
            self.assertEqual(release.size, path.stat().st_size)
            self.assertEqual(release.version, feed.CURRENT)
        else:
            # During development the repository may still contain the pre-feed release.
            version = ('2.14.1' if digest.hexdigest() == '708a1a847abdf4b3608d5cea7b48ae3d1655f10e1d9d070178691fda82bc04ef'
                       else feed.CURRENT)
            release = feed.Release(version, path.stat().st_size, (), digest.hexdigest(), False)
        if os.name == 'nt':
            with patch.object(feed, 'CURRENT', release.version):
                feed.verify_installer(release, path)
                with self.assertRaisesRegex(feed.UpdateError, '版本'):
                    feed._check_pe(path, '0.0.1')
                with tempfile.TemporaryDirectory() as tmp:
                    partial = Path(tmp) / 'update.part'
                    partial.write_bytes(path.read_bytes())
                    feed._check_pe(partial, release.version)
                    partial.write_bytes(b'Not a Windows app')
                    with self.assertRaises(feed.UpdateError):
                        feed._check_pe(partial, release.version)
