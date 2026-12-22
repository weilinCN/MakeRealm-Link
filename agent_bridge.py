"""Opt-in Windows drafting. The page supplies text, never a destination or key."""
from dataclasses import dataclass
import ctypes
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import re
import ssl
import tempfile
from urllib.parse import urlsplit

import engine


# Provider, host and path are an application allowlist. A model is a data
# field, never part of a URL, a process argument or a file name.
PROVIDERS = {
    'openai': ('OpenAI', 'api.openai.com', '/v1/chat/completions', 'gpt-4.1-mini'),
    'deepseek': ('DeepSeek', 'api.deepseek.com', '/chat/completions', 'deepseek-v4-flash'),
}
_MAX_PROFILE = 16384
_MAX_REPLY = 1024 * 1024
_DENIED = '登录状态已更改，请返回当前账号的聊天页面重试。'
_BUSY = '正在处理上一个请求，请稍后重试。'
_UNAVAILABLE = '请在这台设备上重新配置所选模型。'
_NETWORK = '模型服务暂时不可用，请检查网络和模型设置。'
_INVALID = '没有收到完整的纯文字草稿，请重试。'


class AgentError(RuntimeError):
    """Only fixed, application-owned messages may cross the WebView boundary."""


@dataclass(frozen=True)
class Account:
    origin: str
    uid: int
    username: str
    loaded: float
    generation: int

    def scope(self, provider):
        material = json.dumps(['mrl-agent-v1', self.origin, self.uid, self.username, provider])
        return hashlib.sha256(material.encode('utf-8')).digest()


def _account(window, home, uid):
    # Obtain identity from the currently loaded top-level page, not just the
    # arguments supplied to the JS API. Navigation and re-login invalidate it.
    if uid is not None and (type(uid) is not int or uid < 1):
        raise AgentError(_DENIED)

    def trusted():
        u = urlsplit(window.get_current_url() or '')
        return (u.scheme + '://' + u.netloc == home and u.path in ('', '/', '/index.html')
                and (u.scheme == 'https' or home == 'http://127.0.0.1:8765'))

    if not trusted():
        raise AgentError(_DENIED)
    data = window.evaluate_js("""(() => {
        if (window.top !== window || typeof me === 'undefined' || !me) return null;
        return [location.origin, me.id, me.username, performance.timeOrigin,
                typeof agentSession === 'number' ? agentSession : 0];
    })()""")
    if not trusted() or not isinstance(data, list) or len(data) != 5:
        raise AgentError(_DENIED)
    origin, actual, name, loaded, generation = data
    if (origin != home or type(actual) is not int or not 0 < actual <= 2**53-1
            or (uid is not None and actual != uid)
            or not isinstance(name, str) or not 0 < len(name) <= 128 or engine.clean(name, 128) != name
            or type(loaded) not in (float, int) or not math.isfinite(loaded) or loaded <= 0
            or type(generation) is not int or generation < 0):
        raise AgentError(_DENIED)
    return Account(home, actual, name, loaded, generation)


def _check(window, account, stop):
    if stop.is_set() or _account(window, account.origin, account.uid) != account:
        raise AgentError(_DENIED)


class _Blob(ctypes.Structure):
    _fields_ = [('length', ctypes.c_uint32), ('data', ctypes.c_void_p)]


def _dpapi(data, scope, protect):
    # No machine-wide flag, no plaintext fallback. Windows uses the current
    # logon and binds the ciphertext to these account/provider-specific bytes.
    crypt = ctypes.WinDLL('crypt32.dll', winmode=0x800)
    free = ctypes.WinDLL('kernel32.dll', winmode=0x800).LocalFree
    free.argtypes = [ctypes.c_void_p]
    free.restype = ctypes.c_void_p
    fn = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    ptr = ctypes.POINTER(_Blob)
    fn.argtypes = [ptr, ctypes.c_void_p, ptr, ctypes.c_void_p,
                   ctypes.c_void_p, ctypes.c_uint32, ptr]
    fn.restype = ctypes.c_int
    raw, entropy = ctypes.create_string_buffer(data), ctypes.create_string_buffer(scope)
    src, extra = _Blob(len(data), ctypes.addressof(raw)), _Blob(len(scope), ctypes.addressof(entropy))
    out = _Blob()
    try:
        if not fn(src, None, extra, None, None, 1, out) or not out.data:
            raise AgentError(_UNAVAILABLE)
        return ctypes.string_at(out.data, out.length)
    finally:
        ctypes.memset(src.data, 0, src.length)
        if out.data:
            ctypes.memset(out.data, 0, out.length)
            free(out.data)


def _validate(model, key):
    if (not isinstance(model, str) or model.lower().startswith('sk-')
            or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}', model)):
        raise AgentError('模型名称无效，请填写服务商提供的模型 ID。')
    if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z0-9._~+/\-=]{16,1024}', key):
        raise AgentError('密钥格式无效，请在本机设置窗口重新输入。')


class Profile:
    def __init__(self, root, account, provider):
        if provider not in PROVIDERS:
            raise AgentError('请选择 OpenAI 或 DeepSeek。')
        self.scope = account.scope(provider)
        self.file = Path(root) / 'AgentProfiles' / (self.scope.hex() + '.bin')

    def exists(self):
        return self.file.is_file() and not self.file.is_symlink() and 0 < self.file.stat().st_size <= _MAX_PROFILE

    def read(self):
        try:
            if not self.exists():
                raise AgentError(_UNAVAILABLE)
            with self.file.open('rb') as fp:
                blob = fp.read(_MAX_PROFILE + 1)
            if len(blob) > _MAX_PROFILE:
                raise AgentError(_UNAVAILABLE)
            model, key = json.loads(_dpapi(blob, self.scope, False))
            _validate(model, key)
            return model, key
        except Exception:
            raise AgentError(_UNAVAILABLE) from None

    def save(self, model, key):
        _validate(model, key)
        blob = _dpapi(json.dumps([model, key]).encode('utf-8'), self.scope, True)
        self.file.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.file.parent, delete=False) as fp:
            path = Path(fp.name)
            try:
                fp.write(blob)
                fp.close()
                os.replace(path, self.file)
            finally:
                fp.close()
                path.unlink(missing_ok=True)

    def remove(self):
        self.file.unlink(missing_ok=True)


def _complete(provider, model, key, prompt):
    """One HTTPS request. No proxies, redirects, tools, session state or retries."""
    _, host, path, _ = PROVIDERS[provider]
    _validate(model, key)
    body = {'model': model, 'messages': [
        {'role': 'system', 'content': engine.instructions()},
        {'role': 'user', 'content': prompt}
    ], 'stream': False}
    if provider == 'openai':
        body['store'] = False
    conn = http.client.HTTPSConnection(host, timeout=55, context=ssl.create_default_context())
    try:
        conn.request('POST', path, json.dumps(body, ensure_ascii=False).encode('utf-8'),
                     {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key})
        response = conn.getresponse()
        if response.status in (401, 403):
            raise AgentError('模型服务拒绝请求，请检查密钥和模型权限。')
        if response.status == 429:
            raise AgentError('模型额度或请求频率已达限制，请稍后重试。')
        if response.status != 200:
            raise AgentError(_NETWORK)
        raw = response.read(_MAX_REPLY + 1)
    except (OSError, http.client.HTTPException):
        raise AgentError(_NETWORK) from None
    finally:
        conn.close()
    if len(raw) > _MAX_REPLY:
        raise AgentError(_INVALID)
    try:
        choice = json.loads(raw)['choices'][0]
        message = choice['message']
        text = message['content']
        if (choice['finish_reason'] != 'stop' or message['role'] != 'assistant'
                or message.get('tool_calls') or message.get('function_call')
                or not isinstance(text, str) or not text.strip() or len(text) > 8000 or key in text):
            raise AgentError(_INVALID)
        answer = engine.checked_text(text)
        if key in answer:
            raise AgentError(_INVALID)
        return answer
    except Exception:
        raise AgentError(_INVALID) from None


def _show(panel, owner):
    return panel.ShowDialog(owner)


def _dialog(window, account, provider, model, existing=False, prompt=None):
    """All sensitive fields exist only in WinForms, outside the WebView."""
    from System import Action
    from System.Drawing import Point, Size, Color, Font
    from System.Windows.Forms import (
        Form, Button, Label, TextBox, DialogResult, ScrollBars, FormBorderStyle,
        FormStartPosition, MessageBox, MessageBoxButtons, MessageBoxIcon,
        MessageBoxDefaultButton,
    )
    owner = window.native
    result = []
    config = prompt is None
    label, host = ('Codex', '本机 Codex 登录') if provider == 'codex' else PROVIDERS[provider][:2]

    def display():
        panel, font = Form(), Font('Microsoft YaHei UI', 10)
        secret = None
        try:
            panel.Font = font
            panel.Text = 'MakeRealm Link   ·   ' + ('本机模型设置' if config else '确认一次生成')
            panel.FormBorderStyle = FormBorderStyle.FixedDialog
            panel.StartPosition = FormStartPosition.CenterParent
            panel.MinimizeBox = panel.MaximizeBox = panel.ShowInTaskbar = False
            panel.BackColor = Color.FromArgb(246, 248, 252)
            panel.ForeColor = Color.FromArgb(28, 43, 66)
            panel.AutoScroll = True
            panel.ClientSize = Size(542, 388 if config else 497)

            def add(kind, text, x, y, width, height):
                control = kind()
                control.Text = text
                control.Location = Point(x, y)
                control.Size = Size(width, height)
                if kind is Label:
                    control.UseMnemonic = False
                panel.Controls.Add(control)
                return control

            add(Label, f'{label}    ·    {host}', 20, 17, 503, 25)
            add(Label, f'@{account.username}    ·    {account.origin}', 20, 45, 503, 45)
            if config:
                add(Label, '模型 ID', 20, 91, 500, 24)
                name = add(TextBox, model, 21, 118, 498, 30)
                name.MaxLength = 100
                add(Label, 'API 密钥' + ('   ·   留空沿用已保存密钥' if existing else ''), 20, 163, 500, 24)
                secret = add(TextBox, '', 21, 190, 498, 30)
                secret.UseSystemPasswordChar = True
                secret.MaxLength = 1024
                add(Label, '密钥由 Windows 加密保存，仅用于本设备当前站点的此账号。'
                    '它不会进入网页或群聊。每次生成都需另行确认，用量由服务商计费。',
                    20, 239, 504, 76)
            else:
                add(Label, f'模型   {model}    ·    以下 {len(prompt)} 字将提交给 {label}', 20, 87, 500, 28)
                preview = TextBox()
                preview.Multiline = preview.ReadOnly = True
                preview.ScrollBars = ScrollBars.Vertical
                preview.Location, preview.Size = Point(21, 120), Size(498, 218)
                preview.Text = prompt.replace('\n', '\r\n')
                panel.Controls.Add(preview)
                add(Label, '请核对身份、群聊内容和个人信息。发送给模型的内容将离开群聊加密范围，'
                    '可能消耗额度。本次仅生成草稿，不会自动发言。', 20, 351, 505, 74)
            y = 331 if config else 441
            if config and existing:
                remove = add(Button, '移除本机密钥', 20, y, 126, 36)
                remove.DialogResult = DialogResult.Yes
                remove.ForeColor = Color.FromArgb(158, 35, 44)
            cancel = add(Button, '取消', 286, y, 99, 36)
            cancel.DialogResult = DialogResult.Cancel
            panel.CancelButton = cancel
            ok = add(Button, '保存到本机' if config else '仅本次生成', 395, y, 125, 36)
            ok.BackColor, ok.ForeColor = Color.FromArgb(27, 52, 92), Color.White
            ok.DialogResult = DialogResult.OK
            panel.ActiveControl = secret if config else cancel
            choice = _show(panel, owner)
            if choice == DialogResult.OK:
                result.append(('save', name.Text.strip(), secret.Text.strip()) if config else ('approve',))
            elif config and existing and choice == DialogResult.Yes:
                confirmed = MessageBox.Show(owner, f'移除此账号保存在本机的 {label} 密钥？\n不会撤销服务商处的密钥。',
                                            'MakeRealm Link', MessageBoxButtons.YesNo,
                                            MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
                if confirmed == DialogResult.Yes:
                    result.append(('remove',))
        finally:
            if secret is not None:
                secret.Clear()
            panel.Dispose()
            font.Dispose()

    owner.Invoke(Action(display))
    return result[0] if result else ('cancel',)


def status(window, home, root, uid):
    blank = dict(codex=False, openai=False, deepseek=False)
    try:
        if type(uid) is not int:
            return blank
        account = _account(window, home, uid)
        availability = {name: Profile(root, account, name).exists() for name in PROVIDERS}
        availability['codex'] = bool(engine.resolve_codex())
        return availability if _account(window, home, uid) == account else blank
    except Exception:
        return blank


def configure(window, home, root, uid, provider, lock, stop):
    if not lock.acquire(False):
        return {'ok': False, 'error': _BUSY}
    try:
        if type(uid) is not int or not isinstance(provider, str) or provider not in PROVIDERS or stop.is_set():
            raise AgentError('请选择有效的服务商和账号。')
        account = _account(window, home, uid)
        profile = Profile(root, account, provider)
        model, existing = PROVIDERS[provider][3], profile.file.is_file()
        if existing:
            try:
                model = profile.read()[0]
            except AgentError:
                pass  # Permit replacing or removing an unreadable local profile.
        choice = _dialog(window, account, provider, model, existing=existing)
        _check(window, account, stop)
        if choice[0] == 'remove':
            profile.remove()
        elif choice[0] == 'save':
            _, model, key = choice
            if not key and existing:
                key = profile.read()[1]
            profile.save(model, key)
        else:
            return {'ok': False, 'cancelled': True}
        return {'ok': True}
    except AgentError as exc:
        return {'ok': False, 'error': str(exc)}
    except Exception:
        return {'ok': False, 'error': '本机设置不可用，请检查 Windows 账号和目录权限。'}
    finally:
        lock.release()


def ask(window, home, root, uid, provider, prompt, lock, stop, legacy=False):
    if not lock.acquire(False):
        raise AgentError(_BUSY)
    try:
        if ((not legacy and type(uid) is not int) or not isinstance(provider, str)
                or provider not in ('codex', *PROVIDERS) or stop.is_set()):
            raise AgentError('请选择有效的服务商和账号。')
        if not isinstance(prompt, str) or not 0 < len(prompt) <= 8000:
            raise AgentError('请提供不超过 8000 字的文字。')
        prompt = engine.clean(prompt, 8000)
        if not prompt:
            raise AgentError('请提供要交给模型的文字。')
        account = _account(window, home, uid)
        if provider == 'codex':
            model = 'Codex 默认模型'
        else:
            model, key = Profile(root, account, provider).read()
        choice = _dialog(window, account, provider, model, prompt=prompt)
        if choice[0] != 'approve':
            return ''
        _check(window, account, stop)
        if provider == 'codex':
            chunks = [dict(author='讨论', text=prompt[i:i+1800]) for i in range(0, len(prompt), 1800)]
            try:
                text = engine.generate('群聊助理', '根据本次提供的材料撰写草稿', chunks, stop)
            except engine.DraftError as exc:
                raise AgentError(str(exc)) from None
        else:
            text = _complete(provider, model, key, prompt)
        _check(window, account, stop)
        return text
    except AgentError:
        raise
    except Exception:
        raise AgentError('暂时无法生成，请检查当前账号和模型设置。') from None
    finally:
        lock.release()
