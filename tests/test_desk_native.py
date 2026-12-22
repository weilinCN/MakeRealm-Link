"""Browser-only assistance. Never launch the default browser, sign in, or install."""
import importlib.util
import sys
import unittest
from unittest.mock import Mock, patch


@unittest.skipUnless(sys.platform == 'win32' and importlib.util.find_spec('webview'),
                     'Windows desktop only')
class DeskEntry(unittest.TestCase):
    def setUp(self):
        import app
        self.app = app
        self.window = Mock()
        self.open = Mock()
        self.bridge = app.Desktop(app.CLOUD)
        self.url = 'https://makerealm-link.pristinechant1.chatgpt.site/desk'
        for hook in (patch.object(app, 'window', self.window, create=True),
                     patch.object(app.os, 'startfile', self.open)):
            hook.start()
            self.addCleanup(hook.stop)

    def test_shortcut_uses_no_desktop_profile_or_webview(self):
        with patch.object(sys, 'argv', ['program', '--desk']), patch.object(self.app, 'HOME') as home, \
                patch.object(self.app.webview, 'create_window') as window, patch.object(self.app, 'serve') as serve:
            self.assertEqual(self.app.main(), 0)
            self.open.assert_called_once_with(self.url, 'open')
            self.assertEqual(home.mock_calls, [])
            window.assert_not_called()
            serve.assert_not_called()

    def test_shortcut_rejects_arguments_and_handles_missing_browser(self):
        with patch.object(sys, 'argv', ['program', '--desk', 'unexpected']):
            self.assertNotEqual(self.app.main(), 0)
            self.open.assert_not_called()
        self.open.side_effect = OSError()
        with patch.object(sys, 'argv', ['program', '--desk']), patch.object(self.app, 'alert') as alert:
            self.assertEqual(self.app.main(), 4)
            alert.assert_called_once()
        self.open.assert_called_once_with(self.url, 'open')

    def test_sign_in_and_local_login_may_only_open_the_fixed_browser_page(self):
        for home in (self.app.CLOUD, self.app.LOCAL, 'https://team.example'):
            for suffix in ('/', '/index.html', '/?identity=returned', '/#join=example'):
                with self.subTest(home=home, suffix=suffix):
                    self.window.get_current_url.return_value = home + suffix
                    bridge = self.app.Desktop(home)
                    self.assertTrue(bridge.open_desk())
                    self.open.assert_called_once_with(self.url, 'open')
                    self.open.reset_mock()
                    with self.assertRaises(TypeError):
                        bridge.open_desk('unexpected')
                    self.open.assert_not_called()
                    self.window.evaluate_js.assert_not_called()

    @patch('app._amsi_scan')
    @patch('app.agent_bridge.ask')
    @patch('app.agent_bridge.configure')
    @patch('app.agent_bridge.status')
    def test_other_documents_have_no_native_actions(self, status, configure, ask, scan):
        for url in (self.url, self.url + '#invite', self.app.CLOUD + '/desk.html',
                    self.app.CLOUD + '/connect#example', self.app.CLOUD + '/api/me',
                    'https://team.example/', self.app.CLOUD + '.invalid/', None, ''):
            with self.subTest(url=url):
                self.window.get_current_url.return_value = url
                d = self.bridge
                self.assertFalse(d.open_desk())
                self.assertFalse(d.pin())
                self.assertFalse(d.switch_server())
                for method in (d.float_mode, d.float_glide):
                    self.assertFalse(method('mini', 'br', True, 'medium')['ok'])
                self.assertEqual(d.scan_attachment('QQ==', 1), {'status': 'unavailable'})
                self.assertEqual(d.agent_status(1), dict(codex=False, openai=False, deepseek=False))
                self.assertFalse(d.agent_configure(1, 'openai')['ok'])
                with self.assertRaises(self.app.agent_bridge.AgentError):
                    d.agent_ask(1, 'codex', 'test')
                with self.assertRaises(self.app.agent_bridge.AgentError):
                    d.ask('test')
        for call in (self.open, scan, status, configure, ask, self.window.load_url,
                     self.window.native.Invoke, self.window.native.BeginInvoke):
            call.assert_not_called()

    def test_webview_disables_messages_off_chat_then_restores_on_return(self):
        view = Mock()
        for url, allowed in [(self.app.CLOUD + '/', True), (self.url, False),
                             (self.app.CLOUD + '/connect', False), ('https://example.test/login', False),
                             (self.app.CLOUD + '/?identity=returned', True)]:
            with self.subTest(url=url):
                event = Mock(Uri=url, Cancel=False)
                self.bridge._navigating(view, event)
                self.assertIs(view.CoreWebView2.Settings.IsWebMessageEnabled, allowed)
                self.assertFalse(event.Cancel)
        event = Mock(Uri=self.url, Cancel=False)
        self.bridge._navigating(None, event)
        self.assertTrue(event.Cancel)
