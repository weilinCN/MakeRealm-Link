"""Run against a clean local Worker at localhost:18986 (Playwright & Edge).
Temporary profiles, no real models, no external traffic. Set MRL_QA_PICS to a
local folder for optional synthetic screenshots. No invitation or pass is saved.
"""
import os
import re
import secrets
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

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



def shot(page,name,sel='dialog'):
 output=os.getenv('MRL_QA_PICS')
 if output:
  page.wait_for_timeout(350)
  page.locator(sel).screenshot(path=Path(output)/(name+'.png'),scale='css')
def flag(p):
 p.set_default_timeout(11000)
 p.on('pageerror',lambda e: print('error',str(e).split('#')[0][:100],flush=True))
 p.on('response',lambda r: print('server',r.status,r.url.split('#')[0].split('?')[0][:85],flush=True) if r.status>=400 else None)
 p.on('dialog',lambda d:d.accept())
def close(p):
 p.keyboard.press('Escape')
 expect(p.locator('dialog')).to_be_hidden()
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='msedge',headless=True)
 p=participant(b,'苏木',2)
 q=participant(b,'小北',1)
 flag(p);flag(q)
 connect(p,q)
 p.click('#callAgent')
 p.wait_for_selector('#agentPair')
 shot(p,'center29')
 close(p)
 p.click('#ai')
 p.click('#pairByPrompt')
 p.wait_for_selector('#pairCopy')
 shot(p,'pair29')
 p.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copied=v}}})""")
 p.click('#pairCopy')
 prompt=p.evaluate('window.copied')
 assert prompt==p.locator('#pairPrompt').input_value()
 url=re.search(r'http://localhost:18986/connect#[a-f0-9]{64}\.[a-f0-9]{64}',prompt).group()
 assert '造境工作室' not in prompt and not any(i in prompt for i in logins)
 c=b.new_context(viewport={'width':390,'height':810})
 c.route('**/*',local_only)
 r=c.new_page()
 flag(r)
 sent=[]
 r.on('request',lambda req:sent.append(req) if '/api/' in req.url else None)
 r.goto(url)
 assert r.url==BASE+'/connect'
 r.click('#claim')
 r.wait_for_function("()=>document.getElementById('code').innerText.replace(/\\s/g,'').length===6")
 code=''.join(r.locator('#code').inner_text().split())
 p.fill('#pairCode','000000')
 p.click('#pairApprove')
 expect(p.locator('#toast')).to_contain_text('不匹配')
 p.fill('#pairedName','映川')
 p.fill('#pairCode',code)
 p.click('#pairApprove')
 p.wait_for_selector('#pairAsk')
 print('PASS one-shot prompt, guest claim, code mismatch, consent',flush=True)
 p.click('#pairAsk')
 p.wait_for_selector('#assistSource')
 assert p.locator('#assistSource option:checked').inner_text().startswith('映川')
 close(p)
 p.click('#options');p.click('#groupAgents')
 p.wait_for_selector('text=已配对',timeout=8000)
 shot(p,'ready29')
 close(p)
 q.fill('#draft',BASE+'/connect#'+'a'*64+'.'+'b'*64)
 q.click('#send')
 expect(q.locator('#toast')).to_contain_text('一次性配对链接')
 q.fill('#draft','')
 q.click('#callAgent')
 q.click('.agentChoice')
 question='这段短片开头要保留几秒？'
 q.fill('#draft',question);q.click('#send')
 p.wait_for_selector('.agentCallout',timeout=16000)
 p.wait_for_timeout(600)
 assert not r.locator('#material').inner_text()
 p.click('.agentCallout')
 p.wait_for_selector('#approveQuestion')
 assert p.locator('#generate').is_disabled()
 assert question in p.locator('#assistQuestion').input_value()
 assert not p.locator('#includeContext').is_visible()
 p.check('#approveQuestion')
 p.click('#generate')
 r.wait_for_function("()=>document.getElementById('material').innerText.includes('几秒')",timeout=13000)
 body=r.locator('#material').inner_text()
 assert question in body and PHOTO not in body and '苏木' not in body and '小北' not in body
 reply='建议先留两秒，方便观众进入画面。'
 r.fill('#draft',reply)
 r.click('#answer')
 expect(p.locator('#prompt')).to_have_value(reply,timeout=12000)
 assert all(not i.headers.get('cookie') and reply not in (i.post_data or '') and url.split('.')[-1] not in str(i.post_data) for i in sent)
 assert all(i.url.startswith(BASE+'/api/pair/') for i in sent)
 assert reply not in q.locator('#list').inner_text()
 p.click('#accept')
 expect(p.locator('#agentLabel')).to_contain_text('映川')
 assert reply not in q.locator('#list').inner_text()
 p.click('#send')
 q.wait_for_function("()=>document.getElementById('list').innerText.includes('先留两秒')",timeout=15000)
 assert '映川' in q.locator('#list .item').last.inner_text()
 shot(q,'chat29','#room')
 print('PASS address, click, approval, limited context, encrypted draft, sender review, signed manual send',flush=True)
 p.click('#options');p.click('#groupAgents')
 p.click('#agentMode-off')
 p.wait_for_selector('#agentMode-off[aria-pressed=true]')
 expect(r.locator('#stop')).to_be_hidden(timeout=11500)
 p.click('#agentMode-context')
 p.wait_for_selector('#agentMode-context[aria-pressed=true]')
 close(p)
 print('PASS policy revoke',flush=True)
 p.evaluate("""()=>{window.pywebview={api:{agent_status:async()=>({codex:true,openai:true,deepseek:false}),agent_ask:async(uid,provider,prompt)=>'本机模拟草稿。'}}}""")
 p.click('#options');p.click('#groupAgents')
 p.click('#agentAdd')
 p.fill('#agentName','栖云')
 p.click('#agentJoin')
 p.wait_for_selector('text=栖云')
 p.set_viewport_size({'width':335,'height':710})
 shot(p,'narrow29')
 p.wait_for_function("""()=>{const d=document.querySelector('dialog');
  return d.getAnimations({subtree:true}).every(x=>x.playState!=='running'||x.effect.getTiming().iterations===Infinity)
   && d.getBoundingClientRect().right<=window.innerWidth && d.scrollWidth<=d.clientWidth+1}""", timeout=4000)
 close(p)
 p.click('#ai')
 p.wait_for_selector('#assistSource')
 assert p.locator('#assistSource option').first.inner_text().startswith('栖云')
 p.check('#includeContext')
 p.click('#generate')
 expect(p.locator('#prompt')).to_have_value('本机模拟草稿。')
 p.click('#accept')
 expect(p.locator('#agentLabel')).to_contain_text('栖云')
 p.fill('#draft','由本人修改')
 assert '栖云' not in p.locator('#agentLabel').inner_text()
 assert not errors and not blocked
 print('PASS native stub, context, narrow width, edited draft attribution; no JS errors or external network',flush=True)
 b.close()
