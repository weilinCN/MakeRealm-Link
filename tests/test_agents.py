"""Synthetic identity, user input, Codex process and network. No real sign-in or service calls."""
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

import agent_bridge as bridge
import engine


ORIGIN = 'https://chat.example.test'
FIXTURE = 'synthetic-fixture-only-000000'
MODEL = 'test-model'


class Models(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.lock, self.stop = threading.Lock(), threading.Event()
        self.page = Mock()
        self.page.get_current_url.return_value = ORIGIN + '/?v=2.9#join=private'
        self.identity = [ORIGIN, 27, '本机测试', 5000.1, 3]
        self.page.evaluate_js.return_value = self.identity
        self.dialog = self.mock('agent_bridge._dialog', return_value=('approve',))
        self.codex = self.mock('engine.generate', return_value='本次草稿')
        self.mock('engine.resolve_codex', return_value='fixture.exe')
        self.https = self.mock('agent_bridge.http.client.HTTPSConnection')
        self.mock('agent_bridge.ssl.create_default_context', return_value=object())
        self.conn = self.https.return_value
        self.reply = self.conn.getresponse.return_value
        self.reply.status = 200
        self.set_reply('草稿文本')
        if os.name != 'nt':
            # Stub the OS store for flow tests. Production has no such fallback.
            self.mock('agent_bridge._dpapi', side_effect=lambda raw, scope, protect: raw)

    def mock(self, name, **options):
        value = patch(name, **options)
        self.addCleanup(value.stop)
        return value.start()

    def set_reply(self, text, **extra):
        message = dict(role='assistant', content=text, **extra)
        self.reply.read.return_value = json.dumps(
            {'choices': [dict(message=message, finish_reason='stop')]}).encode()

    def ask(self, provider='codex', prompt='文字', uid=27):
        return bridge.ask(self.page, ORIGIN, self.root, uid, provider, prompt, self.lock, self.stop)

    def configure(self, provider='openai', action=('save', MODEL, FIXTURE)):
        self.dialog.return_value = action
        result = bridge.configure(self.page, ORIGIN, self.root, 27, provider, self.lock, self.stop)
        self.dialog.return_value = ('approve',)
        self.assertNotIn(FIXTURE, repr(result))
        return result

    def status(self, uid=27):
        return bridge.status(self.page, ORIGIN, self.root, uid)

    def test_wrong_origin_user_or_invalid_input_never_reaches_dialog(self):
        for bad in [ORIGIN + '.other.test/', ORIGIN + '/upload/file', 'about:blank']:
            self.page.get_current_url.return_value = bad
            self.assertFalse(any(self.status().values()))
            with self.assertRaises(bridge.AgentError):
                self.ask()
        self.page.get_current_url.return_value = ORIGIN + '/'
        for bad in [None, 0, 28, True, '27', 27.0]:
            with self.assertRaises(bridge.AgentError):
                self.ask(uid=bad)
        for bad in ['', '   ', 'x' * 8001, None, {}]:
            with self.assertRaises(bridge.AgentError):
                self.ask(prompt=bad)
        self.assertFalse(self.configure('https://other.test/')['ok'])
        self.dialog.assert_not_called()
        self.codex.assert_not_called()
        self.https.assert_not_called()

    def test_confirm_every_time_cancel_busy_and_shutdown(self):
        self.assertEqual(self.ask(), '本次草稿')
        self.dialog.return_value = ('cancel',)
        self.assertEqual(self.ask(), '')
        self.assertEqual(self.dialog.call_count, 2)
        self.assertEqual(self.codex.call_count, 1)
        with self.lock, self.assertRaises(bridge.AgentError):
            self.ask()
        self.stop.set()
        with self.assertRaises(bridge.AgentError):
            self.ask()
        self.assertEqual(self.codex.call_count, 1)

    def test_no_codex_installed_api_is_independent(self):
        self.assertTrue(self.configure()['ok'])
        with patch('engine.resolve_codex', return_value=None):
            self.assertEqual(self.status(), dict(codex=False, openai=True, deepseek=False))
            self.assertEqual(self.ask('openai'), '草稿文本')
        self.codex.assert_not_called()

    def test_account_changed_during_dialog(self):
        def logout(*args, **kwargs):
            self.identity[4] += 1
            return ('approve',)
        self.dialog.side_effect = logout
        with self.assertRaises(bridge.AgentError):
            self.ask()
        self.codex.assert_not_called()
        self.assertFalse(self.configure()['ok'])
        self.assertFalse(self.status()['openai'])

    def test_same_user_relogin_or_navigation_discards_answer(self):
        for index in [3, 4]:
            def switch(*args):
                self.identity[index] += 1
                return 'previous session'
            self.codex.side_effect = switch
            with self.assertRaises(bridge.AgentError):
                self.ask()

    def test_configure_remove_account_and_origin_scoping(self):
        self.assertEqual(self.status(), dict(codex=True, openai=False, deepseek=False))
        self.assertTrue(self.configure()['ok'])
        self.assertEqual(self.status(), dict(codex=True, openai=True, deepseek=False))
        self.identity[1] = 28
        self.assertFalse(self.status(28)['openai'])
        self.identity[1] = 27
        self.identity[2] = '另一个账号'
        self.assertFalse(self.status()['openai'])
        self.identity[2] = '本机测试'
        local = 'http://127.0.0.1:8765'
        self.page.get_current_url.return_value = local + '/'
        self.identity[0] = local
        self.assertFalse(bridge.status(self.page, local, self.root, 27)['openai'])
        self.identity[0] = ORIGIN
        self.page.get_current_url.return_value = ORIGIN + '/'
        self.assertFalse(self.configure(action=('cancel',))['ok'])
        self.assertTrue(self.status()['openai'])
        self.assertTrue(self.configure(action=('remove',))['ok'])
        self.assertFalse(self.status()['openai'])
        self.https.assert_not_called()

    @unittest.skipUnless(os.name == 'nt', 'Windows DPAPI')
    def test_windows_protection_uses_account_and_provider_scope(self):
        self.assertTrue(self.configure()['ok'])
        account = bridge._account(self.page, ORIGIN, 27)
        a = bridge.Profile(self.root, account, 'openai')
        b = bridge.Profile(self.root, account, 'deepseek')
        self.assertNotIn(FIXTURE.encode(), a.file.read_bytes())
        self.assertEqual(a.read(), (MODEL, FIXTURE))
        b.file.write_bytes(a.file.read_bytes())
        with self.assertRaises(bridge.AgentError):
            b.read()

    def test_only_fixed_https_and_selected_prompt_reach_transport(self):
        for provider, expected in [('openai', 'api.openai.com'), ('deepseek', 'api.deepseek.com')]:
            self.assertTrue(self.configure(provider)['ok'])
            self.assertEqual(self.ask(provider), '草稿文本')
            self.assertEqual(self.https.call_args.args, (expected,))
            method, path, body, headers = self.conn.request.call_args.args
            self.assertEqual(method, 'POST')
            self.assertEqual(path, bridge.PROVIDERS[provider][2])
            self.assertNotIn(FIXTURE.encode(), body)
            self.assertEqual(headers['Authorization'], 'Bearer ' + FIXTURE)
            payload = json.loads(body)
            self.assertEqual(payload['model'], MODEL)
            self.assertEqual(payload['messages'][1], {'role': 'user', 'content': '文字'})
            self.assertEqual(len(payload['messages']), 2)
            self.assertNotIn('tools', payload)
            self.assertNotIn(FIXTURE, repr(self.dialog.call_args))
        self.codex.assert_not_called()

    def test_invalid_model_or_key_and_redirects(self):
        self.assertFalse(self.configure(action=('save', 'https://other.test', FIXTURE))['ok'])
        self.assertFalse(self.configure(action=('save', MODEL, 'bad\nkey'))['ok'])
        self.assertTrue(self.configure()['ok'])
        self.reply.status = 307
        with self.assertRaises(bridge.AgentError):
            self.ask('openai')
        self.https.assert_called_once()
        self.conn.request.assert_called_once()
        self.conn.close.assert_called_once()
        self.reply.read.assert_not_called()

    def test_never_return_provider_errors_secret_or_tool_output(self):
        self.assertTrue(self.configure()['ok'])
        for text, extra in [('x', {'tool_calls': [{}]}), (FIXTURE, {}), ('', {}), ('a'*8001, {})]:
            self.set_reply(text, **extra)
            with self.assertRaises(bridge.AgentError) as raised:
                self.ask('openai')
            self.assertNotIn(FIXTURE, str(raised.exception))
        self.conn.request.side_effect = OSError(FIXTURE)
        with self.assertRaises(bridge.AgentError) as raised:
            self.ask('openai')
        self.assertNotIn(FIXTURE, str(raised.exception))


@unittest.skipUnless(os.name == 'nt' and importlib.util.find_spec('clr') is not None,
                     'Windows desktop controls')
class Native(unittest.TestCase):
    def test_masked_dialog_and_full_confirmation_construct_without_display(self):
        import clr
        clr.AddReference('System.Windows.Forms')
        clr.AddReference('System.Drawing')
        from System.Windows.Forms import DialogResult, TextBox
        page = Mock()
        page.native.Invoke.side_effect = lambda action: action()
        account = bridge.Account(ORIGIN, 27, '本机测试', 5000.1, 3)
        prompt = '全部文字' * 250
        seen = []

        def inspect(panel, owner):
            controls = list(panel.Controls)
            labels = [n.Text for n in controls]
            self.assertTrue(any(ORIGIN in t and '本机测试' in t for t in labels))
            self.assertTrue(any('OpenAI' in t and 'api.openai.com' in t for t in labels))
            self.assertFalse(panel.Visible)
            self.assertNotIn(FIXTURE, labels)
            for control in controls:
                if isinstance(control, TextBox) and control.UseSystemPasswordChar:
                    self.assertEqual(control.Text, '')
                    control.Text = FIXTURE
                    seen.append('masked')
                if isinstance(control, TextBox) and control.ReadOnly:
                    self.assertEqual(control.Text, prompt)
                    seen.append('preview')
            return DialogResult.OK

        with patch('agent_bridge._show', side_effect=inspect):
            self.assertEqual(bridge._dialog(page, account, 'openai', MODEL), ('save', MODEL, FIXTURE))
            self.assertEqual(bridge._dialog(page, account, 'openai', MODEL, prompt=prompt), ('approve',))
        self.assertEqual(seen, ['masked', 'preview'])

    @unittest.skipUnless(importlib.util.find_spec('webview') is not None and
                         importlib.util.find_spec('aiohttp') is not None, 'Desktop bridge')
    def test_native_api_and_legacy_entry(self):
        import app
        page = Mock()
        page.get_current_url.return_value = app.CLOUD + '/'
        page.evaluate_js.return_value = [app.CLOUD, 27, '本机测试', 5000.1, 3]
        native = app.Desktop(app.CLOUD)
        with tempfile.TemporaryDirectory() as home, patch.object(app, 'HOME', Path(home)), \
                patch.object(app, 'window', page, create=True), \
                patch('agent_bridge._dialog', return_value=('cancel',)), \
                patch('engine.resolve_codex', return_value='fixture.exe'), \
                patch('engine.generate') as generate:
            self.assertEqual(native.agent_status(27), dict(codex=True, openai=False, deepseek=False))
            self.assertEqual(native.agent_configure(27, 'openai'), {'ok': False, 'cancelled': True})
            self.assertEqual(native.agent_ask(27, 'codex', '文字'), '')
            self.assertEqual(native.ask('文字'), '')
            generate.assert_not_called()


class Codex(unittest.TestCase):
    @unittest.skipUnless(os.name == 'nt', 'Windows process limits')
    def test_windows_process_guard_blocks_second_process(self):
        # An inert local Python child tries to run a second empty interpreter.
        # No CLI, filesystem or network access is needed.
        script = """import subprocess, sys
sys.stdin.readline()
try:
    p = subprocess.run([sys.executable, '-I', '-c', 'pass'])
except OSError:
    sys.exit(0)
sys.exit(int(p.returncode == 0))
"""
        with subprocess.Popen([sys._base_executable, '-I', '-c', script], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              creationflags=subprocess.CREATE_NO_WINDOW) as child:
            try:
                release = engine._process_guard(child)
                try:
                    child.communicate(b'go\n', timeout=5)
                    self.assertEqual(child.returncode, 0)
                finally:
                    release()
            finally:
                engine._stop(child)

    @patch('engine.resolve_codex', return_value='fixture.exe')
    @patch('engine.subprocess.Popen')
    @patch('engine._process_guard', side_effect=engine.DraftError('isolation unavailable'))
    def test_no_stdin_if_guard_fails(self, guard, popen, resolve):
        with self.assertRaises(engine.DraftError):
            engine.generate('role', 'title', [{'text': 'private prompt'}], threading.Event())
        guard.assert_called_once()
        popen.return_value.communicate.assert_not_called()

    @patch('engine.resolve_codex', return_value='fixture.exe')
    @patch('engine.subprocess.Popen')
    @patch('engine._process_guard')
    @patch.dict(os.environ, {'OPENAI_API_KEY': FIXTURE, 'PRIVATE_TEST_SETTING': FIXTURE})
    def test_disposable_working_directory_and_stdin_only(self, guard, popen, resolve):
        child = popen.return_value
        child.communicate.return_value = (b'{"type":"item.completed","item":{"type":"agent_message",'
                                          b'"text":"draft"}}\n{"type":"turn.completed"}\n', b'')
        child.returncode = 0
        for i in range(2):
            self.assertEqual(engine.generate('role', 'title', [{'text': 'private prompt'}],
                                             threading.Event()), 'draft')
        self.assertEqual(guard.call_count, 2)
        args = popen.call_args.args[0]
        opts = popen.call_args.kwargs
        self.assertFalse(opts['shell'])
        self.assertNotIn(FIXTURE, repr(opts['env']))
        self.assertNotIn('private prompt', repr(args))
        self.assertIn(b'private prompt', child.communicate.call_args.args[0])
        for flag in ('--ignore-user-config', '--ephemeral', '--no-subagents', '--strict-config',
                     'history.persistence="none"', 'project_doc_max_bytes=0', 'mcp_servers={}'):
            self.assertIn(flag, args)
        for feature in ('shell_tool', 'apps', 'hooks', 'memories', 'plugins', 'browser_use', 'computer_use'):
            self.assertIn(('--disable', feature), list(zip(args, args[1:])))
        self.assertNotEqual(popen.call_args_list[0].kwargs['cwd'], opts['cwd'])
        self.assertFalse(Path(opts['cwd']).exists())

    def test_discard_non_text_output(self):
        with self.assertRaises(engine.DraftError):
            engine._result(b'{"type":"item.completed","item":{"type":"tool_call"}}')


if __name__ == '__main__':
    unittest.main()
