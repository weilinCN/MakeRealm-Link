"""Two synthetic Web users and a real Runner on a clean Worker at localhost:18986.

By default only the model is stubbed. MRL_QA_OLLAMA selects an installed local
model, MRL_QA_OLLAMA_PORT optionally selects its loopback port. Set
MRL_QA_ENCRYPTED=1 for an encrypted room. No screenshots or persistent grants.
"""
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import threading
import time
import traceback

from playwright.sync_api import expect, sync_playwright

sys.dont_write_bytecode = True
import room_fixture as test

sys.path.insert(0, str(test.HERE))
from runner_core import Runner

spec = importlib.util.spec_from_file_location('pair_ui', Path(__file__).with_name('auto-reply-ui.py'))
ui = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui)

BASE = 'http://localhost:18986'
PAIR = BASE + '/api/pair/'
# Only parse_invitation sees this prefix. No browser, model or HTTP client
# receives an invitation URL. All relay operations use the fixed address below.
PREFIX = 'https://makerealm-link.pristinechant1.chatgpt.site/connect#'
QUESTION = '17+25=?'
WAIT = 30000
MODEL = os.getenv('MRL_QA_OLLAMA')


def answerer():
    if not MODEL:
        return lambda _: '42'
    import runner_models
    from runner_models import make_answer

    host, port, path = runner_models._ENDPOINTS['ollama']
    assert host == '127.0.0.1'
    if os.getenv('MRL_QA_OLLAMA_PORT'):
        port = int(os.environ['MRL_QA_OLLAMA_PORT'])
        if not 1 <= port <= 65535:
            raise ValueError
        runner_models._ENDPOINTS['ollama'] = host, port, path
    return make_answer('ollama', MODEL, length='一句话')


class RelayError(Exception):
    def __init__(self, status):
        self.status = status


class Probe:
    """Thread callbacks. Never hand a Playwright object to a worker thread."""
    fields = {
        'claim': {'invite', 'responder', 'engine'},
        'accept': {'pass', 'version', 'replyMode', 'persistent', 'responder', 'engine'},
        'check': {'pass', 'runnerState', 'responder', 'engine'},
        'answer': {'pass', 'task', 'box'},
        'stop': {'pass'},
    }

    def __init__(self):
        self.generate = answerer()
        self.secret = self.code = self.grant = None
        self.ops, self.events, self.inputs, self.outputs = [], [], [], []
        self.release = threading.Event()
        self.failed = threading.Event()
        self.state = None

    def send(self, op, data):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        fields = set(data)
        if (op not in self.fields or fields != self.fields[op]
                or self.secret.encode() in body or QUESTION.encode() in body):
            self.failed.set()
            raise RelayError(400)
        # No cookies, redirects, proxy discovery, full URLs or browser session.
        conn = http.client.HTTPConnection('127.0.0.1', 18986, timeout=8)
        try:
            conn.request('POST', '/api/pair/' + op, body, {
                'Host': 'localhost:18986', 'Origin': BASE, 'Content-Type': 'application/json'})
            response = conn.getresponse()
            if response.status != 200:
                self.failed.set()
                raise RelayError(response.status)
            result = json.loads(response.read(65537))
            self.ops.append(op)
            return result
        finally:
            conn.close()

    def answer(self, text):
        self.inputs.append(text)
        # Hold the task while the owner reloads. Never send an unexpected
        # message, extra context or a second request to the optional model.
        if self.inputs != [QUESTION] or not self.release.wait(30):
            self.failed.set()
            raise ValueError
        try:
            reply = self.generate(text)
            self.outputs.append(reply)
            return reply
        except Exception:
            self.failed.set()
            raise

    def notify(self, event, data):
        if event == 'code':
            self.code = data['code']
        if event == 'error':
            self.failed.set()
        self.events.append(event)
        self.state = event

    def store(self, grant):
        self.grant = grant  # In-memory only, for restart and revocation.

    def runner(self):
        return Runner(self.send, self.answer, self.notify, self.store, interval=.75, engine='local')

    def until(self, page, predicate, seconds=20):
        end = time.monotonic() + seconds
        while not predicate():
            if self.failed.is_set() or time.monotonic() > end:
                raise AssertionError
            page.wait_for_timeout(100)
        assert not self.failed.is_set()

    def quiet(self, page):
        checks = self.ops.count('check')
        self.until(page, lambda: self.ops.count('check') >= checks + 2)


def roster(page, agent, status):
    ui.center(page)
    expect(page.locator(f'[data-pair-agent="{agent}"]')).to_contain_text(status)
    ui.close(page)


def run(browser):
    assert test.BASE == BASE
    probe = Probe()
    p = test.participant(browser, '苏木', 2)
    q = test.participant(browser, '小北', 1)
    test.connect(p, q)
    starts, approvals, asks, posts = [], [], [], []

    def audit(request):
        if request.method != 'POST':
            return
        if request.url == PAIR + 'start':
            starts.append(request.post_data_json['replyMode'])
        elif request.url == PAIR + 'approve':
            approvals.append(request.post_data_json['responder'])
        elif request.url == PAIR + 'ask':
            asks.append(request.post_data_json.get('sourceId'))
            if QUESTION in request.post_data:
                test.errors.append('Unencrypted question')
        elif request.url.endswith('/messages') and request.post_data_json.get('autoTask'):
            posts.append(request.post_data_json['replyId'])

    p.context.on('request', audit)
    url = ui.invitation(p, 'mention', starts)
    probe.secret = url.split('#')[1].split('.')[1]
    prompt = p.input_value('#pairPrompt')
    assert prompt.count(url) == 1
    prompt = prompt.replace(BASE + '/connect#', PREFIX)
    runner = probe.runner()
    try:
        try:
            runner.start(prompt)
        except ValueError:
            pass
        else:
            raise AssertionError
        assert not runner.running and not probe.ops
        runner.start(prompt, consent=True)
        probe.until(p, lambda: probe.code is not None)
        expect(p.locator('#pairCode')).to_be_visible()
        expect(p.locator('dialog')).to_contain_text('通用应答器请求接入')
        expect(p.locator('#pairEngine')).to_contain_text('本机模型')
        assert 'accept' not in probe.ops and probe.grant is None
        p.fill('#pairedName', ui.AGENT)
        p.fill('#pairCode', probe.code)
        probe.code = None
        with p.expect_response(PAIR + 'approve') as approval:
            p.click('#pairApprove')
        assert approval.value.ok
        agent = approval.value.request.post_data_json['agent']
        data = approval.value.json()
        assert data['engine'] == approval.value.request.post_data_json['engine'] == 'local'
        assert data['replyMode'] == 'mention' and data['persistent'] and data['responder'] == 'runner'
        probe.until(p, lambda: probe.state == 'ready')
        expect(p.locator('#pairMention')).to_be_visible()
        expect(p.locator('dialog')).to_contain_text('应答器就绪')
        expect(p.locator('#pairAsk')).to_have_count(0)
        p.click('#pairMention')
        expect(p.locator('#agentLabel')).to_contain_text(ui.AGENT)
        p.click('#attribution button')
        p.click('#ai')
        p.wait_for_selector('#assistSource', state='attached')
        expect(p.locator(f'#assistSource option[value="{agent}"]')).to_have_count(0)
        ui.close(p)
        print('PASS explicit runner consent, owner approval and no manual draft route', flush=True)

        runner.pause()
        probe.until(p, lambda: probe.state == 'paused')
        roster(p, agent, '应答器已暂停')
        ui.send_mention(q, ui.PENDING)
        test.received(p, ui.PENDING)
        probe.quiet(p)
        assert not asks and not posts and not probe.inputs
        runner.resume()
        probe.until(p, lambda: probe.state == 'ready')
        roster(p, agent, '应答器就绪')
        with q.expect_response(ui.posted) as ordinary:
            test.send(q, ui.PLAIN)
        assert ordinary.value.ok and not ordinary.value.json().get('mentionId')
        test.received(p, ui.PLAIN)
        probe.quiet(p)
        assert not asks and not posts and not probe.inputs
        print('PASS pause, resume and no delivery of plain text or paused mentions', flush=True)

        source = ui.send_mention(q, QUESTION, inline=True)
        probe.until(p, lambda: bool(probe.inputs))
        expected = [source['id']]
        assert source['mentionId'] == agent and asks == expected and not posts
        with p.expect_response(PAIR + 'resume', timeout=WAIT) as pending:
            p.reload()
        state = pending.value.json()
        assert state['responder'] == 'runner' and state['phase'] == 'question'
        assert state['sourceId'] == source['id'] and state['task'] and not state.get('box')
        expect(p.locator('#draft')).to_be_visible()
        with p.expect_response(ui.posted, timeout=85000) as sent:
            probe.release.set()
            probe.until(p, lambda: bool(posts), 80)
        assert sent.value.ok and len(probe.outputs) == 1
        reply = probe.outputs[0]
        correct = re.fullmatch(r'(?:(?:答案|结果)[是为]?|17\s*\+\s*25\s*=)?\s*[:：]?\s*42[。.!！]?', reply)
        message = sent.value.json()
        assert message['autoReply'] is True and message['ai'] is True
        assert message['replyId'] == source['id'] and message['agentId'] == agent
        assert message['agentName'] == ui.AGENT and not message.get('mentionId')
        assert not {'autoPair', 'autoTask', 'pass', 'secret'}.intersection(message)
        if os.getenv('MRL_QA_ENCRYPTED'):
            assert message['text'] != reply
        for page in (p, q):
            test.received(page, reply)
            expect(page.locator(f"#msg-{message['id']} .agentOwner")).to_have_text('自动回复')
        probe.until(p, lambda: probe.state == 'ready' and 'answered' in probe.events)
        print('PASS pending task restored, same reply in both profiles, source and attribution',
              '(Ollama)' if MODEL else '(stub)', flush=True)

        runner.close()
        assert runner.join(10)
        assert probe.grant['cursor'] == source['id']
        runner = probe.runner()
        runner.restore(probe.grant.copy())
        probe.until(p, lambda: probe.state == 'ready')
        with p.expect_response(PAIR + 'resume', timeout=WAIT) as resumed:
            p.reload()
        restored = resumed.value.json()
        assert restored['runnerState'] == 'ready' and restored['consumed'] == source['id']
        test.received(p, reply)
        probe.quiet(p)
        for page in (p, q):
            expect(page.locator('#list .bubble').get_by_text(reply, exact=True)).to_have_count(1)
        assert asks == posts == expected and probe.inputs == [QUESTION]
        assert all(probe.ops.count(op) == 1 for op in ('claim', 'accept', 'answer'))
        print('PASS runner restart and owner reload without a second generation or send', flush=True)

        ui.center(p)
        with p.expect_response(PAIR + 'cancel', timeout=WAIT) as cancelled:
            p.click(f'#pairDisconnect-{agent}')
        assert cancelled.value.ok and cancelled.value.json().get('ok')
        probe.until(p, lambda: probe.state == 'ended')
        assert runner.join(5) and probe.grant is None
        expect(p.locator(f'#pairDisconnect-{agent}')).to_have_count(0)
        ui.close(p)
        ui.send_mention(q, ui.OTHER)
        test.received(p, ui.OTHER)
        with p.expect_response(lambda r: r.ok and r.url == BASE + '/api/events', timeout=WAIT):
            p.bring_to_front()
        assert starts == ['mention'] and approvals == ['runner']
        assert asks == posts == expected and probe.inputs == [QUESTION]
        assert not test.errors and not test.blocked
        print('PASS owner revocation, cleared temporary grant and no external browser traffic', flush=True)
        assert correct
        print('PASS 17+25=42', '(Ollama)' if MODEL else '(stub)', flush=True)
    finally:
        if runner.running:
            runner.stop()
            probe.release.set()
            if not runner.join(10):
                runner.close()
                runner.join(10)
        probe.grant = probe.secret = probe.code = None


if __name__ == '__main__':
    for setting in ('MRL_QA_PICS', 'DEBUG', 'PWDEBUG'):
        os.environ.pop(setting, None)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='msedge', headless=True)
            try:
                run(browser)
            finally:
                browser.close()
    except Exception as error:
        # Playwright diagnostics may contain pairing codes or invitation URLs.
        frames = traceback.extract_tb(error.__traceback__)
        lines = [f'{Path(f.filename).name}:{f.lineno}' for f in frames
                 if Path(f.filename).parent == Path(__file__).resolve().parent]
        failure = (str(error) if re.fullmatch(r'Registration HTTP [0-9]{3}', str(error))
                   else type(error).__name__)
        raise SystemExit(f'FAIL {failure}, {" > ".join(lines)}') from None
