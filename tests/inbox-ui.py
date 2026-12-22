"""Synthetic Playwright regression. Only local files; no real services, logins or messages."""
import os
import time
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

web = Path(__file__).resolve().parents[1] / 'web'
base = 'http://localhost:18949'
db = {1: [], 2: [], 3: [], 4: []}
users = [{'id': i, 'username': 'Local'+str(i)} for i in (1, 2, 3)]
account = users[0]
failures = {}
pages = []
duplicate = set()
errors = []
serial = 0

def add(rid, n=1, user=users[1]):
    global serial
    for _ in range(n):
        serial += 1
        db[rid].append(dict(id=serial, roomId=rid, text='SyntheticBody'+str(serial),
                            user=user, ai=False, time=1700000000000+serial*4000))
    return serial

def route(r):
    req = r.request
    u = urlparse(req.url)
    if not req.url.startswith(base+'/') or req.method != 'GET':
        errors.append('unexpected request')
        return r.abort()
    if not u.path.startswith('/api/'):
        src = web / (u.path.lstrip('/') or 'index.html')
        if src == web / 'app.js':
            return r.fulfill(body='window.MRL_CLOUD=true;\n'+src.read_text(encoding='utf-8'),
                             content_type='application/javascript; charset=utf-8')
        return r.fulfill(path=src) if src.is_file() else r.fulfill(status=404)
    if u.path == '/api/features':
        return r.fulfill(json={})
    if u.path == '/api/hub/projects':
        return r.fulfill(json=dict(projects=[]))
    if u.path == '/api/hub/posts':
        return r.fulfill(json=dict(posts=[],more=False))
    if u.path == '/api/access/summary':
        return r.fulfill(json=dict(pending=0,groups=[]))
    if u.path.endswith('/agents'):
        return r.fulfill(json=dict(policy='mention',agents=[]))
    if u.path == '/api/me':
        rooms = [dict(id=k, name='Room'+str(k), owner=1, members=users,
                      keyId='a'*64 if k==4 else None, last=rows[-1] if rows else None) for k, rows in db.items()]
        return r.fulfill(json=dict(user=account,rooms=rooms))
    if u.path == '/api/events':
        return r.fulfill(json=dict(rooms=[dict(id=k,lastId=v[-1]['id'] if v else 0,rev='test')
                                         for k,v in db.items()]))
    if u.path.startswith('/api/rooms/'):
        rid = int(u.path.split('/')[3])
        rows,q = db[rid],parse_qs(u.query)
        if 'after' in q:
            cursor = int(q['after'][0])
            pages.append((rid,cursor))
            if failures.get(rid,0) > 0:
                failures[rid] -= 1
                return r.fulfill(status=503,json={'error':'offline'})
            result = [m for m in rows if m['id']>cursor]
            if rid in duplicate and result:
                duplicate.remove(rid)
                result = [result[0], *result]
            return r.fulfill(json=dict(messages=result[:80], more=len(result)>80))
        before = int(q.get('before',[serial+1])[0])
        result = [m for m in rows if m['id']<before]
        return r.fulfill(json=dict(messages=result[-80:],more=len(result)>80))
    errors.append(u.path)
    return r.abort()

def select_browser():
    page = context.new_page()
    page.set_default_timeout(8000)
    page.route('**/*',route)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base)
    page.wait_for_selector('nav button')
    return page

def badge(room,count):
    badge = p.locator(f'nav [data-rid="{room}"] .badge')
    if count:
        expect(badge).to_have_text(str(count) if count<=99 else '99+', timeout=7400)
    else:
        expect(badge).to_have_count(0)

def online():
    p.evaluate("window.dispatchEvent(new Event('online'))")

def hidden(state):
    p.evaluate("""value=>{
      Object.defineProperty(document,'hidden',{get:()=>value,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'))
    }""",state)

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, **({'channel':'msedge'} if os.name=='nt' else {}))
    context = browser.new_context(viewport={'width':1200,'height':755}, reduced_motion='reduce')
    add(1)
    p = select_browser()
    p.locator('nav [data-rid="1"]').click()
    p.wait_for_selector('#msg-1')
    p.close()
    add(2,4)
    p = select_browser()
    badge(2,4)
    expect(p.locator('#title')).to_have_text('Room1')
    print('PASS 4 offline messages and prior room restored')
    p.locator('nav [data-rid="2"]').click()
    badge(2,0)
    p.locator('nav [data-rid="1"]').click()
    p.wait_for_selector('#msg-1')
    add(2);online();badge(2,1)
    failures[3] = 1
    add(2);first = add(3);online();badge(2,2);badge(3,1);badge(2,2)
    assert pages.count((3,0)) == 2, pages
    print('PASS independent retries, deduplicated 2/1')
    hidden(True)
    target = add(1)
    duplicate.add(1)
    p.wait_for_selector('#msg-'+str(target),timeout=16000)
    badge(1,1)
    expect(p.locator('#msg-'+str(target))).to_have_count(1)
    hidden(False);badge(1,0)
    start = time.monotonic()
    target = add(1)
    p.wait_for_selector('#msg-'+str(target))
    badge(1,0)
    print('Local foreground poll, ms', round(1000*(time.monotonic()-start)))
    print('PASS hidden current room remained unread')
    p.close()
    add(3,169)
    add(3,user=users[0])
    p = select_browser()
    badge(3,170)
    p.wait_for_function("JSON.parse(localStorage.getItem('mrl-inbox-v1:1:3')).pending.length===170")
    assert 'SyntheticBody' not in p.evaluate('JSON.stringify(localStorage)')
    p.locator('nav [data-rid="3"]').click()
    expect(p.locator('#msg-'+str(first))).to_be_in_viewport()
    p.wait_for_function("JSON.parse(localStorage.getItem('mrl-inbox-v1:1:3')).pending.length<170")
    left = p.evaluate("JSON.parse(localStorage.getItem('mrl-inbox-v1:1:3')).pending.length")
    assert 0<left<170, left
    p.click('#latest')
    p.wait_for_function("n=>JSON.parse(localStorage.getItem('mrl-inbox-v1:1:3')).pending.length<n",arg=left)
    print('PASS 3+ pages, 170 inbound, own send excluded, first unread anchored')
    p.close()
    account = users[2]
    p = select_browser()
    badge(2,0);badge(3,0)
    p.close()
    account = users[0]
    p = select_browser()
    badge(2,2)
    print('PASS per-account cursor isolation')
    other = select_browser()
    other.locator('nav [data-rid="2"]').click()
    badge(2,0)
    other.close()
    print('PASS read status synchronized across tabs')
    add(4)
    online();badge(4,1)
    p.locator('nav [data-rid="4"]').click()
    p.wait_for_selector('#locked:not([hidden])')
    p.wait_for_selector('#list .sealed')
    badge(4,1)
    print('PASS locked encrypted content was not marked read')
    p.close()
    context.close()
    # Continuity across layout changes, older pages, search and the live floating shell.
    context = browser.new_context(viewport={'width':1360,'height':900}, reduced_motion='no-preference')
    add(1,130)
    p = select_browser()
    main = 'nav [data-rid="1"]'
    alt = 'nav [data-rid="2"]'
    p.click(main)
    p.wait_for_selector('#older')
    p.click('#older')
    p.wait_for_selector('#msg-1')
    p.fill('#draft','local unsent')
    p.wait_for_timeout(370)
    p.evaluate("document.querySelector('#timeline').scrollTop=180")
    p.wait_for_timeout(110)
    def anchor():
        return p.evaluate("""()=>{const a=LinkReading.capture();return [a.id,a.offset,a.top]}""")
    def same(first):
        actual=anchor()
        assert actual[0]==first[0] and abs(actual[1]-first[1])<=2, (first,actual)
        assert p.input_value('#draft')=='local unsent'
    before=anchor()
    p.click('#find')
    p.fill('#lookup input','no results')
    p.keyboard.press('Escape')
    p.wait_for_timeout(250)
    same(before)
    p.click(alt)
    p.wait_for_selector('#list .item')
    p.click(main)
    p.wait_for_selector('#msg-1')
    p.wait_for_timeout(300)
    same(before)
    # Keep native-shell coverage. A separate popout-ui.py opens actual
    # browser Document PiP windows, including the system close path.
    p.evaluate("window.pywebview={api:{float_mode:async state=>({ok:true,state})}}")
    p.click('#floatQuick')
    p.wait_for_timeout(360)
    p.click('#floatExpand')
    p.wait_for_timeout(380)
    same(before)
    p.click('#floatOptions')
    p.wait_for_selector('#floatEditor')
    p.keyboard.press('Escape')
    p.wait_for_selector('dialog',state='hidden')
    assert p.locator('html').get_attribute('data-float')=='open'
    p.click('#floatRestore')
    p.wait_for_timeout(510)
    same(before)
    print('PASS older-page anchor, draft, search, room switch, float, settings and restore',before)
    p.click('#find')
    p.fill('#lookup input','SyntheticBody1')
    p.click('#floatQuick')
    p.wait_for_timeout(370)
    target=add(1,user=account)
    db[1][-1].update(ai=True,autoReply=True,agentId=42,agentName='TestAgent',agentProvider='browser')
    online()
    p.wait_for_selector('html[data-float=alert]',state='attached')
    p.click('#floatExpand')
    expect(p.locator('#msg-'+str(target))).to_be_in_viewport()
    row=p.locator(f'#msg-{target}.ai:not(.mine)')
    expect(row.locator('small em')).to_have_text('TestAgent · AI')
    expect(row.locator('.agentOwner')).to_have_text('自动回复')
    p.click('#resumeSearch')
    assert p.input_value('#lookup input')=='SyntheticBody1'
    assert 'SyntheticBody1' not in p.evaluate('JSON.stringify(localStorage)')
    p.keyboard.press('Escape')
    p.wait_for_timeout(320)
    same(before)
    p.click('#options')
    p.click('#quietRoom')
    p.keyboard.press('Escape')
    p.wait_for_selector('dialog',state='hidden')
    p.click('#floatShrink')
    p.wait_for_timeout(400)
    add(1)
    online()
    badge(1,1)
    assert p.locator('html').get_attribute('data-float')=='mini'
    print('PASS alert, return to original search, storage privacy and local mute with unread counts')
    p.close()
    browser.close()
    assert not errors, errors
