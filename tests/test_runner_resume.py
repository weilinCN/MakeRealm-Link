"""Offline, disposable Windows profile and relay. Never touch any real model."""
import os
import unittest
from unittest.mock import patch

if __package__:
    from . import test_responder_window as fixture
else:
    import test_responder_window as fixture


@unittest.skipUnless(os.name == 'nt' and fixture.ui, 'requires Windows DPAPI')
class Resume(unittest.TestCase):
    setUp = fixture.WindowBridge.setUp
    offline = fixture.WindowBridge.offline
    public = fixture.WindowBridge.public
    wait = fixture.WindowBridge.wait
    start = fixture.WindowBridge.start

    def profile_factory(self):
        return fixture.host.Profile(self.root, 'resume')

    def open_window(self):
        self.profile = self.profile_factory().acquire()
        self.controls = fixture.ui.Controls(self.profile)
        self.addCleanup(self.controls._shutdown)

    def test_restore(self):
        self.relay.phase = 'protocol'
        self.assertTrue(self.start(autoRestore=True)['ok'])
        self.wait(phase='ready')
        self.controls._shutdown()
        with patch.object(fixture.ui, 'Profile', self.profile_factory):
            self.assertTrue(fixture.ui.can_auto_restore())
        self.open_window()
        self.assertTrue(self.public(self.controls.initial())['restored']['ok'])
        self.wait(phase='ready')
        self.relay.ask()
        self.wait(count=1)
        self.assertEqual(len(self.relay.answers), 1)
        self.assertEqual(sum(op=='claim' for op,_ in self.relay.calls), 1)
        self.controls.control('pause')
        self.wait(phase='paused')
        self.controls._shutdown()
        self.open_window()
        self.assertNotIn('restored', self.controls.initial())
        self.assertFalse(self.controls.status()['active'])

    def test_previous_consent_and_nonlocal_do_not_start(self):
        self.relay.phase = 'protocol'
        self.start()
        self.wait(phase='ready')
        self.controls._shutdown()
        self.open_window()
        self.assertNotIn('restored', self.controls.initial())
        data = self.profile.read()
        self.profile.auto_restore = True
        self.assertTrue(fixture.ui._eligible(self.profile, data))
        self.assertFalse(fixture.ui._eligible(self.profile, dict(data,provider='openai')))
        self.assertFalse(fixture.ui._eligible(self.profile, dict(data,grant=dict(data['grant'],revoking=True))))

    def test_invitation_forwarded_once_without_claim(self):
        ctrl = fixture.ui.Controls(self.profile, self.relay.url)
        self.assertEqual(ctrl.initial()['invitationText'], self.relay.url)
        self.assertNotIn('invitationText', ctrl.initial())
        self.assertFalse(ctrl.status()['active'])
        self.send.assert_not_called()
