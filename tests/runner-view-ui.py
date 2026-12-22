"""Run the bundled JS with the actual Python controller and a synthetic relay."""
from contextlib import ExitStack
from functools import partial
from pathlib import Path
import os
import tempfile
from unittest.mock import patch

from playwright.sync_api import sync_playwright, expect
import responder as host
import responder_ui as ui
import runner_core as core
import runner_models
from test_runner_core import Relay, CODE

SIZE = dict(width=552, height=698)
PICS = os.environ.get('MRL_QA_PICS')


def check(page, name):
    page.wait_for_timeout(350)
    assert page.evaluate("""() => document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('main button,select, input,textarea,dd')].every(e=>{
             const r=e.getBoundingClientRect();return !r.width || r.left>=0 && r.right <= innerWidth+1
          })""")
    if PICS:
        assert not page.locator('#code:visible, #key:visible').count()
        assert not page.input_value('#invite')
        page.screenshot(path=str(Path(PICS) / ('runner-' + name + '.png')), full_page=True)


def run(br):
    with ExitStack() as stack:
        tmp = stack.enter_context(tempfile.TemporaryDirectory())
        profile = host.Profile(tmp, portable=True).acquire()
        profile.unlock('fixture-local-password')
        relay = Relay(mode='self')
        for obj, field, val in ((host,'Runner',partial(core.Runner,interval=.04)),
                                (host,'send',relay),
                                (host,'make_answer',lambda *a: lambda q: '已收到'),
                                (runner_models,'verify_local',lambda *a:None),
                                (ui,'list_local',lambda *_:['sample:small'])):
            stack.enter_context(patch.object(obj,field,val))
        controls = ui.Controls(profile)
        stack.callback(controls._shutdown)
        page = br.new_page(viewport=SIZE, locale='zh-CN', color_scheme='light')
        errors = []
        page.on('pageerror',lambda err:errors.append(type(err).__name__))
        page.on('request',lambda req:errors.append('network'))
        page.set_default_timeout(9000)
        proxy = {}
        for name in ('initial','models','inspect_invite','begin','control','status','trial'):
            page.expose_function('native_' + name, getattr(controls,name))
            proxy[name] = 'window.native_' + name
        page.set_content(ui.document())
        page.evaluate('window.pywebview={api:{'+','.join(k+':'+v for k,v in proxy.items())+'}}')
        page.evaluate('dispatchEvent(new Event("pywebviewready"))')
        page.wait_for_selector('body[data-ready=yes]')
        check(page,'initial')
        assert not relay.calls
        page.get_by_role('button',name='协作规范').click()
        expect(page.locator('dialog')).to_contain_text('v1.1')
        page.keyboard.press('Escape')
        page.select_option('#provider','anthropic')
        expect(page.locator('#providerNote')).to_contain_text('Claude')
        expect(page.locator('#key')).to_be_visible()
        page.fill('#key','simulated only')
        page.select_option('#provider','ollama')
        assert not page.input_value('#key') and not relay.calls
        page.click('#syncList')
        expect(page.locator('#model')).to_have_value('sample:small')
        # A minimized native WebView can defer the close event until another paint.
        # The explicit authorizing click must resolve even if that event never arrives.
        page.evaluate("""document.addEventListener('close', e=>e.stopImmediatePropagation(), true)""")
        page.click('#trial')
        page.click('#ok')
        expect(page.locator('#testInfo')).to_contain_text('收到文字答复')
        assert not relay.calls
        page.fill('#invite','invalid')
        expect(page.locator('#scope')).to_be_hidden()
        page.fill('#invite',relay.url)
        expect(page.locator('#scope')).to_contain_text('仅邀请人')
        assert not relay.calls and not page.input_value('#invite')
        expect(page.locator('#start')).to_be_disabled()
        page.set_viewport_size(dict(width=356,height=545))
        page.emulate_media(color_scheme='dark',reduced_motion='reduce')
        check(page,'small')
        page.set_viewport_size(SIZE)
        page.emulate_media(color_scheme='light',reduced_motion='no-preference')
        page.check('#consent')
        check(page,'scope')
        page.click('#start')
        expect(page.locator('#code')).to_have_text(CODE)
        relay.phase='protocol'
        expect(page.locator('#phase')).to_have_text('等待群内点名')
        check(page,'active')
        page.evaluate("""() => {
            const saved=pywebview.api.status;
            pywebview.api.status=async()=>{pywebview.api.status=saved;throw Error('offline')}
        }""")
        expect(page.locator('#phase')).to_have_text('状态待确认')
        assert not page.evaluate("document.body.hasAttribute('data-on')")
        expect(page.locator('#phase')).to_have_text('等待群内点名')
        assert page.evaluate("document.body.hasAttribute('data-on')")
        page.click('#pause')
        expect(page.locator('#phase')).to_have_text('自动回复已暂停')
        page.click('#pause')
        expect(page.locator('#phase')).to_have_text('等待群内点名')
        relay.ask()
        expect(page.locator('#counter')).to_contain_text('1 条')
        expect(page.locator('#phase')).to_have_text('回复已提交')
        page.click('#stop');page.click('#cancel')
        assert relay.phase=='answered'
        page.click('#stop');page.click('#ok')
        expect(page.locator('#phase')).to_have_text('连接已结束')
        page.click('#again')
        expect(page.locator('#consent')).not_to_be_checked()
        assert not profile.exists and len(relay.answers)==1 and not errors,errors
        print('PASS responsive desktop UI, grant review, no key reuse, one submission, pause and revoke')


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge',headless=True)
        try:
            run(browser)
        finally:
            browser.close()
