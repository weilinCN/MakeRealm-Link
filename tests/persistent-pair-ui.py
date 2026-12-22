"""Run on a clean local Worker. Repeat with MRL_QA_ENCRYPTED=1 for an encrypted room.
All actors use synthetic local profiles. Screenshots are disabled in this test.
"""
import importlib.util
import os
from pathlib import Path
import re
import traceback

from playwright.sync_api import expect, sync_playwright

import room_fixture as test

# Reuse the same UI interactions as the short- and long-lived invitation suite.
spec = importlib.util.spec_from_file_location('pair_ui', Path(__file__).with_name('auto-reply-ui.py'))
ui = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui)
BASE = test.BASE
PAIR = BASE + '/api/pair/'
WAIT = 30000


def ready(visitor):
    expect(visitor.locator('#title')).to_have_text('已连接', timeout=WAIT)
    expect(visitor.locator('#stop')).to_be_visible()
    for control in ('#claim', '#acceptProtocol', '#code'):
        expect(visitor.locator(control)).to_be_hidden()
    assert re.fullmatch(re.escape(BASE) + r'/connect#resume=[a-f0-9]{64}', visitor.url)


def owner(page, agent, *, disconnected=False):
    expect(page.locator('#draft')).to_be_visible(timeout=WAIT)
    ui.center(page)
    disconnect = page.locator('#pairDisconnect-' + str(agent))
    if disconnected:
        expect(page.locator('#pairReconnect-' + str(agent))).to_be_visible()
        expect(disconnect).to_have_count(0)
    else:
        expect(disconnect).to_be_visible(timeout=WAIT)
        expect(page.locator('.agentRoster')).to_contain_text('长期', timeout=WAIT)
    ui.close(page)


def cannot_restore(ctx, resume):
    # Knowing another browser's bookmark must not grant a visitor credential.
    other = ctx.new_page()
    checks = []
    other.on('request', lambda req: checks.append(True) if req.url.startswith(PAIR) else None)
    other.goto(resume)
    expect(other.locator('#title')).to_have_text('无法恢复连接')
    expect(other.locator('#question')).to_be_hidden()
    assert not checks
    other.close()


def offline_cycle(p, r):
    contexts = (p.context, r.context)
    try:
        for ctx in contexts:
            ctx.set_offline(True)
        for page in (p, r):
            page.wait_for_function('!navigator.onLine')
        # Observe failures from actual product requests, then require fresh
        # successful responses from both sides before trying another mention.
        with p.expect_event('requestfailed', predicate=lambda req: req.url == BASE + '/api/events'):
            with r.expect_event('requestfailed', predicate=lambda req: req.url == PAIR + 'check'):
                r.click('#refresh')
        with p.expect_response(lambda res: res.ok and res.url == BASE + '/api/events', timeout=WAIT):
            p.context.set_offline(False)
        with r.expect_response(lambda res: res.ok and res.url == PAIR + 'check', timeout=WAIT):
            r.context.set_offline(False)
        ready(r)
    finally:
        for ctx in contexts:
            ctx.set_offline(False)


def run(browser):
    os.environ.pop('MRL_QA_PICS', None)
    p = test.participant(browser, '苏木', 2)
    q = test.participant(browser, '小北', 1)
    test.connect(p, q)
    starts = []
    p.on('request', lambda req: starts.append(True) if req.url == PAIR + 'start' else None)
    url = ui.invitation(p, 'mention', starts)
    assert '.mention.keep' in url and len(starts) == 1
    r, agent = ui.pair(browser, p, url, 'mention')
    ready(r)
    resume = r.url
    invite, secret = url.split('#')[1].split('.')[:2]
    assert invite not in resume and secret not in resume
    for page in (p, r):
        assert page.evaluate("""keys => {
            const stores = JSON.stringify([localStorage, sessionStorage]);
            return keys.every(key => !stores.includes(key));
        }""", [invite, secret])

    reapproved, replies, asks = [], [], []

    def audit(req):
        if req.url in {PAIR + name for name in ('start', 'approve', 'claim', 'accept')}:
            reapproved.append(True)
        if secret in req.url or secret in (req.post_data or '') or 'resume=' in req.url:
            test.errors.append('Private invitation material exposed')

    def sent(res):
        if res.ok and res.url == PAIR + 'ask':
            asks.append(res.request.post_data_json.get('sourceId'))
        if res.ok and ui.posted(res) and res.request.post_data_json.get('autoTask'):
            replies.append(res.request.post_data_json.get('replyId'))

    p.context.on('request', audit)
    r.context.on('request', audit)
    p.context.on('response', sent)
    r.context.on('request', lambda req: test.errors.append('Visitor access') if
                 '/api/' in req.url and (not req.url.startswith(PAIR) or req.headers.get('cookie')) else None)

    fresh = browser.new_context(service_workers='block', locale='zh-CN')
    fresh.route('**/*', test.local_only)
    if hasattr(fresh, 'route_web_socket'):
        fresh.route_web_socket('**/*', test.local_socket)
    cannot_restore(fresh, resume)
    fresh.close()
    print('PASS browser-bound bookmark and no credentials in web storage', flush=True)

    with p.expect_response(PAIR + 'resume', timeout=WAIT) as resumed:
        p.reload()
    assert resumed.value.ok and resumed.value.json()['persistent'] is True
    owner(p, agent)
    r.reload()
    ready(r)
    assert not reapproved
    first = ui.send_mention(q, ui.QUESTION, inline=True)
    ui.question(r, ui.QUESTION)
    if not os.getenv('MRL_QA_ENCRYPTED'):
        # Reload while the visitor is writing. The same pending task should
        # resume without publishing the visitor's unfinished text or asking twice.
        unfinished = '先留两秒，'
        r.fill('#draft', unfinished)
        with p.expect_response(PAIR + 'resume', timeout=WAIT) as pending:
            p.reload()
        state = pending.value.json()
        assert state['phase'] == 'question' and state['sourceId'] == first['id']
        assert state.get('task') and not state.get('box')
        owner(p, agent)
        with r.expect_response(PAIR + 'check', timeout=WAIT) as checked:
            r.click('#refresh')
        assert checked.value.json()['task'] == state['task']
        expect(r.locator('#draft')).to_have_value(unfinished)
        assert asks == [first['id']] and not replies
    ui.answer(r, p, q, first, ui.ANSWER)
    assert asks == replies == [first['id']] and not reapproved
    print('PASS both pages refreshed and @ delivery resumed without another approval', flush=True)

    offline_cycle(p, r)
    # Restore via the guest device picker while another owner window is open.
    guests = r.context
    r.close()
    r = guests.new_page()
    r.on('pageerror', lambda e: test.errors.append(type(e).__name__))
    r.goto(BASE + '/connect')
    r.click('#recover')
    r.click('#savedPeers .peerResume')
    ready(r)
    twin = p.context.new_page()
    twin.on('pageerror', lambda e: test.errors.append(type(e).__name__))
    twin.goto(BASE + '/?window=chat')
    expect(twin.locator('#draft')).to_be_visible()
    second = ui.send_mention(q, ui.SELF)
    ui.question(r, ui.SELF)
    ui.answer(r, p, q, second, ui.SELF_ANSWER)
    test.received(twin, ui.SELF_ANSWER)
    expected = [first['id'], second['id']]
    assert asks == replies == expected and not reapproved
    print('PASS offline recovery, saved guest picker and two owner windows with one reply', flush=True)

    p.bring_to_front()
    ui.center(p)
    with p.expect_response(PAIR + 'cancel', timeout=WAIT) as cancelled:
        p.click('#pairDisconnect-' + str(agent))
    assert cancelled.value.ok
    expect(r.locator('#stop')).to_be_hidden(timeout=WAIT)
    cannot_restore(guests, resume)
    r.reload()
    expect(r.locator('#stop')).to_be_hidden()
    for page in (p, twin):
        page.reload()
        owner(page, agent, disconnected=True)
    ui.send_mention(q, ui.MANUAL)
    test.received(p, ui.MANUAL)
    with p.expect_response(lambda res: res.ok and res.url == BASE + '/api/events'):
        p.bring_to_front()
    assert asks == replies == expected and not reapproved
    assert not test.errors and not test.blocked, (test.errors, test.blocked)
    print('PASS revocation persists after reload; old guest and both tabs remain disconnected', flush=True)


if __name__ == '__main__':
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='msedge', headless=True)
            try:
                run(browser)
            finally:
                browser.close()
    except Exception as error:
        # Browser diagnostics may include addresses, fragments, or typed codes.
        # Report only the failing test lines, never the raw exception.
        frames = traceback.extract_tb(error.__traceback__)
        lines = [f'{Path(f.filename).name}:{f.lineno}' for f in frames
                 if Path(f.filename).parent == Path(__file__).resolve().parent]
        failure = (str(error) if re.fullmatch(r'Registration HTTP [0-9]{3}', str(error))
                   else type(error).__name__)
        raise SystemExit(f'FAIL {failure}, {" > ".join(lines)}') from None
