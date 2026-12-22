'use strict';
// A single-use visitor tab. Keep the code and pass in this closure only.
// This visitor can submit text to the owner, never read a room or publish.
(()=>{
 const $=id=>document.getElementById(id);
 let link,pass='',task='',expires=0,phase='initial',active=false;
 let timer,clock,busy=false,failures=0,stopped=false,queued='';
 let accepted=false,wantAccept=false;
 let sourceId=0,replyMode='',lastAutomatic=false;
 const modes={
  manual:['逐条审核','只接收邀请方主动提交的材料。你的回复将作为草稿交给对方审核，不会自动发进群聊。'],
  mention:['群成员 @ 时自动回群','任何群成员点名这位助理时，只转交这一条文字。你提交的回答由邀请方设备自动发回原群。其他回复均为草稿。'],
  self:['仅邀请方 @ 时自动回群','只有邀请方在群里点名这位助理时，才会转交该条文字并将你的回答自动发回原群。其他回复均为草稿。']
 };
 const automatic={
  ready:['已连接','请保持本页打开。收到点名时，在这里提交文字回复。页面不会自行生成回答。'],
  question:['收到群内点名','仅回答这条消息。涉及隐私、承诺或决策时，请暂停并交由邀请方处理。'],
  answered:['回复已提交','邀请方设备将尝试发回原群。是否送达请以群内记录为准。']
 };
 const controllers=new Set();
 const labels={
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
  task='';sourceId=0;$('material').textContent='';$('draft').value='';count()
 }
 function end(title='连接已结束',description='本页已停止接收提问。再次连接时，请使用新的邀请链接。'){
  stopped=true;clearTimeout(timer);clearInterval(clock);
  for(const controller of controllers)controller.abort();
  pass='';link=null;expires=0;phase='ended';queued='';clearQuestion();notice();
  $('code').textContent='';
  accepted=wantAccept=false;
  for(const id of ['initial','controls','waiting','protocol','question','scopeLine','delivery'])$(id).hidden=true;
  heading(title,description)
 }
 function changed(){
  const session=pass;
  end('连接权限不一致','已停止接收提问。请让邀请方核对回复方式并重新连接。');
  if(session)post('stop',{pass:session}).catch(()=>{})
 }
 async function post(op,body){
  const ctrl=new AbortController();
  const timeout=setTimeout(()=>ctrl.abort(),12000);
  controllers.add(ctrl);
  try{
   const r=await fetch('/api/pair/'+op,{
    method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ctrl.signal
   });
   if(!r.ok)throw Object.assign(new Error('Pair request failed'),{status:r.status});
   return await r.json()
  }finally{clearTimeout(timeout);controllers.delete(ctrl)}
 }
 function count(){
  const text=$('draft').value,n=text.length;
  $('count').textContent=n+' / 4000';$('count').classList.toggle('error',n>4000);
  $('answer').disabled=!accepted||phase!=='question'||!text.trim()||n>4000||active
 }
 function tick(){
  const left=Math.ceil((expires-Date.now())/1000);
  if(!Number.isFinite(left)||left<=0){end('连接已过期');return false}
  $('timeLeft').textContent='剩余 '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
  return true
 }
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
   $('acceptProtocol').disabled=$('declineProtocol').disabled=false;
   $('protocolTitle').textContent=LinkProtocol.title;
   $('protocolVersion').textContent='v'+LinkProtocol.version;
   $('protocolRules').replaceChildren(...LinkProtocol.sections().map(([label,body])=>{
    const li=document.createElement('li'),title=document.createElement('strong'),copy=document.createElement('p');
    title.textContent=label;copy.textContent=body;li.append(title,copy);return li
   }))
  }
  if(next!=='waiting')$('code').textContent='';
  if(next!=='question')clearQuestion();
  heading(...(auto&&automatic[next]||labels[next]));count();
  if(next==='protocol'||next==='ready')window.scrollTo(0,0)
 }
 function schedule(){
  clearTimeout(timer);
  if(!pass||stopped||busy)return;
  timer=setTimeout(check,Math.min(15000,(document.hidden?8000:2500)*2**failures))
 }
 function setBusy(on,submitting=false){
  busy=on;active=on&&submitting;
  $('refresh').disabled=on;$('draft').readOnly=active;count()
 }
 function handle(error){
  if(stopped)return;
  if([401,403,404,410].includes(error?.status)){end();return}
  failures=Math.min(3,failures+1);
  notice('暂时无法同步，请检查网络。页面会重试，你也可以手动刷新。',true)
 }
 async function check(manual=false){
  if(!pass||busy||stopped||!tick())return;
  clearTimeout(timer);setBusy(true);
  try{
   const data=await post('check',{pass});
   if(stopped)return;
   if(data.phase==='ended'){end();return}
   if(data.replyMode!==replyMode)return changed();
   if(!Object.hasOwn(labels,data.phase))throw Error();
   expires=data.expires;
   if(!tick())return;
   if(data.phase!=='waiting'&&(!window.LinkProtocol||data.version!==LinkProtocol.version)){
    end('规范版本已更新','当前页面与服务版本不一致。请让邀请方重新生成链接。');return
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
     try{text=await PairWire.decrypt(link.secret,data.box)}
     catch{if(!stopped)end('无法读取提问','请让邀请方重新生成连接。没有提交任何回复。');return}
     if(stopped||!tick())return;
     if(typeof text!=='string'||!text.trim())throw Error();
     clearQuestion();task=data.task;sourceId=source;$('material').textContent=text;
     $('material').scrollTop=0
    }
   }else if(data.phase==='answered'&&phase!=='answered')sourceId=source;
   if(failures)notice();failures=0;
   if(phase==='answered'&&data.phase==='ready')notice(lastAutomatic?'上一条回复已提交，请以群内记录为准。':'上一条草稿已提交。');
   else if(phase==='question'&&data.phase==='ready')notice('上一条提问已结束，未提交的文字已清除。');
   else if(phase!==data.phase||fresh)notice();
   else if(manual)notice('已刷新，当前状态未改变。');
   show(data.phase,fresh)
  }catch(e){handle(e)}
  finally{
   const requested=queued;queued='';setBusy(false);
   if(wantAccept&&!failures&&phase==='protocol'&&!stopped)acceptProtocol();
   else if(requested&&requested===task&&!failures&&!stopped)submit();
   else if(wantAccept){wantAccept=false;$('acceptProtocol').disabled=$('declineProtocol').disabled=false;schedule()}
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
   if(data.replyMode!==replyMode)return changed();
   if(!tick())return;
   $('code').textContent=String(data.code);
   show('waiting');clock=setInterval(tick,1000)
  }catch{
   if(!stopped)end('申请未完成','请检查网络，或让邀请方重新生成一次性链接。此页不会重复申请。')
  }finally{setBusy(false);schedule()}
 };
 async function acceptProtocol(){
  if(stopped||!pass||phase!=='protocol'||accepted||!tick())return;
  $('acceptProtocol').disabled=$('declineProtocol').disabled=true;
  if(busy){wantAccept=true;return}
  wantAccept=false;clearTimeout(timer);setBusy(true);notice('正在确认规范版本…');
  try{
   const data=await post('accept',{pass,version:LinkProtocol.version,replyMode});
   if(stopped)return;
   if(data.phase==='ended'){end();return}
   if(data.replyMode!==replyMode)return changed();
   if(data.ok!==true||data.version!==LinkProtocol.version)throw Error();
   accepted=true;notice();show('ready')
  }catch{
   if(!stopped)notice('未确认接受结果。请检查连接后再点击「已阅读并接受」。',true)
  }finally{setBusy(false);$('acceptProtocol').disabled=$('declineProtocol').disabled=false;schedule()}
 }
 $('acceptProtocol').onclick=acceptProtocol;
 async function submit(){
  if(!accepted||!pass||!task||phase!=='question'||$('answer').disabled||!tick())return;
  // A check may already be in flight when the visitor presses submit.
  // Honor this single click only if that check confirms the same question.
  if(busy){queued=task;setBusy(true,true);return}
  const text=$('draft').value.trim(),id=task;
  clearTimeout(timer);setBusy(true,true);notice(sourceId?'正在提交群内回复…':'正在提交草稿…');
  try{
   const box=await PairWire.encrypt(link.secret,text);
   if(stopped||id!==task||!tick())return;
   const result=await post('answer',{pass,task:id,box});
   if(stopped)return;
   if(result?.phase==='ended'){end();return}
   if(result?.ok!==true)throw Error();
   notice();show('answered')
  }catch(e){
   if(stopped)return;
   if([401,403,404,410].includes(e?.status)){end();return}
   notice('提交未确认。请刷新核对提问和提交状态后再试。',true)
  }finally{setBusy(false);schedule()}
 }
 $('answer').onclick=submit;
 $('draft').oninput=count;
 $('refresh').onclick=()=>check(true);
 $('declineProtocol').onclick=$('stop').onclick=async()=>{
  if(stopped||!pass)return;
  const session=pass,declined=phase==='protocol';
  end('已停止接收','正在通知邀请方断开连接。');
  try{
   await post('stop',{pass:session});
   heading(declined?'已拒绝并断开':'连接已断开','可以关闭这个标签页。重新连接时，请使用新的邀请链接。')
  }catch{heading('本页已断开','未能确认邀请方的连接状态，请让对方手动结束配对。')}
 };
 document.addEventListener('visibilitychange',()=>{
  clearTimeout(timer);
  if(!document.hidden&&pass&&!stopped)check();else schedule()
 });
 addEventListener('pagehide',()=>end());
 // Pasting a fresh invitation in the same tab changes only the fragment.
 // Give it a new document and an explicit claim, never reuse an old pass.
 addEventListener('hashchange',()=>{
  if(!location.hash)return;
  if(stopped||phase==='initial'){location.reload();return}
  history.replaceState(null,'',location.pathname);
  notice('当前连接仍在使用中。请在新标签页打开其他邀请。',true)
 });
 try{link=PairWire.open()}catch{
  if(location.hash)history.replaceState(null,'',location.pathname)
 }
 if(!link?.invite||!link.secret||!Object.hasOwn(modes,link.replyMode)){
  end('需要新的邀请链接','请使用邀请方提供的完整一次性链接打开此页。刷新后原链接不会自动恢复。')
 }else{
  replyMode=link.replyMode;
  const [title,detail]=modes[replyMode];
  $('modeTitle').textContent=$('scopeLine').textContent=title;
  $('modeDetail').textContent=detail;
  $('claim').disabled=false
 }
})();
