"""Tray lifetime tests. No installed process, visible window or tray icon."""

import importlib.util
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace as NS
import unittest
from unittest.mock import MagicMock, Mock, patch
import uuid

import tray_host as host


class WindowLifetime(unittest.TestCase):
    def setUp(self):
        self.form = MagicMock(Visible=True, Enabled=True, WindowState='normal')
        self.form.Hide.side_effect = lambda: setattr(self.form, 'Visible', False)
        self.form.Show.side_effect = lambda: setattr(self.form, 'Visible', True)
        self.win = NS(CloseReason=NS(UserClosing='user'), MouseButtons=NS(Left='left'),
                      FormWindowState=NS(Normal='normal', Minimized='minimized'),
                      Timer=MagicMock())
        self.instance = Mock()
        self.main = Mock()
        self.enterContext(patch.object(host, '_winforms', return_value=self.win))
        with patch.object(host.TrayHost, '_create_icon'):
            self.tray = host.TrayHost(self.form, self.instance, self.main)
        self.icon = self.tray._tray = Mock()
        self.tray._toggle = Mock()
        self.tray._can_hide = Mock(return_value=True)
        self.tray._confirm_without_icon = Mock(return_value=False)

    def close(self, reason='user', veto=False):
        args = NS(CloseReason=reason, Cancel=veto)
        self.tray._closing(self.form, args)
        return args.Cancel

    def test_x_parks_and_left_click_reopens_the_same_form(self):
        self.assertTrue(self.close())
        self.form.Hide.assert_called_once()
        self.form.Dispose.assert_not_called()
        self.assertFalse(self.form.Visible)
        self.assertIn('后台运行', self.icon.Text)
        self.tray._click(None, NS(Button='right'))
        self.form.Show.assert_not_called()
        self.tray._click(None, NS(Button='left'))
        self.form.Show.assert_called_once()
        self.main.assert_called_once()
        self.form.Activate.assert_called_once()
        self.assertTrue(self.form.Visible)
        self.assertNotIn('后台运行', self.icon.Text)

    def test_keep_the_floating_state_or_restore_full_chat(self):
        self.assertTrue(self.close())
        self.tray._prepare_menu()
        self.assertEqual(self.tray._toggle.Text, '显示原窗口')
        self.tray._toggle_window()
        self.main.assert_not_called()
        self.assertTrue(self.form.Visible)
        self.tray._open_main()
        self.main.assert_called_once()
        self.tray._prepare_menu()
        self.assertEqual(self.tray._toggle.Text, '收起到托盘')
        self.tray._toggle_window()
        self.form.Close.assert_called_once()

    def test_late_or_failed_web_restore_never_loses_the_window(self):
        self.assertTrue(self.close())
        self.main.side_effect = RuntimeError('navigation')
        self.tray.show()
        self.form.Activate.assert_called_once()
        self.assertTrue(self.form.Visible)

    def test_relaunch_from_minimized_maximized_waits_for_modal_then_restores(self):
        self.form.WindowState = 'maximized'
        self.tray._remember_size()
        self.form.WindowState = 'minimized'
        self.tray._remember_size()
        self.form.Enabled = False
        self.tray._check_launch()
        self.instance.pending.assert_not_called()
        self.form.Enabled = True
        self.instance.pending.side_effect = [True, False]
        self.tray._check_launch()
        self.tray._check_launch()
        self.assertEqual(self.form.WindowState, 'maximized')
        self.form.Activate.assert_called_once()
        self.main.assert_called_once()

    def test_shutdown_logoff_and_existing_veto_are_respected(self):
        for reason in ('ApplicationExitCall', 'WindowsShutDown', 'TaskManagerClosing',
                       'FormOwnerClosing', 'MdiFormClosing', None):
            self.assertFalse(self.close(reason))
        self.assertTrue(self.close(veto=True))
        self.form.Hide.assert_not_called()
        self.tray._confirm_without_icon.assert_not_called()

    def test_confirmed_exit_allows_native_close_and_disposes_once(self):
        self.form.Close.side_effect = lambda: self.assertFalse(self.close())
        self.tray.exit()
        self.form.Close.assert_called_once()
        self.form.Hide.assert_not_called()
        self.tray._dispose()
        self.tray._dispose()
        self.tray.exit()
        self.tray._check_launch()
        self.instance.pending.assert_not_called()
        self.form.Close.assert_called_once()
        self.assertFalse(self.icon.Visible)
        self.icon.Dispose.assert_called_once()
        self.tray._timer.Dispose.assert_called_once()

    def test_vetoed_exit_does_not_make_next_x_quit(self):
        self.form.Close.side_effect = lambda: self.assertTrue(self.close(veto=True))
        self.tray.exit()
        self.assertTrue(self.close())
        self.form.Hide.assert_called_once()

    def test_unavailable_shell_preserves_a_taskbar_entry_by_default(self):
        self.tray._can_hide.return_value = False
        self.assertTrue(self.close())
        self.form.Hide.assert_not_called()
        self.assertEqual(self.form.WindowState, 'minimized')
        self.tray._confirm_without_icon.return_value = True
        self.assertFalse(self.close())
        self.form.Hide.assert_not_called()

    def test_failed_hide_is_recoverable(self):
        self.form.Hide.side_effect = OSError('shell')
        self.assertTrue(self.close())
        self.icon.Dispose.assert_called_once()
        self.assertEqual(self.form.WindowState, 'minimized')
        self.assertTrue(self.form.Visible)


@unittest.skipUnless(sys.platform == 'win32', 'Windows desktop only')
class NativeLifetime(unittest.TestCase):
    def instance(self, key):
        item = host.ChatInstance(key)
        self.addCleanup(item.close)
        return item

    def test_scoped_auto_reset_signal_and_release(self):
        key = 'tray-test-' + uuid.uuid4().hex
        first = self.instance(key)
        other = self.instance(key + '-other')
        self.assertTrue(first.primary and other.primary)
        self.assertFalse(first.pending())
        second = self.instance(key.upper())
        self.assertFalse(second.primary)
        self.assertFalse(second.pending())
        self.assertFalse(other.pending())
        self.assertTrue(first.pending())
        self.assertFalse(first.pending())
        first.close()
        self.assertTrue(self.instance(key).primary)

    def test_second_process_activates_the_primary_without_opening_a_window(self):
        key = 'tray-test-' + uuid.uuid4().hex
        first = self.instance(key)
        self.assertTrue(first.primary)
        subprocess.run(
            [sys.executable, '-c',
             'import sys, tray_host; sys.exit(int(tray_host.ChatInstance(sys.argv[1]).primary))',
             key], cwd=Path(host.__file__).resolve().parent, timeout=8, check=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.assertTrue(first.pending())
        self.assertFalse(first.pending())

    def test_real_hidden_form_closing_cancel_then_exit(self):
        if 'clr' not in sys.modules and not importlib.util.find_spec('clr'):
            self.skipTest('pythonnet unavailable')
        import clr
        clr.AddReference('System.Windows.Forms')
        import System.Windows.Forms as forms
        from System.Drawing import Icon
        # Exercise .NET event bindings, menu wiring and icon size without
        # registering an actual notification icon in the user's taskbar.
        icon = MagicMock()
        proxy = NS(NotifyIcon=lambda: icon, **{k: getattr(forms, k) for k in (
            'SystemInformation', 'ContextMenuStrip', 'ToolStripSeparator', 'CloseReason',
            'MouseButtons', 'FormWindowState', 'Timer')})
        self.enterContext(patch.object(host, '_winforms', return_value=proxy))
        source = Icon(str(Path(__file__).resolve().parents[1] / 'Link.ico'))
        self.addCleanup(source.Dispose)
        form = forms.Form()
        self.addCleanup(form.Dispose)
        form.ShowInTaskbar = False
        form.Opacity = 0
        form.Icon = source
        self.assertTrue(form.Handle.ToInt64())
        tray = host.TrayHost(form, Mock(), Mock())
        tray._can_hide = lambda: True
        self.assertIs(tray._tray, icon)
        self.assertEqual(tray._icon.Size, forms.SystemInformation.SmallIconSize)
        self.assertTrue(tray._timer.Enabled)
        form.Close()
        self.assertFalse(form.IsDisposed)
        self.assertFalse(form.Visible)
        self.assertIn('后台运行', icon.Text)
        self.assertEqual(tray._menu.Items[3].Text, '退出 MakeRealm Link')
        tray._menu.Items[3].PerformClick()
        self.assertTrue(form.IsDisposed)
        self.assertTrue(tray._disposed)
        icon.Dispose.assert_called_once()


if __name__ == '__main__':
    unittest.main()
