"""MakeRealm Link desktop. Shift for local chat, --desk for browser-only assistance."""
import asyncio
import base64
import ctypes
import os
from pathlib import Path
import re
import sys
import subprocess
import tempfile
import threading
from time import monotonic
from urllib.parse import urlsplit

import webview
from aiohttp import web
import agent_bridge
import server
import window_frame
from tray_host import ChatInstance, TrayHost

HOME = Path(os.environ['LOCALAPPDATA']) / 'MakeRealmLink' / 'Realtime'
LOCAL = 'http://127.0.0.1:8765'
CLOUD = 'https://makerealm-link.pristinechant1.chatgpt.site'
DESK = CLOUD + '/desk'
BASE = Path(__file__).resolve().parent
TITLE = 'MakeRealm Link'
stop = threading.Event()
MAX_ATTACHMENT = 20 * 1024 * 1024

FLOAT_SIZES = {
    'mini': ((182, 56), (226, 64), (258, 72)),
    'alert': ((318, 86),) * 3,
    'open': ((368, 558), (420, 680), (490, 780)),
}
FLOAT_PRESETS = ('small', 'medium', 'large')


def _float_bounds(area, scale, state, corner, size):
    """Convert CSS sizes to window coordinates, including negative monitor origins."""
    left, top, width, height = area
    w, h = FLOAT_SIZES[state][FLOAT_PRESETS.index(size)]
    gap = round(22 * scale)
    # Leave a usable chat viewport on very small work areas and at high zoom.
    dx = min(gap, max(0, (width - round(min(w, 320) * scale)) // 2))
    dy = min(gap, max(0, (height - round(min(h, 400) * scale)) // 2))
    w, h = min(round(w * scale), width - 2 * dx), min(round(h * scale), height - 2 * dy)
    x = left + (width - w - dx if corner[1] == 'r' else dx)
    y = top + (height - h - dy if corner[0] == 'b' else dy)
    return x, y, w, h


def _rounded_region(width, height, radius):
    from System.Drawing import Region
    from System.Drawing.Drawing2D import GraphicsPath
    diameter = min(2 * radius, width, height)
    path = GraphicsPath()
    try:
        for x, y, angle in ((0, 0, 180), (width - diameter, 0, 270),
                            (width - diameter, height - diameter, 0), (0, height - diameter, 90)):
            path.AddArc(x, y, diameter, diameter, angle, 90)
        path.CloseFigure()
        return Region(path)
    finally:
        path.Dispose()


class _FloatingWindow:
    """All WinForms and WebView2 operations here run on the existing UI thread."""
    def __init__(self, form, owner):
        from System.Windows.Forms import Timer
        self.form, self.owner = form, owner
        self.frame = owner._frame
        self.saved = self.current = None
        self._pending = None
        self.changing = self.queued = False
        self._flight, self._radius = None, 0
        self._timer = Timer()
        self._timer.Interval = 15
        self._timer.Tick += self._step
        form.FormClosed += self._dispose
        # A reload (including leaving the trusted site) must never strand a
        # normal sign-in page inside the borderless collapsed window.
        form.webview.NavigationStarting += self._navigation
        form.Move += self._moved
        form.Resize += self._visibility
        form.VisibleChanged += self._visibility
        if hasattr(form, 'DpiChanged'):
            form.DpiChanged += self._moved

    def _navigation(self, sender, args):
        if self.saved and not self.changing:
            self.restore()

    def _dispose(self, sender, args):
        self._cancel()
        self._timer.Dispose()

    def _cancel(self):
        self._timer.Stop()
        self._flight = None

    def _shape(self, rect, radius):
        from System.Drawing import Rectangle
        self.form.Bounds = Rectangle(*rect)
        self._radius = max(1, radius)
        # Window.Region replaces and disposes the old managed region.
        self.form.Region = _rounded_region(self.form.Width, self.form.Height, self._radius)

    def _settled(self):
        # The active chat stays in its original WebView. Only the public
        # brand and anonymous unread count appear on the alpha surface.
        if self.frame and self.current and self.current[0] == 'mini':
            if not self.frame.StartCapsule() and self.form.Region is None:
                self.form.Region = _rounded_region(self.form.Width, self.form.Height, self._radius)

    def reveal(self):
        if self.frame and self.frame.IsLayered:
            self.frame.EndCapsule()
            f = self.form
            f.Region = _rounded_region(f.Width, f.Height, self._radius)

    def _glide(self, bounds, radius, duration, restoring=False):
        # The WinForms timer never blocks WebView2. A new action starts at the
        # actual edges, even if the user interrupted the previous transition.
        r = self.form.Bounds
        start = (r.Left, r.Top, r.Right, r.Bottom, self._radius)
        x, y, w, h = bounds
        end = (x, y, x + w, y + h, radius)
        self._flight = (monotonic(), duration, start, end, restoring)
        self._timer.Start()

    def _step(self, sender, args):
        if not self._flight or self.changing:
            return
        if self._parked():
            self._visibility(sender, args)
            return
        began, duration, start, end, restoring = self._flight
        t = min(1.0, (monotonic() - began) / duration)
        if t >= 1:
            self._cancel()
            if restoring:
                self.restore()
                return
        k = 1 - (1 - t) ** 3
        left, top, right, bottom, radius = (round(a + (b - a) * k) for a, b in zip(start, end))
        self.changing = True
        try:
            self._shape((left, top, right - left, bottom - top), radius)
            if t >= 1:
                self._settled()
        except Exception:
            self.restore()
        finally:
            self.changing = False

    def _parked(self):
        from System.Windows.Forms import FormWindowState
        return not self.form.Visible or self.form.WindowState == FormWindowState.Minimized

    def _visibility(self, sender, args):
        if self.changing or not self.current or self.form.IsDisposed:
            return
        if self._parked():
            if self._flight:
                self._pending = ('full', *self.current[1:]) if self._flight[-1] else self.current
                self._cancel()
        elif self._pending:
            self._moved(sender, args)

    def _moved(self, sender, args):
        # Re-anchor after Windows has finished moving the window across monitors.
        if not self.current or self.changing or self.queued or self._flight or self._parked():
            return
        from System import Action
        self.queued = True
        self.form.BeginInvoke(Action(self._reflow))

    def _reflow(self):
        from System.Windows.Forms import FormWindowState
        self.queued = False
        if (self.current and not self._flight and self.form.Visible and
                self.form.WindowState == FormWindowState.Normal):
            try:
                self.apply(*(self._pending or self.current))
            except Exception:
                self.restore()

    def restore(self):
        self._cancel()
        self._pending = None
        if not self.saved:
            return
        from System.Windows.Forms import FormWindowState, Screen
        f = self.form
        if self.frame:
            self.frame.EndCapsule()
        bounds, state, style, minimum, pinned, region, zoom, enabled = self.saved
        self.changing = True
        f.SuspendLayout()
        try:
            f.WindowState = FormWindowState.Normal
            f.Region = region
            f.FormBorderStyle = style
            if self.frame:
                self.frame.Compact(False)
            f.MinimumSize = minimum
            # A monitor may have been disconnected while the window was small.
            if not any(s.WorkingArea.IntersectsWith(bounds) for s in Screen.AllScreens):
                bounds.Location = Screen.FromHandle(f.Handle).WorkingArea.Location
            f.Bounds = bounds
            f.webview.ZoomFactor = zoom
            f.webview.CoreWebView2.Settings.IsZoomControlEnabled = enabled
            f.TopMost = self.owner._pinned = pinned
            f.WindowState = state
            self.current = self.saved = None
            self._radius = 0
        finally:
            f.ResumeLayout(True)
            self.changing = False

    def apply(self, state, corner, pin, size, glide=False):
        from System.Drawing import Size
        from System.Windows.Forms import FormBorderStyle, FormWindowState, Screen
        self._cancel()
        f = self.form
        # An alert and its timeout must never bring a hidden chat to the front.
        # Fold these events into one final geometry for the next explicit show.
        if self.saved and self._parked():
            self._pending = (state, corner, pin, size)
            return
        self._pending = None
        screen = Screen.FromHandle(f.Handle).WorkingArea
        self.reveal()
        if state == 'full':
            if glide and self.saved:
                bounds, mode = self.saved[:2]
                if mode == FormWindowState.Maximized:
                    bounds = screen
                if screen.IntersectsWith(bounds):
                    self._glide((bounds.X, bounds.Y, bounds.Width, bounds.Height),
                                round(8 * (f._scale or 1)), .30, restoring=True)
                    return
            self.restore()
            return
        # Use the same per-window scale as pywebview. Windows virtualizes
        # coordinates for system-aware hosts, so never scale the area twice.
        scale = f._scale or 1
        bounds = _float_bounds((screen.X, screen.Y, screen.Width, screen.Height),
                               scale, state, corner, size)
        settings = f.webview.CoreWebView2.Settings
        if self.saved is None:
            normal = f.Bounds if f.WindowState == FormWindowState.Normal else f.RestoreBounds
            self.saved = (normal, f.WindowState, f.FormBorderStyle, f.MinimumSize, f.TopMost,
                          f.Region.Clone() if f.Region else None, f.webview.ZoomFactor,
                          settings.IsZoomControlEnabled)
        self.changing = True
        f.SuspendLayout()
        try:
            f.WindowState = FormWindowState.Normal
            f.MinimumSize = Size.Empty
            if self.frame and not self.frame.IsFloating:
                self.frame.Compact(True)
            f.FormBorderStyle = getattr(FormBorderStyle, 'None')
            settings.IsZoomControlEnabled = False
            f.webview.ZoomFactor = 1.0
            # A real window region also makes the transparent corners click-through.
            radius = (bounds[3] + 1) // 2 if state == 'mini' else round(24 * scale)
            if glide:
                notice = self.current and self.current[0] != 'open' and state != 'open'
                self._glide(bounds, radius, .20 if notice else .30 if state == 'open' else .26)
            else:
                self._shape(bounds, radius)
            f.TopMost = self.owner._pinned = pin
            self.current = (state, corner, pin, size)
        finally:
            f.ResumeLayout(True)
            self.changing = False
        if not glide:
            self._settled()


def _amsi_scan(data: bytes) -> str:
    """One in-memory scan via the Windows registered antimalware provider."""
    if sys.platform != 'win32' or not 0 < len(data) <= MAX_ATTACHMENT:
        return 'unavailable'
    # LOAD_LIBRARY_SEARCH_SYSTEM32, never resolve an app-local copy of AMSI.
    lib = ctypes.WinDLL('amsi.dll', winmode=0x800)
    handle, text = ctypes.c_void_p, ctypes.c_wchar_p
    lib.AmsiInitialize.argtypes = [text, ctypes.POINTER(handle)]
    lib.AmsiInitialize.restype = ctypes.c_long
    lib.AmsiUninitialize.argtypes = [handle]
    lib.AmsiUninitialize.restype = None
    lib.AmsiScanBuffer.argtypes = [handle, handle, ctypes.c_ulong, text,
                                   handle, ctypes.POINTER(ctypes.c_uint)]
    lib.AmsiScanBuffer.restype = ctypes.c_long
    context = handle()
    if lib.AmsiInitialize('MakeRealm Link', ctypes.byref(context)) != 0 or not context.value:
        return 'unavailable'
    try:
        result = ctypes.c_uint(0xFFFFFFFF)
        # Supply the full length, including embedded NUL bytes in binary files.
        buffer = ctypes.c_char_p(data)
        hr = lib.AmsiScanBuffer(context, buffer, len(data), 'attachment',
                                None, ctypes.byref(result))
        if hr != 0 or result.value == 0xFFFFFFFF:
            return 'unavailable'
        if 0x4000 <= result.value <= 0x4FFF or result.value >= 0x8000:
            return 'blocked'
        return 'clean' if result.value in (0, 1) else 'unavailable'
    finally:
        lib.AmsiUninitialize(context)


def alert(text, question=False):
    flags = (0x124 if question else 0x40) | 0x40000
    return ctypes.windll.user32.MessageBoxW(0, text, TITLE, flags) == 6


def address(value):
    value = value.strip().rstrip('/')
    if value.lower() == 'cloud':
        return CLOUD
    if value.lower() in ('local', LOCAL):
        return LOCAL
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?', value):
        raise ValueError
    parsed = urlsplit(value)
    if not parsed.hostname or parsed.port == 0:
        raise ValueError
    return value.lower()


def _open_desk():
    """Open a fixed public page. No invitation, endpoint, profile or bridge is passed."""
    try:
        os.startfile(DESK, 'open')
        return True
    except OSError:
        return False


def _chat_page(url, home):
    """Only the chat document may call native controls, including before sign-in."""
    if not isinstance(url, str) or not url or any(c in url for c in '\r\n\t\\'):
        return False
    try:
        page = urlsplit(url)
    except ValueError:
        return False
    return (page.scheme + '://' + page.netloc == home and page.path in ('', '/', '/index.html')
            and not page.username and not page.password)


class Desktop:
    def __init__(self, home, instance=None, login_mode=None):
        self._login_mode = login_mode
        self._login_timer = None
        self._instance = instance
        self._tray = self._frame = self._updates = None
        self.home = home
        self._busy = threading.Lock()
        self._scanning = threading.Lock()
        self._pinned = False
        self._floating = None

    def _bind_bridge(self):
        # WinForms invokes before_show on the UI thread, ahead of the first
        # WebView2 navigation. Login redirects can load without Python access.
        form = window.native
        form.webview.NavigationStarting += self._navigating
        form.webview.NavigationCompleted += self._loaded
        from System.Windows.Forms import Timer
        self._reader_timer = Timer()
        self._reader_timer.Interval = 1100
        self._reader_timer.Tick += self._read_if_due
        self._reader_task = None
        form.FormClosed += self._dispose_reader
        self._reader_timer.Start()
        if self._instance:
            self._tray = TrayHost(form, self._instance, self._restore_from_tray, self._show_updates, self._show_startup)
        self._frame = window_frame.install(form, self._caption, background=self._tray is not None)
        if self._tray:
            from desktop_updates import Updates
            self._updates = Updates(HOME, form, self._frame, self._tray, startup=self.home == CLOUD)
            self._updates.bind()
            if self._login_mode in ('tray','float'):
                from System.Windows.Forms import Timer
                self._login_timer = Timer()
                self._login_timer.Interval = 1200
                self._login_timer.Tick += self._check_login
                form.FormClosed += self._end_login
                self._login_timer.Start()

    def _check_login(self, *_):
        # A missing notification area must never strand a hidden client.
        if not self._tray._can_hide():
            self._end_login()
            self._tray.show()
        elif self._login_timer.Interval == 1200 and self._login_mode in ('float','pending'):
            self._login_timer.Interval = 20000
        else:
            self._end_login()

    def _end_login(self, *_):
        self._login_mode = None
        if self._login_timer:
            self._login_timer.Stop()
            self._login_timer.Dispose()
            self._login_timer = None

    def _show_startup(self):
        if self._updates:
            self._updates.show_startup()

    def _show_updates(self):
        if self._updates:
            self._updates.show()

    def _trusted_view(self):
        view = window.native.webview
        if view.Source and _chat_page(str(view.Source.AbsoluteUri), self.home):
            return view.CoreWebView2

    def _dispose_reader(self, *_):
        self._reader_timer.Stop()
        self._reader_timer.Dispose()

    def _read_if_due(self, *_):
        # A hidden WebView may throttle JS timers. Wake only the trusted
        # document's existing reader, never pass conversation data to Python.
        try:
            if self._reader_task is not None and not self._reader_task.IsCompleted:
                return
            view = self._trusted_view()
            if view:
                self._reader_task = view.ExecuteScriptAsync("window.__linkReaderTick?.()")
        except Exception:
            self._reader_task = None  # navigation or WebView teardown

    def _loaded(self, sender, args):
        view = self._trusted_view()
        if view and args.IsSuccess and self._frame:
            code = (BASE / 'desktop' / 'shell.js').read_text(encoding='utf8')
            view.ExecuteScriptAsync(code)
        elif self._frame:
            self._frame.Page(False, False, 0)

    def _restore_from_tray(self):
        self._end_login()
        if self._floating and self._floating.saved:
            self._floating.restore()
        self._caption('restore')

    def _caption(self, name):
        # These commands come only from the local WinForms controls. No
        # arbitrary text, URL, native handles or generic execute entry point.
        if name == 'menu' and self._tray:
            self._tray.menu()
            return
        if name == 'updates':
            self._show_updates()
            return
        scripts = {
            'float': "if(!document.documentElement.dataset.float) window.FloatLink?.toggle()",
            'expand': "if(document.documentElement.dataset.float==='mini') document.getElementById('floatExpand')?.click()",
            'restore': """if(document.documentElement.dataset.float){
              document.getElementById(document.documentElement.dataset.float==='open'?
              'floatRestore':'floatRestoreMini')?.click()}""",
        }
        pointer = name.endswith('-pointer') or name == 'float'
        name = name.removesuffix('-pointer')
        view = self._trusted_view()
        if view and name in scripts:
            # Wake the WebView before triggering its normal button. Opening
            # a hidden page synchronously would bypass its motion preference.
            inactive = self._floating and self._frame and self._frame.IsLayered
            if inactive:
                self._floating.reveal()
            cue = "document.documentElement.toggleAttribute('data-link-pointer',%s);" % (
                'true' if pointer else 'false')
            invoke = scripts[name]
            if inactive:
                invoke = "requestAnimationFrame(()=>{%s});" % invoke
            view.ExecuteScriptAsync(cue + invoke)

    def desktop_state(self, dark, ready, count):
        """Theme and an aggregate unread count. Never accept window commands."""
        if (not self._frame or type(dark) is not bool or type(ready) is not bool or
                type(count) is not int or not 0 <= count <= 100 or not self._chat()):
            return False
        from System import Action
        def update():
            if self._trusted_view():
                self._frame.Page(dark, ready, count if ready else 0)
                if ready and self._login_mode == 'float':
                    if window.native.Visible:
                        self._end_login()
                    else:
                        self._login_mode = 'pending'
                        self._caption('float')
                if self._updates and self._updates.sheet:
                    self._updates.sheet.render(self._updates.model())
        window.native.BeginInvoke(Action(update))
        return True

    def park_float(self):
        """Only the expanded, trusted chat surface can put itself in the tray."""
        if not self._tray or not self._floating or not self._chat():
            return False
        from System import Action
        def park():
            mode = self._floating.current
            if mode and mode[0] == 'open' and self._trusted_view():
                window.native.Close()
        window.native.BeginInvoke(Action(park))
        return True

    def _navigating(self, sender, args):
        try:
            sender.CoreWebView2.Settings.IsWebMessageEnabled = _chat_page(str(args.Uri), self.home)
        except Exception:
            # Never load another document with the previous page's permissions.
            args.Cancel = True

    def _chat(self):
        try:
            return _chat_page(window.get_current_url(), self.home)
        except Exception:
            return False

    def open_desk(self):
        return self._chat() and _open_desk()

    def prepare_wake(self):
        if not self._chat() or self.home != CLOUD:
            return dict(ok=False, error='仅支持官方聊天页面。')
        import wake_browser
        result = wake_browser.prepare(BASE, HOME)
        # Do not expose the Windows user profile path to the online document.
        return dict(ok=result['ok'], error=result['error'])

    def open_responder(self):
        return self._chat() and self.home == CLOUD and self._spawn_reader()

    def pair_responder(self, text):
        if not self._chat() or self.home != CLOUD:
            return False
        from responder import invitation
        try:
            invitation(text)
            data = text.encode('utf-8')
            return len(data) <= 64000 and self._spawn_reader(data)
        except (ValueError, TypeError, UnicodeError):
            return False

    def _resume_reader(self):
        if not self._instance or self.home != CLOUD:
            return
        try:
            from responder_ui import can_auto_restore
            if can_auto_restore() and not stop.is_set():
                self._spawn_reader(resume=True)
        except Exception:
            return  # Locked, paused and unavailable profiles stay offline.

    def _spawn_reader(self, data=None, resume=False):
        try:
            # Never put invitation data on the clipboard, in argv or in a file.
            args = [sys.executable]
            allowed = {'SYSTEMROOT', 'WINDIR', 'LOCALAPPDATA', 'APPDATA', 'PATH', 'USERPROFILE',
                       'TEMP', 'TMP', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
                       'PROGRAMW6432', 'SYSTEMDRIVE', 'HOMEDRIVE', 'HOMEPATH', 'COMSPEC',
                       'USERNAME', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'}
            if not getattr(sys, 'frozen', False):
                allowed.update({'PYTHONPATH', 'PYTHONUTF8'})
            env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
            if getattr(sys, 'frozen', False):
                env['PYINSTALLER_RESET_ENVIRONMENT'] = '1'
            else:
                args.append(str(BASE / 'app.py'))
            flag = '--responder-invite' if data else '--responder-resume' if resume else '--responder'
            child = subprocess.Popen(args + [flag], cwd=BASE, env=env, close_fds=True,
                                     stdin=subprocess.PIPE if data else subprocess.DEVNULL)
            if data:
                with child.stdin as pipe:
                    pipe.write(data)
            return True
        except OSError:
            return False

    def float_mode(self, state, corner, pin, size):
        return self._float_mode(state, corner, pin, size, False)

    def float_glide(self, state, corner, pin, size):
        return self._float_mode(state, corner, pin, size, True)

    def _float_mode(self, state, corner, pin, size, glide):
        """Only allow preset window geometry, never arbitrary coordinates or handles."""
        if (not isinstance(state, str) or (state != 'full' and state not in FLOAT_SIZES)
                or corner not in ('br', 'bl', 'tr', 'tl') or type(pin) is not bool
                or size not in FLOAT_PRESETS):
            return {'ok': False, 'error': '请选择有效的悬浮窗尺寸和位置。'}
        denied = {'ok': False, 'error': '请返回可信的聊天页面再切换悬浮窗。'}
        failed = {'ok': False, 'error': '暂时无法切换悬浮窗，请还原窗口后重试。'}
        try:
            if not self._chat():
                return denied
            from System import Action
            form = window.native
            result = {}

            def change():
                try:
                    if not _chat_page(str(form.webview.Source.AbsoluteUri), self.home):
                        result.update(denied)
                        return
                    if self._floating is None:
                        self._floating = _FloatingWindow(form, self)
                    startup = self._login_mode == 'pending' and state == 'mini' and not form.Visible
                    self._floating.apply(state, corner, pin, size, glide and not startup)
                    if startup:
                        self._end_login()
                        form.Show()
                    result.update(ok=True, state=state)
                except Exception:
                    if self._floating is not None:
                        self._floating.restore()
                    result.update(failed)

            form.Invoke(Action(change))
            return result or failed
        except Exception:
            return failed

    def scan_attachment(self, encoded, byteLength):
        """Return only the status. No attachment paths, disk I/O, network calls or logging."""
        unavailable = {'status': 'unavailable'}
        if (not isinstance(encoded, str) or type(byteLength) is not int
                or not 0 < byteLength <= MAX_ATTACHMENT
                or len(encoded) != 4 * ((byteLength + 2) // 3)
                or not self._scanning.acquire(False)):
            return unavailable
        try:
            if not self._chat():
                return unavailable
            data = base64.b64decode(encoded, validate=True)
            if len(data) != byteLength:
                return unavailable
            return {'status': _amsi_scan(data)}
        except Exception:
            return unavailable
        finally:
            self._scanning.release()

    def pin(self):
        if not self._chat():
            return False
        # Dispatch asynchronously to the WebView2 UI thread.
        from System import Action
        form = window.native
        value = not self._pinned
        def update():
            if not _chat_page(str(form.webview.Source.AbsoluteUri), self.home):
                return
            form.TopMost = value
            if self._floating and self._floating.current:
                state, corner, _, size = self._floating.current
                self._floating.current = (state, corner, value, size)
        form.BeginInvoke(Action(update))
        self._pinned = value
        return value

    def switch_server(self):
        if not self._chat():
            return False
        if not self._busy.acquire(False):
            return False
        try:
            import clr
            clr.AddReference('Microsoft.VisualBasic')
            from Microsoft.VisualBasic import Interaction
            url = Interaction.InputBox('输入 cloud 使用造境互联云端，或输入团队 HTTPS 地址。\n按住 Shift 启动可用本机模式。切换不会迁移数据。', TITLE, self.home)
            if not url:
                return False
            try:
                target = address(url)
            except ValueError:
                alert('请输入完整的 HTTPS 地址，不带页面路径。例如 https://chat.example.com')
                return False
            if target == LOCAL and self.home != LOCAL:
                alert('请按住 Shift 重新启动以使用本机模式。')
                return False
            if target not in (LOCAL,CLOUD) and not alert('信任并打开该团队服务？\n\n' + target + '\n\n此服务提供网页并保存你的账号和消息。请确认地址来自群主。', True):
                return False
            if not self._chat():
                return False
            (HOME / 'endpoint.txt').write_text(target, encoding='utf8')
            self.home = target
            window.load_url(target)
            return True
        finally:
            self._busy.release()

    def agent_status(self, uid):
        if not self._chat():
            return dict(codex=False, openai=False, deepseek=False)
        return agent_bridge.status(window, self.home, HOME, uid)

    def agent_configure(self, uid, provider):
        if not self._chat():
            return {'ok': False, 'error': '请先返回聊天页面。'}
        return agent_bridge.configure(window, self.home, HOME, uid, provider, self._busy, stop)

    def agent_ask(self, uid, provider, prompt):
        if not self._chat():
            raise agent_bridge.AgentError('请先返回聊天页面。')
        return agent_bridge.ask(window, self.home, HOME, uid, provider, prompt, self._busy, stop)

    def ask(self, prompt):
        # Older web clients still require a current signed-in account and
        # confirmation of the complete text in a separate native window.
        if not self._chat():
            raise agent_bridge.AgentError('请先返回聊天页面。')
        return agent_bridge.ask(window, self.home, HOME, None, 'codex', prompt, self._busy, stop, legacy=True)


async def serve(ready, errors, mock=None):
    if mock is not None:
        async def blank(request):
            return web.Response(text='<!doctype html><title>Local window check</title>',
                                content_type='text/html',
                                headers={'Content-Security-Policy': "default-src 'none'"})
        site_app = web.Application()
        site_app.router.add_get('/', blank)
    else:
        site_app = server.create_app(data=HOME/'data', webroot=BASE/'web')
    runner = web.AppRunner(site_app, access_log=None)
    try:
        await runner.setup()
        await web.TCPSite(runner, '127.0.0.1', 0 if mock is not None else 8765).start()
        if mock is not None:
            mock.append('http://127.0.0.1:%d' % runner.addresses[0][1])
    except Exception as exc:
        errors.append(exc)
        ready.set()
        return
    ready.set()
    try:
        while not stop.is_set():
            await asyncio.sleep(0.25)
    finally:
        await runner.cleanup()


def _check_floating():
    """Smoke-test the packaged JS bridge and WinForms on an isolated hidden page."""
    from System import Action
    from System.Windows.Forms import Screen

    def inspect():
        data = {}
        def read():
            b = form.Bounds
            region = form.Region
            s = Screen.FromHandle(form.Handle).WorkingArea
            data.update(rect=(b.X, b.Y, b.Width, b.Height), minimum=(form.MinimumSize.Width, form.MinimumSize.Height),
                        state=str(form.WindowState), can_zoom=form.webview.CoreWebView2.Settings.IsZoomControlEnabled,
                        style=str(form.FormBorderStyle), pinned=form.TopMost, scale=form._scale,
                        area=(s.X, s.Y, s.Width, s.Height), zoom=form.webview.ZoomFactor,
                        caption=form.webview.Top, client=(form.ClientSize.Width, form.ClientSize.Height),
                        view=(form.webview.Width, form.webview.Height),
                        round=bool(region and region.IsVisible(b.Width//2, b.Height//2) and not region.IsVisible(0, 0)))
        form.Invoke(Action(read))
        return data

    def prepare():
        # WebView2 may defer resize in a hidden parent. Allow layout with a
        # fully transparent, non-activating window and no taskbar entry.
        form.Opacity = 0
        form.ShowInTaskbar = False
        form.Show()

    for _ in range(80):
        if window.evaluate_js("!!window.pywebview?.api?.float_mode"):
            break
        stop.wait(.1)
    else:
        return False
    form = window.native
    form.Invoke(Action(prepare))
    before = inspect()
    if getattr(sys, 'frozen', False) and (before['caption'] < 30 or
            not window.evaluate_js("!!(window.__linkFrameReady && window.pywebview.api.desktop_state)")):
        return False
    for state, corner, pin, size in [('mini', 'br', True, 'medium'), ('mini', 'tl', False, 'small'),
                                     ('mini', 'bl', True, 'large'), ('alert', 'bl', False, 'large'),
                                     ('open', 'tr', True, 'small'), ('open', 'br', True, 'medium'),
                                     ('open', 'tl', False, 'large'),
                                     ('full', 'br', True, 'medium')]:
        result, done = [], threading.Event()
        def received(value):
            result.append(value)
            done.set()
        window.evaluate_js("window.pywebview.api.float_mode('%s','%s',%s,'%s')" %
                           (state, corner, str(pin).lower(), size), callback=received)
        if not done.wait(6) or result != [{'ok': True, 'state': state}]:
            return False
        actual = inspect()
        if state == 'full':
            return actual == before
        expected = _float_bounds(before['area'], before['scale'], state, corner, size)
        if (actual['rect'] != expected or actual['pinned'] != pin or not actual['round']
                or actual['caption'] != 0 or actual['client'] != expected[2:] or actual['view'] != expected[2:]
                or actual['style'] != 'None' or actual['minimum'] != (0, 0) or actual['can_zoom']):
            return False
        for _ in range(30):
            width, height, ratio = window.evaluate_js('[innerWidth,innerHeight,devicePixelRatio]')
            if all(abs(v * ratio - d) <= max(1.1, ratio/2 + .1) for v, d in zip((width, height), expected[2:])):
                break
            stop.wait(.05)
        else:
            return False
    return False


def _read_invite():
    # Windowed PyInstaller applications have no sys.stdin. Read only the
    # anonymous pipe passed by the launching desktop process.
    import msvcrt
    from ctypes import wintypes
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.GetStdHandle.restype = wintypes.HANDLE
    kernel.GetFileType.argtypes = [wintypes.HANDLE]
    handle = kernel.GetStdHandle(-10)
    if not handle or kernel.GetFileType(handle) != 3:
        raise ValueError()
    with os.fdopen(msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY), 'rb') as pipe:
        raw = pipe.read(64001)
    if not raw or len(raw) > 64000:
        raise ValueError()
    text = raw.decode('utf8')
    from responder import invitation
    invitation(text)
    return text


def main(check=False, float_test=False):
    global window
    if sys.argv[1:] == ['--wake-test']:
        import wake_browser
        with tempfile.TemporaryDirectory() as folder:
            result = wake_browser._export(BASE, Path(folder))
            return 0 if (result / 'manifest.json').is_file() else 6
    if sys.argv[1:] == ['--responder-network-test']:
        from responder import check_network
        return 0 if check_network() else 6
    if any(arg in ('--responder', '--responder-test', '--responder-network-test', '--responder-invite', '--responder-resume') for arg in sys.argv[1:]):
        if len(sys.argv) != 2:
            return 2
        from responder_ui import launch, ProfileError
        try:
            if sys.argv[1] == '--responder-invite':
                return launch(invitation_text=_read_invite())
            if sys.argv[1] == '--responder-resume':
                from responder_ui import can_auto_restore
                if not can_auto_restore():
                    return 0
            return launch(test=sys.argv[1] == '--responder-test')
        except ValueError:
            return 2
        except (OSError, ProfileError) as exc:
            if sys.argv[1] != '--responder-test':
                alert(str(exc) if isinstance(exc, ProfileError) else '请检查应答器档案目录和系统权限。')
            return 5
    if '--desk' in sys.argv[1:]:
        if sys.argv[1:] != ['--desk']:
            return 2
        if _open_desk():
            return 0
        alert('无法打开默认浏览器。请在浏览器中打开临时协助页面。\n\n' + DESK)
        return 4
    HOME.mkdir(parents=True, exist_ok=True)
    login_mode = None
    if sys.argv[1:] == ['--login-start']:
        from startup_pref import read
        pref = read(HOME)
        if not pref['enabled']:
            return 0
        login_mode = pref['mode']
    instance = None
    if not check:
        try:
            instance = ChatInstance(HOME, wake=login_mode is None)
        except OSError:
            alert('无法访问本机窗口。请稍后重新打开 MakeRealm Link。')
            return 1
        if not instance.primary:
            return 0
    try:
        return _chat_main(check, float_test, instance, login_mode)
    finally:
        if instance:
            instance.close()


def _chat_main(check, float_test, instance, login_mode=None):
    global window
    try:
        home = address((HOME/'endpoint.txt').read_text(encoding='utf8'))
    except (OSError, ValueError):
        home = CLOUD
    if check or (not login_mode and ctypes.windll.user32.GetAsyncKeyState(0x10) & 0x8000):
        home = LOCAL
    if '--cloud-test' in sys.argv:
        home = CLOUD
    ready, errors = threading.Event(), []
    mock = [] if float_test else None
    worker = threading.Thread(target=lambda: asyncio.run(serve(ready, errors, mock)), daemon=True)
    if home == LOCAL:
        worker.start()
    if home == LOCAL and (not ready.wait(12) or errors):
        if check:
            return 2
        alert('无法启动本机服务。请检查是否已打开 MakeRealm Link、端口 8765 是否空闲，以及数据目录是否可写。')
        return
    if float_test:
        home = mock[0]
    webview.settings['ALLOW_DOWNLOADS'] = True
    window_frame.dpi_aware()
    bridge = Desktop(home, instance, login_mode)
    window = webview.create_window(TITLE, home, js_api=bridge, hidden=check or login_mode in ('tray','float'), focus=not float_test,
                                   width=1050, height=750,
                                   min_size=(380,520), shadow=False, background_color='#f5f5f7')
    window.events.before_show += bridge._bind_bridge
    passed = threading.Event()
    def verify():
        try:
            if float_test:
                if _check_floating():
                    passed.set()
                return
            # pywebview starts this callback before it constructs the form.
            # Do not evaluate the native state until the document is ready.
            for _ in range(80):
                if not window.evaluate_js("!!(document.querySelector('#register') && window.pywebview?.api?.ask && !document.querySelector('#access').hidden)"):
                    stop.wait(.1)
                    continue
                if ((bridge._frame is None and not getattr(sys, 'frozen', False)) or
                        (bridge._frame is not None and window.evaluate_js("window.__linkFrameReady===true"))):
                    passed.set()
                    break
                stop.wait(.1)
        finally:
            window.destroy()
    try:
        webview.start(verify if check else bridge._resume_reader, gui='edgechromium', private_mode=check, storage_path=str(HOME/'WebView'),
                      icon=str(BASE/'Link.ico'))
    finally:
        stop.set()
        if worker.is_alive():
            worker.join(4)
    return 0 if not check or passed.is_set() else 3


if __name__ == '__main__':
    if sys.argv[1:] in (['--self-test'],['--cloud-test'],['--float-test']):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            HOME = Path(tmp)
            sys.exit(main(True, '--float-test' in sys.argv))
    else:
        sys.exit(main())
