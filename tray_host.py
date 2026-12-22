"""Windows chat window lifetime. Install only on the interactive chat form.

No account, server, WebView or responder settings are used here. The only
signal accepted from another launch is a request to show this same window.
"""

import ctypes
import hashlib
import os
from contextlib import suppress
from ctypes import wintypes


def _winforms():
    # pywebview loads WinForms just before its before_show event.
    import System.Windows.Forms as forms
    return forms


class ChatInstance:
    """One auto-reset event per Windows session and chat data directory."""

    _serializable = False  # Never expose lifecycle controls to pywebview's JS bridge.

    def __init__(self, profile, wake=True):
        key = os.path.normcase(os.path.abspath(profile)).encode('utf-8', 'surrogatepass')
        name = 'Local\\MakeRealmLink.Open.' + hashlib.sha256(key).hexdigest()
        kernel = self._kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.CreateEventW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL,
                                        wintypes.LPCWSTR]
        kernel.CreateEventW.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.WaitForSingleObject.restype = wintypes.DWORD
        for api in (kernel.SetEvent, kernel.CloseHandle):
            api.argtypes = [wintypes.HANDLE]
            api.restype = wintypes.BOOL
        ctypes.set_last_error(0)
        self._handle = kernel.CreateEventW(None, False, False, name)
        error = ctypes.get_last_error()
        if not self._handle:
            raise ctypes.WinError(error)
        self.primary = error != 183  # ERROR_ALREADY_EXISTS
        if not self.primary:
            try:
                if wake and not kernel.SetEvent(self._handle):
                    raise ctypes.WinError(ctypes.get_last_error())
            finally:
                self.close()

    def pending(self):
        # Zero timeout. A second launch before the UI has started is also kept.
        return bool(self._handle and self._kernel.WaitForSingleObject(self._handle, 0) == 0)

    def close(self):
        if self._handle:
            self._kernel.CloseHandle(self._handle)
            self._handle = None


class TrayHost:
    """All methods (including callbacks) run on the WinForms UI thread."""

    _serializable = False

    def __init__(self, form, instance, restore_main, updates=None, startup=None):
        forms = _winforms()
        self._forms, self._form = forms, form
        self._instance, self._restore_main = instance, restore_main
        self._updates = updates
        self._startup = startup
        self._tray = self._menu = self._icon = self._timer = None
        self._disposed = self._exiting = False
        self._last_state = forms.FormWindowState.Normal
        self._remember_size()
        # pywebview's earlier handler can veto closing. Respect that decision.
        # FormClosing (as opposed to window.events.closing) exposes CloseReason.
        form.FormClosing += self._closing
        form.FormClosed += self._dispose
        form.Disposed += self._dispose
        form.Resize += self._remember_size
        self._create_icon()
        if instance is not None:
            self._timer = forms.Timer()
            self._timer.Interval = 300
            self._timer.Tick += self._check_launch
            self._timer.Start()

    def _create_icon(self):
        try:
            from System.Drawing import Icon
            forms = self._forms
            self._icon = Icon(self._form.Icon, forms.SystemInformation.SmallIconSize)
            self._menu = forms.ContextMenuStrip()
            self._menu.ShowImageMargin = False
            self._menu.Items.Add('打开主窗口').Click += self._open_main
            self._toggle = self._menu.Items.Add('收起到托盘')
            self._toggle.Click += self._toggle_window
            if self._startup:
                self._menu.Items.Add('启动设置…').Click += self._open_startup
            if self._updates:
                self._menu.Items.Add('检查更新…').Click += self._open_updates
            self._menu.Items.Add(forms.ToolStripSeparator())
            self._menu.Items.Add('退出 MakeRealm Link').Click += self.exit
            self._menu.Opening += self._prepare_menu
            self._tray = forms.NotifyIcon()
            self._tray.Icon = self._icon
            self._tray.ContextMenuStrip = self._menu
            self._tray.MouseClick += self._click
            self._tray.Text = 'MakeRealm Link · 单击打开主窗口'
            self._tray.Visible = True
        except Exception:
            self._release_icon()

    def _release_icon(self):
        if self._tray is not None:
            with suppress(Exception):
                self._tray.Visible = False
        for obj in (self._tray, self._menu, self._icon):
            if obj is not None:
                with suppress(Exception):
                    obj.Dispose()
        self._tray = self._menu = self._icon = None

    def _dispose(self, *_):
        if self._disposed:
            return
        self._disposed = True
        if self._timer is not None:
            self._timer.Stop()
            self._timer.Dispose()
        self._release_icon()

    def _remember_size(self, *_):
        if self._form.WindowState != self._forms.FormWindowState.Minimized:
            self._last_state = self._form.WindowState

    def _check_launch(self, *_):
        if not self._disposed and self._form.Enabled and self._instance.pending():
            self.show()

    def _prepare_menu(self, *_):
        self._toggle.Text = '收起到托盘' if self._form.Visible else '显示原窗口'

    def _toggle_window(self, *_):
        if self._form.Visible:
            self._form.Close()
        else:
            self.show(main=False)

    def _click(self, sender, event):
        if event.Button == self._forms.MouseButtons.Left:
            self.show()

    def _open_main(self, *_):
        self.show()

    def _open_startup(self, *_):
        self.show()
        if self._startup:
            self._startup()

    def _open_updates(self, *_):
        self.show()
        if self._updates:
            self._updates()

    def menu(self):
        """Share the tray menu with the native capsule's context click."""
        if self._disposed or self._exiting or not self._menu:
            return
        point = self._forms.Cursor.Position
        if not self._form.Bounds.Contains(point):
            point = self._form.Location
        self._menu.Show(point)

    def show(self, main=True):
        if self._disposed or self._exiting:
            return
        form = self._form
        if form.WindowState == self._forms.FormWindowState.Minimized:
            form.WindowState = self._last_state
        if main:
            # A failed or unavailable web document must never strand the form.
            with suppress(Exception):
                self._restore_main()
        if not form.Visible:
            form.Show()
        form.BringToFront()
        form.Activate()
        with suppress(Exception):
            if form.webview.Visible and form.Enabled:
                form.webview.Focus()
        if self._tray is not None:
            with suppress(Exception):
                self._tray.Text = 'MakeRealm Link · 单击打开主窗口'

    def _can_hide(self):
        try:
            if not ctypes.windll.user32.GetShellWindow():
                return False
            if self._tray is None:
                self._create_icon()
            return bool(self._tray is not None and self._tray.Visible and self._tray.Icon)
        except Exception:
            return False

    def _confirm_without_icon(self):
        forms = self._forms
        try:
            return forms.MessageBox.Show(
                self._form,
                'Windows 暂时无法显示托盘图标。\n\n现在退出 MakeRealm Link 吗？'
                '\n选择“否”可最小化到任务栏，保留当前窗口。',
                'MakeRealm Link', forms.MessageBoxButtons.YesNo,
                forms.MessageBoxIcon.Question, forms.MessageBoxDefaultButton.Button2
            ) == forms.DialogResult.Yes
        except Exception:
            return False

    def _closing(self, sender, event):
        if (self._disposed or self._exiting or event.Cancel
                or event.CloseReason != self._forms.CloseReason.UserClosing):
            return
        # Cancel only a normal X/Alt+F4. Let logoff, shutdown and application
        # exit pass through, including when Windows is ending a hidden session.
        event.Cancel = True
        if self._can_hide():
            try:
                self._tray.Text = 'MakeRealm Link · 后台运行 · 单击打开主窗口'
                self._form.Hide()
                return
            except Exception:
                self._release_icon()
        if self._confirm_without_icon():
            event.Cancel = False
        else:
            self._form.WindowState = self._forms.FormWindowState.Minimized

    def exit(self, *_):
        if self._disposed or self._exiting:
            return
        self._exiting = True
        try:
            self._form.Close()
        finally:
            # If a different handler vetoed the close, the next X still parks.
            self._exiting = False
