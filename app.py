"""MakeRealm Link desktop. Shared HTTPS service by default, Shift for local use."""
import asyncio
import base64
import ctypes
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
from urllib.parse import urlsplit

import webview
from aiohttp import web
import engine
import server

HOME = Path(os.environ['LOCALAPPDATA']) / 'MakeRealmLink' / 'Realtime'
LOCAL = 'http://127.0.0.1:8765'
CLOUD = 'https://makerealm-link.pristinechant1.chatgpt.site'
BASE = Path(__file__).resolve().parent
TITLE = 'MakeRealm Link'
stop = threading.Event()
MAX_ATTACHMENT = 20 * 1024 * 1024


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


class Desktop:
    def __init__(self, home):
        self.home = home
        self._busy = threading.Lock()
        self._scanning = threading.Lock()
        self._pinned = False

    def scan_attachment(self, encoded, byteLength):
        """Return only the status. No attachment paths, disk I/O, network calls or logging."""
        unavailable = {'status': 'unavailable'}
        if (not isinstance(encoded, str) or type(byteLength) is not int
                or not 0 < byteLength <= MAX_ATTACHMENT
                or len(encoded) != 4 * ((byteLength + 2) // 3)
                or not self._scanning.acquire(False)):
            return unavailable
        try:
            if not window.get_current_url().startswith(self.home + '/'):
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
        if not (window.get_current_url() or '').startswith(self.home + '/'):
            return False
        # Dispatch asynchronously to the WebView2 UI thread.
        from System import Action
        form = window.native
        value = not self._pinned
        form.BeginInvoke(Action(lambda: setattr(form, 'TopMost', value)))
        self._pinned = value
        return value

    def switch_server(self):
        if not (window.get_current_url() or '').startswith(self.home + '/'):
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
            (HOME / 'endpoint.txt').write_text(target, encoding='utf8')
            self.home = target
            window.load_url(target)
            return True
        finally:
            self._busy.release()

    def ask(self, prompt):
        if not isinstance(prompt, str) or not 0 < len(prompt) <= 8000:
            raise ValueError('请缩短文字后重试')
        if not self._busy.acquire(False):
            raise RuntimeError('正在处理上一个请求')
        try:
            if not window.get_current_url().startswith(self.home + '/'):
                raise RuntimeError('请返回可信服务')
            if not alert('允许本次使用 Codex 生成草稿？\n\n将提交给已登录模型的文字共 %d 字，开头如下\n\n%s\n\n生成后由你审核发送。' % (len(prompt), prompt[:240]), True):
                return ''
            chunks = [dict(author='讨论', text=prompt[i:i+1800]) for i in range(0, len(prompt), 1800)]
            return engine.generate('群聊助理', '根据讨论撰写一条回复', chunks, stop)
        finally:
            self._busy.release()


async def serve(ready, errors):
    runner = web.AppRunner(server.create_app(data=HOME/'data', webroot=BASE/'web'), access_log=None)
    try:
        await runner.setup()
        await web.TCPSite(runner, '127.0.0.1', 8765).start()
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


def main(check=False):
    global window
    HOME.mkdir(parents=True, exist_ok=True)
    try:
        home = address((HOME/'endpoint.txt').read_text(encoding='utf8'))
    except (OSError, ValueError):
        home = CLOUD
    if check or ctypes.windll.user32.GetAsyncKeyState(0x10) & 0x8000:
        home = LOCAL
    if '--cloud-test' in sys.argv:
        home = CLOUD
    ready, errors = threading.Event(), []
    worker = threading.Thread(target=lambda: asyncio.run(serve(ready, errors)), daemon=True)
    if home == LOCAL:
        worker.start()
    if home == LOCAL and (not ready.wait(12) or errors):
        if check:
            return 2
        alert('无法启动本机服务。请检查是否已打开 MakeRealm Link、端口 8765 是否空闲，以及数据目录是否可写。')
        return
    webview.settings['ALLOW_DOWNLOADS'] = True
    window = webview.create_window(TITLE, home, js_api=Desktop(home), hidden=check, width=1050, height=750,
                                   min_size=(380,520), background_color='#f5f5f7')
    passed = threading.Event()
    def verify():
        try:
            for _ in range(80):
                if window.evaluate_js("!!(document.querySelector('#register') && window.pywebview?.api?.ask && !document.querySelector('#access').hidden)"):
                    passed.set()
                    break
                stop.wait(.1)
        finally:
            window.destroy()
    try:
        webview.start(verify if check else None, gui='edgechromium', private_mode=check, storage_path=str(HOME/'WebView'),
                      icon=str(BASE/'Link.ico'))
    finally:
        stop.set()
        if worker.is_alive():
            worker.join(4)
    return 0 if not check or passed.is_set() else 3


if __name__ == '__main__':
    if sys.argv[1:] in (['--self-test'],['--cloud-test']):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            HOME = Path(tmp)
            sys.exit(main(True))
    else:
        main()
