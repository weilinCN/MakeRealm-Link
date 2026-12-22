"""Visual and workflow regressions. Local ephemeral test credentials only."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright,expect
import room_fixture as rf

PICS=os.getenv('MRL_QA_PICS')
def shot(p,key,w=1360,h=860):
    p.set_viewport_size(dict(width=w,height=h))
    p.wait_for_timeout(660)
    if PICS:
        p.screenshot(path=Path(PICS)/('surface-'+key+'.png'),scale='css')
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
def group(p,name,body):
    p.click('#new')
    p.click('#make')
    p.fill('#roomname',name)
    p.locator('#encrypted').uncheck()
    p.click('#confirm')
    expect(p.locator('#title')).to_have_text(name)
    rf.send(p,body)

def main(b):
    p=rf.participant(b,'苏木',2)
    q=rf.participant(b,'林语',3)
    p.set_viewport_size(dict(width=1360,height=860))
    for r in ('projects','groups','posts','overview'):
        p.click('[data-page="'+r+'"]')
        p.wait_for_timeout(470)
        assert p.locator('#hubTabs').evaluate("""t=>{
          const b=t.querySelector('[aria-pressed=true]'),pill=getComputedStyle(t,'::before');
          return Math.abs(parseFloat(pill.width)-b.offsetWidth)<1&&Math.abs(new DOMMatrix(pill.transform).m41-b.offsetLeft)<1}""")
    print('PASS active glass navigation follows tab bounds')
    p.click('#addProject')
    p.fill('#projectName','光影研究')
    p.fill('#projectDesc','记录一段傍晚的光线。')
    p.click('#projectSave')
    p.wait_for_selector('#projectRoom')
    p.click('[data-page="overview"]')
    rf.connect(p,q)
    assert p.evaluate("""()=>{const t=document.querySelector('#toast');
      return t.hidden||t.getBoundingClientRect().bottom<=document.querySelector('#composer').getBoundingClientRect().top}""")
    rf.send(q,'开场的六秒，我们先听海浪。')
    rf.send(p,'等远处的灯亮起来，再出片名。')
    p.fill('#draft','明天傍晚，我们去海边试一次。')
    p.click('#options');p.click('#pinRoom')
    expect(p.locator('#pinRoom')).to_have_text('取消置顶')
    p.keyboard.press('Escape')
    expect(p.locator('dialog')).to_be_hidden()
    for name,body in [('灵感收集','海岸的参考图放在这里。'),('片头设计','保留远处的船。'),('周末放映室','周六见。'),('拾音簿','傍晚的风停了。')]:
        group(p,name,body)
    expect(p.locator('nav [data-rid]').first).to_contain_text(rf.ROOM)
    p.keyboard.press('Control+k')
    p.fill('#filter','造境')
    p.keyboard.press('ArrowDown');p.keyboard.press('Enter')
    expect(p.locator('#title')).to_have_text(rf.ROOM)
    expect(p.locator('#draft')).to_have_value('明天傍晚，我们去海边试一次。')
    p.keyboard.press('Control+k');p.keyboard.press('Escape')
    expect(p.locator('#filter')).to_have_value('')
    p.click('#draft')
    p.wait_for_selector('#toast',state='hidden')
    shot(p,'chat')
    shot(p,'phone',390,844)
    p.set_viewport_size(dict(width=1360,height=860))
    p.click('#themeQuick');p.wait_for_timeout(740)
    shot(p,'dark')
    p.click('#themeQuick')
    p.click('#hubHome')
    p.wait_for_selector('#hubRecent .hRoom')
    shot(p,'hub')
    print('PASS non-overlap, pinned order, keyboard navigation and draft retention')
    p.reload()
    p.wait_for_selector('nav .pinMark')
    expect(p.locator('nav [data-rid]').first).to_contain_text(rf.ROOM)
    expect(q.locator('nav .pinMark')).to_have_count(0)
    p.locator('nav button').filter(has_text=rf.ROOM).first.click()
    p.click('#options');p.click('#pinRoom')
    expect(p.locator('nav .pinMark')).to_have_count(0)
    print('PASS pin persistence, account separation and unpin')
    p.keyboard.press('Escape')
    p.emulate_media(reduced_motion='reduce')
    p.wait_for_selector('html.still',state='attached')
    p.click('#hubHome')
    p.click('[data-page="groups"]')
    p.wait_for_timeout(230)
    assert p.locator('#hubTabs').evaluate("t=>getComputedStyle(t,'::before').transitionDuration==='0s'")
    assert not rf.errors and not rf.blocked, (rf.errors,rf.blocked)
    print('PASS reduced motion and no JS errors')

if __name__=='__main__':
    with sync_playwright() as pw:
        br=pw.chromium.launch(channel='msedge',headless=True)
        try:
            main(br)
        finally:
            br.close()
