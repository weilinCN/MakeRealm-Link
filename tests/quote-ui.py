"""Exercise AI draft delivery against a disposable local Worker only."""
from playwright.sync_api import expect, sync_playwright
from room_fixture import participant, connect, send, received, errors, blocked

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='msedge', headless=True)
    a = participant(browser,'苏木',1)
    b = participant(browser,'小北',2)
    connect(a,b)
    question = '开头镜头留几秒？'
    send(b,question)
    received(a,question)
    a.click('#ai')
    a.click('.assistPrefs summary')
    a.select_option('#replyDelivery','quote')
    target = a.locator('#replyTarget')
    expect(target).to_be_visible()
    expect(target).to_have_value('')
    a.fill('#prompt','建议保留两秒。')
    a.click('#accept')
    expect(a.locator('dialog')).to_be_visible()
    key=target.locator('option').filter(has_text=question).get_attribute('value')
    target.select_option(key)
    assert question not in a.locator('.assistPayload').text_content()
    a.click('#saveReplyPrefs')
    a.click('#accept')
    expect(a.locator('#replying')).to_contain_text(question)
    expect(a.locator('#draft')).to_have_value('建议保留两秒。')
    assert b.locator('#list .bubble').get_by_text('建议保留两秒。',exact=True).count()==0
    a.click('#ai')
    expect(a.locator('#replyTarget')).to_have_value(key)
    expect(a.locator('#replyDelivery')).to_have_value('quote')
    a.keyboard.press('Escape')
    a.click('#send')
    received(b,'建议保留两秒。')
    expect(b.locator('#list .quote').last).to_contain_text(question)
    assert not errors and not blocked, (errors,blocked)
    print('PASS manual quote selection, no prompt disclosure, saved mode, existing quote, review, two-user delivery')
    browser.close()
