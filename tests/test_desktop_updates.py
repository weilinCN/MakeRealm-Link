"""Tests for native update UI commands and the opt-in installation boundary."""
from pathlib import Path
import tempfile
import sys
import unittest
from unittest.mock import Mock, patch

try:
    import desktop_updates as upd
except ModuleNotFoundError as e:
    if e.name != 'cryptography':
        raise
    upd = None


class RunInPlace:
    def __init__(self, target, **kwargs):
        self.start = target


@unittest.skipUnless(upd, 'requires desktop cryptography dependency')
class DesktopUpdates(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.install = self.enterContext(patch.object(upd, '_launch'))
        self.responder = self.enterContext(patch.object(upd, '_responder_open', return_value=False))
        self.get = self.enterContext(patch.object(upd.feed, 'get_release'))
        self.fetch = self.enterContext(patch.object(upd.feed, 'fetch_installer'))
        self.enterContext(patch.object(upd.threading, 'Thread', RunInPlace))
        self.feed = self.get.return_value = upd.feed.Release('2.16.0', 640, ('变更一',), 'a'*64, True)
        self.fetch.side_effect = self.fake_file
        self.tray = Mock()
        self.host = upd.Updates(root, Mock(), Mock(IsDark=False), self.tray, installed=True)
        self.host._ui = lambda fn: fn()
        self.addCleanup(self.host._clear_cache)

    def fake_file(self, release, folder, progress, cancelled):
        progress(301, release.size)
        self.assertTrue(46 < self.host.progress < 48)
        self.assertEqual(self.host.phase, 'downloading')
        self.assertFalse(cancelled())
        path = folder / 'example.exe'
        path.write_bytes(b'not a real executable')
        return path

    def test_launch_only_checks_and_preference_is_persisted(self):
        h = self.host
        h._startup()
        h._startup()
        self.assertEqual(h.phase, 'available')
        self.get.assert_called_once_with()
        self.fetch.assert_not_called()
        self.install.assert_not_called()
        h.command('toggle')
        h2 = upd.Updates(h.home, Mock(), None, Mock(), installed=True)
        h2._startup()
        self.assertFalse(h2.auto)
        self.get.assert_called_once()
        h2.command('toggle')
        self.assertTrue(upd.Updates(h.home, Mock(), None, Mock(), installed=True).auto)

    def test_no_old_or_duplicate_commands_install(self):
        h = self.host
        h.command('download')
        h.command('apply')
        h.command('check')
        h.command('apply')
        h.command('https://example.com')
        self.fetch.assert_not_called()
        self.install.assert_not_called()
        h.command('download')
        h.command('download')
        self.fetch.assert_called_once()
        self.assertEqual(h.phase, 'ready')
        self.tray.exit.assert_not_called()
        h.command('apply')
        h.command('apply')
        self.install.assert_called_once_with(self.feed, h.path, True)
        self.tray.exit.assert_called_once_with()

    def test_old_or_current_version_is_never_installed(self):
        for version, state in [(upd.feed.CURRENT, 'current'), ('2.1.0', 'ahead')]:
            self.get.return_value = upd.feed.Release(version, 71, ('old',), '2'*64, False)
            for c in ['check','download','apply']:
                self.host.command(c)
            self.assertEqual(self.host.phase, state)
            self.fetch.assert_not_called()
            self.install.assert_not_called()

    def test_cancel_even_when_download_finishes_at_the_same_time(self):
        def late(release, folder, progress, cancelled):
            p = self.fake_file(release,folder,progress,cancelled)
            self.host.command('cancel')
            self.assertTrue(cancelled())
            return p
        self.fetch.side_effect = late
        self.host.command('check')
        self.host.command('download')
        self.assertEqual(self.host.phase, 'available')
        self.assertIsNone(self.host.path)
        self.install.assert_not_called()
        self.assertFalse(list(self.host.home.rglob('*.exe')))

    def test_active_responder_prevents_restart_and_retry_works(self):
        self.responder.return_value = True
        for cmd in ['check','download','apply']:
            self.host.command(cmd)
        self.assertEqual(self.host.phase,'blocked')
        self.install.assert_not_called()
        self.tray.exit.assert_not_called()
        self.responder.return_value = False
        self.host.command('apply')
        self.install.assert_called_once()
        self.tray.exit.assert_called_once()

    def test_invalid_or_changed_package_does_not_close_chat(self):
        self.install.side_effect = upd.feed.UpdateError('验证失败')
        for cmd in ['check','download','apply']:
            self.host.command(cmd)
        self.assertEqual(self.host.phase,'error')
        self.assertIsNone(self.host.path)
        self.tray.exit.assert_not_called()
        self.host.command('apply')
        self.install.assert_called_once()

    def test_failed_check_is_recoverable_and_does_not_display_raw_errors(self):
        self.get.side_effect = RuntimeError('internal path, for tests')
        self.host.command('check')
        self.assertEqual(self.host.phase,'error')
        self.assertNotIn('internal',self.host.message)
        self.get.side_effect = None
        self.host.command('check')
        self.assertEqual(self.host.phase,'available')

    def test_portable_installer_never_closes_open_windows(self):
        self.host.installed = False
        for cmd in ['check','download','apply']:
            self.host.command(cmd)
        self.install.assert_called_once_with(self.feed,self.host.path,False)
        self.tray.exit.assert_not_called()

    def test_closed_window_callbacks_are_ignored(self):
        self.host._closed()
        self.host.command('check')
        self.get.assert_not_called()

    @unittest.skipUnless(sys.platform=='win32','Windows only')
    def test_file_is_locked_while_rechecking_and_launching(self):
        try:
            import clr
        except ImportError:
            self.skipTest('needs pythonnet')
        path = self.host.home/'temporary.exe'
        path.write_bytes(b'fixture')
        def locked(*args,**kwargs):
            with self.assertRaises(PermissionError):
                path.write_bytes(b'other')
        with patch.object(upd.feed,'verify_installer',side_effect=locked) as verified, \
                patch.object(upd.subprocess,'Popen',side_effect=locked) as run:
            LAUNCH(self.feed,path,True)
            verified.assert_called_once()
            run.assert_called_once()
            self.assertEqual(run.call_args[0][0],[str(path),'--update-installed'])
        self.assertEqual(path.read_bytes(),b'fixture')
        path.unlink()


LAUNCH = upd._launch if upd else None

if __name__ == '__main__':
    unittest.main()
