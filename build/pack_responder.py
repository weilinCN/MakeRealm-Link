"""Create the standalone Python responder from an explicit source allowlist."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
FILES = (
    'responder.py', 'runner_core.py', 'runner_models.py', 'runner_store.py', 'win_protect.py',
    'runner/rules.txt', 'runner/requirements.txt', 'RESPONDER.md', 'THIRD_PARTY_NOTICES.txt',
)


def pack(destination):
    destination.parent.mkdir(exist_ok=True, parents=True)
    with ZipFile(destination, 'w') as archive:
        for path in FILES:
            item = ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            body = (ROOT / path).read_text(encoding='utf8').encode('utf8')
            archive.writestr(item, body, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(destination) as archive:
        if archive.testzip() or archive.namelist() != list(FILES):
            raise RuntimeError('Invalid responder package')


if __name__ == '__main__':
    pack(ROOT / 'download' / 'MakeRealmLink-Responder.zip')
