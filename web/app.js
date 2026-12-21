'use strict';
const $=q=>document.querySelector(q), el=(tag,txt='',cls='')=>{
  const n=document.createElement(tag);n.textContent=txt;n.className=cls;return n
}, button=(txt,fn,id='',cls='secondary')=>{
  const b=el('button',txt,cls);b.type='button';b.onclick=fn;if(id)b.id=id;return b
}, row=(...nodes)=>{const n=el('div','','row');n.append(...nodes);return n};
const paths={
 sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
 moon:'M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14Z',
 auto:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 3v18M14 4v16m2-15v14m2-12v10m2-8v6',
 person:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M5 20c0-7.5 14-7.5 14 0',
 lock:'M7 10h10q2 0 2 2v7q0 2-2 2H7q-2 0-2-2v-7q0-2 2-2 M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
 eye:'M2 12q10-15 20 0-10 15-20 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 blind:'M3 3l18 18M5 8l-3 4q6 9 14 6M9 5q7-2 13 7l-3 4',

 plus:'M12 5v14M5 12h14',x:'M6 6l12 12M6 18L18 6',back:'M15 5l-7 7 7 7',arrow:'M12 19V5m-6 6 6-6 6 6',
 search:'M20 20l-4.5-4.5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
 gear:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 stars:'M10 3q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9M19 2v6m-3-3h6M19 17v4m-2-2h4',
 members:'M2 20v-2q0-5 7-5t7 5v2M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4q6 3 0 6m2 4q4 1 4 6',
 chat:'M5 17Q2 14 2 11a10 8 0 1 1 10 8q-2 0-3-.5L4 21zM8 11h.2m3.7 0h.2m3.7 0h.2',
 clip:'M10 13l6-6a2 2 0 0 1 3 3l-9 9a4 4 0 0 1-6-6L14 3a5.6 5.6 0 0 1 8 8l-9 9',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v3q0 2 2 2h12q2 0 2-2v-3',reply:'M10 5l-7 6 7 6v-4q7-1 11 6-1-11-11-10z'
};
function icon(node,name){
 node.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
 if(node.title)node.setAttribute('aria-label',node.title)
}
document.querySelectorAll('[data-i]').forEach(n=>icon(n,n.dataset.i));
document.querySelectorAll('.mark').forEach(n=>n.append($('#logo').content.cloneNode(true)));
const dlg=$('dialog'),panel=$('#panel'),draft=$('#draft'),timeline=$('#timeline'),list=$('#list'),local=['127.0.0.1','localhost','[::1]'].includes(location.hostname);
const cloud=!!window.MRL_CLOUD||location.hostname.endsWith('.chatgpt.site');
const warning=cloud?'MakeRealm Link 云端':local?'仅限本机 · 跨设备请连接同一台公网服务器':location.host;
const maxFile=cloud?20:100;
let cloudSession,cloudReady=false;
const desktop=()=>window.pywebview?.api;
let me,rooms=[],active,ws,timer,retry=800,joining=location.hash.startsWith('#join=')?location.hash.slice(6):'',register=false;
let messages=[],more=false,epoch=0,states=new Map(),unread=new Map(),previews=new Map(),search=$('#lookup input');
const state=()=>{if(!states.has(active.id))states.set(active.id,{text:''});return states.get(active.id)};
function toast(msg){
 const t=$('#toast');(dlg.open?dlg:document.body).append(t);
 t.textContent=msg instanceof Error?msg.message:msg;t.hidden=false;clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,4300)
}
function modal(title,...nodes){
 $('dialog h3').textContent=title;panel.replaceChildren(...nodes);
 if(!dlg.open)dlg.showModal();else motion(panel,'arrive')
}
dlg.onclick=e=>{if(e.target===dlg){let r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dlg.close()}};
$('dialog header button').onclick=()=>dlg.close();
dlg.onclose=()=>{panel.replaceChildren();document.body.append($('#toast'))};
function field(label,id,placeholder='',val=''){
 const l=el('label',label),i=el('input');i.placeholder=placeholder;i.value=val;i.id=id;l.append(i);return l
}
function guarded(b,fn){return async()=>{if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){toast(e)}finally{b.disabled=false}}}
function action(txt,fn,id,cls='primary'){const b=button(txt,null,id,cls);b.onclick=guarded(b,fn);return b}
async function api(path,body){
 const session=me;
 let r;try{r=await fetch('/api/'+path,body===undefined?{cache:'no-store',signal:AbortSignal.timeout(15000)}:{method:'POST',signal:AbortSignal.timeout(30000),body:JSON.stringify(body),headers:{'Content-Type':'application/json'}})}
 catch{throw Error('无法连接服务器，请检查网络')}
 const data=await r.json().catch(()=>({}));
 if(!r.ok){if(r.status===401&&me&&session===me)reset();throw Error(data.error||'请求失败 '+r.status)}
 return data
}
function reset(){
 cloudSession?.stop();cloudSession=null;cloudReady=false;
 auth(false);$('#registrationCode').value='';
 me=active=null;epoch++;ws?.close();ws=null;dlg.close();rooms=[];messages=[];states.clear();unread.clear();previews.clear();
 list.replaceChildren();pending.remove();$('nav').replaceChildren();draft.value='';$('#attachment').replaceChildren();$('#file').value='';$('#filter').value='';
 $('#gate').hidden=$('#access').hidden=false;$('main').hidden=true;$('#room').hidden=true;$('#welcome').hidden=false;$('#pwd').value=''
}
function auth(flag){
 $('#access h1').textContent=flag?'创建账号':'欢迎回来';
 $('#intro').textContent=joining?'你收到了一份群聊邀请，'+(flag?'注册':'登录')+'后即可加入':flag?'用一个名字，开启新的对话':'登录 MakeRealm Link，继续你的对话';
 reveal(false);
 registration.hidden=cloud||!flag;register=flag;$('#login').setAttribute('aria-pressed',!flag);$('#register').setAttribute('aria-pressed',flag);
 $('#enter').textContent=flag?'创建账号':'登录';$('#pwd').autocomplete=flag?'new-password':'current-password';
 $('#hint').textContent=flag?'用户名 2–30 位，可用中文、字母、数字、下划线、短横线及点。密码 8–128 位。':''
}
$('#login').onclick=()=>auth(false);$('#register').onclick=()=>auth(true);
if(!cloud)$('#access').append(button(warning,()=>desktop()?.switch_server(),'server',''));
function native(){if(!cloud&&desktop()?.switch_server)$('#server').textContent=warning+' · 切换服务'}
window.addEventListener('pywebviewready',native);native();
$('#access').onsubmit=e=>{
 e.preventDefault();
 const form={username:$('#user').value.trim(),password:$('#pwd').value};
 if(register&&!cloud)form.registrationCode=$('#registrationCode').value.trim();
 guarded($('#enter'),async()=>{try{start(await api(register?'register':'login',form))}catch(e){motion($('#access'),'shake');throw e}})()
};
function start(data){
 me=data.user;$('#pwd').value='';$('#registrationCode').value='';$('#gate').hidden=true;$('main').hidden=false;
 $('#name').textContent=me.username;avatar(me,$('#avatar'));update(data);connect();
 if(joining)group(true);else if(rooms.length&&!matchMedia('(max-width:680px)').matches)openRoom(rooms[0])
}
function update(data){
 if(!me)return;if(me.id!==data.user.id){location.reload();return}
 rooms=data.rooms;
 if(active){active=rooms.find(r=>r.id===active.id);if(!active){dlg.close();back()}else meta()}
 for(const id of states.keys())if(!rooms.some(r=>r.id===id)){states.delete(id);previews.delete(id);unread.delete(id)}
 nav()
}
function connection(ok){
 if(cloud)cloudReady=ok;
 $('#status').textContent=ok?'实时在线':'正在重连…';$('#status').classList.toggle('ok',ok);if(active)meta()
}
function syncCloud(){
 cloudSession?.stop();
 let previous=new Map(),delay=1300,timeout,busy=false,stopped=false;
 function stop(){
  stopped=true;clearTimeout(timeout);
  document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake)
 }
 function wake(){if(!document.hidden&&!busy&&!stopped){clearTimeout(timeout);tick()}}
 async function tick(){
  if(stopped||busy)return;
  busy=true;
  try{
   const result=await api('events');if(stopped)return;
   const current=new Map(result.rooms.map(r=>[r.id,r]));
   if(rooms.length!==current.size||rooms.some(r=>!current.has(r.id)||previous.get(r.id)?.rev!==current.get(r.id).rev)){
    const snapshot=await api('me');if(stopped)return;update(snapshot)
   }
   for(const {id,lastId} of current.values()){
    if(!rooms.some(r=>r.id===id))continue;
    let cursor=previous.get(id)?.lastId;
    if(cursor===undefined)continue;
    // An outgoing POST can finish before a preceding remote message arrives.
    // Only advance the cursor after a complete delta, never on POST responses.
    while(lastId>cursor){
     const page=await api('rooms/'+id+'/messages?after='+cursor);if(stopped)return;
     if(!page.messages.length)break;
     for(const m of page.messages)if(m.id<=lastId)receive(m);
     const next=page.messages.at(-1).id;
     if(!page.more||next<=cursor)break;
     cursor=next
    }
   }
   if(active&&current.has(active.id)&&!previous.has(active.id))await historyPage();
   if(stopped)return;
   previous=current;connection(true);delay=document.hidden?12000:active?1300:2900
  }catch{
   if(stopped)return;
   connection(false);delay=Math.min(30000,Math.max(2300,delay*2))
  }finally{busy=false;if(!stopped)timeout=setTimeout(tick,delay)}
 }
 cloudSession={stop};
 document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake);tick()
}
function connect(){
 if(!me)return;
 if(cloud)return syncCloud();
 const socket=ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');
 socket.onopen=async()=>{
  if(socket!==ws)return;connection(true);retry=800;
  try{const data=await api('me');if(ws!==socket)return;update(data);if(active)await historyPage(messages.length?'after':'')}
  catch(e){toast(e)}
 };
 socket.onmessage=async e=>{
  if(socket!==ws)return;
  const d=JSON.parse(e.data);
  if(d.type==='rooms'){try{update(await api('me'))}catch(e){toast(e)}}
  if(d.type==='message')receive(d.message)
 };
 socket.onclose=()=>{
  if(socket!==ws)return;
  connection(false);
  setTimeout(async()=>{
   if(ws!==socket)return;
   try{await api('me')}catch(e){if(!me)return}
   if(ws===socket)connect()
  },retry);
  retry=Math.min(retry*2,16000)
 }
}
function avatar(user,n=el('span','','avatar')){
 if(user.name){
  n.classList.add('realm');n.style.setProperty('--hue',((user.id-1)*73%360)+'deg');
  n.textContent=Array.from(user.name)[0];return n
 }
 n.textContent=Array.from(user.username||user.name)[0];n.style.background='linear-gradient(145deg,'+['#9186fc,#6149d6','#66bade,#277cbe','#fcad83,#db665a','#53c8bc,#138b80','#e899c1,#b05098'][user.id%5]+')';return n
}
function nav(){
 $('#count').textContent=rooms.length||'';const n=$('nav');n.replaceChildren();const filter=$('#filter').value.toLowerCase();
 for(const r of rooms.filter(r=>r.name.toLowerCase().includes(filter))){
  const b=button('',()=>openRoom(r),'',active?.id===r.id?'active':''),c=el('div','','grow');
  c.append(el('strong',r.name),el('small',previews.get(r.id)||r.members.length+' 位成员'));b.append(avatar(r),c);
  if(unread.get(r.id))b.append(el('span',unread.get(r.id),'badge'));n.append(b)
 }
 if(!n.childElementCount&&(rooms.length||matchMedia('(max-width:680px)').matches))n.append(el('p',filter?'没有匹配的群聊':'还没有群聊'),row(button('创建群聊',()=>group(false)),button('加入群聊',()=>group(true))))
}
$('#filter').oninput=nav;
$('#new').onclick=()=>modal('新对话',button('创建群聊',()=>group(false),'make','primary'),button('输入邀请码',()=>group(true),'usecode'));
$('#create').onclick=()=>group(false);$('#join').onclick=()=>group(true);
function group(join){
 const f=field(join?'邀请码':'群聊名称',join?'invite':'roomname',join?'粘贴邀请码或邀请链接':'例如，创意工作室',join?joining:'');
 const i=f.querySelector('input');const b=action(join?'确认加入':'创建',async()=>{
  const name=i.value.trim(),invite=name.split('#join=').pop();
  if(!name)return i.focus();
  if(join&&name.includes('://')&&!name.startsWith(location.origin+'/#join='))throw Error('请先打开邀请链接对应的团队服务，再加入群聊。');
  const prior=rooms;const data=await api(join?'join':'rooms',join?{invite}:{name});
  let r=data.rooms.find(r=>r.id===data.selectedRoom)||data.rooms.find(r=>!prior.some(old=>old.id===r.id))||data.rooms.find(r=>r.invite===invite);
  if(!join&&!r)r=data.rooms.filter(r=>r.name===name&&r.owner===me.id).at(-1);
  update(data);dlg.close();joining='';if(location.hash)history.replaceState(null,'','/');
  if(r)openRoom(r);else toast('已加入，请从群聊列表打开')
 },'confirm');
 modal(join?'加入群聊':'创建群聊',f,el('p',cloud?(join?'加入后即可查看群聊记录。':'创建后可从成员列表分享邀请码。'):warning),b);i.focus();i.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)b.click()}
}
$('#prefs').onclick=()=>{
 const controls=[themes(),el('p',warning),el('p','实时接收消息 · AI 只在你主动请求时参与，不会自动发送。')];
 if(desktop()?.pin)controls.push(action('切换窗口置顶',async()=>toast(await desktop().pin()?'已置顶':'已取消置顶'),'pin','secondary'));
 if(cloud)controls.push(el('p','每个附件最多 20 MB，每个账号可存储 128 MB 附件。'));
 if(!cloud&&desktop()?.switch_server)controls.push(button('切换服务器',()=>desktop().switch_server(),'switchserver'));
 controls.push(action('退出登录',async()=>{await api('logout',{});reset()},'logout','danger'));
 modal(me.username,...controls)
};
function confirmAction(title,detail,fn){
 modal(title,el('p',detail),row(button('取消',()=>dlg.close()),action('确认',fn,'confirm','danger')))
}
async function copy(text){
 try{await navigator.clipboard.writeText(text)}catch{const input=el('textarea');panel.append(input);input.value=text;input.select();const ok=document.execCommand('copy');input.remove();if(!ok)return toast('请手动选择复制')}
 toast('已复制')
}
$('#members').onclick=()=>{
 const r=active,owner=r.owner===me.id,items=[];
 const change=async(op,id)=>{const data=await api('rooms/'+r.id+'/'+op,{userId:id});update(data);dlg.close()};
 if(owner){
  const code=field('邀请码','code','',r.invite);code.lastChild.readOnly=true;
  items.push(code,el('p',local&&!cloud?warning:'持码者可加入并查看历史消息，请私下分享。'),row(button('复制邀请码',()=>copy(r.invite)),button('复制邀请链接',()=>copy(location.origin+'/#join='+r.invite))),
  button('重置邀请码',()=>confirmAction('重置邀请码','旧邀请码和链接将立即失效。',()=>change('rotate'))))
 }
 for(const u of r.members){
  const a=row(avatar(u),el('strong',u.username,'grow'));
  if(u.id===r.owner)a.append(el('small','群主'));else if(owner)a.append(button('移除',()=>confirmAction('移除成员',u.username,()=>change('remove',u.id)),'','danger'));
  items.push(a)
 }
 if(!owner||r.members.length>1)items.push(button('退出群聊',()=>confirmAction('退出群聊',owner?'群主将转交给最早加入的其他成员。':'再次加入需要邀请码。',()=>change('leave')),'','danger'));
 modal('群成员 · '+r.members.length,...items)
};

function back(){
 active=null;epoch++;$('#room').hidden=true;$('#welcome').hidden=false;list.replaceChildren();messages=[];nav()
}
$('#back').onclick=back;
function meta(){
 $('#roomLogo').replaceChildren(avatar(active));$('#title').textContent=active.name;
 $('#meta').textContent=active.members.length+' 位成员 · '+((cloud?cloudReady:ws?.readyState===1)?'实时在线':'正在连接…')
}
function openRoom(r){
 motion($('#room'),'arrive');active=r;epoch++;messages=[];more=false;unread.delete(r.id);
 $('#room').hidden=false;$('#welcome').hidden=true;$('#lookup').hidden=true;search.value='';
 $('#latest').hidden=true;$('#older').hidden=true;list.replaceChildren(el('p','加载中…'));
 meta();nav();editor();historyPage().catch(e=>toast(e))
}
function bottom(){timeline.scrollTop=timeline.scrollHeight;$('#latest').hidden=true}
function near(){return timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight<85}
timeline.onscroll=()=>{if(near())$('#latest').hidden=true};
$('#latest').onclick=bottom;
async function historyPage(dir=''){
 const key=epoch,room=active.id;
 let pivot=dir==='before'?messages[0]?.id:messages.at(-1)?.id;
 do{
  const data=await api('rooms/'+room+'/messages'+(dir?'?'+dir+'='+pivot:''));
  if(key!==epoch)return;
  const h=timeline.scrollHeight,scroll=near();
  if(dir!=='after')more=data.more;
  const map=new Map(messages.map(m=>[m.id,m]));data.messages.forEach(m=>map.set(m.id,m));
  messages=Array.from(map.values()).sort((a,b)=>a.id-b.id);
  if(dir!=='after'||data.messages.length)render();
  if(dir==='before')timeline.scrollTop+=timeline.scrollHeight-h;else if(!dir||scroll)bottom();
  if(dir!=='after'||!data.more||!data.messages.length)return;
  pivot=data.messages.at(-1).id
 }while(true)
}
$('#older').onclick=guarded($('#older'),()=>historyPage('before'));
const summary=m=>m.user.username+' · '+(m.text||m.file?.name||'').slice(0,80);
function receive(m){
 if(!me||!rooms.some(r=>r.id===m.roomId))return;
 if(active?.id===m.roomId&&m.user.id===me.id&&states.get(m.roomId)?.nonce===m.nonce)pending.remove();
 previews.set(m.roomId,summary(m));
 if(active?.id!==m.roomId){if(m.user.id!==me.id)unread.set(m.roomId,1+(unread.get(m.roomId)||0));nav();return}
 nav();if(messages.some(x=>x.id===m.id))return;
 const scroll=near()||m.user.id===me.id,prev=messages.at(-1);messages.push(m);
 if(!prev||prev.id>m.id||search.value){messages.sort((a,b)=>a.id-b.id);render()}else appendMessage(m,prev);
 if(!search.value&&list.lastElementChild)motion(list.lastElementChild,'bubbleIn');if(scroll)bottom();else $('#latest').hidden=false
}
function render(){
 $('#older').hidden=!more;list.replaceChildren();
 const term=search.value.toLowerCase();
 const shown=messages.filter(m=>!term||[m.text,m.user.username,m.file?.name].join(' ').toLowerCase().includes(term));
 if(!shown.length)list.append(el('p',term?'已加载的消息中没有匹配结果':'还没有消息，发一句问候吧'));
 shown.forEach((m,i)=>appendMessage(m,shown[i-1]))
}
$('#find').onclick=()=>{$('#lookup').hidden=!$('#lookup').hidden;if($('#lookup').hidden){search.value='';render();bottom()}else search.focus()};
$('#lookup button').onclick=()=>$('#find').click();search.oninput=render;
function size(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'}
function appendMessage(m,prev){
 const date=new Date(m.time),day=date.toLocaleDateString();
 if(!prev||new Date(prev.time).toLocaleDateString()!==day)list.append(el('div',day===new Date().toLocaleDateString()?'今天':day,'date'));
 const mine=m.user.id===me.id,item=el('article','','item'+(mine?' mine':'')+(m.ai?' ai':'')),body=el('div'),bubble=el('div','','bubble');
 const time=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}),info=el('small');
 item.id='msg-'+m.id;
 if(prev&&prev.user.id===m.user.id&&prev.ai===m.ai&&m.time-prev.time<120000&&new Date(prev.time).toLocaleDateString()===day){
  item.classList.add('continued');bubble.title=time;
 }
 info.append(el('b',m.user.username));if(m.ai)info.append(el('em','✦ AI'));info.append(el('time',time));body.append(info,bubble);
 if(m.replyId){
  const ref=messages.find(x=>x.id===m.replyId);
  const quote=button(ref?summary(ref):'回复早前消息',()=>{
   const source=document.getElementById('msg-'+m.replyId);
   if(!source)return toast('请先加载或显示原消息');
   source.scrollIntoView({block:'center',behavior:minimal.matches?'instant':'smooth'});motion(source,'flash')
  },'','quote');bubble.append(quote)
 }
 if(m.file){
  const f=m.file;
  if(f.mime.startsWith('image/')){
   const img=el('img');img.alt=f.name;img.onload=()=>{if(timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight-img.offsetHeight<75)bottom()};img.src=f.url;img.loading='lazy';
   img.tabIndex=0;img.setAttribute('role','button');img.onclick=()=>{
    const full=img.cloneNode();full.loading='eager';full.removeAttribute('role');full.removeAttribute('tabindex');full.onclick=()=>dlg.close();
    const link=el('a','下载原图');link.download=f.name;link.href=f.url;modal(f.name,full,link)
   };img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();img.click()}};bubble.append(img)
  }else if(f.mime.startsWith('video/')){
   const v=el('video');v.controls=true;v.preload='metadata';v.playsInline=true;v.src=f.url;bubble.append(v)
  }
  const a=el('a');icon(a,'download');a.append(el('span',f.name),el('b',size(f.size)));a.href=f.url;a.download=f.name;bubble.append(a)
 }
 bubble.append(el('span',m.text));const reply=button('',()=>{state().reply=m;state().nonce=null;editor();draft.focus()},'','reply');
 reply.title='回复';icon(reply,'reply');item.append(avatar(m.user),body,reply);list.append(item)
}
const replyBar=row();replyBar.id='replying';$('#composer').prepend(replyBar);
const pending=el('article','','item mine');
function editor(){
 const s=state();draft.value=s.text;draft.disabled=!!s.busy;
 pending.remove();
 if(cloud&&s.busy&&!messages.some(m=>m.user.id===me.id&&m.nonce===s.nonce)){
  const body=el('div');
  body.append(el('small',s.ai?'AI · 正在发送…':'正在发送…'),el('div',[s.file?.name,s.text].filter(Boolean).join('\n'),'bubble'));
  pending.replaceChildren(avatar(me),body);timeline.append(pending);bottom()
 }
 for(const [bar,label,key] of [[replyBar,s.reply&&summary(s.reply),'reply'],[$('#attachment'),s.file&&s.file.name+' · '+size(s.file.size),'file']]){
  bar.hidden=!label;bar.replaceChildren();
  if(label){const x=button('',()=>{delete s[key];s.nonce=null;editor()},'','');x.title='移除';icon(x,'x');bar.append(el('strong',label),x)}
  if(label&&key==='file'&&/^image\/(png|jpeg|webp|gif)$/.test(s.file.type)){
   const thumb=el('img'),uri=URL.createObjectURL(s.file);
   thumb.alt='附件预览';thumb.onload=thumb.onerror=()=>URL.revokeObjectURL(uri);thumb.src=uri;bar.prepend(thumb)
  }
 }
 $('#attribution').hidden=!s.ai;$('#ai').disabled=$('#attach').disabled=!!s.busy;
 $('#composer').querySelectorAll('button:not(#send)').forEach(b=>b.disabled=!!s.busy);
 resize()
}
function resize(){
 draft.style.height='0';draft.style.height=draft.scrollHeight+'px';
 $('#send').disabled=!!state().busy||(!draft.value.trim()&&!state().file)
}
$('#attribution button').onclick=()=>{state().ai=false;state().nonce=null;editor()};
draft.oninput=()=>{state().text=draft.value;state().nonce=null;resize()};
draft.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&!matchMedia('(pointer:coarse)').matches){e.preventDefault();$('#send').click()}};
$('#attach').onclick=()=>$('#file').click();
function attach(f){
 if(!f||!active||state().busy)return;
 if(!f.size||f.size>maxFile*1048576)return toast('请选择非空且不超过 '+maxFile+' MB 的文件');
 state().file=f;state().nonce=null;editor()
}
$('#file').onchange=e=>{attach(e.target.files[0]);e.target.value=''};
draft.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files[0])}};
document.ondragover=e=>e.preventDefault();document.ondrop=e=>{e.preventDefault();if(!dlg.open)attach(e.dataTransfer.files[0])};
function upload(path,data,s){
 return new Promise((resolve,reject)=>{
  const fd=new FormData();for(const [k,v] of Object.entries(data))fd.append(k,v);fd.append('file',s.file);
  const x=new XMLHttpRequest();x.open('POST','/api/'+path);x.responseType='json';x.timeout=300000;
  x.ontimeout=()=>reject(Error('上传超时，请重试'));
  x.upload.onprogress=e=>{if(active&&state()===s&&e.lengthComputable)$('#attachment strong').textContent='上传中 '+Math.round(100*e.loaded/e.total)+'%'};
  x.onload=()=>x.status>=200&&x.status<300?resolve(x.response):reject(Error(x.response?.error||'上传失败'));
  x.onerror=()=>reject(Error('上传中断，请重试'));x.send(fd)
 })
}
$('#composer').onsubmit=async e=>{
 e.preventDefault();const s=state(),room=active.id;
 if(s.busy||(!s.text.trim()&&!s.file))return;
 s.nonce??=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
 const path='rooms/'+room+'/messages',data={text:s.text.trim(),ai:!!s.ai,nonce:s.nonce};
 if(s.reply)data.replyId=s.reply.id;
 s.busy=true;editor();
 try{
  const m=await(s.file?upload(path,data,s):api(path,data));
  if(states.get(room)!==s)return;
  receive(m);states.delete(room);
  if(active?.id===room&&search.value){search.value='';render();bottom()}
 }catch(err){toast(err)}finally{
  s.busy=false;if(active?.id===room){editor();draft.focus()}
 }
};
$('#ai').onclick=()=>{
 const key=epoch,desktopAI=desktop()?.ask;
 const prompt=el('textarea');prompt.id='prompt';prompt.maxLength=8000;prompt.placeholder=desktopAI?'输入给 Codex 的问题…':'粘贴你的 AI 助理提供的回复…';
 const controls=[el('p',desktopAI?'只把下方内容交给本机 Codex。生成后可编辑，仍需你点击发送。':'网页端可粘贴 AI 回复。桌面端还可调用本机 Codex 起草。'),prompt];
 if(desktopAI){
  controls.push(button('填入最近 10 条文字供检查',()=>{prompt.value=(prompt.value+'\n'+messages.slice(-10).map(m=>m.user.username+'：'+m.text).join('\n')).slice(0,8000)}));
  const generate=action('生成草稿',async()=>{
   if(!prompt.value.trim())return prompt.focus();
   generate.textContent='正在起草…';prompt.disabled=true;
   try{
    const answer=await desktop().ask(prompt.value);
    if(!answer||!prompt.isConnected||key!==epoch)return;
    prompt.value=answer;generate.hidden=true;prompt.focus()
   }finally{generate.textContent='生成草稿';prompt.disabled=false}
  },'generate');controls.push(generate)
 }
 controls.push(button('作为 AI 发言填入输入框',()=>{
  if(!prompt.value.trim()||prompt.disabled||key!==epoch)return;
  const s=state();s.text=[s.text,prompt.value].filter(Boolean).join('\n');s.ai=true;s.nonce=null;dlg.close();editor();draft.focus()
 },'accept',desktopAI?'secondary':'primary'));modal('AI 协作',...controls);prompt.focus()
};
const registration=field('团队注册码（如需要）','registrationCode','由服务管理员提供，非群邀请码');
registration.lastChild.type='password';registration.lastChild.autocomplete='off';
registration.hidden=true;$('#hint').before(registration);
api('me').then(start).catch(()=>reset());





// Appearance is a device preference. Never send it to a room.
const scheme=matchMedia('(prefers-color-scheme: dark)'),minimal=matchMedia('(prefers-reduced-motion: reduce)');
let mode='auto';
try{mode=localStorage.getItem('mrl-appearance')||mode}catch{}
function motion(node,name){
 if(minimal.matches)return;
 node.classList.remove(name);void node.offsetWidth;node.classList.add(name)
}
function paintTheme(){
 const dark=mode==='dark'||mode==='auto'&&scheme.matches;
 document.documentElement.dataset.theme=dark?'dark':'light';
 document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
 icon($('#themeQuick'),dark?'sun':'moon')
}
function setTheme(value){
 mode=value;try{localStorage.setItem('mrl-appearance',value)}catch{}
 paintTheme()
}
function themes(){
 const t=el('div','','themes');
 for(const [v,i,label] of [['light','sun','浅色'],['auto','auto','跟随系统'],['dark','moon','深色']]){
  const b=button('',()=>setTheme(v),'','');b.title=label;b.dataset.mode=v;b.setAttribute('aria-pressed',String(mode===v));icon(b,i);t.append(b)
 }
 return t
}
$('.mast .themes').append(...Array.from(themes().children));
scheme.addEventListener('change',paintTheme);paintTheme();
$('#themeQuick').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
function reveal(on){
 $('#pwd').type=on?'text':'password';const b=$('#togglePwd');
 b.title=on?'隐藏密码':'显示密码';b.setAttribute('aria-pressed',String(on));icon(b,on?'blind':'eye')
}
$('#togglePwd').onclick=()=>reveal($('#pwd').type==='password');
const scenery=$('#scenery');
let frame;
$('#gate').addEventListener('pointermove',e=>{
 if(minimal.matches||e.pointerType!=='mouse'||frame)return;
 frame=requestAnimationFrame(()=>{
  frame=0;const x=e.clientX/innerWidth-.5,y=e.clientY/innerHeight-.5;
  scenery.style.setProperty('--dx',(-x*11)+'px');scenery.style.setProperty('--dy',(-y*9)+'px');
  $('#glint').style.transform='translate('+e.clientX+'px,'+e.clientY+'px)';
 })
});
document.addEventListener('keydown',e=>{
 if(dlg.open||!me||!active)return;
 if((e.metaKey||e.ctrlKey)&&e.key==='f'){e.preventDefault();if($('#lookup').hidden)$('#find').click();else search.select()}
 if(e.key==='Escape'&&!$('#lookup').hidden)$('#find').click()
});

$('#access').addEventListener('pointermove',e=>{
 if(minimal.matches||e.pointerType!=='mouse')return;
 const box=e.currentTarget.getBoundingClientRect();
 e.currentTarget.style.setProperty('--x',(e.clientX-box.left)+'px');
 e.currentTarget.style.setProperty('--y',(e.clientY-box.top)+'px')
});
