import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import wake_browser


ROOT = Path(__file__).resolve().parents[1]


class WakeBundle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name) / '资料'
        self.open = self.enterContext(patch.object(wake_browser.os, 'startfile', create=True))

    def test_checked_assets_reused_and_repaired(self):
        a = wake_browser.prepare(ROOT, self.home)
        self.assertTrue(a['ok'], a)
        path = Path(a['path'])
        self.open.assert_called_once_with(str(path), 'open')
        self.assertEqual(set(x.name for x in path.iterdir()), set(wake_browser._FILES))
        self.assertEqual(json.loads((path/'manifest.json').read_bytes())['background'],
                         {'service_worker':'wake-worker.js'})
        worker = path/'wake-worker.js'
        stamp = worker.stat().st_mtime_ns
        self.assertEqual(a, wake_browser.prepare(ROOT, self.home))
        self.assertEqual(stamp, worker.stat().st_mtime_ns)
        worker.write_text('broken')
        (path/'_metadata').mkdir()
        self.assertEqual(a, wake_browser.prepare(ROOT, self.home))
        self.assertEqual(worker.read_bytes(), (ROOT/'extension'/worker.name).read_bytes())

    def test_unexpected_folder_and_missing_payload(self):
        target = self.home/'MakeRealmLink-Wake'
        target.mkdir(parents=True)
        f = target/'unrelated.txt'
        f.write_text('keep')
        for src in (ROOT, self.home):
            self.assertFalse(wake_browser.prepare(src, self.home)['ok'])
        self.assertEqual(f.read_text(), 'keep')
        self.assertFalse((target/'manifest.json').exists())
        self.open.assert_not_called()

    def test_explorer_failure(self):
        self.open.side_effect = OSError()
        result = wake_browser.prepare(ROOT, self.home)
        self.assertFalse(result['ok'])
        self.assertTrue((Path(result['path'])/'manifest.json').is_file())

    def test_build_includes_all_files(self):
        spec = (ROOT/'build'/'portable.spec').read_text()
        for file in wake_browser._FILES:
            self.assertIn('wake-manifest.json' if file == 'manifest.json' else file, spec)
