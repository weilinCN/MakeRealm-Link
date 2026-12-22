"""Opt-in Windows logon launch. Only the installed chat application can register."""
import os
from pathlib import Path
import sys
import tempfile

try:
    import winreg
except ImportError:
    winreg = None


_RUN = r'Software\Microsoft\Windows\CurrentVersion\Run'
_NAME = 'MakeRealmLink'
_MODES = ('tray', 'float', 'main')
_FILE = 'startup-mode.txt'
_CONFLICT = '同名启动项属于其他程序，未作更改。'
_FAILED = '无法保存启动设置，请检查当前用户的权限。'


def _command():
    local = os.environ.get('LOCALAPPDATA')
    if not (winreg and local and getattr(sys, 'frozen', False)):
        return None
    exe = Path(local) / 'Programs' / _NAME / 'MakeRealmLink.exe'
    if not exe.is_absolute() or exe != Path(sys.executable):
        return None
    return f'"{exe}" --login-start'


def _mode(home):
    try:
        with (Path(home) / _FILE).open('rb') as file:
            value = file.read(32).decode('ascii').strip()
        if value in _MODES:
            return value
    except (OSError, UnicodeError):
        pass
    return 'tray'


def _store_mode(home, mode):
    path = Path(home) / _FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
            tmp = Path(output.name)
            output.write(mode.encode('ascii'))
        tmp.replace(path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def _entry(key, command):
    try:
        value, kind = winreg.QueryValueEx(key, _NAME)
    except FileNotFoundError:
        return False
    if kind != winreg.REG_SZ or value != command:
        return None  # Never alter an unrelated command even if its name matches.
    return True


def read(home):
    state = dict(enabled=False, mode=_mode(home), available=False, error='')
    command = _command()
    if not command:
        state['error'] = '请使用 Windows 安装版设置开机自启动。'
        return state
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN, 0, winreg.KEY_QUERY_VALUE) as key:
            active = _entry(key, command)
    except FileNotFoundError:
        active = False
    except OSError:
        state['error'] = '无法读取当前用户的启动设置。'
        return state
    if active is None:
        state['error'] = _CONFLICT
    else:
        state.update(available=True, enabled=active)
    return state


def save(home, enabled, mode):
    state = read(home)
    if not state['available']:
        return state
    if type(enabled) is not bool or type(mode) is not str or mode not in _MODES:
        return dict(state, error='请选择有效的启动方式。')
    command = _command()
    if not command:
        return dict(state, available=False, error=_FAILED)
    try:
        # A failed preference write must not enable startup or prevent disabling.
        if enabled and mode != state['mode']:
            _store_mode(home, mode)
        if state['enabled'] != enabled:
            access = winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE
            with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _RUN, 0, access) as key:
                active = _entry(key, command)
                if active is None:
                    return dict(read(home), error=_CONFLICT)
                if enabled and not active:
                    winreg.SetValueEx(key, _NAME, 0, winreg.REG_SZ, command)
                elif active and not enabled:
                    winreg.DeleteValue(key, _NAME)
        if not enabled and mode != state['mode']:
            _store_mode(home, mode)
    except OSError:
        return dict(read(home), error=_FAILED)
    result = read(home)
    if not result['error'] and (result['enabled'] != enabled or result['mode'] != mode):
        result['error'] = _FAILED
    return result
