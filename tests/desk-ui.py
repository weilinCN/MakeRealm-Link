"""Exercise both directions of a temporary desk session on a *local* Worker.

Run with Playwright and Edge. Optional MRL_QA_PICS receives only synthetic work
samples, never an invitation, account screen, transcript with codes, or QR.
The isolated profiles don't use a real clipboard, desktop capture or filesystem
picker. No controls outside the test browsers are touched.
"""
import json
import os
from pathlib import Path
import re
import traceback

from playwright.sync_api import expect, sync_playwright

import room_fixture as test


# Secure device cookies and session state are scoped to one origin.
test.BASE = BASE = 'http://127.0.0.1:18986'
DESK = BASE + '/desk'
API = BASE + '/api/desk/'
NAME = '本地测试账户'
READY = '已临时连接该设备'
INVENTORY = '列出文件清单'
REUSE = '生成文件清单'
TODO = '整理待办'
REVIEW = '未经批准移动文件'
TIMER = '专注计时 30 秒'
FILES = [
    {'name': '片头脚本.txt', 'mimeType': 'text/plain', 'buffer': b'QA_ONLY_OPENING_17'},
    {'name': '场景笔记.txt', 'mimeType': 'text/plain', 'buffer': b'QA_ONLY_SCENE_23'},
]
NAMES = [f['name'] for f in FILES]
CONTENTS = [f['buffer'].decode() for f in FILES]
PHONE = {'width': 390, 'height': 844}
SMALL = {'width': 344, 'height': 610}
WAIT = 25000
expect.set_options(timeout=WAIT)


def watch(ctx, guest):
    def outbound(req):
        if not req.url.startswith(BASE + '/'):
            test.blocked.append('HTTP')
        if req.url.startswith(API):
            if guest and req.headers.get('cookie'):
                test.errors.append('Visitor used cookies')
            if req.method != ('GET' if req.url == API + 'session' else 'POST'):
                test.errors.append('Unexpected relay method')
        if req.method == 'POST' and req.post_data_buffer:
            raw = req.post_data_buffer.decode('utf-8', errors='replace')
            try:
                raw = json.dumps(json.loads(raw), ensure_ascii=False)
            except ValueError:
                pass
            if any(word in raw for word in (*NAMES, *CONTENTS, INVENTORY, TODO, REUSE, REVIEW, TIMER)):
                test.errors.append('Plaintext material in request')
            if req.url == API + 'post' and not req.post_data_json.get('box'):
                test.errors.append('Missing relay envelope')

    def page_error(error):
        location = re.search(r'/([a-z-]+\.js:\d+:\d+)', error.stack or '')
        test.errors.append(('guest' if guest else 'owner') + ' JS ' +
                           (location[1] if location else type(error).__name__))

    ctx.on('request', outbound)
    ctx.on('page', lambda page: page.on('pageerror', page_error))
    ctx.set_default_timeout(WAIT)


def visitor(browser, size):
    ctx = browser.new_context(viewport=size, locale='zh-CN', color_scheme='light', service_workers='block')
    ctx.route('**/*', test.local_only)
    if hasattr(ctx, 'route_web_socket'):
        ctx.route_web_socket('**/*', lambda ws: (test.blocked.append('WS'), ws.close()))
    watch(ctx, guest=True)
    return ctx


def layout(p):
    p.wait_for_timeout(300)
    assert p.evaluate("""()=>document.documentElement.scrollWidth <= innerWidth + 1 &&
        [...document.querySelectorAll('button:not([hidden])')].every(b=>{
            const r=b.getBoundingClientRect();
            return !r.width || r.left>=-1 && r.right<=innerWidth+1
        })"""), 'Horizontal overflow'


def shot(p, name, selector='body'):
    folder = os.getenv('MRL_QA_PICS')
    if not folder:
        return
    p.mouse.move(0, 0)
    p.wait_for_timeout(400)
    node = p.locator(selector)
    # Refuse to capture any verification panel, URL, QR, or personal data.
    assert not p.locator('#deskCode:visible, #deskVerify:visible, #deskJoin:visible').count()
    assert not node.locator('canvas:visible, [id*=qr i]:visible, [class*=qr i]:visible').count()
    visible = node.inner_text()
    assert not re.search(r'https?://|/desk#|[a-f0-9]{64}|\d{6}', visible, re.I)
    assert not any(label in visible for label in (NAME, *test.logins))
    node.screenshot(path=Path(folder) / ('desk-' + name + '.png'), scale='css')
    if name in ('lobby', 'shared', 'local-phone', 'shared-phone'):
        p.emulate_media(color_scheme='dark')
        p.wait_for_selector('html[data-theme=dark]', state='attached')
        p.wait_for_timeout(420)
        node.screenshot(path=Path(folder) / ('desk-' + name + '-dark.png'), scale='css')
        p.emulate_media(color_scheme='light')
        p.wait_for_selector('html[data-theme=light]', state='attached')


def verify_entry(browser):
    ctx = visitor(browser, test.VIEW)
    gate = ctx.new_page()
    gate.goto(BASE + '/')
    with ctx.expect_page() as tab:
        gate.click('#openDesk')
    desk = tab.value
    expect(desk.locator('#deskPaste')).to_be_visible()
    assert desk.url == DESK
    layout(desk)
    ctx.close()
    print('PASS signed-out desk entry in its own tab', flush=True)


def invite(p, side):
    p.wait_for_selector('#deskOwner')
    if side == 'helper':
        shot(p, 'lobby')
    with p.expect_response(API + 'start') as start:
        p.click('#deskHelp' if side == 'helper' else '#deskAsk')
    assert start.value.ok and start.value.request.post_data_json['side'] == side
    p.wait_for_selector('#deskCopyPrompt')
    p.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{configurable:true,
        value:{writes:[],async writeText(s){this.writes.push(s)}}})""")
    try:
        p.click('#deskCopyPrompt')
        p.click('#deskCopy')
        p.wait_for_function('navigator.clipboard.writes.length===2')
        prompt, link = p.evaluate('navigator.clipboard.writes')
    finally:
        p.evaluate('delete navigator.clipboard')
    target = 'device' if side == 'helper' else 'helper'
    assert re.fullmatch(re.escape(DESK) + r'#[a-f0-9]{64}\.[a-f0-9]{64}\.' + target, link)
    assert prompt.count(link) == 1 and prompt.count('/desk#') == 1
    assert not any(name in prompt for name in (NAME, *test.logins))
    return link


def join(r, link, expected_status):
    r.goto(link)
    expect(r.locator('#deskJoin')).to_be_visible()
    assert r.url == DESK
    assert not r.locator('#deskRoom').is_visible()
    with r.expect_response(API + 'claim') as claim:
        r.click('#deskJoin')
    assert claim.value.status == expected_status, claim.value.status
    assert not r.locator('#deskRoom').is_visible()


def authorize(browser, p, r, side):
    link = invite(p, side)
    join(r, link, 200)
    r.wait_for_function(r"()=>/^\d{6}$/.test(document.querySelector('#deskCode').innerText.replace(/\s/g,''))")
    code = ''.join(r.locator('#deskCode').inner_text().split())
    p.wait_for_selector('#deskVerify')
    if side == 'helper':
        stale = visitor(browser, PHONE)
        join(stale.new_page(), link, 410)
        stale.close()
        p.fill('#deskVerify', '000000' if code != '000000' else '111111')
        if p.is_enabled('#deskApprove'):
            with p.expect_response(API + 'approve') as wrong:
                p.click('#deskApprove')
            assert wrong.value.status == 409
            expect(p.locator('#deskNotice')).to_be_visible()
        assert not p.locator('#deskRoom').is_visible() and not r.locator('#deskRoom').is_visible()
    p.fill('#deskVerify', code)
    with p.expect_response(API + 'approve') as approval:
        p.click('#deskApprove')
    assert approval.value.ok, approval.value.status
    tokens = link.split('#')[1].split('.')[:2]
    for page in (p, r):
        expect(page.locator('#deskRoom')).to_be_visible()
        expect(page.locator('#deskStatus')).to_contain_text(READY)
        assert page.evaluate("""keys=>keys.every(key=>
            !JSON.stringify([sessionStorage, localStorage, location.href]).includes(key))""", tokens)
        layout(page)
    print('PASS role, code approval and isolated visitor', side, flush=True)


def post_is(kind):
    return lambda res: res.url == API + 'post' and res.request.post_data_json.get('kind') == kind


def post(p, selector, kind, task=None):
    with p.expect_response(post_is(kind)) as req:
        p.click(selector)
    assert req.value.ok, req.value.status
    data = req.value.request.post_data_json
    if task:
        assert data.get('ref') == task
    return data['nonce']


def send(helper, command):
    expect(helper.locator('#deskCancelTask')).to_be_hidden()
    helper.fill('#deskInput', command)
    return post(helper, '#deskSend', 'task')


def pending(device, command):
    expect(device.locator('#deskPlan')).to_contain_text(command)
    expect(device.locator('#deskReject')).to_be_visible()


def offline(device, helper):
    device.context.set_offline(True)
    try:
        device.wait_for_function('!navigator.onLine')
        expect(device.locator('#deskStatus')).to_contain_text(re.compile('重连|等待网络恢复'))
        task = send(helper, INVENTORY)
        assert INVENTORY not in device.locator('#deskPlan').inner_text()
    finally:
        device.context.set_offline(False)
    expect(device.locator('#deskStatus')).to_contain_text(READY)
    pending(device, INVENTORY)
    print('PASS queued task delivered after network recovery', flush=True)
    return task


def assert_private(helper):
    text = helper.locator('body').text_content()
    assert not any(word in text for word in (*NAMES, *CONTENTS))


def inventory(device, helper, task, phone):
    expect(device.locator('#deskRun')).to_be_visible()
    expect(device.locator('#deskRun')).to_be_disabled()
    assert device.locator('#deskFiles').evaluate('n=>n.multiple && !n.files.length')
    assert_private(helper)
    device.set_input_files('#deskFiles', FILES)
    expect(device.locator('#deskForget')).to_be_visible()
    assert_private(helper)
    if phone:
        shot(device, 'plan-phone')
    post(device, '#deskRun', 'finish', task)
    local = device.locator('#deskLocal')
    for name in NAMES:
        expect(local).to_contain_text(name)
    feed = helper.locator('#deskFeed')
    expect(feed).to_contain_text('已完成')
    expect(feed).to_contain_text('2 份文件')
    assert_private(helper)
    layout(device)
    layout(helper)
    shot(device, 'local-phone' if phone else 'local')
    shot(helper, 'summary' if phone else 'summary-phone')
    device.click('#shareDetail')
    expect(device.locator('#confirmDetail')).to_be_visible()
    assert_private(helper)
    assert all(name in device.input_value('#detailPreview') for name in NAMES)
    if phone:
        shot(device, 'confirmation')
        device.click('#deskCancel')
        expect(device.locator('#deskDialog')).to_be_hidden()
        assert_private(helper)
        device.click('#shareDetail')
    post(device, '#confirmDetail', 'detail', task)
    for name in NAMES:
        expect(feed).to_contain_text(name)
    assert not any(text in feed.inner_text() for text in CONTENTS)
    shot(helper, 'shared' if phone else 'shared-phone')
    print('PASS explicit selection, local review, count-only summary and file list consent', flush=True)


def task_controls(device, helper):
    # Files are reusable on the same device. Consent to run or disclose the
    # first task does not constitute consent to do either for its successor.
    events = []
    device.on('request', lambda req: events.append(req.post_data_json['kind'])
              if req.url == API + 'post' else None)
    task = send(helper, REUSE)
    pending(device, REUSE)
    expect(device.locator('#deskForget')).to_be_visible()
    expect(device.locator('#fileCount')).to_contain_text('沿用 2 份')
    assert 'finish' not in events
    post(device, '#deskRun', 'finish', task)
    for name in NAMES:
        expect(device.locator('#deskLocal')).to_contain_text(name)
    expect(device.locator('#shareDetail')).to_be_visible()
    assert 'detail' not in events
    task = send(helper, TODO)
    pending(device, TODO)
    device.click('#deskForget')
    assert device.locator('#deskFiles').evaluate('n=>!n.files.length')
    assert not any(name in device.locator('#fileNames').inner_text() for name in NAMES)
    post(device, '#deskReject', 'finish', task)
    expect(helper.locator('#deskFeed')).to_contain_text('已拒绝')
    task = send(helper, REUSE)
    pending(device, REUSE)
    expect(device.locator('#deskForget')).to_be_hidden()
    post(helper, '#deskCancelTask', 'cancel', task)
    expect(device.locator('#deskFeed')).to_contain_text('已取消')
    expect(device.locator('#deskRun')).to_be_hidden()
    assert 'detail' not in events and events.count('finish') == 2
    task = send(helper, TIMER)
    pending(device, TIMER)
    post(device, '#deskRun', 'progress', task)
    post(device, '#deskHalt', 'finish', task)
    expect(helper.locator('#deskFeed')).to_contain_text('已停止')
    print('PASS fresh approval on reuse, forget, rejection and cancellation', flush=True)


def review_only(device, helper):
    # A synthetic request without operands or paths. Never run the request.
    task = send(helper, REVIEW)
    pending(device, REVIEW)
    expect(device.locator('#planTitle')).to_have_text('转交本机处理')
    expect(device.locator('#manualBox')).to_be_visible()
    expect(device.locator('#deskRun')).to_be_disabled()
    post(device, '#deskReject', 'finish', task)
    expect(helper.locator('#deskFeed')).to_contain_text('已拒绝')
    print('PASS unsupported intent is not executed', flush=True)


def exercise(browser, account, side):
    p = account.new_page()
    p.goto(DESK)
    guests = visitor(browser, PHONE if side == 'helper' else SMALL)
    r = guests.new_page()
    authorize(browser, p, r, side)
    device, helper = (r, p) if side == 'helper' else (p, r)
    for page in (p, r):
        expect(page.locator('#deskStop')).to_be_visible()
        assert not page.locator('#deskCapture,#externalOpen,#deskImage').count()
    expect(helper.locator('#deskInput')).to_be_visible()
    expect(helper.locator('#deskRun')).to_be_hidden()
    if side == 'helper':
        task = offline(device, helper)
    else:
        task = send(helper, INVENTORY)
        pending(device, INVENTORY)
    inventory(device, helper, task, side == 'helper')
    if side == 'helper':
        task_controls(device, helper)
    else:
        review_only(device, helper)
    # Exercise the stop action as device and helper in separate sessions.
    with r.expect_response(API + 'stop') as stop:
        r.click('#deskStop')
    assert stop.value.ok
    for page in (p, r):
        expect(page.locator('#deskEnded')).to_be_visible()
        expect(page.locator('#deskRoom')).to_be_hidden()
        assert page.evaluate("""labels=>labels.every(s=>!JSON.stringify([localStorage,sessionStorage]).includes(s))""",
                             NAMES + CONTENTS)
    guests.close()
    p.close()
    print('PASS role isolation, narrow layout and bilateral teardown', flush=True)


def run(browser):
    verify_entry(browser)
    owner = test.participant(browser, NAME, 2)
    watch(owner.context, guest=False)
    for side in ('helper', 'device'):
        exercise(browser, owner.context, side)
    assert not test.errors and not test.blocked, (test.errors, test.blocked)
    print('PASS desk UI with no page errors or external traffic', flush=True)


if __name__ == '__main__':
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(channel='msedge', headless=True, args=[
                '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
            ])
            try:
                run(b)
            finally:
                b.close()
    except Exception as error:
        # Browser exceptions can contain URLs, link fragments or typed codes.
        lines = [str(f.lineno) for f in traceback.extract_tb(error.__traceback__)
                 if Path(f.filename).name == 'desk-ui.py']
        safe = str(error) if re.fullmatch(r'Registration HTTP [0-9]{3}', str(error)) else type(error).__name__
        raise SystemExit(f'FAIL {safe} at {" > ".join(lines)} {test.errors[:4]} {test.blocked[:4]}') from None
