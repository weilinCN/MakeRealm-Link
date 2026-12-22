"""Offline runner contract and transport tests. All credentials here are synthetic."""
import json
from pathlib import Path
import shutil
import subprocess
import threading
import time
import unittest
from unittest.mock import patch

try:
    import runner_core as core
except ModuleNotFoundError as exc:
    if exc.name != 'cryptography':
        raise
    core = None


SECRET, INVITE, PASS, TASK = (v * 64 for v in 'abcd')
URL = 'https://makerealm-link.pristinechant1.chatgpt.site/connect#' + INVITE + '.' + SECRET + '.'
QUESTION, ANSWER = '只问这句话 ☕️', '中文、English、🙂\n第二行'
CODE = '123456'


class Failure(RuntimeError):
    def __init__(self, status):
        self.status = status
        super().__init__(QUESTION + PASS)


class Relay:
    """Fake only the peer's five allowed operations."""

    def __init__(self, keep=True, mode='mention', engine=None):
        self.mode, self.keep = mode, keep
        self.url = URL + mode + ('.keep' if keep else '')
        self.phase = 'waiting'
        self.checks, self.calls, self.answers = [], [], []
        self.attributes = dict(ownerOnline=True, expires=core._now() + 300000,
                               persistent=keep, replyMode=mode, responder='runner')
        if engine is not None:
            self.attributes['engine'] = engine
        self.task = {}
        self.offline = False
        self.lose_accept = self.lose_answer = self.reject_answer = False

    def ask(self, **kwargs):
        self.task = dict(task=TASK, sourceId=5, deadline=core._now() + 70000,
                         box=core._encrypt(SECRET, QUESTION))
        self.task.update(kwargs)
        self.phase = 'question'

    def __call__(self, op, data):
        self.calls.append((op, data))
        if self.offline:
            raise Failure(0)
        if op == 'claim':
            if 'engine' in data:
                self.attributes.setdefault('engine', data['engine'])
            return {**self.attributes, 'pass': PASS, 'code': CODE}
        if op == 'check':
            self.checks.append(data['runnerState'])
            phase = self.phase
            if phase == 'ended':
                return {'phase': 'ended'}
            out = dict(runnerState=data['runnerState'], phase=phase, **self.attributes)
            if phase != 'waiting':
                out.update(version='1.1', floor=4)
            if phase == 'question':
                if data['runnerState'] not in ('ready', 'working') or not out['ownerOnline']:
                    out['phase'] = 'paused'
                else:
                    out.update(self.task)
            elif phase == 'answered':
                out.update(sourceId=self.task['sourceId'])
            return out
        if op == 'accept':
            self.phase = 'ready'
            if self.lose_accept:
                self.lose_accept = False
                raise Failure(0)
            return dict(ok=True, version='1.1', floor=4, **self.attributes)
        if op == 'answer':
            if self.reject_answer:
                raise Failure(409)
            self.answers.append(data)
            self.phase = 'answered'
            if self.lose_answer:
                self.lose_answer = False
                raise Failure(0)
            return {'ok': True}
        if op == 'stop':
            self.phase = 'ended'
            return {'ok': True}
        raise AssertionError(op)


@unittest.skipUnless(core, 'requires runner dependency cryptography')
class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(core, '_ERROR_COOLDOWN', .012))
        self.events, self.saved, self.requests = [], [], []
        self.relay = Relay()
        self.release = threading.Event()
        self.release.set()

    def answer(self, text):
        self.requests.append(text)
        self.release.wait(3)
        return ANSWER

    def create(self, model=None, *, engine='agent'):
        runner = core.Runner(self.relay, model or self.answer,
                             lambda event, data: self.events.append((event, data)),
                             self.saved.append, engine=engine, interval=.01)
        self.addCleanup(self.shutdown, runner)
        return runner

    def shutdown(self, runner):
        self.release.set()
        runner.close()
        self.assertTrue(runner.join(2))

    def wait(self, condition):
        end = time.monotonic() + 2
        while not condition():
            if time.monotonic() >= end:
                self.fail('timed out, events: ' + str([event for event, _ in self.events]))
            time.sleep(.003)

    def cycles(self, n=3):
        target = len(self.relay.checks) + n
        self.wait(lambda: len(self.relay.checks) >= target)

    def seen(self, name):
        self.wait(lambda: any(event == name for event, _ in self.events))

    def start(self, model=None, *, engine='agent'):
        runner = self.create(model, engine=engine)
        self.relay.phase = 'protocol'
        runner.start(self.relay.url, consent=True)
        self.seen('ready')
        return runner

    def test_only_exact_link_and_explicit_consent(self):
        good = self.relay.url
        for data in (good, '请保密\n' + good + '\n结束'):
            self.assertEqual(core.parse_invitation(data), dict(invite=INVITE, secret=SECRET,
                                                               replyMode='mention', persistent=True))
        self.assertFalse(core.parse_invitation(URL + 'self')['persistent'])
        for bad in (None, URL + 'manual', URL[:-1], URL + 'self.keep.extra', good.upper(),
                    good.replace('https:', 'http:'), good.replace('.site/', '.site.invalid/'),
                    good.replace('https://', 'https://account@'), 'local ' + good,
                    good + '?x', good + '/path', good + '\n' + good):
            with self.assertRaises(ValueError):
                core.parse_invitation(bad)
        runner = self.create()
        for flag in (False, None, 1, 'true'):
            with self.assertRaises(ValueError):
                runner.start(good, consent=flag)
        for old in ({'pass': PASS}, dict(core.parse_invitation(good), responder='browser')):
            with self.assertRaises(ValueError):
                runner.restore(old)
        self.assertFalse(self.relay.calls)

    @unittest.skipUnless(shutil.which('node'), 'requires Node WebCrypto')
    def test_webcrypto_in_both_directions(self):
        script = """
            globalThis.window = globalThis
            globalThis.crypto = require('node:crypto').webcrypto
            require('./web/pair-wire.js')
            require('./web/protocol.js')
            require('./web/reply.js')
            const {secret, box, text, url} = JSON.parse(require('node:fs').readFileSync(0,'utf8'))
            Promise.all([PairWire.decrypt(secret,box), PairWire.encrypt(secret,text),
                         LinkReply.prompt(url,'mention','5 分钟',true)])
              .then(result=>console.log(JSON.stringify(result)))
        """
        box = core._encrypt(SECRET, ANSWER)
        output = subprocess.run([shutil.which('node'), '-e', script], encoding='utf-8',
                                cwd=Path(__file__).resolve().parents[1], capture_output=True,
                                input=json.dumps(dict(secret=SECRET, box=box, text=QUESTION, url=self.relay.url)),
                                timeout=8, check=True)
        actual, encrypted, prompt = json.loads(output.stdout)
        self.assertEqual(actual, ANSWER)
        self.assertEqual(core.parse_invitation(prompt), core.parse_invitation(self.relay.url))
        self.assertEqual(core._decrypt(SECRET, encrypted), QUESTION)
        self.assertNotEqual(box, core._encrypt(SECRET, ANSWER))
        with self.assertRaises(ValueError):
            core._encrypt(SECRET, '🙂' * 2001)

    def test_owner_approval_and_claim_scope(self):
        runner = self.create()
        runner.start(self.relay.url, consent=True)
        self.seen('code')
        self.cycles()
        self.assertEqual(self.relay.calls[0], ('claim', dict(invite=INVITE, responder='runner')))
        self.assertEqual(self.events[1][1]['code'], CODE)
        self.assertEqual(set(self.relay.checks), {'paused'})
        self.assertTrue(all(call == {'pass': PASS, 'runnerState': 'paused', 'responder': 'runner'}
                            for op, call in self.relay.calls if op == 'check'))
        self.assertFalse(self.saved)
        self.assertFalse(self.requests)
        self.relay.phase = 'protocol'
        self.seen('ready')
        self.assertIn(('accept', {'pass': PASS, 'persistent': True, 'version': '1.1',
                                  'replyMode': 'mention', 'responder': 'runner'}), self.relay.calls)
        self.assertEqual(self.saved[-1]['cursor'], 4)
        self.assertFalse(self.saved[-1]['paused'])
        with self.assertRaises(ValueError):
            runner.start(self.relay.url, consent=True)
        self.relay.attributes.update(replyMode='self')
        self.assertTrue(runner.join(1))
        self.assertIsNone(self.saved[-1])
        self.assertEqual(self.events[-1][0], 'error')

    def test_claim_rejects_browser_or_changed_mode(self):
        for item in (dict(responder='browser'), dict(persistent=False), dict(replyMode='manual')):
            self.relay = Relay()
            self.relay.attributes.update(item)
            runner = self.create()
            runner.start(self.relay.url, consent=True)
            self.assertTrue(runner.join(1))
            self.assertEqual(len(self.relay.calls), 1)
            self.assertEqual(self.events[-1][0], 'error')
        self.assertFalse(self.saved)
        self.assertFalse(self.requests)

    def test_explicit_engines_report_through_approval_and_last_pause(self):
        for engine in ('local', 'cloud'):
            self.events.clear()
            self.relay = Relay()
            runner = self.start(engine=engine)
            self.assertEqual(self.relay.attributes['engine'], engine)
            self.relay.ask()
            self.seen('answered')
            self.shutdown(runner)
            self.assertEqual(self.relay.checks[-1], 'paused')
            self.assertEqual({op for op, _ in self.relay.calls}, {'claim', 'accept', 'check', 'answer'})
            for op, fields in self.relay.calls:
                if op == 'answer':
                    self.assertNotIn('engine', fields)
                else:
                    self.assertEqual(fields['engine'], engine)
            self.assertNotIn('engine', self.saved[-1])

    def test_unknown_engine_rejected_and_legacy_agent_accepts_explicit_echo(self):
        for value in ('', 'unknown', 'LOCAL', None, True):
            with self.assertRaises(ValueError):
                self.create(engine=value)
        self.assertFalse(self.relay.calls)
        self.relay = Relay(engine='agent')
        runner = self.start()
        self.shutdown(runner)
        for _, fields in self.relay.calls:
            self.assertNotIn('engine', fields)

    def test_mismatched_claim_and_missing_engine_never_authorize(self):
        self.relay = Relay(engine='cloud')
        runner = self.create(engine='local')
        runner.start(self.relay.url, consent=True)
        self.assertTrue(runner.join(1))
        self.assertEqual([op for op, _ in self.relay.calls], ['claim'])
        for missing in ('claim', 'accept', 'check'):
            relay = Relay()
            relay.phase = 'protocol'

            def incomplete(op, data):
                result = relay(op, data)
                if op == missing:
                    result.pop('engine', None)
                return result

            runner = core.Runner(incomplete, self.answer, lambda e, d: self.events.append((e, d)),
                                 self.saved.append, engine='cloud', interval=.01)
            self.addCleanup(self.shutdown, runner)
            runner.start(relay.url, consent=True)
            self.assertTrue(runner.join(1))
            self.assertEqual(self.events[-1][0], 'error')
            self.assertEqual(relay.calls[-1][0], missing)
        self.assertFalse(self.saved)
        self.assertFalse(self.requests)

    def test_restored_engine_comes_from_host_and_requires_matching_relay(self):
        runner = self.start(engine='local')
        self.shutdown(runner)
        grant = self.saved[-1]
        self.relay.ask()
        self.relay.calls.clear()
        restored = self.create(engine='cloud')
        restored.restore({**grant, 'engine': 'local'})
        self.assertTrue(restored.join(1))
        self.assertEqual(len(self.relay.calls), 1)
        self.assertEqual(self.relay.calls[0][1]['engine'], 'cloud')
        self.assertIsNone(self.saved[-1])
        self.assertFalse(self.requests)
        self.assertFalse(self.relay.answers)

    def test_changed_engine_during_model_call_suppresses_answer(self):
        self.release.clear()
        runner = self.start(engine='cloud')
        self.relay.ask()
        self.wait(lambda: self.requests)
        self.relay.attributes['engine'] = 'local'
        self.release.set()
        self.assertTrue(runner.join(1))
        self.assertFalse(self.relay.answers)
        self.assertEqual(self.events[-1][0], 'error')

    def test_blocking_model_heartbeats_and_answer_contract(self):
        self.release.clear()
        self.start()
        self.relay.ask()
        self.wait(lambda: self.requests)
        self.wait(lambda: self.relay.checks.count('working') >= 2)
        self.assertFalse(self.relay.answers)
        self.assertEqual(self.saved[-1]['cursor'], 5)
        self.release.set()
        self.seen('answered')
        self.assertEqual(self.requests, [QUESTION])
        self.assertEqual(len(self.relay.answers), 1)
        body = self.relay.answers[0]
        self.assertEqual(set(body), {'pass', 'task', 'box'})
        self.assertEqual((body['pass'], body['task']), (PASS, TASK))
        self.assertEqual(core._decrypt(SECRET, body['box']), ANSWER)
        for value in (SECRET, QUESTION, ANSWER):
            self.assertNotIn(value, str(self.relay.calls))
        for value in (SECRET, INVITE, PASS, QUESTION, ANSWER, TASK):
            self.assertNotIn(value, str(self.events))
        self.assertNotIn(QUESTION, str(self.saved))
        self.assertNotIn(ANSWER, str(self.saved))

    def test_guest_ticket_is_private_even_with_a_custom_adapter(self):
        for route in ('/desk#', '/connect#'):
            with self.assertRaises(ValueError):
                core._text('https://test.invalid' + route + INVITE + '.' + SECRET + '.helper', 8000)

    def test_no_manual_invalid_stale_or_unavailable_input(self):
        self.start()
        box = core._encrypt(SECRET, QUESTION)
        changed = ('A' if box[0] != 'A' else 'B') + box[1:]
        for item in (dict(sourceId=None), dict(sourceId=True), dict(sourceId=0), dict(sourceId='9'),
                     dict(sourceId=4), dict(sourceId=2**53), dict(task='bad'), dict(box=changed),
                     dict(deadline=core._now() - 5), dict(deadline=core._now() + 200000),
                     dict(runnerState='paused'), dict(ownerOnline=1)):
            self.relay.ask(**item)
            self.cycles()
        self.relay.attributes.update(ownerOnline=False)
        self.relay.ask()
        self.seen('waiting_owner')
        self.cycles()
        self.assertFalse(self.requests)
        self.assertFalse(self.relay.answers)
        self.relay.attributes.update(ownerOnline=True)
        self.seen('answered')
        self.assertEqual(len(self.relay.answers), 1)

    def test_pause_is_durable_and_resume_cannot_submit_old_work(self):
        self.release.clear()
        runner = self.start()
        self.relay.ask()
        self.wait(lambda: self.requests)
        runner.pause()
        self.seen('paused')
        self.assertTrue(self.saved[-1]['paused'])
        self.release.set()
        runner.resume()
        self.cycles()
        self.assertFalse(self.relay.answers)
        self.assertFalse(self.saved[-1]['paused'])
        self.relay.ask(task='e' * 64)
        self.cycles()
        self.relay.ask(sourceId=6)
        self.cycles()
        self.assertEqual(len(self.requests), 1)
        self.relay.ask(sourceId=6, task='f' * 64)
        self.seen('answered')
        self.assertEqual(len(self.requests), 2)
        self.assertEqual(len(self.relay.answers), 1)

    def test_offline_reconnect_and_lost_acknowledgements(self):
        self.relay.lose_accept = self.relay.lose_answer = True
        self.start()
        self.relay.offline = True
        self.wait(lambda: self.events[-1][0] == 'retry')
        self.relay.ask()
        self.assertFalse(self.requests)
        self.relay.offline = False
        self.seen('answered')
        self.cycles()
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(len(self.relay.answers), 1)
        self.assertEqual(sum(op == 'answer' for op, _ in self.relay.calls), 1)
        self.assertNotIn(PASS, str(self.events))

    def test_model_error_and_rejected_answer_are_not_retried(self):
        def answer(text):
            self.requests.append(text)
            if len(self.requests) == 1:
                raise RuntimeError(SECRET + QUESTION)
            return ANSWER
        self.start(answer)
        self.relay.ask()
        self.seen('error')
        self.cycles()
        self.assertEqual(len(self.requests), 1)
        self.assertNotIn(SECRET, str(self.events))
        self.assertNotIn(QUESTION, str(self.events))
        self.relay.reject_answer = True
        self.relay.ask(task='e' * 64, sourceId=6)
        self.wait(lambda: any(op == 'answer' for op, _ in self.relay.calls))
        self.cycles()
        self.assertEqual(len(self.requests), 2)
        self.assertEqual(sum(op == 'answer' for op, _ in self.relay.calls), 1)
        self.assertFalse(self.relay.answers)

    def test_transient_model_failure_reports_error_long_enough_for_owner(self):
        self.enterContext(patch.object(core, '_ERROR_COOLDOWN', .12))
        self.start(lambda _: '')
        self.relay.ask()
        self.wait(lambda: self.relay.checks[-1] == 'error')
        self.relay.phase = 'ready'  # The owner immediately releases the task.
        self.cycles()
        self.assertEqual(self.relay.checks[-3:], ['error'] * 3)
        self.wait(lambda: self.relay.checks[-1] == 'ready')
        self.assertFalse(self.relay.answers)

    def test_retry_reuses_exact_ciphertext_only_after_fresh_check(self):
        send = self.relay
        packets = []

        def drop_first(op, data):
            if op == 'answer':
                packets.append((len(send.checks), data))
                if len(packets) == 1:
                    raise Failure(0)
            return send(op, data)

        runner = core.Runner(drop_first, self.answer, lambda e, d: self.events.append((e, d)),
                             self.saved.append, interval=.01)
        self.addCleanup(self.shutdown, runner)
        self.relay.phase = 'protocol'
        runner.start(self.relay.url, consent=True)
        self.seen('ready')
        self.relay.ask()
        self.seen('answered')
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(len(packets), 2)
        self.assertGreater(packets[1][0], packets[0][0])
        self.assertEqual(packets[1][1], packets[0][1])
        self.assertEqual(len(send.answers), 1)

    def test_no_result_after_expiry_owner_disappears_or_task_changes(self):
        self.start()
        for index, change in enumerate(('expire', 'owner', 'ciphertext', 'finished')):
            self.release.clear()
            self.relay.ask(sourceId=5 + index, task=f'{index:064x}')
            self.wait(lambda: len(self.requests) == index + 1)
            if change == 'expire':
                self.relay.task['deadline'] = core._now() - 1
            elif change == 'owner':
                self.relay.attributes['ownerOnline'] = False
            elif change == 'ciphertext':
                self.relay.task['box'] = core._encrypt(SECRET, '新的问题')
            else:
                self.relay.phase = 'ready'
            self.release.set()
            self.cycles()
            self.relay.attributes['ownerOnline'] = True
            self.cycles()
            self.assertFalse(self.relay.answers)

    def test_close_and_restore_never_regenerates_in_flight_task(self):
        self.release.clear()
        runner = self.start()
        self.relay.ask()
        self.wait(lambda: self.requests)
        runner.close()
        self.assertTrue(runner.join(1))
        self.release.set()
        self.assertEqual(self.relay.checks[-1], 'paused')
        grant = self.saved[-1]
        self.assertEqual(grant['lastTask'], TASK)
        self.assertFalse(grant['revoking'])
        for change in (dict(responder='browser'), dict(replyMode='manual'), dict(persistent=False),
                       dict(version='old'), dict(paused=1), dict(cursor=0), dict(lastTask=None)):
            with self.assertRaises(ValueError):
                self.create().restore({**grant, **change})
        restored = self.create()
        restored.restore(grant)
        self.cycles()
        self.assertFalse(self.relay.answers)
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(sum(op == 'accept' for op, _ in self.relay.calls), 1)
        self.relay.phase = 'ended'
        self.assertTrue(restored.join(1))
        self.assertIsNone(self.saved[-1])
        self.assertEqual(self.events[-1][0], 'ended')

    def test_restored_pause_never_reports_ready_before_manual_resume(self):
        runner = self.start()
        runner.pause()
        self.seen('paused')
        runner.close()
        self.assertTrue(runner.join(1))
        self.relay.checks.clear()
        self.relay.ask()
        restored = self.create()
        restored.restore(self.saved[-1])
        self.cycles()
        self.assertEqual(set(self.relay.checks), {'paused'})
        self.assertFalse(self.requests)
        restored.resume()
        self.seen('answered')
        self.assertEqual(len(self.requests), 1)

    def test_owner_revokes_while_worker_is_blocked(self):
        self.release.clear()
        runner = self.start()
        self.relay.ask()
        self.wait(lambda: self.requests)
        self.relay.phase = 'ended'
        self.assertTrue(runner.join(1))
        self.release.set()
        self.assertIsNone(self.saved[-1])
        self.assertFalse(self.relay.answers)
        self.assertNotIn('answered', [event for event, _ in self.events])

    def test_reservation_write_failure_never_dispatches_to_model(self):
        def store(grant):
            if grant and grant.get('cursor') != grant.get('floor'):
                raise OSError(PASS)
            self.saved.append(grant)

        runner = core.Runner(self.relay, self.answer, lambda e, d: self.events.append((e, d)),
                             store, interval=.01)
        self.addCleanup(self.shutdown, runner)
        self.relay.phase = 'protocol'
        runner.start(self.relay.url, consent=True)
        self.seen('ready')
        self.relay.ask()
        self.assertTrue(runner.join(1))
        self.assertFalse(self.requests)
        self.assertFalse(self.relay.answers)
        self.assertEqual(self.events[-1][0], 'error')
        self.assertNotIn(PASS, str(self.events))

    def test_offline_stop_is_restored_only_for_revocation(self):
        self.release.clear()
        runner = self.start()
        self.relay.ask()
        self.wait(lambda: self.requests)
        self.relay.offline = True
        runner.stop()
        self.wait(lambda: self.saved[-1]['revoking'])
        self.seen('retry')
        self.release.set()
        runner.close()
        self.assertTrue(runner.join(1))
        self.assertTrue(self.saved[-1]['revoking'])
        self.relay.calls.clear()
        self.relay.offline = False
        restored = self.create()
        restored.restore(self.saved[-1])
        self.assertTrue(restored.join(1))
        self.assertEqual(self.relay.calls, [('stop', {'pass': PASS})])
        self.assertIsNone(self.saved[-1])
        self.assertFalse(self.relay.answers)

    def test_ephemeral_self_mode_never_persists(self):
        self.relay = Relay(False, 'self')
        runner = self.start()
        self.relay.ask()
        self.seen('answered')
        runner.close()
        self.assertTrue(runner.join(1))
        self.assertEqual(self.relay.calls[-1], ('stop', {'pass': PASS}))
        self.assertFalse(self.saved)


if __name__ == '__main__':
    unittest.main()
