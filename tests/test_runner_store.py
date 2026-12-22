"""Synthetic grants, private temporary profile directories and an in-process fake relay."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

try:
    import runner_core
    import runner_store as store
except ModuleNotFoundError as exc:
    if exc.name != 'cryptography':
        raise
    store = None


PASSWORD = 'synthetic-local-password-凭据'
OPTIONS = dict(provider='ollama', model='synthetic-local-model', length='约 120 字')
GRANT = {'responder': 'runner', 'persistent': True, 'version': '1.1', 'replyMode': 'self',
         'pass': 'a' * 64, 'secret': 'b' * 64, 'floor': 19, 'cursor': 23, 'lastTask': 'c' * 64,
         'paused': False, 'revoking': False}
# These fields must be excluded even from the decrypted record.
EXTRA = {'apiKey': 'synthetic-api-key-only', 'question': 'synthetic-private-question',
         'reply': 'synthetic-private-reply', 'invite': 'd' * 64, 'code': '830127'}


class ProfileCase(unittest.TestCase):
    portable = True

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / 'profiles'

    def profile(self, name='sample', *, acquire=True, portable=None):
        p = store.Profile(self.root, name, portable=self.portable if portable is None else portable)
        self.addCleanup(p.close)
        if acquire:
            p.acquire()
        return p

    def opened(self, name='sample'):
        p = self.profile(name)
        if p.needs_password:
            p.unlock(PASSWORD)
        return p

    def assert_private(self, raw):
        for value in [PASSWORD, OPTIONS['model'], GRANT['pass'], GRANT['secret'], GRANT['lastTask'],
                      *EXTRA.values(), '"grant"', '"provider"', '"responder"']:
            self.assertNotIn(value.encode(), raw)


@unittest.skipUnless(store, 'requires runner dependencies')
class ProfileLocks(ProfileCase):
    def test_name_bounds_and_default_storage_mode(self):
        for name in ('', '.', '..', 'C:/', 'x/y', 'x\\y', 'x.y', '_a', 'A', 'a' * 33, None):
            with self.subTest(name=name), self.assertRaises(store.ProfileError):
                store.Profile(self.root, name)
        self.assertFalse(self.root.exists())
        p = store.Profile(self.root, 'a-_' + '0' * 29)
        self.assertEqual(p.needs_password, os.name != 'nt')
        self.assertEqual(p.path.parent, self.root)
        if os.name != 'nt':
            self.assertFalse(self.root.stat().st_mode & 0o077)

    def test_only_lock_owner_may_read_write_probe_or_delete(self):
        owner = self.opened()
        owner.write(GRANT, **OPTIONS)
        self.assertIs(owner.acquire(), owner)
        other = self.profile(acquire=False)
        with self.assertRaises(store.ProfileError):
            other.acquire()
        for op in [other.read, other.probe, lambda: other.unlock(PASSWORD),
                   lambda: other.write(GRANT, **OPTIONS), lambda: other.write(None, **OPTIONS)]:
            with self.assertRaises(store.ProfileError):
                op()
        self.assertEqual(owner.read()['grant'], GRANT)
        second = self.opened('other')
        second.write(dict(GRANT, cursor=24), **OPTIONS)
        owner.close()
        owner.close()
        other.acquire().unlock(PASSWORD)
        self.assertEqual(other.read()['grant']['cursor'], 23)
        self.assertEqual(second.read()['grant']['cursor'], 24)

    def test_lock_excludes_another_process_until_close(self):
        owner = self.profile()
        script = """
from runner_store import Profile, ProfileError
import sys
profile = Profile(sys.argv[1], 'sample', portable=True)
try:
    profile.acquire()
except ProfileError:
    sys.exit(7)
profile.close()
"""
        def contender():
            return subprocess.run(
                [sys.executable, '-B', '-c', script, str(self.root)], stdin=subprocess.DEVNULL,
                capture_output=True, timeout=15, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                env=dict(os.environ, PYTHONPATH=os.pathsep.join(sys.path)),
            ).returncode

        self.assertEqual(contender(), 7)
        owner.close()
        self.assertEqual(contender(), 0)

    def test_linked_targets_block_access_without_windows_symlink_privileges(self):
        p = self.profile(acquire=False)
        for target in (p.path, p.path.with_suffix('.lock')):
            with patch.object(Path, 'is_symlink', autospec=True, side_effect=lambda f: f == target):
                with self.assertRaises(store.ProfileError):
                    p.acquire()
        p.acquire()
        with patch.object(Path, 'is_symlink', autospec=True, side_effect=lambda f: f == p.path):
            with self.assertRaises(store.ProfileError):
                p.write(None, **OPTIONS)


class RoundTrip:
    """Run the same disk invariants for both portable passwords and native DPAPI."""

    def test_minimal_record_survives_reopen_and_no_plaintext_files_remain(self):
        p = self.opened()
        p.probe()
        self.assertFalse(p.exists)
        p.write({**GRANT, **EXTRA}, **OPTIONS)
        raw = p.path.read_bytes()
        self.assertEqual(raw[:4], b'MRL1' if self.portable else b'MRW1')
        self.assertLessEqual(len(raw), 16384)
        # The active Windows byte-range lock also blocks reads of the lock file.
        p.close()
        for path in self.root.iterdir():
            self.assert_private(path.read_bytes())
        if os.name != 'nt':
            self.assertFalse(p.path.stat().st_mode & 0o077)
        restored = self.opened()
        self.assertEqual(restored.read(), dict(OPTIONS, grant=GRANT))
        restored.write(GRANT, **OPTIONS)
        self.assertNotEqual(raw, restored.path.read_bytes())

    def test_another_profile_name_cannot_unlock_a_copied_record(self):
        original = self.opened()
        original.write(GRANT, **OPTIONS)
        copy = self.profile('other')
        copy.path.write_bytes(original.path.read_bytes())
        with self.assertRaises(store.ProfileError):
            if copy.needs_password:
                copy.unlock(PASSWORD)
            copy.read()
        self.assertEqual(original.read()['grant'], GRANT)

    def test_refuse_browser_or_ephemeral_grants_and_preserve_valid_pairing(self):
        p = self.opened()
        invalid = [dict(GRANT, persistent=False), dict(GRANT, persistent=1),
                   dict(GRANT, responder='browser'), {'persistent': True}, {}]
        for item in invalid:
            with self.assertRaises(store.ProfileError):
                p.write(item, **OPTIONS)
            self.assertFalse(p.exists)
        p.write(GRANT, **OPTIONS)
        previous = p.path.read_bytes()
        with self.assertRaises(store.ProfileError):
            p.write(dict(GRANT, responder='browser'), **OPTIONS)
        with self.assertRaises(store.ProfileError):
            p.write(GRANT, **dict(OPTIONS, model='x' * 17000))
        self.assertEqual(p.path.read_bytes(), previous)

    def test_corrupt_short_or_oversize_record_refused(self):
        p = self.opened()
        p.write(GRANT, **OPTIONS)
        previous = p.path.read_bytes()
        for data in [b'', previous[:32], previous[:-1], b'bad!' + previous[4:], previous + b'x' * 16385]:
            p.path.write_bytes(data)
            with self.assertRaises(store.ProfileError) as exc:
                if p.needs_password:
                    p.unlock(PASSWORD)
                p.read()
            self.assert_private(str(exc.exception).encode())
            self.assertEqual(p.path.read_bytes(), data)

    def test_fsync_and_atomic_replacement_failures_preserve_previous_record(self):
        p = self.opened()
        p.write(GRANT, **OPTIONS)
        original = p.path.read_bytes()
        before = set(self.root.iterdir())
        changed = dict(GRANT, cursor=42, paused=True)

        def failed_replace(source, destination):
            self.assertEqual(Path(destination), p.path)
            self.assertEqual(Path(source).parent, self.root)
            self.assertNotEqual(Path(source), p.path)
            self.assertEqual(p.path.read_bytes(), original)
            self.assert_private(Path(source).read_bytes())
            raise OSError('synthetic replacement failure')

        for operation, effect in [('fsync', OSError('synthetic sync failure')), ('replace', failed_replace)]:
            with patch.object(store.os, operation, side_effect=effect) as mock:
                with self.assertRaises((OSError, store.ProfileError)):
                    p.write(changed, **OPTIONS)
                mock.assert_called_once()
            self.assertEqual(set(self.root.iterdir()), before)
            self.assertEqual(p.path.read_bytes(), original)
            self.assertEqual(p.read()['grant'], GRANT)
        p.write(changed, **OPTIONS)
        self.assertEqual(p.read()['grant'], changed)
        self.assertEqual(set(self.root.iterdir()), before)

    def test_pending_revocation_survives_restart_and_only_retries_stop(self):
        p = self.opened()
        p.write(dict(GRANT, revoking=True), **OPTIONS)
        p.close()
        resumed = self.opened()
        send = Mock(return_value={'ok': True})
        answer = Mock()
        events = []
        runner = runner_core.Runner(send, answer, lambda event, _: events.append(event),
                                    lambda value: resumed.write(value, **OPTIONS), interval=.02)
        try:
            runner.restore(resumed.read()['grant'])
            self.assertTrue(runner.join(3))
        finally:
            runner.close()
            runner.join(2)
        send.assert_called_once_with('stop', {'pass': GRANT['pass']})
        answer.assert_not_called()
        self.assertEqual(events[-1], 'ended')
        self.assertFalse(resumed.exists)
        resumed.write(None, **OPTIONS)
        self.assertEqual(list(self.root.glob('*.bin')), [])
        resumed.close()
        self.assertFalse(self.profile().exists)

    def test_forgetting_one_profile_is_idempotent_and_leaves_siblings_untouched(self):
        removed = self.opened()
        sibling = self.opened('second')
        removed.write(GRANT, **OPTIONS)
        sibling.write(dict(GRANT, paused=True), **OPTIONS)
        sibling_raw = sibling.path.read_bytes()
        for _ in range(2):
            removed.write(None, **OPTIONS)
            self.assertFalse(removed.exists)
            self.assertEqual(sibling.path.read_bytes(), sibling_raw)
            self.assertTrue(sibling.read()['grant']['paused'])
        self.assertEqual(list(self.root.glob('*.bin')), [sibling.path])


@unittest.skipUnless(store, 'requires runner dependencies')
class Portable(RoundTrip, ProfileCase):
    def test_password_required_wrong_password_fails_without_overwriting(self):
        p = self.profile()
        for bad in (None, '', 'x' * 9):
            with self.assertRaises(store.ProfileError):
                p.unlock(bad)
        self.assertTrue(p.needs_password)
        with self.assertRaises(store.ProfileError):
            p.probe()
        with self.assertRaises(store.ProfileError):
            p.write(GRANT, **OPTIONS)
        self.assertFalse(p.exists)
        p.unlock(PASSWORD)
        p.write(GRANT, **OPTIONS)
        original = p.path.read_bytes()
        p.close()
        self.assertTrue(p.needs_password)
        other = self.profile()
        with self.assertRaises(store.ProfileError):
            other.unlock('incorrect-test-password')
        self.assertTrue(other.needs_password)
        with self.assertRaises(store.ProfileError):
            other.probe()
        with self.assertRaises(store.ProfileError):
            other.read()
        with self.assertRaises(store.ProfileError):
            other.write(GRANT, **OPTIONS)
        self.assertEqual(other.path.read_bytes(), original)
        other.unlock(PASSWORD)
        self.assertEqual(other.read()['grant'], GRANT)


@unittest.skipUnless(store and os.name == 'nt', 'requires runner dependencies and Windows DPAPI')
class Windows(RoundTrip, ProfileCase):
    portable = False

    def test_dpapi_failure_does_not_fall_back_to_plaintext_or_portable(self):
        p = self.profile()
        self.assertFalse(p.needs_password)
        with patch.object(store, 'protect_bytes', side_effect=OSError('synthetic DPAPI failure')):
            with self.assertRaises(store.ProfileError):
                p.probe()
            with self.assertRaises((OSError, store.ProfileError)):
                p.write(GRANT, **OPTIONS)
        self.assertFalse(p.exists)
        self.assertEqual(list(self.root.iterdir()), [p.path.with_suffix('.lock')])

    def test_native_and_password_files_are_not_interchangeable(self):
        native = self.opened()
        native.write(GRANT, **OPTIONS)
        raw = native.path.read_bytes()
        native.close()
        portable = self.profile(portable=True)
        with self.assertRaises(store.ProfileError):
            portable.unlock(PASSWORD)
            portable.read()
        self.assertEqual(portable.path.read_bytes(), raw)
        portable.write(None, **OPTIONS)
        portable.unlock(PASSWORD)
        portable.write(GRANT, **OPTIONS)
        portable.close()
        with self.assertRaises(store.ProfileError):
            self.profile().read()


if __name__ == '__main__':
    unittest.main()
