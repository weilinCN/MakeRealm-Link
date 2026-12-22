'use strict';
const $=q=>document.querySelector(q), el=(tag,txt='',cls='')=>{
  const n=document.createElement(tag);n.textContent=txt;n.className=cls;return n
}, button=(txt,fn,id='',cls='secondary')=>{
  const b=el('button',txt,cls);b.type='button';b.onclick=fn;if(id)b.id=id;return b
}, row=(...nodes)=>{const n=el('div','','row');n.append(...nodes);return n};
const paths={
 copy:'M9 9h11v12H9zM15 6V3H4v12h2',compose:'M14 4H6Q3 4 3 7v11q0 3 3 3h11q3 0 3-3v-6M18 3a2 2 0 0 1 3 3l-9 9-4 1 1-4z',
 side:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16',
 dots:'M5 12h.01M12 12h.01M19 12h.01',
 folder:'M4 5h5l2 2h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M2 10h20',
 filter:'M3 6h18M6 12h12M9 18h6',
 down:'M12 4v16m-7-7 7 7 7-7',
 doc:'M6 2h8l5 5v13q0 2-2 2H6q-2 0-2-2V4q0-2 2-2M14 2v6h5M8 12h7M8 16h5',
 smile:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 10v.6m8-.6v.6M8 15q4 4.5 8 0',
 play:'M7 4v16l13-8z',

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
 LinkMotion.forgetPhoto();
 $('dialog h3').textContent=title;panel.replaceChildren(...nodes);
 dlg.dataset.context=active?'room':'general';if(!dlg.open)dlg.showModal();else motion(panel,'arrive')
}
dlg.onclick=e=>{if(e.target===dlg){let r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)LinkMotion.dismiss(dlg)}};
$('dialog header button').onclick=()=>LinkMotion.dismiss(dlg);
dlg.oncancel=e=>{if(dlg.classList.contains('photoZoom')){e.preventDefault();LinkMotion.dismiss(dlg)}};
dlg.onclose=()=>{if(dlg.open)return;LinkMotion.forgetPhoto();panel.replaceChildren();document.body.append($('#toast'))};
function field(label,id,placeholder='',val=''){
 const l=el('label',label),i=el('input');i.placeholder=placeholder;i.value=val;i.id=id;l.append(i);return l
}
function guarded(b,fn){return async()=>{if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){toast(e)}finally{b.disabled=false}}}
function action(txt,fn,id,cls='primary'){const b=button(txt,null,id,cls);b.onclick=guarded(b,fn);return b}
async function api(path,body){
 const session=me;
 const headers=session?{'X-MRL-User':String(session.id)}:{};
 let r;try{r=await fetch('/api/'+path,body===undefined?{cache:'no-store',headers,signal:AbortSignal.timeout(15000)}:{method:'POST',signal:AbortSignal.timeout(30000),body:JSON.stringify(body),headers:{...headers,'Content-Type':'application/json'}})}
 catch{throw Error('无法连接服务器，请检查网络')}
 const data=await r.json().catch(()=>({}));
 if(!r.ok){if(r.status===401&&me&&session?.id===me.id)reset();throw Error(data.error||'请求失败 '+r.status)}
 if(session&&session.id!==me?.id)throw Error("请重新登录");
 return data
}
function reset(){
 Vault.clear();visibleMedia.disconnect();
 cloudSession?.stop();cloudSession=null;cloudReady=false;clearInbox();
 $('#remember').checked=false;$('#confirmPwd').value='';$('#user').value='';$('#toast').hidden=true;
 $('#title').textContent=$('#name').textContent=$('#meta').textContent=search.value='';
 $('#stack').replaceChildren();$('#avatar').textContent='';$('#replying').replaceChildren();
 filterUnread=false;$('#unreadOnly').title='只看未读';$('#unreadOnly').setAttribute('aria-label','只看未读');$('#unreadOnly').setAttribute('aria-pressed','false');setFocusView(false);auth(false);$('#registrationCode').value='';
 me=active=null;epoch++;ws?.close();ws=null;dlg.close();rooms=[];messages=[];states.clear();unread.clear();previews.clear();
 list.replaceChildren();pending.remove();$('nav').replaceChildren();draft.value='';$('#attachment').replaceChildren();$('#file').value='';$('#filter').value='';
 $('#gate').hidden=$('#access').hidden=false;$('main').hidden=true;$('#room').hidden=true;$('#welcome').hidden=false;$('#pwd').value=''
}
// Authentication state stays in HttpOnly cookies. Tabs only signal that it changed.
const authEvents=typeof BroadcastChannel==='function'?new BroadcastChannel('mrl-session'):null;
function signedOut(message){
 reset();authEvents?.postMessage('logout');if(message)toast(message)
}
if(authEvents)authEvents.onmessage=async e=>{
 if(e.data==='logout'){if(me)reset();return}
 if(e.data!=='changed'||!me)return;
 try{const snapshot=await api('me');if(me&&snapshot.user.id!==me.id)reset()}catch{}
};
window.addEventListener('pageshow',event=>{if(event.persisted&&me)location.reload()});
const minPasswordLength=8,maxPasswordLength=128;
const passwordRange=minPasswordLength+'–'+maxPasswordLength+' 个字符';
function newPasswordError(value,confirm){
 const n=[...value].length;
 if(n<minPasswordLength||n>maxPasswordLength)return '新密码需要 '+passwordRange+'。';
 if(value!==confirm)return '两次输入的密码不一致。';
 return ''
}
function authFeedback(message=''){
 const out=$('#loginError');out.hidden=!message;out.textContent=message
}
function updateQuality(){
 const value=$('#pwd').value,n=[...value].length;
 $('#quality').dataset.level=n===0?0:(n<minPasswordLength||n>maxPasswordLength)?1:value===$('#confirmPwd').value?3:2;
 authFeedback()
}
function auth(flag){
 const form=$('#access'),switching=!form.hidden&&!$('#gate').hidden&&flag!==register;
 const nodes=[$('#access h1'),$('#intro'),$('.switch'),...form.querySelectorAll(':scope>label:not(:has(input)),:scope>.entry'),$('.authOptions'),$('#enter')];
 const previous=switching&&LinkMotion.enabled()?nodes.map(n=>n.getBoundingClientRect().top):null;
 $('#access h1').textContent=flag?'创建账号':'欢迎回来';
 $('#intro').textContent=joining?'你收到了一份群聊邀请，'+(flag?'注册':'登录')+'后即可加入':flag?'设置用户名和密码，加入 MakeRealm Link':'登录 MakeRealm Link，继续你的对话';
 if(register!==flag)$('#pwd').value='';
 reveal(false);$('#confirmPwd').value='';$('#registrationCode').value='';
 $('#repeat').hidden=!flag;$('#confirmPwd').required=flag;$('#confirmPwd').disabled=!flag;
 $('#forgot').hidden=flag;registration.hidden=cloud||!flag;register=flag;
 $('#login').setAttribute('aria-pressed',!flag);$('#register').setAttribute('aria-pressed',flag);
 $('#enter').textContent=flag?'创建账号':'登录';$('#pwd').autocomplete=flag?'new-password':'current-password';
 $('#pwd').placeholder=flag?'设置 '+passwordRange+'的密码':'输入密码';
 $('#hint').textContent=flag?'用户名 2–30 位，支持中文、字母、数字、下划线、点和短横线。请使用独立密码。':'';
 updateQuality();
 if(previous){
  const delta=nodes.map((n,i)=>previous[i]-n.getBoundingClientRect().top);
  nodes.forEach((n,i)=>LinkMotion.animate(n,[{translate:'0 '+delta[i]+'px'},{translate:'0 0'}],310))
 }
}
$('#access').oninput=updateQuality;
$('#remember').title='默认最长登录 12 小时。请勿在共享设备上勾选。';
$('#login').onclick=()=>auth(false);$('#register').onclick=()=>auth(true);
if(!cloud)$('#access').append(button(warning,()=>desktop()?.switch_server(),'server',''));
function native(){if(!cloud&&desktop()?.switch_server)$('#server').textContent=warning+' · 切换服务'}
window.addEventListener('pywebviewready',native);native();
$('#access').onsubmit=async e=>{
 e.preventDefault();if($('#enter').disabled)return;
 const form={username:$('#user').value.trim(),password:$('#pwd').value,remember:$('#remember').checked};
 if(register){
  const warning=newPasswordError(form.password,$('#confirmPwd').value);
  if(warning){authFeedback(warning);motion($('#access'),'shake');return}
  if(!cloud)form.registrationCode=$('#registrationCode').value.trim()
 }
 const inputs=Array.from($('#access').querySelectorAll('input:enabled,button:enabled'));
 inputs.forEach(b=>b.disabled=true);authFeedback();
 try{
  const data=await api(register?'register':'login',form);await Identity.login(data,form);
  if(me&&register&&!joining)toast('注册成功。可在设置的「账号与安全」中生成恢复码。')
 }catch(err){motion($('#access'),'shake');authFeedback(err.message)}
 finally{inputs.forEach(b=>b.disabled=false)}
};
function secretField(label,id,kind='current-password',example=''){
 const l=field(label,id,example),i=l.querySelector('input');i.type='password';i.autocomplete=kind;i.required=true;return l
}
function secureForm(title,intro,fields,caption,handle){
 const form=el('form','','secureForm'),err=el('p','','error');
 err.setAttribute('role','alert');err.hidden=true;
 const submit=button(caption,null,'secureSubmit','primary');submit.type='submit';
 form.append(el('p',intro),...fields,err,submit);
 form.onsubmit=async event=>{
  event.preventDefault();if(submit.disabled)return;
  const values=Object.fromEntries([...form.querySelectorAll('input')].map(n=>[n.id,n.value]));
  if('newPassword' in values){
   const warning=newPasswordError(values.newPassword,values.repeated);
   if(warning){err.hidden=false;err.textContent=warning;return}
  }
  err.hidden=true;submit.disabled=true;
  try{await handle(values,()=>form.isConnected&&dlg.open)}
  catch(e){if(form.isConnected){err.textContent=e.message;err.hidden=false}}
  finally{submit.disabled=false}
 };
 modal(title,form);form.querySelector('input').focus()
}
const replacements=()=>[secretField('新密码','newPassword','new-password',passwordRange),secretField('确认新密码','repeated','new-password','再输入一次新密码')];
$('#forgot').onclick=()=>Identity.forgot(recoverCode);
function recoverCode(){
 const account=field('用户名','resetName','注册时的用户名',$('#user').value.trim());account.lastChild.required=true;account.lastChild.autocomplete='username';
 secureForm('找回账号','使用之前在「账号与安全」中保存的恢复码。重置会退出所有设备，清除两步验证、通行密钥、ChatGPT 关联与旧恢复码。',[account,secretField('恢复码','recoveryCode','off','粘贴已保存的恢复码'),...replacements()],'重置密码',async v=>{
  await api('reset',{username:v.resetName.trim(),code:v.recoveryCode.trim(),newPassword:v.newPassword});
  signedOut('密码已重置，请重新登录并生成新的恢复码。');$('#user').value=v.resetName.trim();$('#pwd').focus()
 })
};
async function accountSecurity(){
 const before=me?.id,seq=++accountSequence;
 const data=await api('account');if(me?.id!==before||seq!==accountSequence||!dlg.open)return;
 const box=el('div','','accountInfo');
 box.append(avatar(me),el('strong',data.username,'grow'),el('small',data.sessions+' 个登录会话'));
 const details=el('p','当前会话到期时间为 '+new Date(data.expires*1000).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'})+'。');
 const factors=()=>Identity.factor(data);
 const current=()=>secretField('当前密码','currentPassword');
 const change=button('修改密码',()=>secureForm('修改密码','保存后，所有设备退出，原恢复码失效。请重新登录并生成新的恢复码。',[current(),...factors(),...replacements()],'保存并退出',async v=>{
  await api('account/password',{totp:v.totp,password:v.currentPassword,newPassword:v.newPassword});
  signedOut('密码已更新，请重新登录。')
 }));
 const recovery=button(data.hasRecovery?'更换恢复码':'生成恢复码',()=>secureForm('账号恢复码','验证当前密码后生成一枚一次性恢复码。旧码立即失效，新码只显示一次。',[current(),...factors()],'确认生成',async(v,visible)=>{
  const result=await api('account/recovery',{totp:v.totp,password:v.currentPassword});
  if(!visible()){if(me?.id===before)toast('恢复码已生成。若未保存，请重新生成。');return}
  const code=el('code',result.code,'recoveryValue');
  code.tabIndex=0;
  const save=button('我已保存',()=>dlg.close(),'savedCode','primary');
  modal('保存恢复码',el('p','请将它保存在私人密码管理器中，不要转发。关闭后无法再次查看。'),code,save)
 }));
 const revoke=button('退出其他会话',()=>secureForm('退出其他会话','保留当前会话，其他浏览器和设备将需要重新登录。',[current(),...factors()],'确认退出其他会话',async(v,visible)=>{
  await api('account/revoke',{totp:v.totp,password:v.currentPassword});
  if(visible()){await accountSecurity();toast('其他会话已退出。')}
 }),'revokeSessions','danger');
 revoke.disabled=data.sessions<2;
 modal('账号与安全',box,details,...Identity.extras(data),change,recovery,el('p',data.hasRecovery?'已设置一次性恢复码。':'还没有恢复码。忘记密码时，需用它找回账号。'),revoke)
}
let accountSequence=0;
function start(data){
 me=data.user;$('#pwd').value='';$('#confirmPwd').value='';$('#registrationCode').value='';$('#remember').checked=false;$('#gate').hidden=true;$('main').hidden=false;
 $('#name').textContent=me.username;avatar(me,$('#avatar'));update(data);connect();
 paintTheme();if(joining)group(true);else if(rooms.length&&!matchMedia('(max-width:680px)').matches){
  let prior;
  try{prior=Number(localStorage.getItem(inboxKey('last')))}catch{}
  openRoom(rooms.find(r=>r.id===prior)||orderedRooms()[0])
 }
}
function update(data){
 if(!me)return;if(me.id!==data.user.id){location.reload();return}
 rooms=data.rooms;initInbox();
 me=data.user;avatar(me,$('#avatar'));
 if(!rooms.length)setFocusView(false);
 if(active){active=rooms.find(r=>r.id===active.id);if(!active){dlg.close();back()}else{
  meta();
  list.querySelectorAll('[data-person]').forEach(n=>{const u=active.members.find(m=>m.id===Number(n.dataset.person));if(u)avatar(u,n)})
 }}
 for(const id of states.keys())if(!rooms.some(r=>r.id===id)){states.delete(id);previews.delete(id);unread.delete(id)}
 nav()
}
function connection(ok){
 if(cloud)cloudReady=ok;
 $('#status').textContent=ok?'在线':'正在重连…';$('#status').classList.toggle('ok',ok);if(active)meta()
}
// Cursor state is scoped to this origin, user and room. Never persist content, invites or keys.
const inbox=new Map();
const inboxKey=id=>'mrl-inbox-v1:'+me.id+':'+id;
let opening=0;
function stored(key){
 try{
  const v=JSON.parse(localStorage.getItem(key));
  if(Number.isSafeInteger(v?.through)&&v.through>=0&&Number.isSafeInteger(v.read)&&v.read>=0&&v.read<=v.through&&Array.isArray(v.pending))
   return {through:v.through,read:v.read,pending:new Set(v.pending.filter(id=>Number.isSafeInteger(id)&&id>v.read&&id<=v.through))}
 }catch{}
}
function saveCursor(p){
 if(inbox.get(p.id)!==p)return;
 // The contiguous read watermark stops before the earliest as-yet-unseen message.
 p.read=p.pending.size?p.pending.values().next().value-1:p.through;
 if(p.pending.size)unread.set(p.id,p.pending.size);else unread.delete(p.id);
 try{
  const old=stored(p.key);
  // A second tab may have already read some messages or fetched a later page.
  const through=Math.max(p.through,old?.through||0);
  const pending=old&&old.through>p.through?[...old.pending].filter(id=>id>p.through):[];
  const ids=[...p.pending].filter(id=>!old||id>old.through||old.pending.has(id)).concat(pending);
  localStorage.setItem(p.key,JSON.stringify({through,read:ids.length?ids[0]-1:through,pending:ids}))
 }catch{} // Storage may be disabled. Keep this session's in-memory state.
}
function initInbox(){
 for(const [id,p] of inbox)if(!rooms.some(r=>r.id===id)){
  clearTimeout(p.timer);inbox.delete(id);unread.delete(id);previews.delete(id);
  try{localStorage.removeItem(p.key)}catch{}
 }
 for(const r of rooms)if(!inbox.has(r.id)){
  const id=r.id,key=inboxKey(id),saved=stored(key);
  const p={id,key,through:r.last?.id||0,pending:new Set(),...saved,target:0,delay:0};
  inbox.set(id,p);saveCursor(p)
 }
}
function clearInbox(){
 for(const p of inbox.values())clearTimeout(p.timer);
 inbox.clear();opening=0
}
window.addEventListener('storage',e=>{
 for(const p of inbox.values())if(p.key===e.key){
  const v=stored(p.key);if(!v)return;
  // Do not adopt another tab's sync cursor. Its rendered history is not ours.
  for(const id of p.pending)if(id<=v.through&&!v.pending.has(id))p.pending.delete(id);
  if(p.pending.size)unread.set(p.id,p.pending.size);else unread.delete(p.id);
  nav();scheduleRead();return
 }
});
// Only a consecutive GET page can advance the sync cursor. A POST or WebSocket
// event may arrive before an earlier message in this room.
function catchUp(id,lastId){
 const p=inbox.get(id);
 if(!p)return;
 p.target=Math.max(p.target,lastId);
 if(p.running||p.timer||p.target<=p.through)return p.running;
 p.running=pull().catch(()=>{
  if(inbox.get(id)!==p)return;
  p.delay=Math.min(30000,p.delay?2*p.delay:1400);
  p.timer=setTimeout(()=>{p.timer=null;catchUp(id,p.target)},p.delay)
 }).finally(()=>{p.running=null});
 return p.running;
 async function pull(){
  while(inbox.get(id)===p&&p.through<p.target){
   const page=await api('rooms/'+id+'/messages?after='+p.through);
   if(inbox.get(id)!==p)return;
   const unique=new Map();
   for(const m of page.messages)if(m.roomId===id&&m.id>p.through)unique.set(m.id,m);
   const rows=[...unique.values()].sort((a,b)=>a.id-b.id);
   if(!rows.length)throw Error('未能同步消息');
   // The history API returns ascending IDs. Commit each page independently.
   if(active?.id===id)await displayBatch(rows);
   if(inbox.get(id)!==p)return;
   const old=stored(p.key);
   for(const m of rows){
    if(m.id<=p.through)continue;
    if(m.user.id!==me.id&&(!old||m.id>old.through||old.pending.has(m.id)))p.pending.add(m.id);
    p.through=m.id
   }
   p.delay=0;saveCursor(p);
   const last=rows.at(-1);
   if((previews.get(id)?.id||0)<last.id)previews.set(id,last);
   nav();if(active?.id===id)scheduleRead()
  }
 }
}
async function displayBatch(rows){
 if(rows.length===1&&opening!==epoch)return receive(rows[0],true);
 const key=epoch,r=active;
 const batch=r.keyId?await Promise.all(rows.map(m=>Vault.open(me.id,r,m))):rows;
 if(epoch!==key)return;
 const show=near()&&!document.hidden&&!dlg.open&&$('#lookup').hidden;
 const seen=new Set(messages.map(m=>m.id)),fresh=batch.filter(m=>!seen.has(m.id));
 if(!fresh.length)return;
 messages.push(...fresh);messages.sort((a,b)=>a.id-b.id);
 if(opening===epoch)return;
 render();
 if(show){
  const first=fresh.find(m=>m.user.id!==me.id);
  if(first)jumpTo(first.id);else bottom()
 }else $('#latest').hidden=false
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
   // One slow room must not stall another room's polling or progress.
   for(const {id,lastId} of current.values())catchUp(id,lastId);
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
  try{const data=await api('me');if(ws!==socket)return;update(data);for(const r of rooms)catchUp(r.id,r.last?.id||0)}
  catch(e){toast(e)}
 };
 socket.onmessage=async e=>{
  if(socket!==ws)return;
  const d=JSON.parse(e.data);
  if(d.type==='rooms'){try{update(await api('me'))}catch(e){toast(e)}}
  if(d.type==='message')catchUp(d.message.roomId,d.message.id)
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
// A family of ink marks, drawn at icon size. No remote avatar service.
const roomMarks=[
 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M3.8 8.3h16.4M3 12h18M3.8 15.7h16.4',
 'M12 2.5 21.5 12 12 21.5 2.5 12zM7 7.5 16.5 17M7.5 17 17 7.5',
 'M3 10v4M6.6 7v10M10.2 3v18M13.8 9v6M17.4 5v14M21 10v4',
 'M3 12h18M12 3v18M5.64 5.64l12.72 12.72M5.64 18.36 18.36 5.64M8.55 3.68l6.9 16.64M3.68 8.55l16.64 6.9M15.45 3.68l-6.9 16.64M3.68 15.45l16.64-6.9',
 'M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5v10',
 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
 'M3 16Q7 8 12 16t9 0M3 12Q7 4 12 12t9 0M3 8Q7 0 12 8t9 0',
 'M3 13 13 3M3 18 18 3M5.5 20.5l15-15M11 21l10-10M16 21l5-5M3 8l5-5',
 'M13 3 3 20h18L11 3M7 20l7-12M11 20l5-9M15 20l3-5'
];
const faceTones=['云灰','雾紫','杏仁','松叶','石青','藕粉','浅沙','海盐','墨黑'];
function avatar(user,n=el('span','','avatar')){
 const room=!!user.name;
 n.classList.toggle('realm',room);
 n.title=user.name||user.username;n.setAttribute('aria-label',n.title);
 if(room){
  n.dataset.palette=String((user.id-1)%6);
  n.innerHTML='<svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true"><path d="'+roomMarks[(user.id-1)%roomMarks.length]+'"/></svg>';
 }else{
  n.dataset.person=user.id;n.dataset.tone=user.avatar??((user.id-1)%faceTones.length);
  n.textContent=[...user.username][0]?.toUpperCase()||'·'
 }
 return n
}
function person(u){return active?.members.find(x=>x.id===u.id)||u}
function latest(r){
 const m=previews.get(r.id);
 return m&&m.id>(r.last?.id||0)?m:r.last
}
function clock(ts){
 const t=new Date(ts),now=new Date();
 if(t.toDateString()===now.toDateString())return t.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false});
 now.setDate(now.getDate()-1);
 return now.toDateString()===t.toDateString()?'昨天':(t.getMonth()+1)+'/'+t.getDate()
}
let filterUnread=false;
function orderedRooms(){
 return [...rooms].sort((a,b)=>(latest(b)?.id||0)-(latest(a)?.id||0))
}
function nav(){
 const n=$('nav'),pos=n.scrollTop,filter=$('#filter').value.trim().toLowerCase();
 const oldPositions=LinkMotion.positions(n);
 const focused=n.contains(document.activeElement)?document.activeElement.dataset.rid:null;
 $('#count').textContent=rooms.length||'';n.replaceChildren();
 for(const r of orderedRooms().filter(r=>r.name.toLowerCase().includes(filter)&&(!filterUnread||unread.get(r.id)))){
  const b=button('',()=>{if(active?.id===r.id){jumpUnread();return}openRoom(r)},'',active?.id===r.id?'active':''),c=el('div','','grow');
  b.dataset.rid=String(r.id);if(active?.id===r.id)b.setAttribute('aria-current','true');
  const m=latest(r),top=row(el('strong',r.name)),s=states.get(r.id),draftText=active?.id!==r.id&&(s?.text||s?.file?.name);
  if(m)top.append(el('time',clock(m.time)));
  let preview=m&&r.keyId?'加密消息':m?(m.ai?'AI · ':'')+(m.user.id===me.id?'我':m.user.username)+'：'+(m.text||mediaName(m.file)):'还没有消息';
  const sub=row(el('small',draftText?'草稿 · '+draftText:preview));
  if(draftText)sub.firstChild.classList.add('draftHint');
  if(unread.get(r.id))sub.append(el('span',Math.min(unread.get(r.id),99)+(unread.get(r.id)>99?'+':''),'badge'));
  c.append(top,sub);b.append(avatar(r),c);n.append(b);
  if(b.dataset.rid===focused)b.focus({preventScroll:true})
 }
 n.scrollTop=pos;LinkMotion.reorder(n,oldPositions);
 if(!n.childElementCount){
  n.append(el('p',filter?'没有匹配的会话':filterUnread?'已读完所有消息':'暂无会话'));
  if(!rooms.length&&!filter&&!filterUnread)n.append(row(button('创建群聊',()=>group(false)),button('加入群聊',()=>group(true))));
 }
}
function mediaName(file){
 if(!file)return '';
 return file.mime.startsWith('image/')?'[图片]':file.mime.startsWith('video/')?'[视频]':'[文件] '+file.name
}
$('#unreadOnly').onclick=()=>{
 filterUnread=!filterUnread;
 $('#unreadOnly').setAttribute('aria-pressed',String(filterUnread));
 $('#unreadOnly').title=filterUnread?'显示全部会话':'只看未读';$('#unreadOnly').setAttribute('aria-label',$('#unreadOnly').title);nav()
};
function setFocusView(yes){
 $('main').classList.toggle('focusView',yes);
 $('#sidebar').setAttribute('aria-pressed',String(yes));
 $('#sidebar').title=yes?'展开侧栏':'收起侧栏';$('#sidebar').setAttribute('aria-label',$('#sidebar').title)
}
$('#sidebar').onclick=()=>setFocusView(!$('main').classList.contains('focusView'));
$('#roomName').onclick=()=>$('#members').click();
$('#options').onclick=()=>{
 const actions=[button('群成员与邀请',()=>$('#members').click()),button('群聊文件',library),button('更换头像',pickAvatar),button('外观与设置',()=>$('#prefs').click())];
 if(!matchMedia('(max-width:680px)').matches)actions.unshift(button($('main').classList.contains('focusView')?'展开侧栏':'专注模式',()=>{dlg.close();$('#sidebar').click()}));
 modal(active.name,...actions)
};
function pickAvatar(){
 const grid=el('div','','crewGrid');
 const current=me.avatar??((me.id-1)%9);
 for(let i=0;i<faceTones.length;i++){
  const b=button('',null,'','');
  b.title=faceTones[i];
  b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(current===i));
  b.append(avatar({id:me.id,avatar:i,username:me.username}));
  b.onclick=guarded(b,async()=>{
    if(grid.inert)return;grid.inert=true;
    try{const next=await api('avatar',{avatar:i});update(next);if(grid.isConnected){dlg.close();toast('头像已更新')}}finally{grid.inert=false}
  });grid.append(b)
 }
 modal('更换头像',grid,el('p','选择一种底色，用在你所有群聊的头像上。'))
}
$('#portrait').onclick=pickAvatar;

$('#filter').oninput=nav;
$('#new').onclick=()=>modal('新对话',button('创建群聊',()=>group(false),'make','primary'),button('输入邀请码',()=>group(true),'usecode'));
$('#create').onclick=()=>group(false);$('#join').onclick=()=>group(true);
function parts(value){
 const text=value.trim();
 if(text.includes('://')&&!text.startsWith(location.origin+'/#join='))throw Error('请在邀请链接对应的网站打开。');
 const split=text.split('#join=').pop().split('.');
 if(split.length>2||split.length===2&&!/^[\w-]{43}$/.test(split[1]))throw Error('邀请不完整，请重新复制整条链接。');
 return split
}
function group(join){
 const f=field(join?'邀请码':'群聊名称',join?'invite':'roomname',join?'粘贴完整邀请链接或邀请码':'例如，创意工作室',join?joining:'');
 const enabled=cloud&&!join,check=el('input');check.type='checkbox';check.checked=enabled;check.id='encrypted';
 const option=el('label','','secureOption');option.append(check,el('span','端到端加密'));
 const detail=el('p',cloud?(join?'加密群的完整邀请中包含群密钥，请仅通过可信渠道获取。':'密钥保存在本机。请备份完整邀请，换设备时需要用它解锁。'):warning);
 check.onchange=()=>detail.textContent=check.checked?'密钥保存在本机。请备份完整邀请，换设备时需要用它解锁。':'普通群的消息和附件可由服务端读取。';
 const i=f.querySelector('input');const b=action(join?'确认加入':'创建',async()=>{
  const name=i.value.trim();if(!name)return i.focus();
  const uid=me.id,[invite,shared]=join?parts(name):['',''];
  const fresh=enabled&&check.checked?await Vault.create():null;
  if(!me||me.id!==uid)return;
  const prior=rooms;const data=await api(join?'join':'rooms',join?{invite}:{name,keyId:fresh?.keyId});
  let r=data.rooms.find(r=>r.id===data.selectedRoom)||data.rooms.find(r=>!prior.some(old=>old.id===r.id))||data.rooms.find(r=>r.invite===invite);
  if(!join&&!r)r=data.rooms.filter(r=>r.name===name&&r.owner===uid).at(-1);
  const key=fresh?.key||shared;
  if((fresh&&r?.keyId!==fresh.keyId)||(shared&&!r?.keyId))throw Error('未确认此群的加密状态，已阻止发送。');
  if(key)try{await Vault.save(uid,r,key)}catch(e){
   if(fresh){
    const backup=field('群密钥','rescue','',key);backup.lastChild.readOnly=true;
    modal('请先保存群密钥',el('p','浏览器未能保存密钥，请复制后在支持本地存储的设备上解锁。'),backup,button('复制密钥',()=>copy(key)));update(data);return
   }
   throw e
  }
  if(me?.id!==uid)return;
  update(data);dlg.close();joining='';if(location.hash)history.replaceState(null,'','/');
  if(r)openRoom(r);else toast('请从会话列表打开群聊')
 },'confirm');
 modal(join?'加入群聊':'创建群聊',f,...(enabled?[option]:[]),detail,b);i.focus();i.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)b.click()}
}
$('#unlockRoom').onclick=()=>{
 const r=active,uid=me.id,f=field('完整邀请链接或群密钥','roomSecret','粘贴邀请或备份');f.lastChild.type='password';f.lastChild.autocomplete='off';
 modal('解锁群聊',el('p','请向群主索取完整邀请，或在已解锁的设备上打开群成员面板备份密钥。'),f,action('解锁',async()=>{
  await Vault.save(uid,r,parts(f.lastChild.value).at(-1));if(active?.id!==r.id||me?.id!==uid)return;
  dlg.close();openRoom(r)
 },'confirm'))
};
async function roomLock(r){
 $('#locked').hidden=true;$('#dock').hidden=!!r.keyId;
 if(!r.keyId)return;
 try{const ok=await Vault.has(me.id,r);if(active?.id===r.id){$('#dock').hidden=!ok;$('#locked').hidden=ok;if(ok)resize()}}
 catch(e){if(active?.id===r.id){$('#locked').hidden=false;toast(e)}}
}
$('#prefs').onclick=()=>{
 const controls=[themes(),action('账号与安全',accountSecurity,'security','secondary'),el('p',warning+' · 界面 2.6'),el('p','实时接收消息 · AI 只在你主动请求时参与，不会自动发送。')];
 const reduce=button('减少动态效果',()=>{
  LinkMotion.toggle();reduce.setAttribute('aria-pressed',String(LinkMotion.reduced))
 },'reduceMotion');
 reduce.setAttribute('aria-pressed',String(LinkMotion.reduced));reduce.disabled=minimal.matches;
 if(minimal.matches)reduce.textContent='减少动态效果（跟随系统）';
 controls.splice(1,0,reduce);
 if(desktop()?.pin)controls.push(action('切换窗口置顶',async()=>toast(await desktop().pin()?'已置顶':'已取消置顶'),'pin','secondary'));
 if(cloud)controls.push(el('p','每个附件最多 20 MB，每个账号可存储 128 MB 附件。'));
 if(!cloud&&desktop()?.switch_server)controls.push(button('切换服务器',()=>desktop().switch_server(),'switchserver'));
 controls.push(action('退出登录',async()=>{
  const result=await api('logout',{});signedOut();
  if(window.MRL_SIWC&&result?.signOutSite)window.top.location.replace('/signout-with-chatgpt?return_to=%2F')
 },'logout','danger'));
 modal(me.username,...controls)
};
function confirmAction(title,detail,fn){
 modal(title,el('p',detail),row(button('取消',()=>dlg.close()),action('确认',fn,'confirm','danger')))
}
async function copy(text){
 try{await navigator.clipboard.writeText(text)}catch{const input=el('textarea');panel.append(input);input.value=text;input.select();const ok=document.execCommand('copy');input.remove();if(!ok)return toast('请手动选择复制')}
 toast('已复制')
}
$('#members').onclick=async()=>{
 const r=active,owner=r.owner===me.id,items=[];
 let key;
 if(r.keyId){
  try{key=await Vault.key(me.id,r)}catch(e){return toast(e)}
  if(active?.id!==r.id)return;
  items.push(el('p','此群已端到端加密。请私下保存群密钥。移除成员或重置邀请码不会更换密钥，若密钥泄露请新建加密群。'));
  if(key)items.push(button('备份群密钥',()=>{const f=field('群密钥','backupKey','',key);f.lastChild.readOnly=true;modal('备份群密钥',el('p','保存在私人密码管理器中。清除站点数据或更换设备后，需要它来解锁。'),f,button('复制群密钥',()=>copy(key)))}))
 }
 const invite=r.invite+(key?'.'+key:'');
 const change=async(op,id)=>{const data=await api('rooms/'+r.id+'/'+op,{userId:id});update(data);dlg.close()};
 if(owner&&(!r.keyId||key)){
  const code=field(r.keyId?'加密邀请':'邀请码','code','',invite);code.lastChild.readOnly=true;
  if(key){code.lastChild.type='password';code.lastChild.autocomplete='off'}
  items.push(code,el('p',local&&!cloud?warning:'持码者可加入并查看历史消息，请私下分享。'),row(button('复制邀请码',()=>copy(invite)),button('复制邀请链接',()=>copy(location.origin+'/#join='+invite))),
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
 setFocusView(false);active=null;epoch++;$('#room').hidden=true;$('#welcome').hidden=false;list.replaceChildren();messages=[];nav()
}
$('#back').onclick=()=>{
 back();LinkMotion.animate($('aside'),[{transform:'translateX(-18px)',opacity:.4},{transform:'none',opacity:1}],280)
};
function meta(){
 $('#roomName').setAttribute('aria-label',active.name+'，群成员与邀请');$('#title').textContent=active.name;$('#roomName').classList.toggle('encrypted',!!active.keyId);
 $('#meta').textContent=active.members.length+' 位成员'+(active.keyId?' · 端到端加密':cloud?' · 普通群':'')+((cloud?cloudReady:ws?.readyState===1)?'':' · 正在连接…');
 const stack=$('#stack'),signature=active.members.slice(0,3).map(m=>m.id+'.'+m.avatar).join('/');
 if(stack.dataset.signature!==signature){stack.dataset.signature=signature;stack.replaceChildren(...active.members.slice(0,3).map(m=>avatar(m)))}
}
const riskyName=name=>/\.(exe|scr|bat|cmd|ps1|msi|dll|cpl|vbs|vbe|sh|jse?|com|pif|reg|jar|iso|appx|dmg|hta|lnk|url|docm|xlsm|pptm|apk|wsf)[.\s]*$/i.test(name)||/[\u202a-\u202e\u2066-\u2069]/.test(name);
async function localScan(blob){
 if(!desktop()?.scan_attachment||blob.size>20*1048576)return 'unavailable';
 try{
  const encoded=await new Promise((resolve,reject)=>{
   const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob)
  });
  return (await desktop().scan_attachment(encoded,blob.size)).status
 }catch{return 'unavailable'}
}
async function checkUpload(file){
 if(riskyName(file.name))throw Error('不能发送可执行文件或带有隐藏方向标记的文件。');
 const result=await localScan(file);
 if(result==='blocked')throw Error('系统安全检查未通过，已阻止发送。');
 if(result!=='clean')toast('当前环境未完成病毒扫描，请仅分享可信附件。')
}
const toLoad=new WeakMap();
const visibleMedia=new IntersectionObserver(entries=>{
 for(const entry of entries)if(entry.isIntersecting){
  visibleMedia.unobserve(entry.target);toLoad.get(entry.target)?.()
 }
},{rootMargin:'120px'});
function mediaSource(node,file,immediate=false){
 const r=active,uid=me.id;
 if(!r.keyId){node.src=file.url;return}
 const read=()=>Vault.url(uid,r,file).then(url=>{
   if(node.isConnected&&me?.id===uid&&active?.id===r.id)node.src=url
 }).catch(()=>{if(node.isConnected){node.alt='附件无法解密';node.title=node.alt}});
 if(immediate)read();else{toLoad.set(node,read);visibleMedia.observe(node)}
}
function downloadTarget(a,file){
 const r=active,uid=me.id;
 a.href=r.keyId?'#':file.url;
 a.onclick=async e=>{
  e.preventDefault();if(riskyName(file.name))return toast('已拦截高风险文件类型。');
  try{
   const target=r.keyId?await Vault.url(uid,r,file):file.url;
   if(me?.id!==uid||active?.id!==r.id)return;
   if(desktop()?.scan_attachment){
    const res=await fetch(target);if(!res.ok)throw Error('无法获取附件。');
    const blob=await res.blob(),result=await localScan(blob);
    if(result==='blocked')throw Error('系统已阻止此附件。');
    if(result!=='clean'&&!confirm('本机未能完成病毒扫描。确认信任来源并下载此文件？'))return;
    if(me?.id!==uid||active?.id!==r.id)return;
    const href=URL.createObjectURL(blob);save(href);setTimeout(()=>URL.revokeObjectURL(href),60000)
   }else{toast('网页端不提供病毒扫描，请仅打开可信附件。');save(target)}
  }catch(err){toast(err)}
 };
 function save(href){const link=el('a');link.href=href;link.download=file.name;link.click()}
}
function fileLink(f){
 const a=el('a');a.download=f.name;downloadTarget(a,f);a.title='下载 '+f.name;
 if(f.mime.startsWith('image/')||f.mime.startsWith('video/')){
  a.className='overlayDownload';icon(a,'download');return a
 }
 const doc=el('span','','doc');icon(doc,'doc');
 const caption=el('div','','grow');caption.append(el('strong',f.name),el('small',size(f.size)));
 const save=el('span');icon(save,'download');a.className='fileLink';a.append(doc,caption,save);return a
}
function viewAsset(f,item){
 const isImage=f.mime.startsWith('image/'),v=el(isImage?'img':'video');
 mediaSource(v,f,true);v.alt=f.name;
 if(isImage){v.onclick=()=>LinkMotion.dismiss(dlg)}else{v.controls=true;v.playsInline=true}
 const link=el('a','下载原件 · '+size(f.size));link.download=f.name;downloadTarget(link,f);link.className='original';
 const extra=item?[button('回复这张图片',()=>{dlg.close();if(item.isConnected)item.querySelector('.reply').click()})]:[];
 modal(f.name,v,link,...extra);
 if(isImage&&item)LinkMotion.zoom(dlg,v,item.querySelector("img"))
}
function library(){
 const files=messages.filter(m=>m.file).reverse(),grid=el('div','','mediaGrid'),tabs=el('div','','mediaTabs');
 function show(kind){
  for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.type===kind));
  grid.replaceChildren();grid.classList.toggle('documents',kind==='file');
  for(const m of files){
   const f=m.file,category=f.mime.startsWith('image/')?'image':f.mime.startsWith('video/')?'video':'file';
   if(category!==kind)continue;
   if(category==='file')grid.append(fileLink(f));
   else{
    const b=button('',()=>viewAsset(f),'','tile');b.title=f.name;
    if(category==='image'){const img=el('img');img.alt=f.name;img.loading='lazy';mediaSource(img,f);b.append(img)}
    else{icon(b,'play');b.append(el('small',f.name))}
    grid.append(b)
   }
  }
  if(!grid.childElementCount)grid.append(el('p','已加载的消息里暂无此类文件'))
 }
 for(const [k,name] of [['image','图片'],['video','视频'],['file','文件']]){
  const b=button(name,()=>show(k),'','');b.dataset.type=k;tabs.append(b)
 }
 show('image');
 const extras=[];
 if(more)extras.push(action('加载更早的记录',async()=>{const room=active;const selected=tabs.querySelector('[aria-pressed=true]').dataset.type;await historyPage('before');if(active?.id===room.id&&grid.isConnected){library();$('#panel [data-type='+selected+']').click()}},'','secondary'));
 modal('群聊文件',tabs,grid,...extras)
}
$('#library').onclick=library;
$('#emoji').onclick=()=>{
 const grid=el('div','','emojiGrid');
 for(const face of '😀 😄 😂 🥲 🥰 😎 🫡 🤔 🤝 👍 👏 🙌 🙏 💪 👀 🫶 ❤️ 💙 🔥 ⚡ 💡 💯 ✅ 🎉 🌍 🪐 🛰️ 🚀 🌙 ✨ 📷 🎬'.split(' ')){
  grid.append(button(face,()=>{
   dlg.close();draft.focus();draft.setRangeText(face,draft.selectionStart,draft.selectionEnd,'end');
   draft.dispatchEvent(new Event('input'))
  },'',''))
 }
 modal('表情',grid)
};
const isMac=/mac/i.test(navigator.platform);
$('kbd').textContent=isMac?'⌘ K':'Ctrl K';
document.addEventListener('keydown',e=>{
 if(!me||dlg.open)return;
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
  e.preventDefault();setFocusView(false);
  if(matchMedia('(max-width:680px)').matches&&active)back();
  $('#filter').focus();$('#filter').select()
 }
});
function renderEmpty(){
 const block=el('div','','blank'),r=active;
 block.append(avatar(r),el('h3',r.name),el('p','还没有消息，打个招呼吧。'));
 if(me.id===r.owner)block.append(button('邀请成员',()=>$('#members').click(),'','inviteAction'));
 list.append(block)
}

function openRoom(r){
 active=r;epoch++;messages=[];more=false;opening=epoch;
 try{localStorage.setItem(inboxKey('last'),String(r.id))}catch{}
 $('#room').hidden=false;$('#welcome').hidden=true;$('#lookup').hidden=true;search.value='';
 $('#latest').hidden=true;$('#older').hidden=true;list.replaceChildren(el('p','加载中…'));
 roomLock(r);meta();nav();editor();motion($('#roomName'),'arrive');
 const revision=epoch;
 historyPage().then(()=>{
  if(epoch!==revision)return;
  opening=0;
  if(!jumpTo(firstUnread()))bottom();
  LinkMotion.history(list);scheduleRead()
 }).catch(e=>{
  if(epoch!==revision)return;
  opening=0;toast(e);
  list.replaceChildren(button('重新加载消息',()=>openRoom(active),'','secondary'))
 })
}
let pinnedToEnd=true,readFrame;
function firstUnread(){return inbox.get(active?.id)?.pending.values().next().value}
function jumpTo(id){
 const target=id&&document.getElementById('msg-'+id);
 if(!target)return false;
 pinnedToEnd=false;
 timeline.scrollTop+=target.getBoundingClientRect().top-timeline.getBoundingClientRect().top-38;
 pinnedToEnd=near();motion(target,'flash');scheduleRead();return true
}
function scheduleRead(){
 if(readFrame)return;
 readFrame=requestAnimationFrame(()=>{
  readFrame=0;
  if(!active||opening===epoch||$('#room').hidden||document.hidden||dlg.open||!$('#lookup').hidden)return;
  const p=inbox.get(active.id),box=timeline.getBoundingClientRect();
  if(!p||!box.height||!box.width)return;
  const count=p.pending.size;
  if(count){
   // Only acknowledge a message once its actual, unlocked bubble enters the viewport.
   for(const m of messages){
    if(!p.pending.has(m.id)||m.locked)continue;
    const node=document.getElementById('msg-'+m.id);if(!node)continue;
    const rect=node.getBoundingClientRect();
    if(rect.top>=box.bottom)break;
    if(rect.height>0&&rect.bottom>box.top+5&&rect.top<box.bottom-5)p.pending.delete(m.id)
   }
   if(p.pending.size!==count){saveCursor(p);nav()}
  }
  const first=firstUnread(),latest=$('#latest');
  latest.lastElementChild.textContent=first?'首条未读':'回到最新';
  latest.title=first?'定位首条未读消息':'回到最新消息';
  latest.hidden=!first&&near()
 })
}
document.addEventListener('visibilitychange',scheduleRead);
dlg.addEventListener('close',scheduleRead);
function bottom(){pinnedToEnd=true;timeline.scrollTop=timeline.scrollHeight;$('#latest').hidden=true;scheduleRead()}
function near(){return timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight<85}
timeline.onscroll=()=>{pinnedToEnd=near();scheduleRead()};
new ResizeObserver(()=>{
 if(active&&pinnedToEnd&&$('#lookup').hidden)bottom();else scheduleRead()
}).observe(timeline);
function jumpUnread(){
 const first=firstUnread();
 if(first&&$('#lookup').hidden){
  if(!jumpTo(first))openRoom(active);
 }else timeline.scrollTo({top:timeline.scrollHeight,behavior:LinkMotion.reduced?'instant':'smooth'})
}
$('#latest').onclick=jumpUnread;
async function historyPage(dir=''){
 const key=epoch,r=active,room=r.id;
 const path='rooms/'+room+'/messages';
 let data=await api(path+(dir?'?before='+messages[0].id:''));
 if(key!==epoch)return;
 // Reopening after a long absence can put the first unread before the latest page.
 // Use the history cursor rather than assuming message IDs in a room are consecutive.
 if(!dir){
  await catchUp(room,Math.max(data.messages.at(-1)?.id||0,latest(r)?.id||0));
  if(key!==epoch)return;
  while(data.more&&firstUnread()<data.messages[0]?.id){
   const older=await api(path+'?before='+data.messages[0].id);
   if(key!==epoch)return;
   if(!older.messages.length||older.messages[0].id>=data.messages[0].id)break;
   data={messages:older.messages.concat(data.messages),more:older.more}
  }
 }
 if(r.keyId)data.messages=await Promise.all(data.messages.map(m=>Vault.open(me.id,r,m)));
 if(key!==epoch)return;
 const h=timeline.scrollHeight;
 more=data.more;
 const map=new Map(messages.map(m=>[m.id,m]));data.messages.forEach(m=>map.set(m.id,m));
 messages=Array.from(map.values()).sort((a,b)=>a.id-b.id);
 render();if(dir==='before')timeline.scrollTop+=timeline.scrollHeight-h;
 scheduleRead()
}
$('#older').onclick=guarded($('#older'),()=>historyPage('before'));
const summary=m=>m.user.username+' · '+(m.text||m.file?.name||'').slice(0,80);
async function receive(m,delta=false){
 const r=rooms.find(x=>x.id===m.roomId),id=me?.id;
 if(r?.keyId){m=await Vault.open(id,r,m);if(me?.id!==id)return}
 if(!me||!rooms.some(r=>r.id===m.roomId))return;
 if(active?.id===m.roomId&&m.user.id===me.id&&states.get(m.roomId)?.nonce===m.nonce)pending.remove();
 if((previews.get(m.roomId)?.id||0)<m.id)previews.set(m.roomId,m);
 if(active?.id!==m.roomId){if(!delta)nav();return}
 if(!delta)nav();if(messages.some(x=>x.id===m.id))return;
 const scroll=(near()&&!document.hidden&&!dlg.open&&$('#lookup').hidden)||m.user.id===me.id,prev=messages.at(-1);
 const oldTop=scroll&&LinkMotion.enabled()?list.lastElementChild?.getBoundingClientRect().top:null;
 messages.push(m);
 if(!prev||prev.id>m.id||search.value){messages.sort((a,b)=>a.id-b.id);render()}else appendMessage(m,prev);
 if(scroll)bottom();else $('#latest').hidden=false;
 if(!search.value&&scroll&&messages.at(-1)===m)LinkMotion.arrived(list.lastElementChild,timeline,oldTop)
}
function render(){
 $('#older').hidden=!more;list.replaceChildren();
 const term=search.value.toLowerCase();
 const shown=messages.filter(m=>!term||[m.text,m.user.username,m.file?.name].join(' ').toLowerCase().includes(term));
 $('#hits').textContent=term?shown.length+' 条':'';
 if(!shown.length){if(term)list.append(el('p','没有匹配的消息'));else renderEmpty()}
 shown.forEach((m,i)=>appendMessage(m,shown[i-1]))
}
$('#find').onclick=()=>{$('#lookup').hidden=!$('#lookup').hidden;if($('#lookup').hidden){search.value='';render();bottom()}else search.focus()};
$('#lookup button').onclick=()=>$('#find').click();search.oninput=render;
function size(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'}
function appendMessage(m,prev){
 const date=new Date(m.time),day=date.toLocaleDateString();
 if(!prev||new Date(prev.time).toLocaleDateString()!==day)list.append(el('div',day===new Date().toLocaleDateString()?'今天':day,'date'));
 const mine=m.user.id===me.id,item=el('article','','item'+(mine?' mine':'')+(m.ai?' ai':'')),body=el('div'),bubble=el('div','','bubble');
 const time=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false}),info=el('small');
 item.id='msg-'+m.id;
 if(prev&&prev.user.id===m.user.id&&prev.ai===m.ai&&m.time-prev.time<120000&&new Date(prev.time).toLocaleDateString()===day){
  item.classList.add('continued');bubble.title=time;
 }
 if(!mine&&!m.ai)info.append(el('b',m.user.username));if(m.ai)info.append(el('em','AI · '+(mine?'我':m.user.username)));info.append(el('time',time));body.append(info,bubble);
 if(m.replyId){
  const ref=messages.find(x=>x.id===m.replyId);
  const quote=button(ref?summary(ref):'回复早前消息',()=>{
   const source=document.getElementById('msg-'+m.replyId);
   if(!source)return toast('请先加载或显示原消息');
   source.scrollIntoView({block:'center',behavior:LinkMotion.reduced?'instant':'smooth'});motion(source,'flash')
  },'','quote');bubble.append(quote)
 }
 if(m.locked)bubble.classList.add('sealed');
 if(m.file){
  const f=m.file;bubble.classList.add('withFile');
  if(f.mime.startsWith('image/')){
   const img=el('img');img.alt=f.name;img.onload=()=>{if(!document.hidden&&pinnedToEnd&&timeline.scrollHeight-timeline.scrollTop-timeline.clientHeight-img.offsetHeight<75)bottom()};mediaSource(img,f);img.loading='lazy';
   img.tabIndex=0;img.setAttribute('role','button');img.onclick=()=>viewAsset(f,item);img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();img.click()}};bubble.append(img)
  }else if(f.mime.startsWith('video/')){
   const v=el('video');v.controls=true;v.preload='metadata';v.playsInline=true;mediaSource(v,f);bubble.append(v)
  }
  bubble.append(fileLink(f))
 }
 bubble.append(el('span',m.text));const reply=button('',()=>{revealTools(null);state().reply=m;state().nonce=null;editor();draft.focus()},'','reply');
 reply.title='回复';icon(reply,'reply');
 const clip=button('',()=>copy(m.text),'','copyText');clip.title='复制文字';icon(clip,'copy');clip.hidden=!m.text;
 const tools=row(reply,clip);tools.classList.add('tools');
 const face=avatar(person(m.user));if(m.ai){face.className='avatar bot';face.title='AI · '+m.user.username;face.removeAttribute('data-person');face.replaceChildren($('#logo').content.cloneNode(true));face.setAttribute('aria-label',face.title)}
 item.append(face,body,tools);list.append(item)
}
// Touch keeps actions nearby without a permanent column of reply buttons.
let gesture=null,ignoreTap=null;
function revealTools(item,clientY){
 const old=list.querySelector('.selected');
 if(old!==item)old?.classList.remove('selected');
 if(item&&Number.isFinite(clientY)){
  const rect=item.getBoundingClientRect(),h=item.querySelector('.tools').offsetHeight;
  const offset=Math.max(0,Math.min(rect.height-h,clientY-rect.top-h/2));
  item.style.setProperty('--tools-y',Math.round(offset)+'px')
 }
 item?.classList.add('selected')
}
document.addEventListener('pointerdown',e=>{
 const item=e.target.closest('#list .item');
 if(!item||e.pointerType==='mouse')revealTools(null);
 ignoreTap=null;
 if(gesture)finishSwipe(false);
 if(!item||e.pointerType!=='touch'||!e.isPrimary||e.target.closest('button,video,a:not(.fileLink)'))return;
 gesture={item,x:e.clientX,y:e.clientY,id:e.pointerId,dx:0}
});
list.addEventListener('pointermove',e=>{
 if(!gesture||gesture.id!==e.pointerId)return;
 const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
 if(!gesture.dx){
  if(Math.abs(dy)>8&&Math.abs(dy)>Math.abs(dx))return finishSwipe(false);
  if(Math.abs(dx)<12)return
 }
 const {item}=gesture;gesture.dx=dx;
 if(!item.classList.contains('selected'))revealTools(item,gesture.y);
 if(Math.abs(dx)>=54&&!item.classList.contains('ready')){
  LinkMotion.animate(item.querySelector('.reply svg'),[{transform:'scale(.8)'},{transform:'scale(1.24)',offset:.52},{transform:'none'}],215)
 }
 item.classList.toggle('ready',Math.abs(dx)>=54);
 const outward=item.classList.contains('mine')?dx>0:dx<0;
 item.style.setProperty('--slide',Math.sign(dx)*Math.min(outward?10:24,Math.abs(dx)*.4)+'px')
});
function finishSwipe(commit){
 if(!gesture)return;
 const {item,dx}=gesture;gesture=null;
 item.classList.remove('ready');item.style.removeProperty('--slide');
 if(!dx)return;
 ignoreTap=item;revealTools(null);
 if(commit&&Math.abs(dx)>=54&&item.isConnected)item.querySelector('.reply').click()
}
document.addEventListener('pointercancel',()=>finishSwipe(false));
document.addEventListener('pointerup',e=>{if(e.pointerId===gesture?.id)finishSwipe(true)});
list.addEventListener('click',e=>{
 const item=e.target.closest('.item');
 if(item&&ignoreTap===item&&e.detail){e.preventDefault();e.stopPropagation();ignoreTap=null;return}
 const link=e.target.closest('button,a,video,img');
 if(e.pointerType==='touch'||e.pointerType==='pen'||e.sourceCapabilities?.firesTouchEvents){
  revealTools(!link&&item&&!item.classList.contains('selected')?item:null,e.clientY)
 }
},true);
const replyBar=row();replyBar.id='replying';$('#composer').prepend(replyBar);
const pending=el('article','','item mine');
function editor(){
 const s=state();$('#composer').setAttribute('aria-busy',String(!!s.busy));draft.value=s.text;draft.disabled=!!s.busy;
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
 $('#attribution').hidden=!s.ai;$('#emoji').disabled=$('#ai').disabled=$('#attach').disabled=!!s.busy;
 $('#composer').querySelectorAll('button:not(#send)').forEach(b=>b.disabled=!!s.busy);
 resize()
}
function resize(){
 if(!active)return;draft.style.height='0';draft.style.height=draft.scrollHeight+'px';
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
function upload(path,data,s,file){
 return new Promise((resolve,reject)=>{
  const fd=new FormData();for(const [k,v] of Object.entries(data))fd.append(k,v);fd.append('file',file);
  const x=new XMLHttpRequest();x.open('POST','/api/'+path);x.setRequestHeader('X-MRL-User',String(me.id));x.responseType='json';x.timeout=300000;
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
 s.busy=true;LinkMotion.press($('#send'));editor();
 try{
  const r=active,uid=me.id;
  if(s.file)await checkUpload(s.file);
  let payload={...data},file=s.file;
  if(r.keyId){
   if(!s.packet||s.packet.nonce!==data.nonce)s.packet={nonce:data.nonce,...await Vault.seal(uid,r,data.text,s.file)};
   payload.text=s.packet.text;file=s.packet.file
  }
  if(me?.id!==uid||states.get(room)!==s)return;
  const m=await(file?upload(path,payload,s,file):api(path,payload));
  if(states.get(room)!==s)return;
  await receive(m);states.delete(room);
  if(active?.id===room&&search.value){search.value='';render();bottom()}
 }catch(err){toast(err)}finally{
  s.busy=false;if(active?.id===room){editor();draft.focus()}
 }
};
$('#ai').onclick=()=>{
 const key=epoch,desktopAI=desktop()?.ask;
 const prompt=el('textarea');prompt.id='prompt';prompt.maxLength=8000;prompt.placeholder=desktopAI?'输入给 Codex 的问题…':'粘贴你的 AI 助理提供的回复…';
 const controls=[...(active.keyId?[el('p','加密群内容经你确认提交给 Codex 后，将离开本群的加密范围。')]:[]),el('p',desktopAI?'只把下方内容交给本机 Codex。生成后可编辑，仍需你点击发送。':'网页端可粘贴 AI 回复。桌面端还可调用本机 Codex 起草。'),prompt];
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
Identity.init();
api('me').then(start).catch(()=>reset()).then(Identity.returned).catch(e=>toast(e));

// Appearance is a device preference. Never send it to a room.
const scheme=matchMedia('(prefers-color-scheme: dark)'),minimal=matchMedia('(prefers-reduced-motion: reduce)');
let mode='auto';
try{mode=localStorage.getItem('mrl-appearance')||mode}catch{}
function motion(node,name){
 if(LinkMotion.reduced)return;
 node.classList.remove(name);void node.offsetWidth;node.classList.add(name)
}
function paintTheme(){
 const dark=mode==='dark'||mode==='auto'&&scheme.matches;
 document.documentElement.dataset.theme=dark?'dark':'light';
 document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
 icon($('#themeQuick'),dark?'sun':'moon')
}
function setTheme(value,origin){
 if(value===mode)return;
 mode=value;try{localStorage.setItem('mrl-appearance',value)}catch{}
 LinkMotion.theme(origin,paintTheme)
}
function themes(){
 const t=el('div','','themes');
 for(const [v,i,label] of [['light','sun','浅色'],['auto','auto','跟随系统'],['dark','moon','深色']]){
  const b=button('',()=>setTheme(v,b),'','');b.title=label;b.dataset.mode=v;b.setAttribute('aria-pressed',String(mode===v));icon(b,i);t.append(b)
 }
 return t
}
$('.mast .themes').append(...Array.from(themes().children));
scheme.addEventListener('change',paintTheme);paintTheme();
$('#themeQuick').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark',$('#themeQuick'));
function reveal(on){
 $('#pwd').type=on?'text':'password';const b=$('#togglePwd');
 b.title=on?'隐藏密码':'显示密码';b.setAttribute('aria-pressed',String(on));icon(b,on?'blind':'eye')
}
$('#togglePwd').onclick=()=>reveal($('#pwd').type==='password');
// Two rings drawn as a family of continuous contours. Keep them out of the conversation.
const engraving=$('#scenery svg');
for(const side of [-1,1]){
 const group=document.createElementNS(engraving.namespaceURI,'g');
 group.setAttribute('transform','translate(320 275) rotate(-31) translate('+side*118+' 0)');
 for(let i=0;i<46;i++){
  const t=i/45,a=(t-.5)*side,curve=document.createElementNS(engraving.namespaceURI,'ellipse');
  curve.setAttribute('rx',String(145+29*Math.cos(t*Math.PI)));
  curve.setAttribute('ry',String(145-38*Math.cos(t*Math.PI)));
  curve.setAttribute('transform','translate('+a*48+' '+a*76+') rotate('+(a*96+24)+')');
  group.append(curve)
 }
 engraving.append(group)
}
LinkMotion.rings(engraving);
document.addEventListener('keydown',e=>{
 if(dlg.open||!me||!active)return;
 if((e.metaKey||e.ctrlKey)&&e.key==='f'){e.preventDefault();if($('#lookup').hidden)$('#find').click();else search.select()}
 if(e.key==='Escape'&&!$('#lookup').hidden)$('#find').click()
});
