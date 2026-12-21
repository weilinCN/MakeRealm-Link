"""No executable content or malware fixtures. Tests exercise only inert synthetic bytes."""
import base64
import importlib.util
import sys
import unittest
from unittest.mock import Mock, patch


@unittest.skipUnless(sys.platform == 'win32' and importlib.util.find_spec('webview'), 'Windows desktop only')
class Scan(unittest.TestCase):
    def setUp(self):
        import app
        self.bridge = app.Desktop(app.CLOUD)
        self.page = Mock()
        self.page.get_current_url.return_value = app.CLOUD + '/'
        wrapper = patch.object(app, 'window', self.page, create=True)
        wrapper.start()
        self.addCleanup(wrapper.stop)
        self.raw = b'MakeRealm Link\0fixture'
        self.encoded = base64.b64encode(self.raw).decode('ascii')

    def test_clean_or_unavailable(self):
        result = self.bridge.scan_attachment(self.encoded, len(self.raw))
        self.assertIn(result, [{'status':'clean'}, {'status':'unavailable'}])

    @patch('app._amsi_scan', return_value='clean')
    def test_raw_bytes_and_origin(self, scan):
        self.assertEqual(self.bridge.scan_attachment(self.encoded, len(self.raw)), {'status':'clean'})
        scan.assert_called_once_with(self.raw)
        self.page.get_current_url.return_value = self.bridge.home + '.invalid/'
        self.assertEqual(self.bridge.scan_attachment(self.encoded, len(self.raw)), {'status':'unavailable'})
        scan.assert_called_once()

    @patch('app._amsi_scan')
    def test_invalid_inputs(self, scan):
        for encoded, size in [('!!!!', 3), ('', 0), (self.encoded, len(self.raw)-1),
                              ('QQ==', True), ('QQ==', 20*1024*1024 + 1), (None, 1)]:
            self.assertEqual(self.bridge.scan_attachment(encoded, size), {'status':'unavailable'})
        scan.assert_not_called()

    @patch('app._amsi_scan', side_effect=OSError())
    def test_no_provider(self, scan):
        self.assertEqual(self.bridge.scan_attachment(self.encoded, len(self.raw)), {'status':'unavailable'})
