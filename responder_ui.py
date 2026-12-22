"""Native responder window. No chat cookies, local web server, network navigation or scripting API."""
from __future__ import annotations

import base64
from pathlib import Path
import tempfile
import threading
import time

from responder import ROOT, RULES, VERSION, LOCAL, PROVIDERS, LENGTHS, ModelError, Profile, ProfileError
from responder import invitation, make_session, scope, list_local


def _fail(message):
    return {'ok': False, 'error': message}


def _eligible(profile, stored):
    g = stored['grant']
    return (profile.auto_restore is True and stored['provider'] in LOCAL
            and g.get('persistent') is True and g.get('responder') == 'runner'
            and g.get('version') == VERSION and g.get('replyMode') in ('mention', 'self')
            and g.get('paused') is False and g.get('revoking') is False)


def can_auto_restore():
    try:
        profile = Profile()
        if not profile.exists:
            return False
        profile.acquire()
        try:
            return _eligible(profile, profile.read())
        finally:
            profile.close()
    except (OSError, ProfileError, KeyError, ValueError):
        return False


class Controls:
    """The seven public methods are the complete JS bridge in this isolated window."""
    def __init__(self, profile, invitation_text=''):
        self._profile = profile
        self._invitation = invitation_text
        self._first_open = True
        self._op = threading.Lock()
        self._state = threading.Lock()
        self._running = None
        self._closing = False
        self._status = {'phase': 'idle', 'message': '', 'count': 0}

    def _notify(self, event, meta):
        with self._state:
            state = self._status
            if event == 'model_error':
                state['modelError'] = meta['message']
                return
            state.update(phase=event, message=meta['message'])
            if event == 'code':
                state['code'] = meta['code']
            elif event not in ('retry', 'connecting'):
                state.pop('code', None)
            if event in ('ended', 'closed'):
                state.update(paired=False, paused=False, revoking=False)
            if event == 'working':
                state.pop('modelError', None)
            if event == 'answered':
                state['count'] += 1
                state['submitted'] = int(time.time() * 1000)
            if event in ('paused', 'ready', 'working', 'answered', 'waiting_owner'):
                state['paired'] = True
            if event in ('paused', 'ready', 'working', 'answered'):
                state['paused'] = event == 'paused'

    def _active(self):
        return bool(self._running and self._running.running)

    def initial(self):
        first, self._first_open = self._first_open, False
        pending, self._invitation = self._invitation, ''
        setup = {'ok': True, 'providers': PROVIDERS, 'local': list(LOCAL), 'lengths': list(LENGTHS),
                 'version': VERSION, 'rules': RULES}
        if self._profile.exists:
            try:
                stored = self._profile.read()
                resume = first and not pending and _eligible(self._profile, stored)
                g = stored.pop('grant')
                setup['saved'] = dict(**stored, scope=scope(g), persistent=True, replyMode=g['replyMode'],
                                      paused=g['paused'], revoking=g['revoking'])
                if self._profile.auto_restore:
                    setup['saved']['autoRestore'] = True
                if pending:
                    setup['existingPair'] = True
                if resume:
                    setup['restored'] = self._begin(dict(action='restore', consent=True,
                        replyMode=g['replyMode'], persistent=True), automatic=True)
            except (ProfileError, KeyError, ValueError, OSError):
                setup['unreadable'] = True
        elif pending and self.inspect_invite(pending)['ok']:
            setup['invitationText'] = pending
        return setup

    def models(self, provider):
        if provider not in LOCAL or self._active() or self._closing:
            return _fail('请先选择本机服务。')
        try:
            return {'ok': True, 'models': list_local(provider)[:200]}
        except ModelError as exc:
            return _fail(str(exc))
        except Exception:
            return _fail('请检查本机模型服务。')

    def trial(self, request):
        """Run a fixed sample only. An invitation or conversation is never part of the test."""
        if not isinstance(request, dict) or not self._op.acquire(blocking=False):
            return _fail('请等待上一次试答结束。')
        try:
            if self._active() or self._closing or request.get('consent') is not True:
                return _fail('请先确认要试用的模型。')
            provider, model = request.get('provider'), request.get('model')
            if self._profile.exists:
                saved = self._profile.read()
                if (saved['provider'] != provider or saved['model'] != model
                        or saved['grant'].get('revoking')):
                    return _fail('已配对的模型信息不一致。')
            from responder import make_answer
            generate = make_answer(provider, model, request.get('key', ''), '一句话')
            start = time.monotonic()
            generate('请用一句简短的中文向新来的群成员问好。')
            return {'ok': True, 'seconds': max(.1, round(time.monotonic() - start, 1))}
        except (ModelError, ProfileError) as exc:
            return _fail(str(exc))
        except Exception:
            return _fail('没有收到试答，请核对模型服务与网络。')
        finally:
            self._op.release()

    def inspect_invite(self, text):
        try:
            info = invitation(text)
            return {'ok': True, 'scope': scope(info), **info}
        except (ValueError, TypeError):
            return _fail('请粘贴来自 Link 公网版、已允许自动回复的完整提示词或邀请链接。')

    def status(self):
        with self._state:
            return dict(self._status, ok=True, active=self._active())

    def begin(self, request):
        return self._begin(request, automatic=False)

    def _begin(self, request, automatic):
        if not isinstance(request, dict) or not self._op.acquire(blocking=False):
            return _fail('请稍候，正在核对授权。')
        try:
            if self._active() or self._closing:
                return _fail('一次只允许一份连接。')
            action = request.get('action')
            if request.get('consent') is not True or action not in ('start', 'restore', 'revoke'):
                return _fail('请核对本次范围和协作规范。')
            grant = None
            if action == 'start':
                if self._profile.exists:
                    return _fail('请先撤销旧授权。')
                text = request.get('text')
                info = invitation(text)
                config = dict(provider=request.get('provider'), model=request.get('model'), length=info['length'])
                if info['persistent']:
                    self._profile.probe()
            else:
                config = self._profile.read()
                if automatic and not _eligible(self._profile, config):
                    return _fail('授权已改变，未自动恢复。')
                info = grant = config.pop('grant')
                if action == 'revoke':
                    grant['revoking'] = True
                    self._profile.write(grant, **config)
                elif grant['revoking']:
                    return _fail('此连接正在撤销，无法恢复。')
            if action != 'revoke' and (request.get('replyMode') != info['replyMode']
                                        or request.get('persistent') is not info['persistent']):
                return _fail('授权内容有变化，请重新核对。')
            runner = make_session(self._profile, self._notify, **config, revoke=action == 'revoke',
                                  key=request.get('key', ''))
            if self._closing:
                return _fail('窗口正在关闭。')
            if action != 'revoke' and not automatic and 'autoRestore' in request:
                self._profile.auto_restore = (request['autoRestore'] is True and info['persistent']
                                              and config['provider'] in LOCAL)
                if grant:
                    self._profile.write(grant, **config)
            with self._state:
                self._status = dict(phase='connecting', message='正在核对授权。', count=0, scope=scope(info),
                                    persistent=info['persistent'], paired=False, model=config['model'],
                                    provider=config['provider'], paused=info.get('paused', False),
                                    revoking=action == 'revoke', autoRestore=self._profile.auto_restore)
                self._running = runner
                if grant:
                    runner.restore(grant)
                else:
                    runner.start(text, consent=True)
            return self.status()
        except (ModelError, ProfileError) as exc:
            return _fail(str(exc))
        except (TypeError, ValueError, KeyError):
            return _fail('无法打开这份连接，请检查模型和邀请设置。')
        except Exception:
            return _fail('连接失败，请检查本机存储和网络。')
        finally:
            self._op.release()

    def control(self, choice):
        with self._op:
            if not self._active() or self._closing:
                return _fail('连接已结束。')
            with self._state:
                if choice == 'stop':
                    self._status['revoking'] = True
                    self._running.stop()
                elif (choice in ('pause', 'resume') and self._status.get('paired')
                      and not self._status.get('revoking')):
                    self._status['paused'] = choice == 'pause'
                    getattr(self._running, choice)()
                else:
                    return _fail('此时无法执行该操作。')
            return self.status()

    def _shutdown(self):
        self._closing = True
        with self._op:
            if self._running:
                self._running.close()
                self._running.join()
                self._running = None
            self._profile.close()


def document():
    source = (ROOT / 'index.html').read_text(encoding='utf8')
    for name in ('style.css', 'view.js'):
        source = source.replace('/*' + name + '*/', (ROOT / name).read_text(encoding='utf8'))
    return source


def launch(test=False, invitation_text=''):
    import webview
    import window_frame
    window_frame.dpi_aware()

    with tempfile.TemporaryDirectory(prefix='LinkRunner-', ignore_cleanup_errors=True) as folder:
        profile = Profile(root=Path(folder) / 'profile' if test else None).acquire()
        controls = Controls(profile, invitation_text)
        passed = threading.Event()
        try:
            html = document()
            expected = 'data:text/html;charset=utf-8;base64,' + base64.b64encode(html.encode('utf8')).decode('ascii')
            webview.settings['OPEN_EXTERNAL_LINKS_IN_BROWSER'] = False
            win = webview.create_window('通用应答器 · MakeRealm Link', html=html, js_api=controls,
                                        hidden=test, focus=not test, width=570, height=744,
                                        min_size=(374, 510), shadow=False, background_color='#f2f5f9')

            def restrict(sender, args):
                # WebView2 represents NavigateToString as an internal data URL.
                # Never allow arbitrary data, file, http(s) or custom schemes.
                if str(args.Uri) not in (expected, 'about:blank') or args.IsUserInitiated:
                    args.Cancel = True

            def bind():
                view = win.native.webview
                view.NavigationStarting += restrict
                window_frame.install(win.native, dark=win.native.is_dark_theme())
                if hasattr(view, 'AllowExternalDrop'):
                    view.AllowExternalDrop = False

            def verify():
                try:
                    for _ in range(100):
                        if win.evaluate_js("""!!(document.body.dataset.ready==='yes' &&
                             document.querySelector('#provider').options.length===6 &&
                             document.querySelector('#consent').checked===false &&
                             document.querySelector('#start').disabled &&
                             document.querySelector('#rules').textContent.includes('v1.1') &&
                             Object.keys(window.pywebview.api).length === 7)"""):
                            passed.set()
                            return
                        time.sleep(.12)
                finally:
                    win.destroy()

            win.events.before_show += bind
            webview.start(verify if test else None, gui='edgechromium', private_mode=True,
                          storage_path=str(Path(folder) / 'webview'), icon=str(ROOT.parent / 'Link.ico'))
        finally:
            controls._shutdown()
    return 0 if not test or passed.is_set() else 5
