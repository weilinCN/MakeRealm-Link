"""Run against local Worker on localhost:18986 with Edge + Playwright.
Uses the real Document Picture-in-Picture API, two synthetic profiles,
no accounts or messages outside the local worker. Set MRL_QA_PICS for images.
"""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import room_fixture as test

def shot(p,name):
    if os.getenv('MRL_QA_PICS'):
        p.wait_for_timeout(410)
        p.screenshot(path=Path(os.getenv('MRL_QA_PICS'))/('pip-'+name+'.png'),scale='css')

def monitor(p):
    p.set_default_timeout(9000)
    p.on('pageerror',lambda e: test.errors.append(type(e).__name__))
    p.on('console',lambda msg:print('console error',msg.text[:130],flush=True) if msg.type=='error' else None)

def detach(p):
    p.bring_to_front()
    with p.context.expect_page(timeout=9000) as opened:
        p.click('#floatQuick')
    pip=opened.value
    monitor(pip)
    p.wait_for_selector('#pipBack')
    assert p.evaluate("()=>documentPictureInPicture.window?.document===LinkWindow.doc() && !!documentPictureInPicture.window.document.querySelector('#floatFrame')")
    pip.set_viewport_size({'width':420,'height':650})
    pip.wait_for_selector('#draft')
    assert p.locator('#draft').count()==0
    return pip

def test_float(b):
    p=test.participant(b,'苏木',2)
    q=test.participant(b,'小北',1)
    monitor(p)
    monitor(q)
    test.connect(p,q)
    # Edge can stall network requests made by a PiP target when Playwright
    # intercepts all URLs before the new target is attached. Use local DNS
    # isolation instead, and fail if a non-local request is attempted.
    p.context.on('request',lambda r: test.blocked.append('HTTP') if
                 r.url.startswith(('http:', 'https:')) and not r.url.startswith(test.BASE+'/') else None)
    p.context.unroute_all()
    assert p.evaluate('!!window.documentPictureInPicture')
    p.fill('#draft','留在原位置的草稿')
    pip=detach(p)
    assert pip.input_value('#draft')=='留在原位置的草稿'
    pip.wait_for_function("()=>document.querySelector('#list .bubble img')?.naturalWidth>0")
    shot(pip,'open')
    shot(p,'source')
    pip.click('#floatOptions')
    pip.wait_for_selector('#floatEditor')
    shot(pip,'settings')
    pip.keyboard.press('Escape')
    expect(pip.locator('dialog')).to_be_hidden()
    pip.click('#floatShrink')
    pip.set_viewport_size({'width':336,'height':90})
    pip.wait_for_selector('#floatExpand')
    shot(pip,'mini')
    print('PASS real Document PiP, composer, live dialog and collapse',flush=True)
    elsewhere=p.context.new_page()
    elsewhere.bring_to_front()
    test.send(q,'还有个细节，片尾能留两秒吗？')
    pip.wait_for_selector('html[data-float=alert]',state='attached',timeout=16000)
    assert '片尾能留两秒' not in pip.locator('#floatCapsule').inner_text()
    shot(pip,'alert')
    elsewhere.close()
    pip.click('#floatExpand')
    pip.set_viewport_size({'width':420,'height':670})
    expect(pip.locator('#list')).to_contain_text('片尾能留两秒')
    assert pip.input_value('#draft')=='留在原位置的草稿'
    pip.fill('#draft','可以，我把最后一个镜头稍微拉长。')
    pip.click('#send')
    expect(q.locator('#list')).to_contain_text('最后一个镜头',timeout=16000)
    print('PASS incoming alert, private preview, open, send, receive',flush=True)
    pip.fill('#draft','未发送的下一条')
    shot(pip,'reply')
    pip.click('#floatRestore')
    p.wait_for_selector('#draft')
    assert p.input_value('#draft')=='未发送的下一条'
    assert p.locator('main').count()==1
    pip=detach(p)
    pip.fill('#draft','保留在同一会话')
    pip.click('#floatOptions')
    pip.wait_for_selector('#floatEditor')
    pip.close()
    p.wait_for_selector('#draft')
    assert p.input_value('#draft')=='保留在同一会话'
    pip=detach(p)
    p.click('#pipBack')
    p.wait_for_selector('#draft')
    assert p.input_value('#draft')=='保留在同一会话'
    assert not p.evaluate('!!documentPictureInPicture.window')
    print('PASS restore via control, native X, source tab and draft continuity',flush=True)
    # A browser that rejects a user gesture must not leave a fake frame.
    p.evaluate("""()=>Object.defineProperty(documentPictureInPicture,'requestWindow',
        {configurable:true,value:()=>Promise.reject(new DOMException('Blocked','NotAllowedError'))})""")
    p.click('#floatQuick')
    p.wait_for_selector('#fallbackWindow')
    assert not p.evaluate("LinkWindow.attached()||!!document.documentElement.dataset.float")
    p.keyboard.press('Escape')
    p.evaluate("delete documentPictureInPicture.requestWindow")
    expect(p.locator('dialog')).to_be_hidden()
    print('PASS denied gesture returns to working chat',flush=True)
    p.click('#options')
    p.get_by_text('悬浮窗设置',exact=True).first.click()
    p.wait_for_selector('#floatType-window')
    shot(p,'types')
    p.click('#floatType-window')
    with p.context.expect_page(timeout=9000) as opened:
        p.click('#floatApply')
    popup=opened.value
    monitor(popup)
    popup.set_viewport_size({'width':432,'height':688})
    popup.wait_for_selector('#draft',timeout=16000)
    assert popup.url==test.BASE+'/?window=chat' and popup.evaluate('window.opener===null')
    assert not popup.input_value('#draft')
    expect(popup.locator('#list')).to_contain_text('最后一个镜头')
    shot(popup,'window')
    assert p.input_value('#draft')=='保留在同一会话'
    # The same entry used by the toolbar must support a second click to pin.
    expect(p.locator('#floatQuick')).to_have_attribute('title','打开独立聊天窗')
    expect(popup.locator('#floatQuick')).to_have_attribute('title','跨应用置顶')
    with popup.context.expect_page(timeout=9000) as opened:
        popup.click('#options')
        popup.click('#floatFromMenu')
    child=opened.value
    child.wait_for_selector('#draft',timeout=9000)
    assert popup.evaluate("documentPictureInPicture.window?.document===LinkWindow.doc()")
    child.close()
    popup.wait_for_selector('#draft')
    popup.close()
    assert not test.errors and not test.blocked,(test.errors,test.blocked)
    print('PASS independent popup, shared login, separate drafts',flush=True)

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='msedge',headless=True,
        args=['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'])
    try:
        test_float(browser)
    finally:
        browser.close()
