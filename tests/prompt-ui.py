"""Check that prompt generation is opt-in and editing invalidates the old link.
Use a local Worker and synthetic browser profiles only. No system clipboard.
"""
import re
from playwright.sync_api import sync_playwright, expect
import room_fixture as test


def verify(browser):
    p = test.participant(browser, '林溪', 1)
    p.click('#new')
    p.click('#make')
    p.fill('#roomname', test.ROOM)
    p.locator('#encrypted').set_checked(False)
    p.click('#confirm')
    expect(p.locator('#title')).to_have_text(test.ROOM)
    p.click('#options')
    p.click('#groupAgents')
    p.click('#agentPair')
    endpoint = test.BASE + '/api/pair/'
    starts = []
    p.on('request', lambda r: starts.append(True) if r.url == endpoint + 'start' else None)
    keep = p.locator('#pairKeep')
    expect(keep).to_have_attribute('role', 'switch')
    expect(keep).to_have_attribute('aria-checked', 'true')
    toggle = p.locator('#pairAuto')
    expect(toggle).to_have_attribute('aria-checked', 'true')
    expect(p.locator('#replyMode-mention')).to_have_attribute('aria-pressed', 'true')
    toggle.focus()
    p.keyboard.press('Space')
    expect(toggle).to_have_attribute('aria-checked', 'false')
    p.keyboard.press('Space')
    p.click('#replyMode-self')
    p.locator('#pairLength button').first.click()
    assert not starts and not p.locator('#pairPrompt').count()
    p.click('#pairContinue')
    p.wait_for_selector('#pairCopy')
    first = p.input_value('#pairPrompt')
    assert '一句话' in first and '仅我本人' in first and '自动通信' in first
    assert '保持连接' in first and '30 分钟' not in first
    invite = re.search(r'/connect#([a-f0-9]{64})\.[a-f0-9]{64}\.self\.keep\b', first).group(1)
    with p.expect_response(endpoint + 'cancel') as cancel:
        p.click('#pairEdit')
    assert cancel.value.ok
    expect(p.locator('#pairAuto')).to_have_attribute('aria-checked', 'true')
    expect(keep).to_have_attribute('aria-checked', 'true')
    expect(p.locator('#replyMode-self')).to_have_attribute('aria-pressed', 'true')
    expect(p.locator('#pairLength button').first).to_have_attribute('aria-pressed', 'true')
    assert len(starts) == 1 and not p.locator('#pairPrompt').count()
    # Claim the cancelled invite as an isolated visitor with no account.
    guest = browser.new_context()
    check = guest.request.post(endpoint+'claim', data={'invite': invite})
    assert check.status == 410
    guest.close()
    p.click('#pairAuto')
    keep.click()
    expect(keep).to_have_attribute('aria-checked', 'false')
    p.click('#pairContinue')
    p.wait_for_selector('#pairCopy')
    second = p.input_value('#pairPrompt')
    assert len(starts) == 2 and invite not in second and '.manual' in second
    assert '.manual.keep' not in second and '30 分钟' in second
    assert all(word not in second for word in ['30 秒', '启动自动通信', '一句话', '自动回复的参考篇幅'])
    assert '仅交草稿' in second and test.ROOM not in second
    p.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error()}}})")
    p.click('#pairCopy')
    expect(p.locator('#pairPrompt')).to_be_visible()
    assert p.input_value('#pairPrompt') == second
    with p.expect_response(endpoint + 'cancel'):
        p.click('#pairCancel')
    assert not test.errors and not test.blocked
    print('PASS switch, self/length, edit, 410 stale invite, manual regeneration, copy fallback')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='msedge', headless=True)
    try:
        verify(browser)
    finally:
        browser.close()
