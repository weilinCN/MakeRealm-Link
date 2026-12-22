"""Isolated Windows logon tests. Never open the real registry."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

import startup_pref as prefs


class StartupPreference(unittest.TestCase):
    def setUp(self):
        self.reg = self.enterContext(patch.object(prefs, 'winreg', MagicMock()))
        self.reg.REG_SZ = 1
        self.reg.KEY_QUERY_VALUE = 1
        self.reg.KEY_SET_VALUE = 2
        local = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'Local Data'
        self.home = local / 'MakeRealmLink' / 'Realtime'
        self.exe = local / 'Programs' / 'MakeRealmLink' / 'MakeRealmLink.exe'
        self.cmd = f'"{self.exe}" --login-start'
        self.enterContext(patch.dict(os.environ, LOCALAPPDATA=str(local)))
        self.enterContext(patch.object(sys, 'frozen', True, create=True))
        self.enterContext(patch.object(sys, 'executable', str(self.exe)))
        self.entry = None

        def query(key, name):
            self.assertEqual(name, 'MakeRealmLink')
            if self.entry is None:
                raise FileNotFoundError()
            return self.entry

        def put(key, name, reserved, kind, value):
            self.assertEqual(name, 'MakeRealmLink')
            self.entry = (value, kind)

        def delete(key, name):
            self.assertEqual(name, 'MakeRealmLink')
            self.entry = None

        self.reg.QueryValueEx.side_effect = query
        self.reg.SetValueEx.side_effect = put
        self.reg.DeleteValue.side_effect = delete

    def test_default_and_preselect(self):
        self.reg.OpenKey.side_effect = FileNotFoundError()
        self.assertEqual(prefs.read(self.home),
                         dict(enabled=False, mode='tray', available=True, error=''))
        self.assertFalse(self.home.exists())
        self.assertFalse(prefs.save(self.home, False, 'float')['enabled'])
        self.assertEqual(prefs.read(self.home)['mode'], 'float')
        self.reg.CreateKeyEx.assert_not_called()

    def test_opt_in_change_and_remove(self):
        self.assertTrue(prefs.save(self.home, True, 'tray')['enabled'])
        self.assertEqual(self.entry, (self.cmd, 1))
        self.reg.CreateKeyEx.assert_called_once_with(
            self.reg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Run', 0, 3)
        for mode in ('float', 'main', 'tray', 'main'):
            self.assertEqual(prefs.save(self.home, True, mode),
                             dict(enabled=True, mode=mode, available=True, error=''))
        self.reg.SetValueEx.assert_called_once()
        self.assertEqual(prefs.save(self.home, False, 'main'),
                         dict(enabled=False, mode='main', available=True, error=''))
        self.assertIsNone(self.entry)
        self.reg.DeleteValue.assert_called_once()
        self.assertEqual([p.name for p in self.home.iterdir()], ['startup-mode.txt'])

    def test_other_entry_preserved(self):
        for foreign in ((self.cmd + ' --responder', 1), (self.cmd, 2), ('another.exe', 1)):
            self.entry = foreign
            for toggle in (True, False):
                result = prefs.save(self.home, toggle, 'main')
                self.assertFalse(result['available'])
                self.assertTrue(result['error'])
                self.assertEqual(self.entry, foreign)
        self.reg.CreateKeyEx.assert_not_called()

    def test_invalid_commands_never_written(self):
        for enabled, mode in [(1, 'main'), (False, None), (True, '--responder'), ('yes','tray')]:
            self.assertTrue(prefs.save(self.home, enabled, mode)['error'])
        self.reg.CreateKeyEx.assert_not_called()

    def test_portable_or_source_cannot_register(self):
        with patch.object(sys, 'frozen', False):
            self.assertFalse(prefs.save(self.home, True, 'main')['available'])
        with patch.object(sys, 'executable', str(self.home / 'MakeRealmLink.exe')):
            self.assertFalse(prefs.save(self.home, True, 'main')['available'])
        self.reg.OpenKey.assert_not_called()
        self.reg.CreateKeyEx.assert_not_called()

    def test_failed_changes_show_actual_state(self):
        self.reg.SetValueEx.side_effect = PermissionError()
        failed = prefs.save(self.home, True, 'float')
        self.assertTrue(failed['error'])
        self.assertFalse(failed['enabled'])
        self.entry = (self.cmd, 1)
        self.reg.DeleteValue.side_effect = PermissionError()
        failed = prefs.save(self.home, False, 'float')
        self.assertTrue(failed['error'])
        self.assertTrue(failed['enabled'])

    def test_mode_write_failure_never_blocks_opt_out(self):
        with patch.object(prefs, '_store_mode', side_effect=PermissionError()):
            self.assertTrue(prefs.save(self.home, True, 'main')['error'])
            self.assertIsNone(self.entry)
            self.entry = (self.cmd, 1)
            self.assertFalse(prefs.save(self.home, False, 'main')['enabled'])
            self.assertIsNone(self.entry)

    def test_corrupt_file_defaults_to_tray(self):
        self.home.mkdir(parents=True)
        (self.home / 'startup-mode.txt').write_bytes(b'\xff')
        self.assertEqual(prefs.read(self.home)['mode'], 'tray')
