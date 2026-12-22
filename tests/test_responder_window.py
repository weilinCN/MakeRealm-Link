"""Isolated responder bridge and desktop entry points. No real model, relay or GUI."""
from functools import partial
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import inspect
import json
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

try:
    import runner_core as core
    import runner_models
    import responder as host
    import responder_ui as ui
except ModuleNotFoundError as exc:
    if exc.name != 'cryptography':
        raise
    ui = None

if __package__:
    from .test_runner_core import Relay, SECRET, INVITE, PASS, TASK, CODE, QUESTION, ANSWER, URL
else:
    from test_runner_core import Relay, SECRET, INVITE, PASS, TASK, CODE, QUESTION, ANSWER, URL


PASSWORD = 'temporary-window-password'
KEY = 'synthetic-window-credential'
MODEL = 'fixture:small'
HINT = '参考篇幅为「一句话」\n'
CLOUD = 'https://makerealm-link.pristinechant1.chatgpt.site'


@unittest.skipUnless(ui, 'requires runner dependencies')
class WindowBridge(unittest.TestCase):
    def setUp(self):
        self.root = self.enterContext(tempfile.TemporaryDirectory())
        self.connection = self.enterContext(patch('socket.create_connection',
            side_effect=AssertionError('unexpected network')))
        self.request = self.enterContext(patch.object(runner_models, '_request',
            side_effect=AssertionError('unexpected model request')))
        self.verify = self.enterContext(patch.object(runner_models, 'verify_local'))
        self.models = self.enterContext(patch.object(ui, 'list_local', return_value=[MODEL]))
        self.relay = Relay(keep=True, mode='self')
        self.send = self.enterContext(patch.object(host, 'send', side_effect=self.relay))
        self.generate = Mock(return_value=ANSWER)

        def fake_answer(*args, **kwargs):
            # Exercise the real offline configuration validation, return a fake generator.
            runner_models.make_answer(*args, **kwargs)
            return self.generate

        self.make = self.enterContext(patch.object(host, 'make_answer', side_effect=fake_answer))
        self.enterContext(patch.object(host, 'Runner', partial(core.Runner, interval=.015)))
        self.addCleanup(self.offline)
        self.open_window()

    def open_window(self):
        self.profile = host.Profile(self.root, 'window', portable=True).acquire()
        self.addCleanup(self.profile.close)
        self.profile.unlock(PASSWORD)
        self.controls = ui.Controls(self.profile)
        self.addCleanup(self.controls._shutdown)

    def offline(self):
        self.connection.assert_not_called()
        self.request.assert_not_called()
        for _, body in self.relay.calls:
            raw = json.dumps(body, ensure_ascii=False)
            for item in (SECRET, QUESTION, ANSWER, KEY, PASSWORD):
                self.assertNotIn(item, raw)

    def public(self, data):
        raw = json.dumps(data, ensure_ascii=False)
        for item in (SECRET, INVITE, PASS, TASK, QUESTION, ANSWER, KEY, PASSWORD, '/connect#'):
            self.assertNotIn(item, raw)
        return data

    def rejected(self, result):
        self.assertIs(self.public(result)['ok'], False)
        self.assertTrue(result['error'])

    def start(self, **overrides):
        config = dict(action='start', text=HINT + self.relay.url, consent=True,
                      provider='ollama', model=MODEL, replyMode=self.relay.mode, persistent=self.relay.keep)
        result = self.controls.begin({**config, **overrides})
        return self.public(result)

    def wait(self, **expected):
        deadline = time.monotonic() + 3
        while True:
            state = self.public(self.controls.status())
            if all(state.get(k) == v for k, v in expected.items()):
                return state
            if time.monotonic() >= deadline:
                self.fail('Unexpected responder phase ' + state['phase'])
            time.sleep(.005)

    def test_optional_probe_never_consumes_invitation_or_submits_a_group_reply(self):
        request = {'provider': 'ollama', 'model': MODEL, 'text': self.relay.url}
        self.rejected(self.controls.trial(request))
        self.generate.assert_not_called()
        result = self.public(self.controls.trial({**request, 'consent': True}))
        self.assertTrue(result['ok'])
        self.assertGreater(result['seconds'], 0)
        self.generate.assert_called_once_with('请用一句简短的中文向新来的群成员问好。')
        self.send.assert_not_called()
        self.assertFalse(self.profile.exists)
        self.start()
        self.rejected(self.controls.trial({**request, 'consent': True}))

    def test_bridge_has_exactly_seven_public_methods_and_starts_idle(self):
        public = {name for name in dir(self.controls) if not name.startswith('_')}
        self.assertEqual(public, {'initial', 'models', 'inspect_invite', 'begin', 'control', 'status', 'trial'})
        self.assertTrue(all(inspect.ismethod(getattr(self.controls, k)) for k in public))
        initial = self.public(self.controls.initial())
        self.assertEqual(initial['version'], core.VERSION)
        self.assertEqual(initial['rules'], host.RULES)
        self.assertEqual(initial['providers'], host.PROVIDERS)
        self.assertEqual(initial['lengths'], list(host.LENGTHS))
        self.assertEqual(initial['local'], list(host.LOCAL))
        self.assertNotIn('saved', initial)
        self.wait(phase='idle', count=0, active=False)
        for name in ('pause', 'resume', 'stop', 'open'):
            self.rejected(self.controls.control(name))
        self.assertFalse(self.profile.exists)
        self.send.assert_not_called()
        self.make.assert_not_called()

    def test_discovery_is_explicit_local_only_and_bounded(self):
        for provider in ('openai', 'gemini', 'https://example.invalid', None):
            self.rejected(self.controls.models(provider))
        self.models.assert_not_called()
        self.assertEqual(self.controls.models('ollama'), {'ok': True, 'models': [MODEL]})
        items = ['m' + str(i) for i in range(225)]
        self.models.return_value = items
        self.assertEqual(self.controls.models('lmstudio')['models'], items[:200])
        self.models.side_effect = OSError(KEY)
        self.rejected(self.controls.models('ollama'))
        self.send.assert_not_called()

    def test_invitation_scope_comes_only_from_link_and_cannot_be_swapped(self):
        for mode, phrase in [('self', '仅邀请人'), ('mention', '本群成员')]:
            for keep in (True, False):
                prompt = HINT + URL + mode + ('.keep' if keep else '')
                info = self.public(self.controls.inspect_invite(prompt))
                self.assertTrue(info['ok'])
                self.assertEqual(info['replyMode'], mode)
                self.assertIs(info['persistent'], keep)
                self.assertEqual(info['length'], '一句话')
                self.assertIn(phrase, info['scope'])
                self.assertIn('长期' if keep else '临时', info['scope'])
                other = 'self' if mode == 'mention' else 'mention'
                self.rejected(self.start(text=prompt, replyMode=other, persistent=keep))
                self.rejected(self.start(text=prompt, replyMode=mode, persistent=not keep))
        for bad in [None, KEY, URL + 'manual.keep', URL + 'self\n' + URL + 'mention',
                    self.relay.url.replace(CLOUD, CLOUD + '.invalid')]:
            self.rejected(self.controls.inspect_invite(bad))
            self.rejected(self.start(text=bad))
        self.assertFalse(self.profile.exists)
        self.make.assert_not_called()
        self.send.assert_not_called()

    def test_explicit_consent_required_for_every_action_and_no_request_on_setup_failure(self):
        self.rejected(self.controls.begin(None))
        for action in ('start', 'restore', 'revoke'):
            for consent in (False, None, 'yes', 1):
                self.rejected(self.start(action=action, consent=consent))
        self.rejected(self.start(action='unknown'))
        self.rejected(self.start(persistent=1))
        self.make.assert_not_called()
        self.rejected(self.start(provider='openai', key=''))
        self.verify.side_effect = OSError(KEY)
        self.rejected(self.start())
        self.verify.assert_called_once_with('ollama', MODEL)
        self.send.assert_not_called()
        self.assertFalse(self.profile.exists)

    def test_concurrent_begin_and_cancel_before_approval_never_create_two_claims(self):
        entered, release = threading.Event(), threading.Event()

        def held_verification(*args):
            entered.set()
            release.wait(3)

        self.verify.side_effect = held_verification
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.start)
            try:
                self.assertTrue(entered.wait(2))
                self.rejected(self.start())
                self.send.assert_not_called()
            finally:
                release.set()
            self.assertTrue(first.result(timeout=3)['ok'])
        self.wait(phase='code')
        self.assertTrue(self.controls.control('stop')['ok'])
        ended = self.wait(phase='ended', active=False)
        self.assertNotIn('code', ended)
        self.assertEqual([op for op, _ in self.relay.calls if op != 'check'], ['claim', 'stop'])
        self.assertFalse(self.profile.exists)
        self.generate.assert_not_called()

    def test_claim_accept_pause_resume_answer_and_revoke(self):
        self.assertTrue(self.start(length='按需展开')['ok'])
        waiting = self.wait(phase='code', active=True, paired=False)
        self.assertEqual(waiting['code'], CODE)
        self.assertFalse(self.profile.exists)
        self.make.assert_called_once_with('ollama', MODEL, '', '一句话')
        self.verify.assert_called_once_with('ollama', MODEL)
        self.rejected(self.start())
        self.rejected(self.controls.models('ollama'))
        self.rejected(self.controls.control('pause'))
        self.models.assert_not_called()
        self.relay.phase = 'protocol'
        ready = self.wait(phase='ready', paired=True, paused=False)
        self.assertNotIn('code', ready)
        self.assertEqual(ready['model'], MODEL)
        self.assertTrue(self.profile.exists)
        self.assertEqual([op for op, _ in self.relay.calls if op in ('claim', 'accept')], ['claim', 'accept'])
        self.assertTrue(self.public(self.controls.control('pause'))['paused'])
        self.wait(phase='paused')
        self.assertTrue(self.profile.read()['grant']['paused'])
        self.relay.ask()
        self.assertFalse(self.public(self.controls.control('resume'))['paused'])
        state = self.wait(count=1)
        self.assertGreater(state['submitted'], 0)
        self.generate.assert_called_once_with(QUESTION)
        self.assertEqual(len(self.relay.answers), 1)
        self.assertEqual(core._decrypt(SECRET, self.relay.answers[0]['box']), ANSWER)
        self.assertTrue(self.public(self.controls.control('stop'))['revoking'])
        self.rejected(self.controls.control('resume'))
        self.wait(phase='ended', active=False)
        self.assertFalse(self.profile.exists)
        self.assertEqual(sum(op == 'stop' for op, _ in self.relay.calls), 1)

    def test_shutdown_preserves_only_approved_config_and_restore_uses_locked_model(self):
        self.relay.phase = 'protocol'
        self.assertTrue(self.start(provider='openai', model='original-model', key=KEY)['ok'])
        self.wait(phase='ready')
        self.controls.control('pause')
        self.wait(phase='paused')
        self.controls._shutdown()
        self.assertNotIn(KEY.encode(), self.profile.path.read_bytes())
        self.assertFalse(any(op == 'stop' for op, _ in self.relay.calls))
        self.open_window()
        initial = self.public(self.controls.initial())
        self.assertEqual(initial['saved'], dict(provider='openai', model='original-model',
            length='一句话', replyMode='self', persistent=True, paused=True, revoking=False,
            scope=host.scope(dict(replyMode='self', persistent=True))))
        self.assertNotIn('code', initial['saved'])
        self.wait(phase='idle', active=False)
        self.make.reset_mock()
        self.send.reset_mock()
        self.rejected(self.start())
        self.rejected(self.start(action='restore', replyMode='mention'))
        self.rejected(self.start(action='restore', persistent=False))
        self.rejected(self.start(action='restore', consent=False))
        self.make.assert_not_called()
        self.rejected(self.start(action='restore', key=''))
        self.send.assert_not_called()
        self.make.reset_mock()
        result = self.start(action='restore', provider='gemini', model='different', key=KEY,
                            text=URL + 'mention', length='按需展开')
        self.assertTrue(result['ok'])
        self.make.assert_called_once_with('openai', 'original-model', KEY, '一句话')
        state = self.wait(phase='paused', active=True, paired=True)
        self.assertEqual((state['provider'], state['model']), ('openai', 'original-model'))
        self.assertNotIn('code', state)
        self.controls.control('resume')
        self.wait(phase='ready')
        self.assertEqual(sum(op == 'claim' for op, _ in self.relay.calls), 1)
        self.assertEqual(sum(op == 'accept' for op, _ in self.relay.calls), 1)

    def test_pending_revoke_cannot_restore_and_needs_no_model_or_key(self):
        self.relay.phase = 'protocol'
        self.assertTrue(self.start(provider='openai', model='fixture', key=KEY)['ok'])
        self.wait(phase='ready')
        self.controls._shutdown()
        self.open_window()
        self.make.reset_mock()
        self.send.reset_mock()
        self.rejected(self.start(action='revoke', consent=False))
        self.assertFalse(self.profile.read()['grant']['revoking'])
        self.relay.offline = True
        self.assertTrue(self.start(action='revoke', key='')['ok'])
        self.wait(phase='retry', revoking=True)
        self.controls._shutdown()
        self.open_window()
        self.assertTrue(self.public(self.controls.initial())['saved']['revoking'])
        self.rejected(self.start(action='restore', key=KEY))
        self.relay.offline = False
        self.assertTrue(self.start(action='revoke', key='')['ok'])
        self.wait(phase='ended', active=False)
        self.assertFalse(self.profile.exists)
        self.make.assert_not_called()
        self.generate.assert_not_called()
        self.assertEqual({c.args[0] for c in self.send.call_args_list}, {'stop'})

    def test_temporary_pair_closes_without_writing_and_model_exception_stays_private(self):
        self.relay = Relay(keep=False, mode='mention')
        self.send.side_effect = self.relay
        self.relay.phase = 'protocol'
        self.generate.side_effect = RuntimeError(KEY)
        self.assertTrue(self.start()['ok'])
        self.wait(phase='ready')
        self.relay.ask()
        self.wait(phase='error', count=0)
        self.assertEqual(self.relay.answers, [])
        self.controls._shutdown()
        self.assertFalse(self.profile.exists)
        self.assertEqual(self.relay.calls[-1][0], 'stop')
        self.rejected(self.start())
        self.rejected(self.controls.models('ollama'))

    def test_unreadable_profile_blocks_new_invite_and_reports_no_credentials(self):
        self.profile.path.write_bytes(KEY.encode() * 3)
        response = self.public(self.controls.initial())
        self.assertTrue(response['unreadable'])
        self.assertNotIn('saved', response)
        self.rejected(self.start())
        self.rejected(self.start(action='restore'))
        self.send.assert_not_called()


@unittest.skipUnless(ui and sys.platform == 'win32' and importlib.util.find_spec('webview')
                     and importlib.util.find_spec('aiohttp'),
                     'requires Windows desktop dependencies')
class DesktopEntry(unittest.TestCase):
    def setUp(self):
        import app
        self.app = app
        self.window = self.enterContext(patch.object(app, 'window', create=True))
        self.spawn = self.enterContext(patch.object(app.subprocess, 'Popen'))
        self.home = self.enterContext(patch.object(app, 'HOME'))
        self.serve = self.enterContext(patch.object(app, 'serve'))
        self.create = self.enterContext(patch.object(app.webview, 'create_window'))
        self.launch = self.enterContext(patch.object(ui, 'launch', return_value=0))
        self.alert = self.enterContext(patch.object(app, 'alert'))
        self.enterContext(patch.object(app.os, 'environ', {'LOCALAPPDATA': 'synthetic-home'}))
        self.bridge = app.Desktop(CLOUD)

    def tearDown(self):
        self.assertEqual(self.home.mock_calls, [])
        self.serve.assert_not_called()
        self.create.assert_not_called()
        self.window.evaluate_js.assert_not_called()

    def test_only_official_chat_may_launch_and_never_pass_invite_or_arguments(self):
        self.assertEqual(self.app.CLOUD, CLOUD)
        for frozen in (False, True):
            with patch.object(sys, 'frozen', frozen, create=True):
                for suffix in ('/', '/index.html', '/?identity=' + KEY, '/#join=' + INVITE):
                    self.window.get_current_url.return_value = CLOUD + suffix
                    self.assertTrue(self.bridge.open_responder())
                    self.spawn.assert_called_once()
                    args, kwargs = self.spawn.call_args
                    prefix = [sys.executable] if frozen else [sys.executable, str(self.app.BASE / 'app.py')]
                    self.assertEqual(args, (prefix + ['--responder'],))
                    self.assertEqual(kwargs['cwd'], self.app.BASE)
                    self.assertIs(kwargs['close_fds'], True)
                    self.assertFalse(kwargs.get('shell'))
                    self.assertNotIn(KEY, str(kwargs))
                    self.assertNotIn(INVITE, str(kwargs))
                    if frozen:
                        self.assertEqual(kwargs['env']['PYINSTALLER_RESET_ENVIRONMENT'], '1')
                    self.spawn.reset_mock()
        with self.assertRaises(TypeError):
            self.bridge.open_responder(URL)
        self.spawn.assert_not_called()
        self.spawn.side_effect = OSError('synthetic')
        self.assertFalse(self.bridge.open_responder())

    def test_untrusted_pages_and_self_hosted_chats_have_no_entry(self):
        for address in (None, '', CLOUD + '/desk', CLOUD + '/api/me', URL + 'self.keep',
                        CLOUD + '.invalid/', CLOUD + '/other', CLOUD.replace('https:', 'http:'),
                        'https://account@' + host.HOST + '/', self.app.LOCAL + '/'):
            self.window.get_current_url.return_value = address
            self.assertFalse(self.bridge.open_responder())
        for origin in (self.app.LOCAL, 'https://team.invalid'):
            self.window.get_current_url.return_value = origin + '/'
            self.assertFalse(self.app.Desktop(origin).open_responder())
        self.window.get_current_url.side_effect = RuntimeError('unavailable')
        self.assertFalse(self.bridge.open_responder())
        self.spawn.assert_not_called()

    def test_responder_flags_are_exclusive_and_skip_chat_startup(self):
        for flag in ('--responder', '--responder-test'):
            for args in ([flag, KEY], ['--desk', flag], [flag, '--cloud-test'], [flag, flag]):
                with patch.object(sys, 'argv', ['fixture'] + args):
                    self.assertEqual(self.app.main(), 2)
                self.launch.assert_not_called()
            with patch.object(sys, 'argv', ['fixture', flag]):
                self.assertEqual(self.app.main(), 0)
            self.launch.assert_called_once_with(test=flag == '--responder-test')
            self.launch.reset_mock()
        self.spawn.assert_not_called()
        self.alert.assert_not_called()

    def test_window_start_failure_never_forwards_os_error_or_starts_main_window(self):
        self.launch.side_effect = OSError(KEY)
        with patch.object(sys, 'argv', ['fixture', '--responder']):
            self.assertEqual(self.app.main(), 5)
        self.alert.assert_called_once()
        self.assertNotIn(KEY, str(self.alert.call_args))
        self.spawn.assert_not_called()


if __name__ == '__main__':
    unittest.main()
