import uuid,datetime,threading
def record(author,body,mine=False,rid='',role=''):
    return dict(id=uuid.uuid4().hex,author=author,mine=mine,text=body,replyId=rid,role=role,
                time=datetime.datetime.now(datetime.timezone.utc).isoformat())

class Rooms:
    def __init__(self,client):
        self.c=client
        self.running=''
        self.speaker=''
        self.cancel=threading.Event()
    def all(self):
        return self.c.db.setdefault('rooms',[])
    def active(self):
        return [r for r in self.all() if not r.get('archived')]
    def archived(self):
        return [dict(id=r['id'],title=r['title']) for r in self.all() if r.get('archived')]
    def require(self,p):
        for r in self.all():
            if p==r['id']:return r
        raise ValueError('请先选择一个本机圆桌。')
    def handle(self,d):
        with self.c.guard:
            c=self.c;a=d['action'];p=d.get('pageId')
            if a=='createRoom':
                title=d['title'].strip();roles=[r.strip() for r in d['roles']]
                q=d.get('question','').strip()
                if not 1<=len(title)<=36 or len(q)>1500 or not 2<=len(set(roles))==len(roles)<=5 or not all(0<len(r)<=100 for r in roles):
                    raise ValueError('请输入圆桌名称和 2 至 5 个不同角色。')
                p='local-'+uuid.uuid4().hex
                self.all().insert(0,dict(id=p,local=True,title=title,roles=roles,messages=[record('我',q,True)] if q else []))
                c.save();c.state(p);return
            if a=='stop':
                if self.running and self.running==p:
                    self.cancel.set();c.emit('info','正在停止本轮讨论…')
                return
            r=self.require(p)
            if a=='restoreRoom':
                r['archived']=False;c.save();c.state(p);return
            if r.get('archived'):raise ValueError('请先恢复已归档的圆桌。')
            if a=='send':
                body=d['text'].strip();rid=d.get('replyId','')
                if not 0<len(body)<=1500:raise ValueError('请将发言控制在 1500 字以内。')
                if rid and not any(m['id']==rid for m in r['messages']):raise ValueError('原消息未找到，请取消引用。')
                r['messages'].append(record('我',body,True,rid))
                c.db.setdefault('drafts',{}).pop(p,None)
                c.save();c.emit('sent','已加入本机圆桌',pageId=p);c.state();return
            if a=='renameRoom':
                t=d['title'].strip()
                if not 0<len(t)<=36:raise ValueError('名称需要 1 至 36 字。')
                r['title']=t;c.save();c.state(p);return
            if a=='archiveRoom':
                if p==self.running:raise ValueError('请先停止当前讨论。')
                r['archived']=True;c.save();c.state();return
            if a not in ('round','summary'):return
            if self.running:raise ValueError('已有一轮讨论进行中。')
            if not r['messages']:raise ValueError('请先发言，再邀请角色。')
            if a=='summary':roles=['纪要员 · 仅输出共识、分歧、待决策项与下一步，保持原意，不新增观点']
            else:
                roles=d['roles']
                if not 1<=len(set(roles))==len(roles)<=5 or not all(role in r['roles'] for role in roles):raise ValueError('请选择本群的角色。')
            self.cancel=threading.Event()
            self.running=p
            threading.Thread(target=self.run,args=(r,roles),daemon=True).start()
    def run(self,r,roles):
        c=self.c;err=None
        try:
            from engine import generate
            for role in roles:
                with c.guard:
                    if self.cancel.is_set():break
                    self.speaker=role.split('·')[0].strip()
                    c.state()
                    msgs=list(r['messages'])
                    title=r['title']
                body=generate(role,title,msgs,self.cancel)
                with c.guard:
                    if self.cancel.is_set():break
                    if not body or not body.strip():raise RuntimeError('未收到模型正文，请检查 Codex 登录状态。')
                    rid=msgs[-1]['id'] if r['messages'][-1]!=msgs[-1] else ''
                    r['messages'].append(record(self.speaker+' · Codex',body.strip(),False,rid,role))
                    c.save()
        except Exception as e:
            err=str(e)[:160] if isinstance(e,RuntimeError) else '无法完成本轮发言，请检查本机 Codex CLI 与登录状态。'
        finally:
            with c.guard:
                stopped=self.cancel.is_set()
                self.running='';self.speaker=''
                c.state()
                if stopped:c.emit('info','已停止本轮讨论，保留已完成的发言。')
                elif err:c.emit('error',err)
                else:c.emit('info','本轮已结束 · 未转发到共享库')
