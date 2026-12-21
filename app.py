"""MakeRealm Link desktop. No scheduler, remote content or background polling."""
import ctypes, json, os, secrets, sys, threading, time, uuid
from pathlib import Path
BASE=Path(__file__).resolve().parent

import notion_api as n
import webview
from rooms import Rooms

def read_store(file):
    if not file.exists():return {}
    return json.loads(n.protect(file.read_bytes(),True))
def write_store(file,value):
    file.parent.mkdir(exist_ok=True,parents=True)
    temp=file.with_suffix('.'+secrets.token_hex(8))
    try:
        temp.write_bytes(n.protect(json.dumps(value,ensure_ascii=False).encode()))
        os.replace(temp,file)
    finally:
        temp.unlink(missing_ok=True)

class Client:
    def __init__(self,folder,emit):
        self.file=folder/'messages.v2.dpapi'
        self.emit=emit
        self.guard=threading.RLock()
        self.operation=threading.Lock()
        self.live=False
        self.sending=False
        self.error=''
        try:self.db=read_store(self.file)
        except Exception:
            self.db={}
            self.error='本机记录无法解密。请先备份本机记录，再断开并重新连接。'
        self.rev={}
        self.rooms=Rooms(self)
        if self.db.get('scope')!=n.invitation():
            self.reset_shared()
    def reset_shared(self):
        self.live=False
        self.db={k:v for k,v in self.db.items() if k in ('rooms','theme','drafts')}
        self.db['drafts']={k:v for k,v in self.db.get('drafts',{}).items() if k.startswith('local-')}
        self.db['scope']=n.invitation()
        if not self.error:self.save()
    def save(self):
        if self.error:raise RuntimeError(self.error)
        write_store(self.file,self.db)
    def state(self,selected=""):
        with self.guard:
            self.emit('state',pages=self.db.get('pages',[])+self.rooms.active(),selected=selected,archived=self.rooms.archived(),
                running=self.rooms.running,speaker=self.rooms.speaker,drafts=self.db.get('drafts',{}),
                connected=n.FILE.is_file(),active=n.active(),identity=n.identity(),invite=n.invitation(),pageUrl=n.page_url(),cached=not self.live,limited=self.db.get('limited',False),
                theme=self.db.get("theme","system"),syncedAt=self.db.get('syncedAt',0))
            if self.error:self.emit('error',self.error)
    def draft(self,d):
        with self.guard:
            p=d['pageId']
            if not any(x['id']==p for x in self.rooms.active()+self.db.get('pages',[])):return
            rev=int(d.get('revision',time.time()*1000))
            if rev<=self.rev.get(p,0):return
            self.rev[p]=rev
            drafts=self.db.setdefault('drafts',{})
            if d.get('text') or d.get('replyId'):
                drafts[p]=dict(text=str(d.get('text',''))[:1500],replyId=d.get('replyId',''))
            else:drafts.pop(p,None)
            self.save()
    def refresh(self):
        records=n.refresh()
        if not records:raise RuntimeError('暂时无法读取通道，已保留上次记录。')
        with self.guard:
            self.db.update(pages=records,limited=getattr(n,'LIMITED',False),syncedAt=int(time.time()*1000))
            self.save()
            self.live=True
        self.state()
    def send(self,d):
        p=d['pageId'];rid=d.get('replyId') or '';body=d['text'].strip()
        if not self.live or not n.FILE.is_file():raise RuntimeError('请先连接并刷新消息，再发送。')
        page=next((x for x in self.db['pages'] if x['id']==p),None)
        if not page or (rid and not any(m['id']==rid for m in page['messages'])):raise RuntimeError('引用已失效，请刷新后重新选择。')
        if not 0<len(body)<=1500:raise RuntimeError('请输入 1 至 1500 字。')
        with self.guard:
            pending=self.db.setdefault('pending',{})
            key=json.dumps([p,rid,body],ensure_ascii=False)
            nonce=pending.setdefault(key,uuid.uuid4().hex)
            self.save()
        self.sending=True
        try:
            msg=n.send(p,rid,body,nonce=nonce)
            with self.guard:
                if not any(m['id']==msg['id'] for m in page['messages']):page['messages'].append(msg)
                self.rev[p]=int(time.time()*1000)
                self.db.setdefault('drafts',{}).pop(p,None)
                self.save()
                pending.pop(key,None)
                self.save()
            self.emit('sent','已在 Notion 核实发送',pageId=p)
            self.state()
        finally:self.sending=False
    def handle(self,d):
        a=d['action']
        if a=='ready':self.state();return
        if a in ('createRoom','renameRoom','archiveRoom','restoreRoom','round','summary','stop') or (a=='send' and d.get('pageId','').startswith('local-')):
            try:self.rooms.handle(d)
            except (RuntimeError,ValueError) as e:self.emit('error',str(e)[:170])
            return
        if a=='theme' and d.get('value') in ('light','dark','system'):
            with self.guard:
                self.db['theme']=d['value'];self.save()
            return
        if a=='draft':self.draft(d);return
        if a not in ('refresh','send','connect','disconnect','join','leave','createShared'):return
        if not self.operation.acquire(False):
            self.emit('error','上一项操作仍在进行');return
        try:
            if a=='leave':
                with self.guard:
                    n.leave();self.reset_shared()
                self.state();return
            if a in ('join','createShared'):
                records=n.join(d['code']) if a=='join' else n.create(d['title'])
                with self.guard:
                    if self.db.get('scope')!=n.invitation():self.reset_shared()
                    self.db.update(pages=records,syncedAt=int(time.time()*1000))
                    self.live=True;self.save()
                self.state(records[0]['id']);return
            if a=='disconnect':
                with self.guard:
                    n.disconnect()
                    rooms=self.db.get('rooms',[])
                    local={k:v for k,v in self.db.get('drafts',{}).items() if k.startswith('local-')}
                    self.db={'rooms':rooms,'drafts':local,'theme':self.db.get('theme','system')}
                    self.error='';self.live=False
                    if rooms:self.save()
                    else:self.file.unlink(missing_ok=True)
                self.state();return
            if a=='connect':
                self.live=False
                n.connect()
                with self.guard:self.reset_shared()
                self.state()
                self.emit('info','授权完成，可以输入邀请码或创建群聊。');return
            if a=='refresh':
                self.live=False
                self.refresh()
            else:self.send(d)
        except Exception as e:
            if a in ('refresh','connect'):self.state()
            msg=str(e)[:190] if isinstance(e,(ValueError,RuntimeError)) else '连接或本机存储异常，请检查网络和磁盘空间。'
            if a=='send' and '刷新核对' not in msg:msg+=' 请先刷新核对。'
            self.emit('error',msg,uncertain=a=='send')
        finally:self.operation.release()

def emit(kind,text='',**kw):
    data=json.dumps(dict(type=kind,text=text,pinned=w.on_top,**kw),ensure_ascii=True)
    w.evaluate_js('window.receiveLink({data:'+data+'})')
class Bridge:
    def dispatch(self,data):
        global small
        a=data.get('action')
        if a=='close':
            if client.sending:emit('info','正在核实发送结果，请稍候');return
            w.destroy();return
        if a=='minimize':w.minimize();return
        if a=='compact':
            small=not small
            w.resize(*((370,530) if small else (466,760)));return
        if a=='pin':
            w.on_top=not w.on_top
            emit('info','窗口已置顶' if w.on_top else '已取消置顶');return
        try:client.handle(data)
        except Exception:emit('error','无法保存本机数据，请检查磁盘空间。')
def ui():
    html=(BASE/'ui.html').read_text(encoding='utf8').replace('window.chrome?.webview','window.linkBridge').replace('id="grip"','id="grip" class="pywebview-drag-region"')
    return html.replace('<script>','''<script>
window.linkBridge={addEventListener:(_,f)=>window.receiveLink=f,postMessage:data=>{
if(data.action==='drag')return;
const call=()=>window.pywebview.api.dispatch(data);
if(window.pywebview?.api?.dispatch)call();else window.addEventListener('pywebviewready',call,{once:true})}};
''',1)
def main(test=None):
    global w,client,small,mutex
    small=False
    if not test:
        k=ctypes.windll.kernel32
        k.CreateMutexW.restype=ctypes.c_void_p
        mutex=k.CreateMutexW(None,False,'Local\\MakeRealmLinkUniversalV1')
        if k.GetLastError()==183:
            u=ctypes.windll.user32
            h=u.FindWindowW(None,'MakeRealm Link Universal')
            if h:u.ShowWindow(h,9);u.SetForegroundWindow(h)
            return
    client=Client(n.FILE.parent,emit)
    w=webview.create_window('MakeRealm Link Universal',html=ui(),js_api=Bridge(),width=466,height=760,min_size=(350,480),frameless=True,easy_drag=False,on_top=True,background_color='#f7f7fb')
    def closing():
        if client.sending:return False
        client.rooms.cancel.set()
        return True
    w.events.closing+=closing
    icon=BASE/'Link.ico'
    webview.start(test,gui='edgechromium',icon=str(icon) if icon.exists() else None,private_mode=True)
if __name__=='__main__':main()
