"""No network or real account. The WebView2 smoke test is app.py --float-test."""
import importlib.util
import sys
import unittest
from unittest.mock import Mock, patch


@unittest.skipUnless(sys.platform == 'win32' and importlib.util.find_spec('webview'), 'Windows desktop only')
class FloatingWindow(unittest.TestCase):
    def setUp(self):
        import app
        self.app = app
        self.bridge = app.Desktop('http://127.0.0.1:7777')

    def test_protocol_rejects_unknown_arguments_before_native_access(self):
        for args in [('wide', 'br', True, 'medium'), (None, 'tl', False, 'small'),
                     ('mini', 'right', True, 'medium'), ('open', 'tl', 1, 'large'),
                     ('alert', 'bl', False, 'max'), ('full', 'tr', 'false', 'medium'),
                     ([], 'bl', True, 'small')]:
            with self.subTest(args=args), patch.object(self.app, 'window', create=True) as window:
                result = self.bridge.float_mode(*args)
                self.assertFalse(result['ok'])
                self.assertTrue(result['error'])
                window.get_current_url.assert_not_called()
                window.native.Invoke.assert_not_called()

    def test_other_sites_cannot_change_the_window(self):
        for url in ('http://127.0.0.1:77770/', 'https://example.org/', '', None):
            fake = Mock()
            fake.get_current_url.return_value = url
            with self.subTest(url=url), patch.object(self.app, 'window', fake, create=True):
                result = self.bridge.float_mode('mini', 'br', True, 'medium')
                self.assertFalse(result['ok'])
                self.assertIn('可信', result['error'])
                fake.native.Invoke.assert_not_called()

    def test_presets_and_dpi_on_monitor_with_negative_origin(self):
        left, top, width, height = area = (-3840, -1200, 3840, 2088)
        for scale in (1.0, 1.25, 1.5, 1.75, 2.0):
            gap = round(scale * 22)
            for state, logical in [('mini', [(182, 56), (226, 64), (258, 72)]),
                                   ('alert', [(318, 86)] * 3),
                                   ('open', [(368, 558), (420, 680), (490, 780)])]:
                for size, (w, h) in zip(('small', 'medium', 'large'), logical):
                    for corner in ('br', 'bl', 'tr', 'tl'):
                        x, y, pw, ph = self.app._float_bounds(area, scale, state, corner, size)
                        self.assertEqual((pw, ph), (round(w * scale), round(h * scale)))
                        self.assertEqual(x - left if 'l' in corner else left + width - x - pw, gap)
                        self.assertEqual(y - top if 't' in corner else top + height - y - ph, gap)

    def test_scaled_small_work_area_never_clips_chat_controls(self):
        for area in [(0, 0, 1280, 680), (55, 30, 810, 530), (-600, 0, 600, 750)]:
            left, top, width, height = area
            for corner in ('br', 'bl', 'tr', 'tl'):
                x, y, w, h = self.app._float_bounds(area, 2.0, 'open', corner, 'large')
                self.assertGreaterEqual(x, left)
                self.assertGreaterEqual(y, top)
                self.assertLessEqual(x + w, left + width)
                self.assertLessEqual(y + h, top + height)
                self.assertGreaterEqual(w, min(width, 640))
                self.assertGreaterEqual(h, min(height, 800))
