"""Windows-only integration check with a fresh loopback service and a temp WebView.
Run after compiling dist/LinkFrame.dll. It opens and closes a disposable window.
No external account, local chat profile or installed copy of Link is used.
"""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import traceback
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app
import server
import update_feed as feed
import webview
from aiohttp import web
from tray_host import ChatInstance
from window_frame import dpi_aware

ready, passed = threading.Event(), threading.Event()
addresses = []
pics = os.environ.get('MRL_QA_PICS')


async def serve():
    runner = web.AppRunner(server.create_app(data=app.HOME/'data', webroot=ROOT/'web'), access_log=None)
    await runner.setup()
    await web.TCPSite(runner, '127.0.0.1', 0).start()
    addresses.append('http://127.0.0.1:%d' % runner.addresses[0][1])
    ready.set()
    try:
        while not app.stop.is_set():
            await asyncio.sleep(.1)
    finally:
        await runner.cleanup()


def ui(fn):
    from System import Action
    values, errors = [], []
    def call():
        try:
            values.append(fn())
        except Exception as exc:
            errors.append(exc)
    w.native.Invoke(Action(call))
    if errors:
        raise errors[0]
    return values[0]


def wait(fn, timeout=8):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if fn():
            return
        time.sleep(.055)
    raise TimeoutError('window state did not settle')


def js(expr):
    return w.evaluate_js(expr)


def sample(name, form, view, frame):
    if not pics:
        return
    from System.Drawing import Bitmap, Graphics, Rectangle
    from System.Drawing.Imaging import ImageFormat
    from System.IO import MemoryStream
    from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat
    folder = Path(pics)
    folder.mkdir(parents=True, exist_ok=True)
    stream = MemoryStream()
    task = ui(lambda:view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream))
    wait(lambda:task.IsCompleted)
    assert not task.IsFaulted
    def draw():
        stream.Position = 0
        body = Bitmap(stream)
        cap = frame.BarHeight
        bitmap = Bitmap(body.Width, body.Height + cap)
        graphics = Graphics.FromImage(bitmap)
        graphics.DrawImageUnscaled(body,0,cap)
        graphics.Dispose()
        if cap:
            bar = form.Controls.Find('LinkTitle', True)[0]
            bar.DrawToBitmap(bitmap,Rectangle(0,0,body.Width,cap))
        bitmap.Save(str(folder/(name+'.png')),ImageFormat.Png)
        body.Dispose()
        bitmap.Dispose()
        stream.Dispose()
    ui(draw)


def update_query(expr):
    action = ui(lambda:bridge._updates.sheet.view.CoreWebView2.ExecuteScriptAsync(expr))
    wait(lambda:action.IsCompleted)
    return json.loads(action.Result)


def active(mode):
    def check():
        fl = bridge._floating
        if mode == 'full':
            return not fl or not fl.saved and not bridge._frame.IsFloating
        return (fl and fl.current and fl.current[0] == mode and not fl._flight and
                bridge._frame.IsLayered == (mode=='mini') and not fl.changing)
    wait(lambda:ui(check))
    wait(lambda:js("(document.documentElement.dataset.float||'full')=='%s'" % mode))
    time.sleep(.22)


def synthetic_release():
    source = ROOT / 'download' / 'windows-update.json'
    return feed._parse(source.read_bytes(),source.with_name(source.name+'.sig').read_bytes())


def check_download(u):
    """Exercise the actual update document and signed installer without running it."""
    import desktop_updates as updates
    first = threading.Event()

    def receive(name, limit, deadline, cancelled, write):
        assert name in ('MakeRealmLink-Setup.exe','MakeRealmLink-Setup.exe.sig')
        path = ROOT / 'download' / name
        assert path.stat().st_size == limit
        with path.open('rb') as stream:
            while block := stream.read(128 * 1024):
                if cancelled():
                    raise feed.UpdateCancelled()
                write(block)
                if name.endswith('.exe') and not first.is_set():
                    first.set()
                    wait(cancelled)
                    raise feed.UpdateCancelled()

    def phase(expected):
        wait(lambda:u.phase == expected, 12)
        wait(lambda:update_query("document.body.dataset.phase") == expected)
        assert update_query('document.documentElement.scrollWidth<=innerWidth')

    click = "document.getElementById('action').click()"
    with (patch.object(feed,'CURRENT','2.14.1'), patch.object(feed,'_receive',receive),
          patch.object(u,'installed',True), patch.object(updates,'_responder_open',return_value=False),
          patch.object(updates,'subprocess') as processes):
        processes.Popen.side_effect = OSError('simulated unavailable launcher')
        update_query(click)
        phase('available')
        assert ui(lambda:u.frame.UpdateAvailable)
        sample('update-available-sample',u.sheet.form,u.sheet.view,u.sheet.frame)
        update_query(click)
        assert first.wait(6)
        phase('downloading')
        update_query(click)
        phase('available')
        assert not u.path
        update_query(click)
        phase('ready')
        assert u.path.is_file() and u.progress==100
        processes.Popen.assert_not_called()
        sample('update-ready-sample',u.sheet.form,u.sheet.view,u.sheet.frame)
        update_query(click)
        phase('blocked')
        processes.Popen.assert_called_once()
        assert processes.Popen.call_args.args[0] == [str(u.path),'--update-installed']
        assert ui(lambda:u.form.Visible and not u.form.IsDisposed)
    ui(u.check)
    phase('current')
    assert not u.path and not ui(lambda:u.frame.UpdateAvailable)
    print('PASS signed download, cancel, retry, progress, launch arguments and recoverable failure',flush=True)


def test():
    from System.Windows.Forms import FormWindowState
    from System.Drawing.Imaging import ImageFormat
    try:
        wait(lambda:js('!!(window.__linkFrameReady && window.pywebview?.api?.desktop_state && !document.querySelector("#access").hidden)'),15)
        assert w.get_current_url().rstrip('/') == addresses[0]
        js("""void (async()=>{
          mode='light';
          await api('register',{username:'Willow',password:'temporary-'+crypto.randomUUID()});
          const a=await api('rooms',{name:'光影研究'});const id=a.rooms[0].id;
          await api('rooms/'+id+'/messages',{text:'早晨的光很柔和，这一幕可以多留两秒。'});
          await api('rooms',{name:'片头设计'});
          start(await api('me'));window.demoRoom=id;
        })()""")
        wait(lambda:ui(lambda:bridge._frame.CanFloat))
        time.sleep(.85)
        form,frame,tray = w.native,bridge._frame,bridge._tray
        assert ui(lambda:tray._tray.Visible and frame.BarHeight==form.webview.Top)
        if login == 'float':
            active('mini')
            assert ui(lambda:form.Visible and frame.IsLayered)
            ui(tray.show)
            active('full')
        if login == 'tray':
            assert not ui(lambda:form.Visible)
            ui(tray.show)
        assert ui(lambda:form.Visible)
        print('PASS startup',login,flush=True)
        before=ui(lambda:form.Bounds)
        sample('desktop-light',form,form.webview,frame)
        if pics:
            for dark in (False,True):
                for count in (0,100):
                    lens=ui(lambda:frame.SampleCapsule(452,128,dark,count,False))
                    assert lens.GetPixel(0,0).A==lens.GetPixel(451,127).A==0
                    lens.Save(str(Path(pics)/('capsule-%s-%s.png'%('dark' if dark else 'light',count))),ImageFormat.Png)
                    lens.Dispose()
        if os.environ.get('MRL_STARTUP_ONLY'):
            passed.set()
            return
        import startup_pref
        prefs=dict(enabled=False,mode='tray',available=True,error='')
        def save(home,enabled,mode):
            prefs.update(enabled=enabled,mode=mode)
            return prefs.copy()
        with (patch.object(startup_pref,'read',lambda home:prefs.copy()),
              patch.object(startup_pref,'save',save)):
            ui(tray._open_startup)
            u=bridge._updates
            wait(lambda:u.sheet and u.sheet.ready)
            wait(lambda:update_query("!document.querySelector('#startup').hidden"))
            assert u.phase=='idle'
            time.sleep(.42)
            sample('startup-settings',u.sheet.form,u.sheet.view,u.sheet.frame)
            for mode in ('float','main','tray'):
                update_query("document.querySelector('input[value="+mode+"]').click()")
                wait(lambda:prefs['mode']==mode)
                assert not prefs['enabled']
            for enabled in (True,False):
                update_query("document.getElementById('login').click()")
                wait(lambda:prefs['enabled']==enabled)
                wait(lambda:update_query("!document.getElementById('login').disabled"))
            assert u.phase=='idle' and not u.auto
            update_query("window.chrome.webview.postMessage('later')")
            wait(lambda:u.sheet is None)
            print('PASS startup settings via tray, three modes, on/off, independent of updater')
        with patch.object(feed,'get_release',synthetic_release):
            ui(lambda:bridge._caption('updates'))
            u=bridge._updates
            wait(lambda:u.sheet and u.sheet.ready and u.phase not in ('checking','idle'))
            assert u.phase=='current',u.message
            wait(lambda:update_query("document.body.dataset.phase")=='current')
            assert update_query("document.querySelectorAll('li').length")>=1
            assert update_query('document.documentElement.scrollWidth<=innerWidth')
            update_query("document.getElementById('auto').click()")
            wait(lambda:u.auto)
            sample('update-window',u.sheet.form,u.sheet.view,u.sheet.frame)
            check_download(u)
            update_query("window.chrome.webview.postMessage('later')")
            wait(lambda:u.sheet is None)
        print('PASS local update sheet, installed release and preference',flush=True)
        js("setTheme('dark',document.querySelector('#themeQuick'))")
        wait(lambda:ui(lambda:frame.IsDark))
        time.sleep(.72)
        sample('desktop-dark',form,form.webview,frame)
        js("setTheme('light',document.querySelector('#themeQuick'))")
        wait(lambda:ui(lambda:not frame.IsDark))
        time.sleep(.65)
        ui(lambda:bridge._caption('float'))
        active('mini')
        assert ui(lambda:form.ClientSize==form.Size and frame.IsLayered)
        ui(lambda:bridge._caption('expand-pointer'))
        active('open')
        assert js("!!document.getElementById('linkPark')")
        assert js("""Array.from(document.querySelectorAll('#floatBar button')).every(b=>
             b.getBoundingClientRect().right<=innerWidth+1)""")
        sample('float-open',form,form.webview,frame)
        ui(lambda:bridge._caption('restore'))
        active('full')
        assert ui(lambda:form.Bounds==before)
        print('PASS theme, layered capsule, expanded and original bounds',flush=True)
        js('openRoom(rooms.find(a=>a.id===window.demoRoom))')
        wait(lambda:js('active?.id===window.demoRoom && !draft.disabled'))
        js("draft.value='未发送的草稿';draft.dispatchEvent(new Event('input'))")
        ui(lambda:form.Close())
        assert ui(lambda:not form.Visible and not form.IsDisposed and tray._tray.Visible)
        second = ChatInstance(app.HOME)
        assert not second.primary
        wait(lambda:ui(lambda:form.Visible))
        assert js("draft.value==='未发送的草稿'")
        ui(lambda:bridge._caption('float'))
        active('mini')
        ui(lambda:setattr(form,'WindowState',FormWindowState.Minimized))
        time.sleep(.32)
        ui(lambda:bridge._floating.apply('alert','br',True,'medium',True))
        ui(lambda:bridge._floating.apply('mini','br',True,'medium',True))
        assert ui(lambda:form.WindowState==FormWindowState.Minimized)
        ui(lambda:tray.show(False))
        active('mini')
        ui(form.Close)
        assert ui(lambda:not form.Visible and not form.IsDisposed)
        ui(tray.show)
        active('full')
        assert js("draft.value==='未发送的草稿'")
        print('PASS close, second launch, minimized alert and draft retention',flush=True)
        assert ui(lambda:form.Bounds==before)
        for i in range(2):
            ui(lambda:setattr(form,'WindowState',FormWindowState.Maximized))
            time.sleep(.36)
            assert ui(lambda:form.RestoreBounds==before)
            ui(lambda:setattr(form,'WindowState',FormWindowState.Normal))
            time.sleep(.38)
            assert ui(lambda:form.Bounds==before), (before,ui(lambda:form.Bounds))
        ui(lambda:setattr(form,'WindowState',FormWindowState.Maximized))
        time.sleep(.44)
        ui(lambda:bridge._caption('float'))
        active('mini')
        assert ui(lambda:bridge._floating.saved[0]==before)
        ui(lambda:bridge._caption('restore-pointer'))
        active('full')
        assert ui(lambda:form.WindowState==FormWindowState.Maximized)
        assert ui(lambda:form.RestoreBounds==before)
        ui(lambda:setattr(form,'WindowState',FormWindowState.Normal))
        time.sleep(.3)
        assert ui(lambda:form.Bounds==before), (before,ui(lambda:form.Bounds))
        assert js("draft.value==='未发送的草稿'")
        print('PASS maximized restore, original bounds and unsubmitted draft',flush=True)
        passed.set()
    except Exception:
        traceback.print_exc()
    finally:
        if bridge._tray:
            ui(bridge._tray.exit)
        else:
            w.destroy()


if __name__ == '__main__':
    dpi_aware()
    with tempfile.TemporaryDirectory(prefix='LinkSurface-',ignore_cleanup_errors=True) as tmp:
        app.HOME = Path(tmp)
        thread=threading.Thread(target=lambda:asyncio.run(serve()),daemon=True)
        thread.start()
        assert ready.wait(10)
        instance=ChatInstance(app.HOME)
        login=os.environ.get('MRL_TEST_LOGIN','main')
        bridge=app.Desktop(addresses[0],instance,login)
        w=app.window=webview.create_window('Link · 窗口自检',addresses[0],js_api=bridge,hidden=login in ('tray','float'),width=1050,
                    height=750,min_size=(380,520),shadow=False,background_color='#f5f5f7')
        w.events.before_show+=bridge._bind_bridge
        try:
            webview.start(test,gui='edgechromium',private_mode=True,
                          storage_path=str(app.HOME/'WebView'),icon=str(ROOT/'Link.ico'))
        finally:
            app.stop.set()
            instance.close()
            thread.join(3)
    sys.exit(0 if passed.is_set() else 1)
