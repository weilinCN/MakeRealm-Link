"""User-initiated desktop updates. No command is exposed to the chat website.

Only the embedded, network-free update sheet can request a download or install.
All status transitions happen on the WinForms UI thread. A new sheet cannot
reuse an old sheet's commands. The only automatic network request is for the
signed public version listing, once per app launch if enabled.
"""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import threading
from time import monotonic

import update_feed as feed
import window_frame
import startup_pref


ROOT = Path(__file__).resolve().parent
BUSY = {'checking', 'downloading', 'cancelling', 'verifying'}
SOURCE = ROOT / 'desktop' / 'update.html'
EXE_NAME = 'MakeRealmLink.exe'


def _installed():
    if not getattr(sys, 'frozen', False):
        return False
    path = Path(os.environ['LOCALAPPDATA']) / 'Programs' / 'MakeRealmLink' / EXE_NAME
    return Path(sys.executable) == path


def _responder_open():
    from System.Diagnostics import Process
    current = Path(sys.executable)
    for item in Process.GetProcessesByName(current.stem):
        try:
            if (item.Id != os.getpid() and item.MainWindowTitle == '通用应答器 · MakeRealm Link'
                    and Path(str(item.MainModule.FileName)) == current):
                return True
        except Exception:
            # Setup independently waits for all processes at the target path.
            continue
        finally:
            item.Dispose()
    return False


def _launch(release, path, installed):
    # Keep the exact executable open with no write or delete sharing from
    # verification through CreateProcess. Never run via a shell or a URL.
    from System.IO import FileAccess, FileMode, FileShare, FileStream
    if not release.newer:
        raise feed.UpdateError('此版本无需安装。')
    lock = FileStream(str(path), FileMode.Open, FileAccess.Read, FileShare.Read)
    try:
        feed.verify_installer(release, path)
        flags = ['--update-installed'] if installed else []
        allowed = {'SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','PATH','LOCALAPPDATA','APPDATA',
                   'PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','USERPROFILE',
                   'USERNAME','USERDOMAIN','TEMP','TMP','HOMEDRIVE','HOMEPATH','OS','COMPUTERNAME',
                   'NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PUBLIC','ALLUSERSPROFILE'}
        env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
        env['PYINSTALLER_RESET_ENVIRONMENT'] = '1'
        subprocess.Popen([str(path), *flags], cwd=str(path.parent), close_fds=True, env=env)
    finally:
        lock.Dispose()


def _safe_dir(path):
    path.mkdir(parents=True, exist_ok=True)
    if not path.is_dir() or getattr(path.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise OSError('unsafe update cache')


class Updates:
    _serializable = False

    def __init__(self, root, form, frame, tray, startup=True, installed=None):
        self.home = Path(root)
        self.form, self.frame, self.tray = form, frame, tray
        self.installed = _installed() if installed is None else installed
        self.path = self.release = self.sheet = self.temp = self.timer = None
        self.phase, self.message = 'idle', ''
        self.page, self.login = 'updates', None
        self.progress = 0
        self.cancel = threading.Event()
        self.finished = False
        self.setting = self.home / 'check-updates.txt'
        try:
            self.auto = self.setting.read_text(encoding='ascii').strip() == 'yes'
        except (OSError, UnicodeError):
            self.auto = bool(startup and self.installed)

    def bind(self):
        self.form.FormClosed += self._closed
        self.form.VisibleChanged += self._visibility
        self._publish()
        if self.auto:
            from System.Windows.Forms import Timer
            self.timer = Timer()
            self.timer.Interval = 3800
            self.timer.Tick += self._startup
            self.timer.Start()

    def _startup(self, *_):
        self._stop_timer()
        if not self.finished and self.auto and self.phase == 'idle':
            self.check()

    def _stop_timer(self):
        if self.timer is not None:
            self.timer.Stop()
            self.timer.Dispose()
            self.timer = None

    def _visibility(self, *_):
        if not self.form.Visible and self.sheet:
            self.sheet.close()

    def _closed(self, *_):
        self.finished = True
        self.cancel.set()
        self._stop_timer()
        if self.phase != 'verifying' and self.phase not in ('downloading','cancelling'):
            self._clear_cache()

    def _clear_cache(self):
        if self.temp is not None:
            self.temp.cleanup()
        self.path = self.temp = None

    def _ui(self, func):
        if self.finished:
            return
        try:
            from System import Action
            self.form.BeginInvoke(Action(lambda: None if self.finished else func()))
        except Exception:
            if not self.finished:
                raise

    def _state(self, phase, message=''):
        self.phase, self.message = phase, message
        self._publish()

    def model(self):
        r = self.release
        return {'page': self.page, 'login': self.login, 'phase': self.phase, 'current': feed.CURRENT, 'version': r.version if r else '',
                'newer': bool(r and r.newer), 'size': r.size if r else 0,
                'notes': r.notes if r else (), 'progress': self.progress,
                'auto': self.auto, 'message': self.message, 'portable': not self.installed,
                'dark': bool(self.frame and self.frame.IsDark)}

    def _publish(self):
        if self.finished:
            return
        model = self.model()
        if self.frame:
            self.frame.VersionStatus(feed.CURRENT, model['newer'])
        if self.sheet:
            self.sheet.render(model)

    def show_startup(self):
        self._show('startup')

    def show(self):
        self._show('updates')

    def _show(self, page):
        if self.finished:
            return
        self.page = page
        if page == 'startup':
            self.login = startup_pref.read(self.home)
        else:
            self._stop_timer()
        if self.sheet:
            self.sheet.focus()
            if page == 'updates' and self.phase == 'idle':
                self.check()
            else:
                self._publish()
            return
        try:
            self.sheet = UpdateSheet(self)
            self.sheet.open()
        except Exception:
            if self.sheet:
                self.sheet.close()
            self.sheet = None
            from System.Windows.Forms import MessageBox
            MessageBox.Show(self.form,'暂时无法打开桌面设置，请重试。','MakeRealm Link')
            return
        if page == 'updates' and self.phase not in BUSY | {'ready','blocked','available'}:
            self.check()
        else:
            self._publish()

    def _toggle(self):
        try:
            self.setting.write_text('no' if self.auto else 'yes',encoding='ascii')
            self.auto = not self.auto
        except OSError:
            self.message = '无法保存设置，请检查本机数据目录。'
        self._publish()

    def command(self, cmd):
        if self.finished:
            return
        if cmd == 'ready':
            self._publish()
        elif cmd in ('updates','startup') and self.sheet:
            self._show(cmd)
        elif cmd in ('login-on','login-off','tray','float','main'):
            if (self.sheet and self.page == 'startup' and self.login and
                    self.login['available'] and self.phase != 'verifying'):
                # Changing a display preference cannot undo a separate opt-out.
                self.login = startup_pref.read(self.home)
                enabled = self.login['enabled']
                mode = self.login['mode']
                if cmd in ('login-on','login-off'):
                    enabled = cmd == 'login-on'
                else:
                    mode = cmd
                self.login = startup_pref.save(self.home, enabled, mode)
                self._publish()
        elif cmd == 'toggle' and self.phase != 'verifying':
            self._toggle()
        elif cmd == 'later' and self.phase != 'verifying' and self.sheet:
            self.sheet.close()
        elif cmd == 'check' and self.phase in ('current','ahead','error','idle'):
            self.check()
        elif cmd == 'download' and self.phase == 'available' and self.release and self.release.newer:
            self.download()
        elif cmd == 'cancel' and self.phase == 'downloading':
            self.cancel.set()
            self._state('cancelling','正在清理本次下载。')
        elif cmd == 'apply' and self.phase in ('ready','blocked') and self.path and self.release and self.release.newer:
            self.apply()

    def check(self):
        if self.phase in BUSY:
            return
        self.release = None
        self._clear_cache()
        self._state('checking','正在从 MakeRealm Link 的 GitHub 仓库获取版本信息。')
        def checked(release):
            self.release = release
            if release.newer:
                self._state('available')
            elif release.version == feed.CURRENT:
                self._state('current')
            else:
                self._state('ahead','当前安装的版本高于公开版本，无需降级。')
        def read():
            try:
                release = feed.get_release()
            except feed.UpdateError as exc:
                self._ui(lambda msg=str(exc):self._state('error',msg))
            except Exception:
                self._ui(lambda:self._state('error','暂时无法检查版本，请稍后重试。'))
            else:
                self._ui(lambda:checked(release))
        threading.Thread(target=read,daemon=True,name='Link version check').start()

    def download(self):
        self._clear_cache()
        self.progress = 0
        self.cancel.clear()
        release = self.release
        self._state('downloading','正在下载安装包。')
        def tick(done, total):
            self.progress = round(done * 100 / total,1)
            self.message = '%.1f MB / %.1f MB　·　%d%%' % (done/1048576,total/1048576,self.progress)
            self._publish()
        def complete(folder, path):
            if self.cancel.is_set():
                folder.cleanup()
                self._state('available','已取消下载。')
                return
            self.temp, self.path = folder, path
            self._state('ready',('签名和文件校验通过。请先保存草稿并关闭独立应答器。更新会重启聊天窗口，保留本机账号资料。'
                                  if self.installed else '签名和文件校验通过。便携版需要手动安装，旧窗口不会自动关闭。'))
        def fetch():
            last = 0
            def progress(done,total):
                nonlocal last
                now=monotonic()
                if now-last>=.1 or done==total:
                    last=now
                    self._ui(lambda:tick(done,total) if self.phase=='downloading' else None)
            tmp = None
            try:
                cache = self.home / 'updates'
                _safe_dir(cache)
                tmp = tempfile.TemporaryDirectory(prefix='Link-',dir=cache,ignore_cleanup_errors=True)
                path = feed.fetch_installer(release,Path(tmp.name),progress,self.cancel.is_set)
            except feed.UpdateCancelled:
                self._ui(lambda:self._state('available','已取消下载。'))
            except feed.UpdateError as exc:
                self._ui(lambda msg=str(exc):self._state('error',msg))
            except Exception:
                self._ui(lambda:self._state('error','下载失败，请检查网络及本机可用空间。'))
            else:
                self._ui(lambda:complete(tmp,path))
        threading.Thread(target=fetch,daemon=True,name='Link update download').start()

    def apply(self):
        if self.installed and _responder_open():
            self._state('blocked','请先关闭独立的 MakeRealm Link 自动应答器，再重试。')
            return
        self._state('verifying','正在重新核对安装包和发布签名。')
        try:
            _launch(self.release,self.path,self.installed)
        except feed.UpdateError as exc:
            self._clear_cache()
            self._state('error',str(exc))
        except Exception:
            self._state('blocked','无法打开安装器。请检查本机权限，或关闭占用安装包的程序后重试。')
        else:
            if self.sheet:
                self.sheet.close()
            if self.installed:
                # The installer waits for a normal shutdown, including cleanup
                # of the one-file launcher. A regular Close() would only hide.
                self.tray.exit()
            else:
                self._state('ready','安装器已打开。请在安装完成后启动已安装的版本。')


class UpdateSheet:
    """A separate native window with only one bundled, opaque-origin document."""
    _serializable = False

    def __init__(self, owner):
        self.owner = owner
        self.form = self.view = self.frame = None
        self.ready = False
        self.html = SOURCE.read_text(encoding='utf8')
        self.expected = 'data:text/html;charset=utf-8;base64,' + base64.b64encode(self.html.encode()).decode('ascii')

    def open(self):
        import System.Windows.Forms as ui
        from System.Drawing import Size, Point
        from Microsoft.Web.WebView2.WinForms import WebView2
        parent=self.owner.form
        self.form=f=ui.Form()
        f.Text='MakeRealm Link  ·  桌面设置'
        f.Icon=parent.Icon
        f.StartPosition=ui.FormStartPosition.Manual
        f.ShowInTaskbar=False
        f.FormClosed+=self._closed
        self.view=v=WebView2()
        v.Dock=ui.DockStyle.Fill
        v.AllowExternalDrop=False
        f.Controls.Add(v)
        area=ui.Screen.FromHandle(parent.Handle).WorkingArea
        scale=parent._scale or 1
        f.MinimumSize=Size(min(area.Width,round(378*scale)),min(area.Height,round(410*scale)))
        f.Size=Size(min(area.Width,round(468*scale)),min(area.Height,round(526*scale)))
        x=max(area.Left,min(area.Right-f.Width,parent.Left+(parent.Width-f.Width)//2))
        y=max(area.Top,min(area.Bottom-f.Height,parent.Top+(parent.Height-f.Height)//2))
        f.Location=Point(x,y)
        self.frame=window_frame.install(f,dark=self.owner.model()['dark'],view=v)
        v.DefaultBackgroundColor=f.BackColor
        v.CoreWebView2InitializationCompleted+=self._init
        v.NavigationStarting+=self._navigation
        v.NavigationCompleted+=self._complete
        v.EnsureCoreWebView2Async(parent.webview.CoreWebView2.Environment)
        f.Show(parent)

    def _init(self, sender, args):
        if self.owner.sheet is not self:
            return
        if not args.IsSuccess:
            self._failure()
            return
        core=sender.CoreWebView2
        core.Settings.IsWebMessageEnabled=True
        core.Settings.AreDevToolsEnabled=False
        core.Settings.AreDefaultContextMenusEnabled=False
        core.Settings.AreHostObjectsAllowed=False
        core.Settings.IsStatusBarEnabled=False
        core.Settings.AreDefaultScriptDialogsEnabled=False
        core.Settings.IsZoomControlEnabled=False
        core.NewWindowRequested+=self._block
        core.WebMessageReceived+=self._receive
        core.NavigateToString(self.html)

    def _failure(self):
        from System.Windows.Forms import MessageBox
        self.close()
        MessageBox.Show(self.owner.form,'无法加载桌面设置，请检查 WebView2。','MakeRealm Link')

    def _block(self,sender,args):
        args.Handled=True

    def _navigation(self,sender,args):
        if self.ready or str(args.Uri) not in ('about:blank',self.expected) or args.IsUserInitiated:
            args.Cancel=True

    def _complete(self,sender,args):
        if self.owner.sheet is not self or self.ready:
            return
        if not args.IsSuccess or str(sender.CoreWebView2.Source) not in ('about:blank',self.expected):
            self._failure()
            return
        self.ready=True
        self.render(self.owner.model())

    def _receive(self,sender,args):
        if (self.owner.sheet is not self or not self.ready or
                str(args.Source) not in ('about:blank',self.expected)):
            return
        try:
            cmd=args.TryGetWebMessageAsString()
        except Exception:
            return
        if cmd in ('check','download','toggle','later','cancel','apply','ready',
                   'updates','startup','login-on','login-off','tray','float','main'):
            from System import Action
            self.form.BeginInvoke(Action(lambda:self.owner.command(cmd) if self.owner.sheet is self else None))

    def render(self,model):
        if not self.ready or self.owner.sheet is not self or not self.form or self.form.IsDisposed:
            return
        core=self.view.CoreWebView2
        if core is not None and str(core.Source) in ('about:blank',self.expected):
            if self.frame:
                self.frame.Page(model['dark'],False,0)
            core.PostWebMessageAsJson(json.dumps(model,ensure_ascii=False))

    def focus(self):
        from System.Windows.Forms import FormWindowState
        if self.form.WindowState == FormWindowState.Minimized:
            self.form.WindowState=FormWindowState.Normal
        self.form.BringToFront()
        self.form.Activate()

    def close(self):
        if self.form and not self.form.IsDisposed:
            self.form.Close()

    def _closed(self,*_):
        self.ready=False
        if self.owner.sheet is self:
            self.owner.sheet=None
