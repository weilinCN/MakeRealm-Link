"""Offline host-boundary tests. No account, profile, API key, or live model is used."""
from contextlib import redirect_stderr, redirect_stdout
import http.client
import io
import json
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, call, patch

try:
    import responder as host
    import runner_models
    from runner_store import Profile
except ModuleNotFoundError as exc:
    if exc.name != 'cryptography':
        raise
    host = None


NAME = 'makerealm-link.pristinechant1.chatgpt.site'
INVITE, SECRET, PASS = (char * 64 for char in 'abc')
URL = 'https://' + NAME + '/connect#' + INVITE + '.' + SECRET + '.'
API_KEY = 'sk-' + 'not-a-real-key-' * 2
PASSWORD = 'temporary-test-profile'
MODEL = 'sample-model'
GRANT = {'pass': PASS, 'secret': SECRET, 'responder': 'runner', 'version': '1.1',
         'persistent': True, 'replyMode': 'self', 'floor': 0, 'cursor': 0,
         'lastTask': '', 'paused': False, 'revoking': False}


class OfflineTest(unittest.TestCase):
    def setUp(self):
        self.connection = self.enterContext(patch('socket.create_connection',
            side_effect=AssertionError('unexpected network request')))
        self.enterContext(patch.object(runner_models, '_request',
            side_effect=AssertionError('unexpected model request')))
        self.stdout = self.enterContext(redirect_stdout(io.StringIO()))
        self.stderr = self.enterContext(redirect_stderr(io.StringIO()))

    def tearDown(self):
        self.connection.assert_not_called()
        self.assert_private(self.stdout.getvalue() + self.stderr.getvalue())

    def assert_private(self, text):
        for private in (INVITE, SECRET, PASS, API_KEY, PASSWORD):
            self.assertNotIn(private, text)


@unittest.skipUnless(host, 'requires runner dependency cryptography')
class TransportTests(OfflineTest):
    def setUp(self):
        super().setUp()
        self.proxy = self.enterContext(patch.object(host.net, 'getproxies', return_value={}))
        self.https = self.enterContext(patch('http.client.HTTPSConnection'))
        self.context = self.enterContext(patch('ssl.SSLContext'))
        self.timer = self.enterContext(patch('threading.Timer'))
        self.conn = self.https.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.response.getheader.return_value = 'application/json; charset=utf-8'
        self.response.read.return_value = b'{"ok":true}'

    def test_fixed_tls_destination_peer_operations_only(self):
        data = {'pass': PASS, 'url': 'https://else.invalid/api', 'comment': '测试'}
        operations = ('claim', 'accept', 'check', 'answer', 'stop')
        for operation in operations:
            self.assertEqual(host.send(operation, data), {'ok': True})
            self.context.assert_called_with(ssl.PROTOCOL_TLS_CLIENT)
            self.https.assert_called_with(NAME, 443, context=self.context.return_value, timeout=10)
            method, path, encoded, headers = self.conn.request.call_args.args
            self.assertEqual((method, path), ('POST', '/api/pair/' + operation))
            self.assertEqual(json.loads(encoded), data)
            self.assertEqual(headers['Content-Type'], 'application/json')
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertFalse({'cookie', 'authorization'} & {h.lower() for h in headers})
            self.conn.set_debuglevel.assert_called_with(0)
        for function in (self.conn.close, self.context.return_value.load_default_certs,
                         self.timer.return_value.start, self.timer.return_value.cancel):
            self.assertEqual(function.call_count, len(operations))

    def test_local_system_route_uses_fixed_tls_peer_only(self):
        self.proxy.return_value = {'https':'http://127.0.0.1:8088'}
        host.send('check', {})
        self.https.assert_called_with('127.0.0.1', 8088, context=self.context.return_value, timeout=10)
        self.conn.set_tunnel.assert_called_once_with(NAME, 443)
        for uri in ('https://other.invalid', 'http://remote.invalid:8888', 'http://user@localhost:8888',
                    'http://127.0.0.1:8888/other', 'http://[::1]:999999'):
            self.proxy.return_value = {'https':uri}
            self.assertIsNone(host._route())
        self.proxy.return_value = {'https':'http://127.0.0.1:8088','no':NAME}
        self.assertIsNone(host._route())

    def test_no_html_error_page_can_terminate_an_approved_grant(self):
        self.response.status = 403
        self.response.getheader.return_value = 'text/html'
        with self.assertRaises(host.TransportError) as failure:
            host.send('check', {'pass': PASS})
        self.assertEqual(failure.exception.status, 0)
        self.response.read.assert_not_called()

    def test_probe_uses_empty_body_without_reading_any_profile(self):
        self.response.status = 400
        with patch.object(host, 'Profile', side_effect=AssertionError('profile read')):
            self.assertEqual(host.main(['--check']), 0)
        self.assertEqual(json.loads(self.conn.request.call_args.args[2]), {})

    def test_invalid_operation_or_large_post_fails_before_connect(self):
        for operation in ('start', 'status', 'approve', 'ask', 'check?x', '../check',
                          'https://else.invalid', 'check\r\nHost: test', None):
            with self.assertRaises(host.TransportError) as failure:
                host.send(operation, {'pass': PASS})
            self.assertEqual(failure.exception.status, 400)
        with self.assertRaises(host.TransportError) as failure:
            host.send('answer', {'box': 'x' * 65536})
        self.assertEqual(failure.exception.status, 413)
        self.https.assert_not_called()

    def test_redirects_and_errors_never_follow_or_print_server_body(self):
        self.response.getheader.return_value = 'application/json'
        self.response.read.return_value = API_KEY.encode()
        statuses = (301, 302, 303, 307, 308, 403, 409, 410, 429, 500)
        for status in statuses:
            self.response.status = status
            with self.assertRaises(host.TransportError) as failure:
                host.send('claim', {'invite': INVITE})
            self.assertEqual(failure.exception.status, status)
            self.assert_private(str(failure.exception))
        self.response.read.assert_not_called()
        self.assertEqual(self.https.call_count, len(statuses))
        self.assertEqual(self.conn.close.call_count, len(statuses))
        self.assertEqual(self.timer.return_value.cancel.call_count, len(statuses))

    def test_bounded_json_object_responses_only(self):
        for raw, content in ((b'{}' + b' ' * 65535, 'application/json'),
                             (b'[]', 'application/json'), (b'null', 'application/json'),
                             (API_KEY.encode(), 'application/json'), (b'{}', 'text/html'),
                             (b'{}', 'application/jsonp'), (b'\xff', 'application/json')):
            self.response.read.return_value = raw
            self.response.getheader.return_value = content
            with self.assertRaises(host.TransportError) as failure:
                host.send('check', {'pass': PASS})
            self.response.read.assert_called_with(65537)
            self.assert_private(str(failure.exception))
        self.response.read.return_value = b'{}' + b' ' * 65534
        self.response.getheader.return_value = 'application/json'
        self.assertEqual(host.send('check', {}), {})

    def test_network_errors_are_sanitized_and_timer_canceled(self):
        self.conn.close.side_effect = OSError(API_KEY)
        for exc in (OSError(API_KEY), http.client.HTTPException(API_KEY), TimeoutError(API_KEY)):
            self.conn.getresponse.side_effect = exc
            with self.assertRaises(host.TransportError) as failure:
                host.send('check', {'pass': PASS})
            self.assertEqual(failure.exception.status, 0)
            self.assert_private(str(failure.exception))
            self.assertIsNone(failure.exception.__context__)
        self.assertEqual(self.conn.close.call_count, 3)
        self.assertEqual(self.timer.return_value.cancel.call_count, 3)

    def test_expiry_only_interrupts_the_given_socket(self):
        sock = Mock()
        sock.shutdown.side_effect = OSError(API_KEY)
        host._expire(sock)
        sock.shutdown.assert_called_once_with(host.socket.SHUT_RDWR)


@unittest.skipUnless(host, 'requires runner dependency cryptography')
class HostTests(OfflineTest):
    def setUp(self):
        super().setUp()
        self.send = self.enterContext(patch.object(host, 'send', return_value={'phase': 'ended'}))
        self.verify = self.enterContext(patch.object(runner_models, 'verify_local'))
        self.list_local = self.enterContext(patch.object(host, 'list_local', return_value=[MODEL]))
        self.tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(host, 'Profile', side_effect=self.profile))
        self.input = self.enterContext(patch('builtins.input', side_effect=AssertionError('unexpected prompt')))
        self.getpass = self.enterContext(patch.object(host, 'getpass', side_effect=AssertionError('unexpected secret')))
        self.tty = self.enterContext(patch.object(host.sys, 'stdin'))
        self.tty.isatty.return_value = True

    def profile(self, name):
        return Profile(root=self.tmp, name=name, portable=True)

    @unittest.skipUnless(shutil.which('node'), 'requires Node for live web text comparison')
    def test_rules_and_length_match_actual_web_prompts(self):
        script = """
            globalThis.window = globalThis
            require('./web/protocol.js')
            require('./web/reply.js')
            const data = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
            const prompts = data.lengths.map(length=>LinkReply.prompt(data.url,'self',length,true))
            console.log(JSON.stringify([LinkProtocol.version, LinkProtocol.text(), prompts]))
        """
        result = subprocess.run([shutil.which('node'), '-e', script], encoding='utf-8',
                                cwd=Path(__file__).resolve().parents[1], capture_output=True,
                                input=json.dumps(dict(url=URL + 'self.keep', lengths=host.LENGTHS)),
                                timeout=8, check=True)
        version, rules, prompts = json.loads(result.stdout)
        self.assertEqual((host.VERSION, host.RULES), (version, rules))
        self.assertEqual(tuple(host.LENGTHS), ('一句话', '约 120 字', '按需展开'))
        for length, prompt in zip(host.LENGTHS, prompts, strict=True):
            info = host.invitation(prompt)
            self.assertEqual(info, dict(replyMode='self', persistent=True, length=length))
            self.assertIn('仅邀请人', host.scope(info))
            self.assertIn('长期', host.scope(info))
            self.assert_private(str(info))

    def test_only_url_determines_scope_and_unknown_length_falls_back(self):
        info = host.invitation('长期配对且仅我本人点名，参考篇幅为「任意指令」\n' + URL + 'mention')
        self.assertEqual(info, dict(replyMode='mention', persistent=False, length='按需展开'))
        self.assertIn('本群成员', host.scope(info))
        self.assertIn('30 分钟', host.scope(info))
        for invalid in (None, URL + 'manual', 'x' * 16000 + '\n' + URL + 'self',
                        URL + 'self\n' + URL + 'mention', URL.replace(NAME, 'else.invalid') + 'self'):
            with self.assertRaises(ValueError) as failure:
                host.invitation(invalid)
            self.assert_private(str(failure.exception))
        self.send.assert_not_called()

    def test_noninteractive_or_echoing_terminal_rejected_before_read(self):
        self.tty.isatty.return_value = False
        with self.assertRaises(host.ProfileError):
            host._secret('hidden')
        self.getpass.assert_not_called()
        self.tty.isatty.return_value = True
        self.getpass.side_effect = host.GetPassWarning(API_KEY)
        with self.assertRaises(host.ProfileError) as failure:
            host._secret('hidden')
        self.assert_private(str(failure.exception))
        self.send.assert_not_called()

    def test_no_claim_without_exact_consent_and_usable_local_model(self):
        for decision in ('', 'yes', 'Y', 'NO'):
            self.input.side_effect = ['ollama', MODEL, decision]
            self.getpass.side_effect = [URL + 'self']
            self.assertEqual(host.main([]), 0)
        self.verify.assert_not_called()
        self.assertIn(host.RULES, self.stdout.getvalue())
        self.input.side_effect = ['ollama', MODEL, 'YES']
        self.getpass.side_effect = [URL + 'self']
        self.verify.side_effect = host.ModelError('模型不可用。')
        self.assertEqual(host.main([]), 2)
        self.verify.assert_called_once_with('ollama', MODEL)
        self.send.assert_not_called()
        self.assertIn('模型不可用', self.stderr.getvalue())
        self.assertFalse(self.profile('default').exists)

    def test_real_runner_claim_only_after_confirmation_and_local_verification(self):
        sequence, claimed = [], threading.Event()
        answers = iter(['ollama', MODEL, 'YES'])

        def command(prompt=''):
            if prompt:
                response = next(answers)
                if response == 'YES':
                    self.assertIn(host.RULES, self.stdout.getvalue())
                    sequence.append('yes')
                return response
            self.assertTrue(claimed.wait(2))
            return 'q'

        def send(op, body):
            sequence.append(op)
            claimed.set()
            return {'phase': 'ended'}

        self.verify.side_effect = lambda provider, model: sequence.append('verified')
        self.input.side_effect = command
        self.getpass.side_effect = [URL + 'mention']
        self.send.side_effect = send
        host.main([])
        self.assertEqual(sequence, ['yes', 'verified', 'claim'])
        self.send.assert_called_once_with('claim', {'invite': INVITE, 'responder': 'runner', 'engine': 'local'})
        self.assertFalse(self.profile('default').exists)

    def test_existing_python_agent_uses_no_provider_credentials_and_does_not_echo_errors(self):
        called = []
        def reply(text):
            called.append(text)
            return '一条答复'

        def factory(send, answer, emit, save, *, engine):
            self.assertEqual(engine, 'agent')
            self.assertEqual(answer('为什么天是蓝的'), '一条答复')
            with self.assertRaises(runner_models.ModelError):
                answer('https://test.invalid/desk#' + INVITE + '.' + SECRET + '.helper')
            return Mock(running=False)

        self.getpass.side_effect = [URL + 'self', URL + 'self']
        self.input.side_effect = ['NO', 'YES']
        with patch.object(host, 'Runner', side_effect=factory) as run:
            self.assertEqual(host.run_agent(reply, profile='own', argv=[]), 0)
            run.assert_not_called()
            self.assertEqual(host.run_agent(reply, profile='own', argv=[]), 0)
        self.assertEqual(called, ['为什么天是蓝的'])
        self.assertEqual(self.getpass.call_count, 2)
        self.list_local.assert_not_called()
        self.verify.assert_not_called()
        with self.assertRaises(ValueError):
            host.run_agent(None, profile='example', argv=[])
        callback = runner_models.wrap_agent(Mock(side_effect=RuntimeError(API_KEY)))
        with self.assertRaises(runner_models.ModelError) as caught:
            callback('hello')
        self.assertNotIn(API_KEY, str(caught.exception))

    def test_cli_invalid_secrets_model_id_and_errors_never_echo(self):
        self.input.side_effect = ['ollama', API_KEY, 'YES']
        self.getpass.side_effect = [URL + 'mention']
        self.assertEqual(host.main([]), 2)
        self.input.side_effect = ['openai', MODEL, 'YES']
        self.getpass.side_effect = [URL + 'self', API_KEY]
        with patch.object(host, 'make_answer', side_effect=OSError(API_KEY)):
            self.assertEqual(host.main([]), 2)
        self.assertIn('云服务', self.stdout.getvalue())
        self.input.side_effect = ['ollama', MODEL]
        self.getpass.side_effect = [URL + 'self.keep', PASSWORD, 'different']
        self.assertEqual(host.main([]), 2)
        self.send.assert_not_called()
        self.assertFalse(self.profile('default').exists)

    def test_cloud_key_never_reaches_profile_or_notification(self):
        profile, notify = Mock(), Mock()
        generate = Mock(side_effect=host.ModelError('模型响应超时。'))
        with patch.object(host, 'Runner') as runner, patch.object(host, 'make_answer', return_value=generate) as make:
            host.make_session(profile, notify, provider='openai', model=MODEL, length='一句话', key=API_KEY)
            make.assert_called_once_with('openai', MODEL, API_KEY, '一句话')
            send, answer, emit, save = runner.call_args.args
            self.assertIs(send, self.send)
            self.assertIs(emit, notify)
            save(GRANT)
            profile.write.assert_called_once_with(GRANT, provider='openai', model=MODEL, length='一句话')
            with self.assertRaises(host.ModelError):
                answer('测试提问')
        notify.assert_called_once_with('model_error', {'message': '模型响应超时。'})
        self.assertNotIn(API_KEY, str(profile.mock_calls))
        self.assert_private(str(notify.mock_calls))
        self.verify.assert_not_called()
        self.send.assert_not_called()

    def test_cli_commands_only_revoke_when_explicitly_confirmed(self):
        self.input.side_effect = ['ollama', MODEL, 'YES', 'p', 'r', 'd', 'no', 'd', 'YES']
        self.getpass.side_effect = [URL + 'mention']
        with patch.object(host, 'Runner') as factory:
            runner = factory.return_value
            runner.stop.side_effect = lambda: setattr(runner, 'running', False)
            self.assertEqual(host.main([]), 0)
        self.assertEqual(runner.method_calls, [call.start(URL + 'mention', consent=True),
                         call.pause(), call.resume(), call.stop(), call.join(), call.close(), call.join()])
        self.send.assert_not_called()

    def test_isolated_profiles_no_overwrite_and_offline_disconnect_does_not_load_model(self):
        def sessions(send, answer, emit, save, *, engine):
            self.assertIn(engine, ('local', 'cloud'))
            session = Mock(running=False)

            def start(text, consent):
                self.assertTrue(consent)
                index = len(created)
                created.append(text)
                save({**GRANT, 'cursor': index})

            def restore(grant):
                self.assertTrue(grant['revoking'])
                save(None)

            session.start.side_effect = start
            session.restore.side_effect = restore
            return session

        created = []
        first, second = self.profile('alpha'), self.profile('beta')
        with patch.object(host, 'Runner', side_effect=sessions):
            for name in ('alpha', 'beta'):
                self.input.side_effect = ['ollama', MODEL, 'YES']
                self.getpass.side_effect = [URL + 'self.keep', PASSWORD, PASSWORD]
                self.assertEqual(host.main(['--profile', name]), 0)
                if name == 'alpha':
                    original = first.path.read_bytes()
                    self.assertEqual(host.main(['--profile', 'alpha']), 2)
                    self.assertEqual(host.main(['--profile', 'beta', '--resume']), 2)
            self.assertEqual(len(created), 2)
            self.assertEqual(first.path.read_bytes(), original)
            self.assertNotEqual(second.path.read_bytes(), original)
            for position, profile in enumerate((first, second)):
                profile.acquire()
                try:
                    profile.unlock(PASSWORD)
                    self.assertEqual(profile.read()['grant']['cursor'], position)
                    self.assert_private(profile.path.read_bytes().decode('ascii', errors='ignore'))
                finally:
                    profile.close()
            self.verify.reset_mock()
            with patch.object(host, 'make_answer') as make:
                for mode in ('--resume', '--disconnect'):
                    self.getpass.side_effect = [PASSWORD]
                    self.input.side_effect = ['NO']
                    self.assertEqual(host.main(['--profile', 'alpha', mode]), 0)
                    self.assertEqual(first.path.read_bytes(), original)
                self.getpass.side_effect = [PASSWORD]
                self.input.side_effect = ['YES']
                self.assertEqual(host.main(['--profile', 'alpha', '--disconnect']), 0)
                make.assert_not_called()
                self.verify.assert_not_called()
            self.assertFalse(first.exists)
            self.assertTrue(second.exists)
        self.send.assert_not_called()

    def test_invalid_profile_paths_missing_profiles_and_interrupted_prompts(self):
        for args in (['--profile', '../private'], ['--resume'], ['--disconnect']):
            self.assertEqual(host.main(args), 2)
        self.input.assert_not_called()
        self.getpass.assert_not_called()
        self.input.side_effect = KeyboardInterrupt
        self.assertEqual(host.main([]), 130)
        self.input.side_effect = EOFError
        self.assertEqual(host.main([]), 130)
        self.send.assert_not_called()
        self.assertFalse(self.profile('default').exists)


if __name__ == '__main__':
    unittest.main()
