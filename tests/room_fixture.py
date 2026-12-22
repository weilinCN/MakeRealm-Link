"""Run against a clean local Worker at localhost:18986 (Playwright & Edge).
Temporary profiles, no real models, no external traffic. Set MRL_QA_PICS to a
local folder for optional synthetic screenshots. No invitation or pass is saved.
"""
import os
import secrets
from pathlib import Path
from playwright.sync_api import expect

HERE = Path(__file__).resolve().parents[1]
BASE = 'http://localhost:18986'
VIEW = {'width': 1360, 'height': 900}
ROOM = '造境工作室'
PHOTO = '给今天的片头留了一点晨光。'
TIMEOUT = 20000
expect.set_options(timeout=TIMEOUT)
logins, errors, blocked = [], [], []


def local_only(route):
    if route.request.url.startswith(BASE + '/'):
        return route.continue_()
    blocked.append('HTTP')
    return route.abort()


def local_socket(ws):
    if ws.url.startswith('ws://localhost:18986/'):
        return ws.connect_to_server()
    blocked.append('WS')
    return ws.close()


def participant(browser, name, art):
    ctx = browser.new_context(viewport=VIEW, device_scale_factor=1.5, service_workers='block',
                              color_scheme='light', locale='zh-CN')
    ctx.route('**/*', local_only)
    if hasattr(ctx, 'route_web_socket'):
        ctx.route_web_socket('**/*', local_socket)
    page = ctx.new_page()
    page.set_default_timeout(TIMEOUT)
    page.on('pageerror', lambda e: errors.append(type(e).__name__))
    page.goto(BASE + '/')
    login, password = 'local' + secrets.token_hex(5), 'TestOnly!' + secrets.token_hex(16)
    logins.append(login)
    page.click('#register')
    page.fill('#user', login)
    page.fill('#pwd', password)
    page.fill('#confirmPwd', password)
    with page.expect_response(BASE + '/api/register') as result:
        page.click('#enter')
    if not result.value.ok:
        raise RuntimeError('Registration HTTP ' + str(result.value.status))
    page.click('#guideEdit')
    page.click('#profileArt')
    page.locator('.pf-shelf .pf-option').nth(art).click()
    page.fill('#profileName', name)
    with page.expect_response(BASE + '/api/profile') as result:
        page.click('#profileSave')
    assert result.value.ok
    expect(page.locator('dialog')).to_be_hidden()
    page.click('#guideSkip')
    expect(page.locator('#gate')).to_be_hidden()
    expect(page.locator('#name')).to_have_text(name)
    print('Ready', name, flush=True)
    return page


def connect(a, b):
    a.click('#new')
    a.click('#make')
    a.fill('#roomname', ROOM)
    a.locator('#encrypted').set_checked(bool(os.getenv('MRL_QA_ENCRYPTED')))
    a.click('#confirm')
    expect(a.locator('#title')).to_have_text(ROOM)
    a.click('#members')
    a.wait_for_function("()=>document.querySelector('#code')?.value.length>0")
    invitation = a.input_value('#code')
    a.keyboard.press('Escape')
    expect(a.locator('dialog')).to_be_hidden()
    b.click('#join')
    b.fill('#invite', invitation)
    b.click('#confirm')
    for p in (a, b):
        expect(p.locator('#title')).to_have_text(ROOM)
        expect(p.locator('#meta')).to_contain_text('2 位成员')
        expect(p.locator('#meta')).to_contain_text('端到端加密' if os.getenv('MRL_QA_ENCRYPTED') else '普通群')
        expect(p.locator('#draft')).to_be_visible()
    a.set_input_files('#file', HERE / 'web/shore.webp')
    expect(a.locator('#attachment')).to_be_visible()
    send(a, PHOTO)
    received(b, PHOTO)
    for p in (a, b):
        p.wait_for_function("()=>document.querySelector('#list .bubble img')?.naturalWidth>0")
    print('PASS local room and photo', flush=True)


def send(page, text):
    page.fill('#draft', text)
    page.click('#send')
    expect(page.locator('#draft')).to_have_value('')
    received(page, text)


def received(page, text):
    page.locator('#list .bubble').get_by_text(text, exact=True).last.wait_for()
