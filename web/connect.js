'use strict';
// Short visits live only in this tab. Durable visits use encrypted device storage
// after both sides agree. Never persist the code, task, material, or answer.
// This visitor can submit text to the owner, never read a room or publish.
(()=>{
 const $=id=>document.getElementById(id);
 let link,pass='',task='',expires=0,phase='initial',active=false;
 let timer,clock,busy=false,failures=0,stopped=false,queued='';
 let poll=null,lastCheck=0,recheck=false;
 let accepted=false,wantAccept=false;
 let sourceId=0,replyMode='',lastAutomatic=false,deadline=0;
 let persistent=false,localId='',revoking='',offline=false,channel;
 const resumeHash=/^#resume=([a-f0-9]{64})$/;
 const matches=data=>data.replyMode===replyMode&&(data.persistent===undefined?false:data.persistent)===persistent;
 const localKey=id=>/^[a-f0-9]{64}$/.test(id);
 const store=window.LinkStore;
 const stops=new Map();
 let retry,backoff=0;
 const modes={
  manual:['逐条审核','只接收邀请方主动提交的材料。你的回复将作为草稿交给对方审核，不会自动发进群聊。'],
  mention:['群成员 @ 时自动回群','任何群成员点名这位助理时，按授权转交问题及本群上下文。你提交的回答由邀请方设备自动发回原群。其他回复均为草稿。'],
  self:['仅邀请方 @ 时自动回群','只有邀请方在群里点名这位助理时，才会按授权转交问题及本群上下文并将你的回答自动发回原群。其他回复均为草稿。']
 };
 const automatic={
  ready:['已连接','请保持本页打开。收到点名时，在这里提交文字回复。页面不会自行生成回答。'],
  question:['收到群内点名','参考获准的对话背景，只回答当前点名。涉及隐私、承诺或决策时，请暂停并交由邀请方处理。'],
  answered:['回复已提交','邀请方设备将尝试发回原群。是否送达请以群内记录为准。']
 };
 // A callback belongs to this one visitor page. Neither message text nor a
 // remote command can register code, choose an endpoint or change permissions.
 let reader=null,job=null,handled='',receipt='',edited=false;
 function abortJob(){
  const old=job;job=null;old?.abort()
 }
 function attach(fn,drafts){
  if(typeof fn!=='function'||reader||stopped)throw Error('请使用一个有效的助理接收器');
  const identity={fn,drafts};reader=identity;
  describe();dispatch();
  return ()=>{if(reader===identity){
   reader=null;
   if(job){abortJob();receipt='manual'}
   describe()
  }}
 }
 Object.defineProperty(window,'MakeRealmLink',{value:Object.freeze({
  onMention:fn=>attach(fn,false),onRequest:fn=>attach(fn,true)
 })});
 // Optional in-page capability exposed by the original host. No scanning
 // ports, model substitutions or forwarding invitations to another origin.
 function bindHost(){
  if(reader||stopped||!accepted||replyMode==='manual')return;
  const host=window.MakeRealmAssistant;
  if(!host||typeof host.replyText!=='function')return;
  const reply=host.replyText.bind(host);
  attach(({text,deadline,signal,delivery})=>reply(text,Object.freeze({deadline,signal,delivery})),false)
 }
 window.addEventListener('makerealm-assistant-ready',bindHost);
 function dispatch(){
  if(!reader||!accepted||stopped||offline||phase!=='question'||!task||task===handled||
     edited||$('draft').value||deadline<=Date.now()||(!sourceId&&!reader.drafts))return;
  const id=task,adapter=reader,ctrl=new AbortController(),auto=!!sourceId;
  if(auto&&replyMode==='manual')return;
  handled=id;job=ctrl;receipt='working';
  const valid=()=>!ctrl.signal.aborted&&reader===adapter&&task===id&&job===ctrl&&!stopped&&
   !edited&&!$('draft').value&&!offline&&accepted&&phase==='question'&&Date.now()<deadline;
  const input=Object.freeze({text:$('material').textContent,delivery:auto?'reply':'draft',deadline:Math.min(deadline,Date.now()+90000),signal:ctrl.signal});
  notice('原助理已接题，正在处理。输入文字可切回手动。');
  Promise.resolve().then(()=>valid()?adapter.fn(input):null).then(async result=>{
   if(!valid())return;
   if(typeof result!=='string'||!result.trim()||result.trim().length>4000||
      LinkProtocol.hasInvitation(result))throw Error();
   if(!await current()||!valid())return;
   job=null;$('draft').value=result.trim();count();await submit()
  }).catch(()=>{
   if(!valid())return;
   job=null;receipt='failed';notice('原助理没有返回有效文字，请手动接手。',true)
  })
 }
 const controllers=new Set();
 const labels={
  verifying:['正在恢复连接','正在核对邀请方的授权和连接状态。'],
  paused:['等待邀请方登录','邀请方登录后会自动重试。你可保留本页，无需重新配对。'],
  away:['等待邀请方上线','邀请方设备目前不在线。上线后将自动恢复接收。'],
  waiting:['等待邀请方确认','请在原来的对话中核对以下六位数字。确认后将显示协作规范。'],
  protocol:['请确认协作规范','邀请方已核对身份。以下公开规范适用于本次连接，请阅读后决定是否接受。'],
  ready:['已连接','请保持本页打开。邀请方主动提问后，文字会出现在这里。'],
  question:['收到一条提问','你的回复仅作为草稿，由邀请方审核发送。'],
  answered:['草稿已提交','等待邀请方查看。你可以留在本页接收下一次提问。']
 };
 function heading(title,text){
  $('title').textContent=title;$('description').textContent=text
 }
 function notice(message='',bad=false){
  const output=$('notice');
  output.hidden=!message;output.classList.toggle('error',bad);
  if(output.textContent!==message)output.textContent=message
 }
 function clearQuestion(){
  abortJob();receipt='';edited=false;
  task='';sourceId=0;deadline=0;$('material').textContent='';$('draft').value='';count()
 }
 function end(title='连接已结束',description='本页已停止接收提问。再次连接时，请使用新的邀请链接。'){
  stopped=true;clearTimeout(timer);clearInterval(clock);poll?.abort();
  for(const controller of controllers)controller.abort();
  pass='';link=null;expires=0;phase='ended';queued='';clearQuestion();notice();
  $('code').textContent='';
  accepted=wantAccept=false;
  for(const id of ['initial','controls','waiting','protocol','question','scopeLine','delivery','syncState','recovery'])$(id).hidden=true;
  heading(title,description)
 }
 // One random local address per connection. A stop marker always takes
 // precedence over a saved connection, including after a tab crash.
 function forget(id){
  if(!id)return;
  if(location.hash==='#resume='+id)history.replaceState(null,'',location.pathname);
  try{channel?.postMessage(id)}catch{}
  return store.remove('peer',id)
 }
 function ended(title,description){
  const id=localId;
  end(title,description);
  if(id)forget(id).catch(()=>{})
 }
 function changed(){
  return disconnect('连接权限不一致','请让邀请方核对回复方式并重新连接。')
 }
 function retryStops(){
  if(retry)return;
  retry=setTimeout(()=>{retry=null;flushStops()},Math.min(60000,3000*2**backoff));
  backoff=Math.min(5,backoff+1)
 }
 async function sendStop(id,token){
  if(stops.has(id))return stops.get(id);
  const job=(async()=>{
   try{
    const result=await post('stop',{pass:token});
    if(result?.ok!==true&&result?.phase!=='ended')throw Error();
    if(id&&store){
     await store.remove('peer',id);
     await store.remove('peer-stop',id)
    }
    if(id&&revoking===id){
     revoking='';
     heading('连接已断开','本机凭据已清除。再次连接时，请使用新的邀请链接。')
    }
    backoff=0;return true
   }catch{if(id)retryStops();return false}
   finally{stops.delete(id)}
  })();
  stops.set(id,job);return job
 }
 async function flushStops(){
  if(!store)return;
  try{
   for(const id of await store.keys('peer-stop')){
    const record=await store.get('peer-stop',id);
    if(record?.pass)await sendStop(id,record.pass)
   }
  }catch{retryStops()}
 }
 async function disconnect(title,description){
  if(stopped||!pass)return;
  const token=pass,id=localId;
  end(title||'正在断开连接','正在通知邀请方断开连接。');
  let queuedStop=false;
  if(id){
   try{
    await store.put('peer-stop',id,{pass:token});queuedStop=true;
   }catch{}
   try{await forget(id)}catch{}
  }
  if(queuedStop&&navigator.onLine===false){
   revoking=id;retryStops();
   heading(title||'本机已断开','已保存撤销请求。联网后保留或重新打开本页，系统会继续通知邀请方。');return
  }
  if(await sendStop(id,token)){
   heading(title||'连接已断开',description||'可以关闭这个标签页。重新连接时，请使用新的邀请链接。')
  }else if(queuedStop){
   revoking=id;
   heading(title||'本机已断开','已保存撤销请求。联网后保留或重新打开本页，系统会继续通知邀请方。')
  }else heading(title||'本页已断开','未能确认撤销，请让邀请方手动结束连接。')
 }
 async function post(op,body,ctrl=new AbortController()){
  const timeout=setTimeout(()=>ctrl.abort(),12000);
  if(op!=='stop')controllers.add(ctrl);
  try{
   const r=await fetch('/api/pair/'+op,{
    method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',keepalive:op==='stop',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ctrl.signal
   });
   if(!r.ok)throw Object.assign(new Error('Pair request failed'),{status:r.status});
   return await r.json()
  }finally{clearTimeout(timeout);controllers.delete(ctrl)}
 }
 function count(){
  const text=$('draft').value,n=text.length;
  $('count').textContent=n+' / 4000';$('count').classList.toggle('error',n>4000);
  $('answer').disabled=!accepted||phase!=='question'||!text.trim()||n>4000||active||offline
 }
 function tick(){
  const left=Math.ceil((expires-Date.now())/1000);
  if(!Number.isFinite(left)||left<=0){ended('连接已过期');return false}
  if(deadline&&Date.now()>=deadline){
   queued='';clearQuestion();show('verifying');notice('上次提问已超时，未发送的文字已清除。')
  }
  $('timeLeft').textContent=persistent&&left>1800?'保持连接':
   '剩余 '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
  return true
 }
 function consent(){
  $('acceptProtocol').disabled=wantAccept||offline||persistent&&!$('keepPeer').checked;
  $('keepPeer').disabled=wantAccept
 }
 $('keepPeer').onchange=consent;
 function show(next,fresh=false){
  if(stopped||phase===next&&!fresh)return;
  phase=next;
  const auto=next==='ready'?replyMode!=='manual':!!sourceId;
  if(next==='answered')lastAutomatic=auto;
  $('initial').hidden=true;
  $('waiting').hidden=next!=='waiting';
  $('protocol').hidden=next!=='protocol';
  $('stop').hidden=next==='protocol';
  $('question').hidden=next!=='question';
  $('scopeLine').hidden=next==='question'||next==='answered';
  $('delivery').hidden=next!=='question'||!auto;
  if(next==='question'){
   $('replyLabel').textContent=auto?'群内回复':'回复草稿';
   $('draft').placeholder=auto?'写下回复全群的文字…':'写下供邀请方审阅的回复…';
   $('answer').textContent=auto?'提交并自动回群':'提交草稿'
  }
  $('controls').hidden=false;
  if(next==='protocol'){
   accepted=false;
   $('keepConsent').hidden=!persistent;$('keepPeer').checked=false;
   $('declineProtocol').disabled=false;consent();
   $('protocolTitle').textContent=LinkProtocol.title;
   $('protocolVersion').textContent='v'+LinkProtocol.version;
   $('protocolRules').replaceChildren(...LinkProtocol.sections().map(([label,body])=>{
    const li=document.createElement('li'),title=document.createElement('strong'),copy=document.createElement('p');
    title.textContent=label;copy.textContent=body;li.append(title,copy);return li
   }))
  }
  if(next!=='waiting')$('code').textContent='';
  if(next!=='question')clearQuestion();
  describe();count();
  if(next==='protocol'||next==='ready')window.scrollTo(0,0)
 }
 function describe(){
  if(!labels[phase])return;
  const auto=phase==='ready'?replyMode!=='manual':phase==='answered'?lastAutomatic:!!sourceId;
  const [name,description]=auto&&automatic[phase]||labels[phase];
  if(!offline&&phase==='ready'){
   heading(reader?'自动读取中 · 助理已接入':'已连接',reader?
    (auto?'收到授权点名后调用原助理并自动回群。':'只接收邀请方提交的草稿任务。'):
    '连接台在线，未检测到页内应答器。需原助理读取并回答，浏览器休眠时接收会暂停。');
   return
  }
  if(offline)heading(navigator.onLine?'正在重新连接':'等待网络恢复','暂时无法确认连接状态。请保留本页，恢复后会重新核对授权。');
  else heading(name,description)
 }
 function connection(lost){
  if(stopped)return;
  if(lost){queued='';wantAccept=false}
  offline=lost;
  $('syncState').hidden=!lost;
  $('syncState').textContent=lost?'暂时无法同步。页面会自动重试，恢复前不能提交。':'';
  if(!lost)failures=0;
  if(phase==='protocol'){
   consent();
   if(!wantAccept)$('declineProtocol').disabled=false
  }
  describe();count()
 }
 function schedule(){
  clearTimeout(timer);
  if(!pass||stopped||busy)return;
  const idle=persistent&&['ready','away','paused'].includes(phase);
  timer=setTimeout(check,failures?Math.min(15000,1800*2**failures):accepted&&phase==='ready'?(replyMode==='manual'?2200:1200):phase==='question'?1400:document.hidden?5000:idle?3200:1800)
 }
 function setBusy(on,submitting=false){
  busy=on;active=on&&submitting;
  $('refresh').disabled=on;$('draft').readOnly=active;count()
 }
 function handle(error){
  if(stopped)return;
  if(error?.status===410||!persistent&&[401,403,404].includes(error?.status)){ended();return}
  failures=Math.min(5,failures+1);connection(true)
 }
 async function current(signal){
  if(!localId)return !stopped;
  const [pending,saved]=await Promise.all([store.keys('peer-stop'),store.keys('peer')]);
  if(signal?.aborted)return false;
  if(pending.includes(localId)||!saved.includes(localId)){
   if(!stopped)ended('本机已断开','此连接已由其他页面移除。');
   return false
  }
  return !stopped
 }
 async function check(manual=false){
  if(!pass||busy||stopped||!tick())return;
  clearTimeout(timer);setBusy(true);
  // Fetch timeouts alone cannot recover a frozen storage transaction. Race
  // each read, never a write, and discard late results after suspension.
  if(lastCheck&&Date.now()-lastCheck>20000&&!offline)connection(true);
  const ctrl=poll=new AbortController();
  lastCheck=Date.now();
  const timeout=setTimeout(()=>ctrl.abort(),15000);
  const cancelled=new Promise((_,reject)=>ctrl.signal.addEventListener('abort',()=>reject(Error('check interrupted')),{once:true}));
  const read=operation=>Promise.race([operation,cancelled]);
  try{
   if(!await read(current(ctrl.signal))||ctrl.signal.aborted)return;
   const ack=sourceId&&task&&receipt?{received:task,receipt}:{};
   const data=await read(post('check',{pass,...ack,...(reader&&accepted?{reader:true}:{})},ctrl));
   if(stopped||ctrl.signal.aborted)return;
   if(data.phase==='ended'){ended();return}
   if(!matches(data))return changed();
   if(!['waiting','protocol','ready','question','answered','paused'].includes(data.phase))throw Error();
   expires=data.expires;
   if(!tick())return;
   if(data.phase!=='waiting'&&(!window.LinkProtocol||data.version!==LinkProtocol.version)){
    return disconnect('规范版本已更新','当前页面与服务版本不一致。请让邀请方重新生成链接。')
   }
   const reconnecting=offline;
   connection(false);
   if(data.phase==='paused'){show('paused');return}
   if(persistent&&accepted&&data.ownerOnline===false&&['ready','question','answered'].includes(data.phase)){
    show('away');return
   }
   if(!accepted&&['ready','question','answered'].includes(data.phase)){
    show('protocol');return
   }
   // An explicit draft request remains a draft, even on an automatic link.
   // Never silently change where a pending response will be delivered.
   const source=Object.hasOwn(data,'sourceId')?data.sourceId:0;
   if(Object.hasOwn(data,'sourceId')&&(replyMode==='manual'||!Number.isSafeInteger(source)||source<1))return changed();
   const fresh=data.phase==='question'&&task!==data.task;
   if(data.phase==='question'){
    if(!data.task||typeof data.task!=='string'||typeof data.box!=='string')throw Error();
    if(!fresh&&source!==sourceId)return changed();
    if(fresh){
     let text;
     try{text=await read(PairWire.decrypt(link.secret,data.box))}
     catch(e){if(ctrl.signal.aborted)throw e;return disconnect('无法读取提问','请让邀请方重新生成连接。没有提交任何回复。')}
     if(stopped||ctrl.signal.aborted||!tick())return;
     if(typeof text!=='string'||!text.trim())throw Error();
     clearQuestion();task=data.task;sourceId=source;
     deadline=Number.isSafeInteger(data.deadline)?data.deadline:Date.now()+90000;
     if(!tick()||task!==data.task)return;
     receipt='page';
     $('material').textContent=text;
     $('material').scrollTop=0
    }
   }else if(data.phase==='answered'&&phase!=='answered')sourceId=source;
   if(reconnecting)notice();
   if(phase==='answered'&&data.phase==='ready')notice(lastAutomatic?'上一条回复已提交，请以群内记录为准。':'上一条草稿已提交。');
   else if(phase==='question'&&data.phase==='ready')notice('上一条提问已结束，未提交的文字已清除。');
   else if(phase!==data.phase||fresh)notice();
   else if(manual)notice('已刷新，当前状态未改变。');
   show(data.phase,fresh);
   bindHost();
   if(data.phase==='question')dispatch()
  }catch(e){handle(e)}
  finally{
   clearTimeout(timeout);poll=null;
   const requested=queued;queued='';setBusy(false);
   if(recheck){recheck=false;check()}
   else if(wantAccept&&!failures&&phase==='protocol'&&!stopped)acceptProtocol();
   else if(requested&&requested===task&&!failures&&!stopped)submit();
   else if(wantAccept){wantAccept=false;consent();schedule()}
   else schedule()
  }
 }
 $('claim').onclick=async()=>{
  if(!link||busy||stopped||phase!=='initial')return;
  phase='claiming';setBusy(true);$('claim').disabled=true;$('claim').textContent='正在申请…';
  try{
   const data=await post('claim',{invite:link.invite});
   if(stopped)return;
   if(typeof data.pass!=='string'||!data.pass||!/^\d{6}$/.test(data.code))throw Error();
   pass=data.pass;link={secret:link.secret};expires=data.expires;
   if(!matches(data))return changed();
   if(!tick())return;
   $('code').textContent=String(data.code);
   show('waiting');clock=setInterval(watch,1000)
  }catch{
   if(!stopped)end('申请未完成','请检查网络，或让邀请方重新生成一次性链接。此页不会重复申请。')
  }finally{setBusy(false);schedule()}
 };
 async function acceptProtocol(){
  if(stopped||!pass||phase!=='protocol'||accepted||offline||persistent&&!$('keepPeer').checked||!tick())return;
  $('acceptProtocol').disabled=$('declineProtocol').disabled=$('keepPeer').disabled=true;
  if(busy){wantAccept=true;return}
  wantAccept=false;clearTimeout(timer);setBusy(true);notice('正在确认规范版本…');
  try{
   const data=await post('accept',{pass,version:LinkProtocol.version,replyMode,persistent});
   if(stopped)return;
   if(data.phase==='ended'){ended();return}
   if(!matches(data))return changed();
   if(data.ok!==true||data.version!==LinkProtocol.version)throw Error();
   if(persistent){
    if(!await current())return;
    const id=localId||PairWire.create();
    try{
     await store.put('peer',id,{pass,secret:link.secret,replyMode,persistent,version:LinkProtocol.version,savedAt:Date.now()});
     if(stopped){await store.remove('peer',id);return}
     localId=id;history.replaceState(null,'',location.pathname+'#resume='+id);
     $('scopeLine').textContent=modes[replyMode][0]+' · '+id.slice(-6)
    }catch{return disconnect('无法保存连接','请检查浏览器存储权限后重新配对。')}
   }
   expires=data.expires||expires;accepted=true;notice();show('ready');bindHost();tick()
  }catch{
   if(!stopped)notice('未确认接受结果。请检查连接后再点击「已阅读并接受」。',true)
  }finally{setBusy(false);$('declineProtocol').disabled=false;consent();schedule()}
 }
 $('acceptProtocol').onclick=acceptProtocol;
 async function submit(){
  if(!accepted||!pass||!tick()||!task||phase!=='question'||$('answer').disabled)return;
  // A check may already be in flight when the visitor presses submit.
  // Honor this single click only if that check confirms the same question.
  if(busy){queued=task;setBusy(true,true);return}
  const text=$('draft').value.trim(),id=task;
  clearTimeout(timer);setBusy(true,true);notice(sourceId?'正在提交群内回复…':'正在提交草稿…');
  try{
   const box=await PairWire.encrypt(link.secret,text);
   if(stopped||!await current()||!tick()||id!==task||offline)return;
   const result=await post('answer',{pass,task:id,box});
   if(stopped)return;
   if(result?.phase==='ended'){ended();return}
   if(result?.ok!==true)throw Error();
   notice();show('answered')
  }catch(e){
   if(stopped)return;
   if(e?.status!==409)handle(e);
   if(stopped)return;
   notice('提交未确认。请刷新核对提问和提交状态后再试。',true)
  }finally{setBusy(false);schedule()}
 }
 $('answer').onclick=submit;
 $('draft').oninput=()=>{edited=true;abortJob();receipt='manual';count()};
 $('refresh').onclick=()=>check(true);
 $('declineProtocol').onclick=()=>disconnect('已拒绝并断开');
 $('stop').onclick=()=>disconnect();
 function watch(){
  if(!stopped&&tick()&&Date.now()-lastCheck>20000&&navigator.onLine!==false)wake()
 }
 function wake(){
  if(!pass||stopped)return;
  const elapsed=Date.now()-lastCheck;
  if(elapsed>20000&&!offline&&!active)connection(true);
  if(poll&&(elapsed>15000||offline)){
   recheck=true;poll.abort()
  }else if(!busy)check()
 }
 document.addEventListener('resume',wake);
 addEventListener('focus',()=>{if(offline||Date.now()-lastCheck>5000)wake()});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)schedule();else wake()});
 addEventListener('online',()=>{
  clearTimeout(retry);retry=null;backoff=0;flushStops();wake()
 });
 addEventListener('offline',()=>{if(pass&&!stopped)connection(true)});
 addEventListener('pagehide',()=>{end();clearTimeout(retry);channel?.close()});
 addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 if(window.BroadcastChannel){
  try{
   channel=new BroadcastChannel('mrl-visitor-disconnect');
   channel.onmessage=e=>{
    if(localId&&e.data===localId&&!stopped){
     end('本机已断开','此连接已由其他页面移除。');history.replaceState(null,'',location.pathname)
    }
   }
  }catch{}
 }
 addEventListener('hashchange',()=>{
  if(!location.hash||stopped||phase==='initial'){location.reload();return}
  history.replaceState(null,'',location.pathname+(localId?'#resume='+localId:''));
  notice('当前连接仍在使用中。请在新标签页打开其他邀请。',true)
 });
 async function savedKeys(){
  const pending=new Set(await store.keys('peer-stop'));
  return (await store.keys('peer')).filter(k=>localKey(k)&&!pending.has(k))
 }
 async function recovery(){
  if(!store)return;
  try{
   if(!(await savedKeys()).length)return;
   heading('继续访客连接','可恢复此前在这个浏览器授权的连接。使用新邀请时，请打开完整链接。');
   $('recovery').hidden=false;
   $('recover').onclick=async()=>{
    const list=$('savedPeers');
    if(!list.hidden){
     list.hidden=true;list.replaceChildren();$('recover').setAttribute('aria-expanded','false');return
    }
    $('recover').disabled=true;
    try{
     for(const id of await savedKeys()){
      const record=await store.get('peer',id);
      if(!record?.persistent)continue;
      const b=document.createElement('button'),stamp=document.createElement('small');
      b.className='peerResume';b.type='button';b.textContent='访客连接 · '+id.slice(-6);
      stamp.textContent='保存于 '+new Date(record.savedAt).toLocaleString('zh-CN');
      b.append(stamp);b.onclick=()=>location.replace(location.pathname+'#resume='+id);
      list.append(b)
     }
     if(!list.childElementCount){$('recovery').hidden=true;return}
     list.hidden=false;$('recover').setAttribute('aria-expanded','true')
    }catch{notice('无法读取本机记录，请检查浏览器权限。',true)}
    finally{$('recover').disabled=false}
   }
  }catch{}
 }
 async function resume(id){
  $('initial').hidden=true;
  heading('正在恢复连接','正在检查本机授权。');
  try{
   const item=await store.get('peer',id);
   if(item?.persistent!==true||!Object.hasOwn(modes,item.replyMode)||!localKey(item.pass)||
      !localKey(item.secret)||await store.get('peer-stop',id))throw Error();
   if(stopped)return;
   persistent=true;localId=id;pass=item.pass;link={secret:item.secret};replyMode=item.replyMode;
   accepted=item.version===LinkProtocol.version;expires=Number.MAX_SAFE_INTEGER;
   $('scopeLine').textContent=modes[replyMode][0]+' · '+id.slice(-6);
   show('verifying');tick();clock=setInterval(watch,1000);check()
  }catch{
   end('无法恢复连接','仅限原来的浏览器。若已断开、清理过数据或更换了设备，请让邀请方重新发起连接。')
  }
 }
 async function start(){
  const resumeId=resumeHash.exec(location.hash)?.[1],blank=!location.hash;
  flushStops();
  if(resumeId)return resume(resumeId);
  try{link=PairWire.open()}catch{
   if(location.hash)history.replaceState(null,'',location.pathname)
  }
  if(!link?.invite||!link.secret||!Object.hasOwn(modes,link.replyMode)){
   end('需要新的邀请链接','请使用邀请方提供的完整一次性链接打开此页。');
   if(blank)recovery();
   return
  }
  replyMode=link.replyMode;persistent=link.persistent===true;
  const [title,detail]=modes[replyMode];
  $('modeTitle').textContent=$('scopeLine').textContent=title;
  $('modeDetail').textContent=detail;
  if(replyMode!=='manual')$('modeChange').textContent='网页需由 AI 持续查看。若 AI 只能按次对话，请先不要申请，将原提示词粘贴到通用应答器。';
  if(persistent){
   $('description').textContent='核对六位配对码并确认保持连接。';
   $('keepIntro').hidden=false;
   if(!await store?.available()){
    end('无法保持连接','请允许浏览器为本站保存数据，或请邀请方改用临时连接。');return
   }
  }
  $('claim').disabled=false
 }
 start()
})();
