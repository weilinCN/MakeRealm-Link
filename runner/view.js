'use strict';
(()=>{
 const $=name=>document.getElementById(name);
 const visible=(name,show)=>$(name).hidden=!show;
 const text=(name,value)=>$(name).textContent=value||'';
 const options=(name,rows)=>$(name).replaceChildren(...rows.map(([k,v])=>new Option(v,k)));
 const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
 let api,base,claim='',info=null,token=0,loading=false,timer,previous,serial=0,version=0,failures=0;
 const provider=()=>base.saved?.provider||$('provider').value;
 const local=()=>base.local.includes(provider());
 const selected=()=>base.saved?.model||(local()?$('model').value:$('modelID').value.trim());
 function warn(value=''){
  visible('warning',Boolean(value));text('warning',value);
  if(value)$('warning').scrollIntoView({block:'nearest'})
 }
 function appear(panel){
  if(!reduced())$(panel).animate([{opacity:.15,transform:'translateY(7px)'},{opacity:1,transform:'none'}],{duration:300,easing:'cubic-bezier(.22,.82,.22,1)'})
 }
 function switchView(active){
  visible('config',!active);visible('live',active);
  document.body.toggleAttribute('data-live',active);
  appear(active?'live':'config');window.scrollTo(0,0)
 }
 let resolveDialog=null;
 function decide(accepted){
  const finish=resolveDialog;
  if(!finish)return;
  resolveDialog=null;
  // WebView2 can defer the HTML close event until the next paint after restore.
  // Resolve the explicit click now. An Escape or external close never approves.
  if($('sheet').open)$('sheet').close();
  finish(accepted)
 }
 function modal(title,detail,accept){
  if($('sheet').open)return Promise.resolve(false);
  text('sheetTitle',title);text('rules',detail);visible('cancel',!!accept);
  text('ok',accept||'知道了');$('sheet').returnValue='';
  return new Promise(resolve=>{
   resolveDialog=resolve;
   $('sheet').showModal();$('rules').scrollTop=0
  })
 }
 function resetTrial(){
  $('tryModel').removeAttribute('data-ok');text('testInfo','先测试模型，不发到群里。');text('trial','试答')
 }
 function changed(){
  resetTrial();requireConsent()
 }
 async function trial(){
  if(loading)return;
  const cost=local()?'将向本机模型发送固定样例。':'将向 '+base.providers[provider()].split(' · ')[0]+' 发送固定样例，可能产生费用。';
  if(!await modal('测试模型',cost+'\n\n“请用一句简短的中文向新来的群成员问好。”\n\n只检查能否返回文字，不发送邀请、群消息或聊天历史。','开始试答'))return;
  loading=true;warn();$('config').inert=true;
  text('testInfo','等待模型回答，最长约 64 秒…');text('trial','试答中');
  $('tryModel').removeAttribute('data-ok');
  try{
   const result=await api.trial({provider:provider(),model:selected(),key:$('key').value.trim(),consent:true});
   if(result.ok){$('tryModel').setAttribute('data-ok','');text('testInfo','收到文字答复 · '+result.seconds+' 秒')}
   else text('testInfo',result.error)
  }catch{text('testInfo','未能确认结果，请稍后重试。')}
  finally{loading=false;$('config').inert=false;text('trial','重试');refresh()}
 }
 function requireConsent(){
  $('consent').checked=false;
  $('consent').disabled=!info||!!base.saved?.revoking;
  refresh()
 }
 function refresh(){
  visible('resumeRow',!!info?.persistent&&local()&&!info.revoking);
  const hasModel=!!selected()&&(local()||!!$('key').value.trim())&&!base.saved?.revoking;
  const valid=info&&hasModel&&$('consent').checked;
  visible('tryModel',hasModel);
  $('start').disabled=!valid||loading;
  text('terms','我已阅读并同意协作规范 v'+base.version+'，允许按上述范围自动回群。');
  const destination=local()?'本机模型':base.providers[provider()]?.split(' · ')[0]||'所选服务';
  const privacy=local()?'在本机处理提问及获准的群聊上下文。':'提问及获准的群聊上下文将发送给 '+destination+'，调用可能产生费用。';
  text('delivery',(info?.length||'按需展开')+' · '+privacy);
  if(!local())text('providerNote',privacy+' 密钥只在应答器内输入。')
 }
 function resetModel(){
  token++;warn();resetTrial();
  $('key').value=$('modelID').value='';
  options('model',[['','点击刷新，查找已安装模型']]);$('model').disabled=true;
  visible('model',local());visible('syncList',local());visible('modelID',!local());
  visible('cloudKey',!local()&&!base.saved?.revoking);$('syncList').disabled=false;
  $('modelLabel').htmlFor=local()?'model':'modelID';
  text('modelLabel',local()?'本机模型':'模型 ID');
  if(local())text('providerNote','启动 '+base.providers[provider()].split(' · ')[0]+' 后刷新。只查看已安装的模型。');
  requireConsent()
 }
 async function scan(){
  const id=++token;resetTrial();
  $('syncList').disabled=$('model').disabled=true;
  options('model',[['','正在查找本机模型…']]);requireConsent();warn();
  try{
   const d=await api.models(provider());
   if(id!==token)return;
   if(!d.ok||!d.models.length){
    options('model',[['','未发现可用模型']]);
    text('providerNote',d.error||'请先在所选服务中安装并加载聊天模型。');return
   }
   options('model',[['','请选择一个模型'],...d.models.map(m=>[m,m])]);
   if(d.models.length===1)$('model').selectedIndex=1;
   $('model').disabled=false;
   text('providerNote','已找到 '+d.models.length+' 个本机模型。只使用所选服务。')
  }catch{if(id===token)text('providerNote','未能读取模型列表，请重试。')}
  finally{if(id===token){$('syncList').disabled=false;refresh()}}
 }
 function resetInvite(){
  claim='';info=null;serial++;warn();visible('invitation',true);visible('access',false);
  $('invite').value='';requireConsent();$('invite').focus()
 }
 async function parse(raw){
  const id=++serial;warn();$('invite').value='';info=null;claim='';requireConsent();
  try{
   const d=await api.inspect_invite(raw);
   if(id!==serial)return;
   if(!d.ok){text('inviteNote',d.error);return}
   info=d;claim=raw;
   visible('invitation',false);visible('access',true);
   text('scope',d.scope.replace(' · ','\n'));requireConsent();appear('access');$('consent').focus()
  }catch{text('inviteNote','请重试或重新打开应答器。')}
 }
 const phases={connecting:'正在核对授权',code:'确认这次连接',ready:'等待群内点名',working:'正在回答',answered:'回复已提交',paused:'自动回复已暂停',waiting_owner:'等待邀请方上线',retry:'正在重连',revoking:'正在断开',ended:'连接已结束',closed:'运行已停止',error:'请检查连接'};
 function render(s){
  const phase=s.phase,ended=!s.active,proof=s.active&&!!s.code;
  previous=s;
  document.body.toggleAttribute('data-on',s.active&&!s.revoking&&!s.paused&&['ready','working','answered'].includes(phase));
  document.body.toggleAttribute('data-busy',s.active&&['working','connecting'].includes(phase));
  const pausing=s.paused&&phase!=='paused'&&s.active;
  text('phase',s.revoking&&s.active?'正在撤销授权':pausing?'正在确认暂停':phases[phase]||'正在同步');
  text('message',pausing||s.revoking&&s.active?'正在向服务端确认，未提交的答复已在本机停止。':s.message);text('code',proof?s.code:'');
  visible('proof',proof);visible('details',!proof);
  text('engine',(base.providers[s.provider]||'')+' / '+(s.model||''));
  text('permission',s.scope?.replace(' · ','\n'));
  text('counter',String(s.count||0)+' 条'+(s.submitted?' · 最近 '+new Date(s.submitted).toLocaleTimeString('zh-CN',{hour12:false}):''));
  visible('modelError',!!s.modelError);text('modelError',s.modelError);
  visible('pause',s.active&&s.paired&&!s.revoking);
  text('pause',s.paused?'继续自动回复':'暂停自动回复');
  visible('stop',s.active&&!s.revoking);
  text('stop',s.paired?'断开连接':'取消连接');visible('again',ended);
  text('onlineHelp',ended?'':s.revoking?'请等待服务端确认。若暂时断网，长期连接会保留待撤销状态。':
   s.autoRestore?'关闭窗口将停止应答。下次打开 Link 或应答器将自动恢复，手动暂停后除外。':
   s.persistent?'请保持本窗口和邀请方的 Link 运行。可最小化，关闭后暂停，重新打开可恢复。':'临时连接最长 30 分钟，请保持双方在线。关闭窗口即停止。')
 }
 function unsure(){
  clearTimeout(timer);document.body.removeAttribute('data-on');document.body.removeAttribute('data-busy');
  text('phase','状态待确认');text('message','暂时无法核对应答器状态，正在重试查询。');
  text('code','');visible('proof',false);visible('pause',false);visible('stop',false);
  timer=setTimeout(poll,Math.min(10000,800*2**Math.min(failures++,4)))
 }
 async function poll(){
  const id=version;
  try{
   const s=await Promise.race([api.status(),new Promise((_,reject)=>setTimeout(reject,3500))]);
   if(id===version)watch(s)
  }catch{if(id===version)unsure()}
 }
 function watch(s){
  if(!s?.ok||typeof s.active!=='boolean')return unsure();
  clearTimeout(timer);failures=0;render(s);
  if(s.active)timer=setTimeout(poll,800)
 }
 async function submit(action){
  if(loading)return;
  if(action!=='revoke'&&!$('consent').checked)return;
  if(action==='revoke'&&!await modal('撤销这份配对？','授权将从本机和 Link 断开。再次连接时需要新邀请。','确认撤销'))return;
  loading=true;warn();$('config').inert=true;
  const button=$('start').querySelector('span'),old=button.textContent;
  button.textContent='正在核对设置…';
  try{
   const d=await api.begin({action,consent:action==='revoke'||$('consent').checked,
    autoRestore:!!info?.persistent&&local()&&$('autoRestore').checked,
    provider:provider(),model:selected(),key:action==='revoke'?'':$('key').value.trim(),
    text:claim,replyMode:info?.replyMode,persistent:info?.persistent});
   if(!d.ok)return warn(d.error);
   $('key').value='';claim='';info=null;
   switchView(true);watch(d)
  }catch{warn('未能启动应答器，请检查本机设置。')}
  finally{loading=false;button.textContent=old;$('config').inert=false;refresh()}
 }
 async function control(which){
  if(loading)return;
  if(which==='stop'&&!await modal('断开连接？','将撤销本次授权。已交给模型处理的文字无法收回。','断开'))return;
  loading=true;warn();clearTimeout(timer);version++;
  document.body.removeAttribute('data-on');text('phase','正在确认操作…');
  try{
   const d=await api.control(which);
   if(!d.ok)warn(d.error);
   watch(d.ok?d:await api.status())
  }catch{unsure()}
  finally{loading=false}
 }
 async function init(){
  serial++;token++;version++;clearTimeout(timer);warn();
  base=await api.initial();claim='';info=base.saved||null;text('rules',base.rules);
  const saved=!!base.saved;
  $('autoRestore').checked=saved?info.autoRestore===true:true;
  $('provider').disabled=false;$('invite').value='';
  options('provider',Object.entries(base.providers));
  visible('saved',saved);visible('edit',!saved);visible('invitation',!saved);
  visible('replace',!saved);visible('access',saved);visible('revoke',saved);
  visible('start',!info?.revoking);
  text('title',info?.revoking?'继续撤销授权':saved?'继续上次连接':'让你的 AI 接话');
  text('desc',info?.revoking?'有一份待撤销的授权，请联网后继续。':info?.paused?'上次已暂停，恢复连接后仍保持暂停。':saved?'仅恢复原来的模型与授权范围。':'在群里被 @ 时，用你选的模型回答。');
  visible('agree',!info?.revoking);
  $('start').querySelector('span').textContent=info?.paused?'恢复连接（保持暂停）':saved?'恢复连接':'申请连接';
  text('revoke',info?.revoking?'继续撤销授权':'撤销这份配对');
  text('inviteNote','开启「自动通信」后生成。已用过的邀请需要重新生成。');
  text('savedModel',saved?base.providers[provider()]+' / '+selected():'');
  text('scope',info?.scope?.replace(' · ','\n')||'');resetModel();
  switchView(false);
  if(base.restored?.ok){switchView(true);watch(base.restored)}
  else if(base.restored)warn(base.restored.error);
  else if(base.existingPair)warn('已有配对，未提交新邀请。要更换助理，请先撤销原配对。');
  if(base.invitationText&&!saved){
   const pending=base.invitationText;delete base.invitationText;
   await parse(pending);
   if(local()&&!selected())await scan()
  }
  if(base.unreadable){
   $('config').inert=true;warn('无法读取本机授权。请回到 Link 断开旧配对，并检查当前 Windows 账号与档案。')
  }
  document.body.dataset.ready='yes'
 }
 $('provider').onchange=resetModel;
 $('syncList').onclick=scan;
 $('model').onchange=$('modelID').oninput=changed;
 $('trial').onclick=trial;
 $('key').oninput=changed;$('consent').onchange=refresh;
 $('autoRestore').onchange=requireConsent;
 $('invite').onpaste=e=>{e.preventDefault();parse(e.clipboardData.getData('text/plain'))};
 $('invite').oninput=e=>{if(e.target.value)parse(e.target.value)};
 $('replace').onclick=resetInvite;
 $('start').onclick=()=>submit(base.saved?'restore':'start');
 $('revoke').onclick=()=>submit('revoke');
 $('pause').onclick=()=>control(previous?.paused?'resume':'pause');
 $('stop').onclick=()=>control('stop');$('again').onclick=init;
 $('ok').onclick=()=>decide(true);$('cancel').onclick=()=>decide(false);
 $('sheet').oncancel=e=>{e.preventDefault();decide(false)};
 $('sheet').onclose=()=>{if(!$('sheet').open)decide(false)};
 $('showRules').onclick=()=>base&&modal('协作规范',base.rules);
 document.addEventListener('drop',e=>e.preventDefault());
 document.addEventListener('dragover',e=>e.preventDefault());
 window.addEventListener('pywebviewready',()=>{
  api=window.pywebview.api;init().catch(()=>warn('无法初始化，请重新打开应答器。'))
 },{once:true})
})();
