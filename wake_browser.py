"""Prepare the signed client's bundled Wake extension for manual browser enrollment."""
import json
import os
from pathlib import Path
import stat
import tempfile
import threading

_LOCK = threading.Lock()
_FILES = ('wake.html', 'wake.css', 'wake-ui.js', 'wake-host.js', 'wake-worker.js',
          'icon40.png', 'icon128.png', 'manifest.json')


def _plain(path, directory=False):
    info = path.lstat()
    if (getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode)):
        raise ValueError('Unexpected file type')


def _payload(source):
    files = {}
    _plain(source, True)
    for name in _FILES:
        path = source / ('wake-manifest.json' if name == 'manifest.json' else name)
        _plain(path)
        data = path.read_bytes()
        if not data:
            raise ValueError('Empty resource')
        files[name] = data
    m = json.loads(files['manifest.json'])
    if (not isinstance(m, dict) or m.get('manifest_version') != 3
            or m.get('background') != {'service_worker': 'wake-worker.js'}
            or m.get('options_page') != 'wake.html'):
        raise ValueError('Unexpected manifest')
    return files


def _export(base, home):
    files = _payload(base / 'extension')
    home.mkdir(parents=True, exist_ok=True)
    _plain(home, True)
    target = home / 'MakeRealmLink-Wake'
    target.mkdir(exist_ok=True)
    _plain(target, True)
    # Do not overwrite a different extension, traverse links, or erase browser metadata.
    for item in target.iterdir():
        if item.name == '_metadata':
            _plain(item, True)
        elif item.name in files:
            _plain(item)
        else:
            raise ValueError('Unexpected existing files')
    # Keep the same path across upgrades so the unpacked extension keeps its ID.
    # Stage all changed assets first, then publish the manifest last.
    with tempfile.TemporaryDirectory(dir=home) as stage:
        changed = []
        for name, expected in files.items():
            dest = target / name
            if dest.exists() and dest.read_bytes() == expected:
                continue
            tmp = Path(stage) / name
            tmp.write_bytes(expected)
            if tmp.read_bytes() != expected:
                raise OSError('Incomplete write')
            changed.append((tmp, dest))
        for tmp, dest in changed:
            tmp.replace(dest)
    for name, expected in files.items():
        _plain(target / name)
        if (target / name).read_bytes() != expected:
            raise OSError('Copy mismatch')
    return target


def prepare(base, home):
    """Accept only application-owned paths. Never install or grant browser access."""
    try:
        with _LOCK:
            folder = _export(Path(base), Path(home))
    except (ValueError, OSError):
        return dict(ok=False, path='', error='无法准备或校验唤醒扩展，请检查安装文件和本地目录。')
    try:
        os.startfile(str(folder), 'open')
    except (AttributeError, OSError):
        return dict(ok=False, path=str(folder), error='扩展已准备好，但未能打开文件夹。')
    return dict(ok=True, path=str(folder), error='')
