"""Local browser regression. Run against a fresh Worker on localhost:18986.

Set MRL_QA_ENCRYPTED=1 for an encrypted room. Optional MRL_QA_PICS contains
only fictitious sample data. The temporary guest is driven by this test, not a
model. All three browser profiles are restricted to the local Worker.
"""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import room_fixture as test

BASE = test.BASE
AGENT = '映川'
DRAFT = '我再对一下最后一版的字幕。'
OLD = '水声要不要先于画面出现？'
PLAIN = '@映川 昨天那版的配乐我很喜欢。'
QUESTION = '第一个镜头要留几秒？'
ANSWER = '先留两秒，等光线扫过山脊再切。'
PENDING = '白色的片名放在水面上，会不会太浅？'
OTHER = '片尾那段音乐要再短一点吗？'
SELF = '片尾要不要加一个淡出？'
SELF_ANSWER = '可以，在最后半秒里慢慢淡出。'
MANUAL = '旁白从第几秒开始合适？'


def shot(page, name, target='dialog'):
    folder = os.getenv('MRL_QA_PICS')
    if not folder:
        return
    page.mouse.move(0, 0)
    page.wait_for_timeout(390)
    node = page.locator(target)
    # Hidden inputs may already exist on the invitation screen. Do not take
    # screenshots if the prompt, credentials or a pairing code are visible.
    assert not node.locator('#pairPrompt:visible, #pairCode:visible, #code:visible').count()
    assert not re.search(r'/connect#|[a-f0-9]{64}|\d{6}', node.inner_text(), re.I)
    node.screenshot(path=Path(folder) / ('auto-' + name + '.png'), scale='css')


def center(p):
    p.click('#options')
    p.click('#groupAgents')


def close(p):
    p.keyboard.press('Escape')
    expect(p.locator('dialog')).to_be_hidden()


def posted(response):
    return response.request.method == 'POST' and response.url.endswith('/messages')


def send_mention(p, text, *, inline=False):
    if inline:
        p.fill('#draft', '@' + AGENT[0])
        match = p.locator('#agentSuggestions button').first
        expect(match).to_contain_text(AGENT)
        shot(p, 'suggestions', '#room')
        match.click()
        expect(p.locator('#draft')).to_have_value('')
        expect(p.locator('#agentSuggestions')).to_be_hidden()
    else:
        p.click('#callAgent')
        p.locator('.agentChoice').filter(has_text=AGENT).click()
    expect(p.locator('#agentLabel')).to_contain_text(AGENT)
    with p.expect_response(posted) as posted_message:
        test.send(p, text)
    response = posted_message.value
    assert response.ok, response.status
    message = response.json()
    assert message['mentionId'] > 0 and not message['ai']
    return message


def selected(p, mode):
    keep = p.locator('#pairKeep')
    expect(keep).to_have_attribute('role', 'switch')
    expect(keep).to_have_attribute('aria-checked', 'true')
    toggle = p.locator('#pairAuto')
    expect(toggle).to_be_visible()
    expect(toggle).to_have_attribute('role', 'switch')
    expect(toggle).to_have_attribute('aria-checked', 'false' if mode == 'manual' else 'true')
    assert not p.locator('#pairPrompt').count()
    for control in ('#replyMode-mention', '#replyMode-self', '#pairLength'):
        if mode == 'manual':
            expect(p.locator(control)).to_be_hidden()
        else:
            expect(p.locator(control)).to_be_visible()
    if mode == 'manual':
        return
    button = p.locator('#replyMode-' + mode)
    assert button.evaluate("""b=>b.checked || b.matches('[aria-checked="true"],[aria-pressed="true"]')""")


def invitation(p, mode, starts, agent_id=None, previous=None):
    before = len(starts)
    center(p)
    p.click('#pairReconnect-' + str(agent_id) if agent_id else '#agentPair')
    selected(p, previous or ('manual' if agent_id else 'mention'))
    if not agent_id:
        shot(p, 'settings')
        p.set_viewport_size({'width': 350, 'height': 690})
        p.wait_for_timeout(350)
        assert p.locator('dialog').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        shot(p, 'settings-small')
        p.set_viewport_size(test.VIEW)
        p.click('#pairAuto')
        selected(p, 'manual')
        shot(p, 'settings-off')
    desired = 'false' if mode == 'manual' else 'true'
    if p.get_attribute('#pairAuto', 'aria-checked') != desired:
        p.click('#pairAuto')
    if mode != 'manual':
        p.click('#replyMode-' + mode)
    selected(p, mode)
    if mode != 'manual':
        history=p.locator('#pairHistory')
        expect(history).to_have_attribute('aria-checked','false' if os.getenv('MRL_QA_ENCRYPTED') else 'true')
        if mode=='self' and history.get_attribute('aria-checked')=='true':
            history.click()
    assert len(starts) == before, 'Changing the switch must not start a pairing'
    with p.expect_response(BASE + '/api/pair/start') as creation:
        p.click('#pairContinue')
    assert creation.value.ok and creation.value.request.post_data_json['replyMode'] == mode
    assert creation.value.json()['persistent'] is True
    assert len(starts) == before + 1
    p.wait_for_selector('#pairCopy')
    prompt = p.input_value('#pairPrompt')
    private = (test.ROOM, '苏木', '小北', test.PHOTO, DRAFT, OLD, QUESTION, ANSWER, *test.logins)
    assert not any(item in prompt for item in private), 'Personal or room data in invitation'
    assert prompt.count('/connect#') == 1
    found = re.search(re.escape(BASE) + r'/connect#[a-f0-9]{64}\.[a-f0-9]{64}\.' + mode + r'\.keep\b', prompt)
    assert found, 'Invitation must carry the chosen reply mode'
    assert '保持连接' in prompt and '30 分钟' not in prompt
    if mode == 'manual':
        assert '仅交草稿' in prompt and '30 秒' not in prompt and '启动自动通信' not in prompt
    else:
        scope = '本群成员' if mode == 'mention' else '仅我本人'
        for phrase in ('自动通信', 'onMention', '5 轮', '90 秒', scope):
            assert phrase in prompt, f'Automatic invitation missing {phrase}'
    if mode == 'mention':
        shot(p, 'invitation')
    # Stub only this page for the duration of a genuine button click. Keep
    # counts and equality in the browser, never write to the OS clipboard.
    p.evaluate("""() => {
        const clipboard = {calls: 0, matches: false, async writeText(text) {
            this.calls++;
            this.matches = text === document.querySelector('#pairPrompt').value;
        }};
        Object.defineProperty(navigator, 'clipboard', {value: clipboard, configurable: true});
    }""")
    try:
        p.click('#pairCopy')
        assert p.evaluate('navigator.clipboard.calls === 1 && navigator.clipboard.matches')
        expect(p.locator('#pairPrompt')).to_be_hidden()
    finally:
        p.evaluate('delete navigator.clipboard')
    return found.group()


def pair(browser, p, url, mode, agent_id=None, before_accept=None):
    ctx = browser.new_context(viewport={'width': 390, 'height': 810},
                              locale='zh-CN', color_scheme='light', service_workers='block')
    ctx.route('**/*', test.local_only)
    if hasattr(ctx, 'route_web_socket'):
        ctx.route_web_socket('**/*', test.local_socket)
    r = ctx.new_page()
    r.set_default_timeout(test.TIMEOUT)
    r.on('pageerror', lambda e: test.errors.append(type(e).__name__))
    secret = url.split('#')[1].split('.')[1]

    def audit(req):
        if '/api/' in req.url:
            body = req.post_data or ''
            if (not req.url.startswith(BASE + '/api/pair/') or req.headers.get('cookie')
                    or any(s in body for s in (secret, QUESTION, ANSWER, SELF, SELF_ANSWER, DRAFT))):
                test.errors.append('Visitor isolation')

    r.on('request', audit)
    try:
        r.goto(url)
    except Exception:
        raise AssertionError('Cannot open persistent invite') from None
    assert r.url == BASE + '/connect'
    expect(r.locator('#modeTitle')).to_have_text({
        'mention': '群成员 @ 时自动回群',
        'self': '仅邀请方 @ 时自动回群',
        'manual': '逐条审核',
    }[mode])
    expect(r.locator('#modeDetail')).to_be_visible()
    if mode == 'mention':
        shot(r, 'claim', '.sheet')
    with r.expect_response(BASE + '/api/pair/claim') as claim:
        r.click('#claim')
    assert claim.value.ok and claim.value.json()['replyMode'] == mode
    assert claim.value.json()['persistent'] is True
    r.wait_for_function(r"()=>document.querySelector('#code').innerText.replace(/\s/g,'').length===6")
    code = ''.join(r.locator('#code').inner_text().split())
    p.wait_for_selector('#pairCode')
    expect(p.locator('.wakeGuide')).to_have_count(0 if mode=='manual' else 1)
    if agent_id:
        expect(p.locator('#pairedName')).to_have_value(AGENT)
    else:
        p.fill('#pairedName', AGENT)
    p.fill('#pairCode', code)
    with p.expect_response(BASE + '/api/pair/approve') as approval:
        p.click('#pairApprove')
    assert approval.value.ok and approval.value.json()['replyMode'] == mode
    assert approval.value.json()['persistent'] is True
    current = approval.value.request.post_data_json['agent']
    assert current > 0 and (not agent_id or agent_id == current)
    p.wait_for_selector('#pairProtocol')
    r.wait_for_selector('#acceptProtocol')
    expect(r.locator('#protocolVersion')).to_contain_text('1.1')
    expect(r.locator('#keepPeer')).not_to_be_checked()
    expect(r.locator('#acceptProtocol')).to_be_disabled()
    if before_accept:
        old = before_accept()
        assert not r.locator('#question').is_visible()
    r.check('#keepPeer')
    with r.expect_response(BASE + '/api/pair/accept') as accepted:
        r.click('#acceptProtocol')
    assert accepted.value.ok and accepted.value.request.post_data_json['replyMode'] == mode
    assert accepted.value.json()['persistent'] is True
    r.wait_for_function(r"()=>/^#resume=[a-f0-9]{64}$/.test(location.hash)")
    if before_accept:
        assert old['mentionId'] == current and accepted.value.json()['floor'] >= old['id']
    p.wait_for_selector('#pairAsk')
    expect(p.locator('.wakeGuide')).to_have_count(0 if mode=='manual' else 1)
    if mode!='manual':
        expect(p.locator('.wakeDownload')).to_have_attribute('href', re.compile(r'/MakeRealmLink-Wake\.zip$'))
    close(p)
    return r, current


def question(r, text):
    expect(r.locator('#material')).to_contain_text(text, timeout=24000)
    expect(r.locator('#delivery')).to_be_visible()
    expect(r.locator('#answer')).to_contain_text('自动回群')
    body = r.locator('#material').inner_text()
    assert not any(word in body for word in (test.PHOTO, OTHER, DRAFT, '苏木', '小北'))
    if os.getenv('MRL_QA_ENCRYPTED'):
        assert OLD not in body and PLAIN not in body
    else:
        assert body.index(OLD)<body.index(PLAIN)<body.index(text)
        if text==PENDING: assert ANSWER in body and AGENT in body


def answer(r, p, q, source, reply):
    r.fill('#draft', reply)
    with p.context.expect_event('response', predicate=auto_post, timeout=24000) as sent:
        r.click('#answer')
    verify_delivery(r, p, q, source, reply, sent.value)


def auto_post(response):
    return posted(response) and bool(response.request.post_data_json.get('autoTask'))


def verify_delivery(r, p, q, source, reply, response):
    assert response.ok, response.status
    message = response.json()
    assert message['autoReply'] is True and message['ai'] is True
    assert message['replyId'] == source['id'] and message['agentId'] == source['mentionId']
    assert not message.get('mentionId') and message['agentName'] == AGENT
    assert not {'autoPair', 'autoTask', 'pass', 'secret'}.intersection(message)
    if os.getenv('MRL_QA_ENCRYPTED'):
        assert reply not in message['text']
    for page in (p, q):
        test.received(page, reply)
        expect(page.locator('#list .bubble').get_by_text(reply, exact=True)).to_have_count(1)
        expect(page.locator(f"#msg-{message['id']} .agentOwner")).to_have_text('自动回复')
    expect(r.locator('#question')).to_be_hidden()


def remain_quiet(p, r, requests, expected):
    # Wait through an actual successful visitor check, not just a paint.
    with r.expect_response(BASE + '/api/pair/check') as check:
        r.click('#refresh')
    assert check.value.json()['phase'] == 'ready'
    p.wait_for_timeout(900)
    assert requests == expected
    assert not r.locator('#question').is_visible() and not r.locator('#material').inner_text()


def run(browser):
    p = test.participant(browser, '苏木', 2)
    q = test.participant(browser, '小北', 1)
    if os.getenv('MRL_QA_PICS'):
        q.set_viewport_size({'width': 1310, 'height': 1010})
    test.connect(p, q)
    asks, posts, starts = [], [], []

    def outbound(req):
        if req.url == BASE + '/api/pair/ask':
            asks.append(req.post_data_json.get('sourceId'))
        if req.url == BASE + '/api/pair/start':
            starts.append(req.post_data_json.get('replyMode'))
        if req.method == 'POST' and req.url.endswith('/messages') and req.post_data_json.get('autoTask'):
            posts.append(req.post_data_json.get('replyId'))

    p.on('request', outbound)
    # Any confirmation required by a reconnect is accepted only on this
    # isolated profile. A per-question prompt would leave the test blocked.
    def reconnect_confirm(d):
        if '重连' in d.message or '断开' in d.message or '重新连接' in d.message:
            d.accept()
        else:
            test.errors.append('Unexpected confirmation')
            d.dismiss()

    p.on('dialog', reconnect_confirm)

    def before_accept():
        message = send_mention(q, OLD)
        test.received(p, OLD)
        assert asks == []
        return message

    url = invitation(p, 'mention', starts)
    assert starts == ['mention']
    r, agent = pair(browser, p, url, 'mention', before_accept=before_accept)
    test.send(q, PLAIN)
    test.received(p, PLAIN)
    remain_quiet(p, r, asks, [])
    print('PASS pre-approval floor, ordinary text and explicit visitor consent', flush=True)

    p.fill('#draft', DRAFT)
    with p.expect_response(BASE + '/api/pair/ask') as cold_start:
        first = send_mention(q, QUESTION, inline=True)
    budget = cold_start.value.json()['deadline'] - p.evaluate('Date.now()')
    assert 180000 < budget <= 240000, 'Cold browser did not receive its bounded startup allowance'
    question(r, QUESTION)
    expect(p.locator(f"#msg-{first['id']} .replyProgress")).to_contain_text('连接页已收到')
    assert asks == [first['id']]
    shot(r, 'delivery', '.sheet')
    answer(r, p, q, first, ANSWER)
    expect(p.locator('#draft')).to_have_value(DRAFT)
    shot(q, 'reply', '#room')
    print('PASS another member @, automatic reply, attribution, quote and draft preservation', flush=True)

    # Only the owner on the bound device edits this assistant. A rename
    # must keep its existing pairing and must not rewrite old attributions.
    center(q)
    expect(q.locator('#pairPersona-' + str(agent))).to_have_count(0)
    close(q)
    assert q.evaluate("""async id=>{
      try{await api('rooms/'+active.id+'/agents',{op:'rename',id,name:'不可更名'});return false}
      catch(e){return e.status===403}
    }""",agent)
    # Exercise the bundled desktop heartbeat against the same active session.
    shell=(Path(__file__).resolve().parents[1]/'desktop'/'shell.js').read_text(encoding='utf8')
    p.evaluate(shell)
    p.evaluate('()=>{for(let i=0;i<10;i++)window.__linkReaderTick()}')
    center(p)
    expect(p.locator('[data-pair-agent="'+str(agent)+'"]')).to_contain_text('本机自动读取中')
    editor='#pairPersona-'+str(agent)
    p.click(editor)
    toggle=p.locator('#personaHistory')
    initial='false' if os.getenv('MRL_QA_ENCRYPTED') else 'true'
    expect(toggle).to_have_attribute('aria-checked',initial)
    toggle.click()
    p.fill('#personaName','映川·剪辑')
    expect(p.locator('.agentPersona .wakeGuide')).to_have_count(1)
    p.fill('#personaStyle','先说结论')
    p.select_option('#personaLength','一句话')
    with p.expect_response(BASE+'/api/pair/history') as changed:
        p.click('#personaSave')
    assert changed.value.json()['shareHistory']==(initial=='false')
    p.wait_for_selector(editor)
    p.click(editor)
    expect(p.locator('#personaName')).to_have_value('映川·剪辑')
    expect(toggle).to_have_attribute('aria-checked','true' if initial=='false' else 'false')
    toggle.click()
    expect(p.locator('#personaStyle')).to_have_value('先说结论')
    assert p.evaluate("id=>LinkReply.persona(id+100).style",agent)==''
    p.fill('#personaName',AGENT)
    p.click('#personaSave')
    p.wait_for_selector(editor)
    close(p)
    print('PASS only owner can personalize, rename retained pairing, second agent isolated', flush=True)

    pending = send_mention(q, PENDING)
    question(r, PENDING)
    expect(r.locator('#material')).to_contain_text('先说结论')
    expect(r.locator('#material')).to_contain_text('一句话')
    center(p)
    p.click(editor)
    p.fill('#personaStyle','')
    p.select_option('#personaLength','')
    p.click('#personaSave')
    p.wait_for_selector(editor)
    close(p)
    r.fill('#draft', '这条尚未提交，撤销后不应发出。')
    center(p)
    p.click('#pairReconnect-' + str(agent))
    selected(p, 'mention')
    p.click('#pairAuto')
    selected(p, 'manual')
    p.click('#pairSettingsBack')
    expect(p.locator('#pairReconnect-' + str(agent))).to_be_visible()
    close(p)
    assert starts == ['mention']
    expect(r.locator('#question')).to_be_visible()
    url = invitation(p, 'self', starts, agent, 'mention')
    expect(r.locator('#stop')).to_be_hidden()
    assert not r.input_value('#draft')
    own, _ = pair(browser, p, url, 'self', agent)
    # The visitor supplies a local text handler. Do not click or type in the
    # visitor's answer form. A deferred answer lets us inspect the question.
    own.evaluate("""reply => {
        window.mentions = [];
        const ready = new Promise(resolve => { window.finishReply = resolve });
        window.MakeRealmAssistant = { async replyText(text, {signal, deadline}) {
            window.mentions.push({text, valid: signal instanceof AbortSignal &&
                !signal.aborted && Number.isFinite(deadline) && deadline > Date.now()});
            await ready;
            return reply;
        }};
        window.dispatchEvent(new Event('makerealm-assistant-ready'));
        window.dispatchEvent(new Event('makerealm-assistant-ready'));
    }""", SELF_ANSWER)
    send_mention(q, OTHER)
    test.received(p, OTHER)
    remain_quiet(p, own, asks, [first['id'], pending['id']])
    assert own.evaluate('window.mentions.length') == 0
    assert posts == [first['id']]
    expect(p.locator('#draft')).to_have_value(DRAFT)
    p.fill('#draft', '')
    mine = send_mention(p, SELF)
    own.wait_for_function('() => window.mentions.length > 0')
    assert own.evaluate('window.mentions') == [{'text': SELF, 'valid': True}]
    expect(own.locator('#material')).to_contain_text(SELF)
    with p.context.expect_event('response', predicate=auto_post, timeout=24000) as sent:
        own.evaluate('window.finishReply()')
    verify_delivery(own, p, q, mine, SELF_ANSWER, sent.value)
    assert own.evaluate('window.mentions') == [{'text': SELF, 'valid': True}]
    assert own.evaluate('window.mentions.length') == 1
    print('PASS visitor listener answered own mention exactly once without a submit click', flush=True)
    print('PASS reconnect cancels pending work; self mode excludes another member', flush=True)

    url = invitation(p, 'manual', starts, agent, 'self')
    expect(own.locator('#stop')).to_be_hidden()
    manual, _ = pair(browser, p, url, 'manual', agent)
    send_mention(q, MANUAL)
    test.received(p, MANUAL)
    remain_quiet(p, manual, asks, [first['id'], pending['id'], mine['id']])
    assert starts == ['mention', 'self', 'manual']
    assert posts == [first['id'], mine['id']]
    center(p)
    p.click('#pairReconnect-' + str(agent))
    selected(p, 'manual')
    p.click('#pairSettingsBack')
    p.click('#pairDisconnect-' + str(agent))
    expect(manual.locator('#stop')).to_be_hidden()
    assert not test.errors and not test.blocked, (test.errors, test.blocked)
    print('PASS manual mode and disconnect; no duplicate sends or external traffic', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge', headless=True)
        try:
            run(browser)
        finally:
            browser.close()
