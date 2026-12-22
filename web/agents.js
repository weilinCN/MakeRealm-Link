'use strict';
// A roster entry identifies an owner + device. It is not a model credential.
// Temporary grants are tab-scoped. Only the original device can restore durable ones. Only opted-in pairings can receive structured @ requests.
window.LinkAgents=(()=>{
 const links=new Map(),delay=ms=>new Promise(r=>setTimeout(r,ms));
 const services={codex:'Codex',openai:'OpenAI',deepseek:'DeepSeek',paired:'提示词配对'};
 const modes={off:['关闭','暂停本群的点名和 AI 署名发言。'],mention:['仅提问','可按配对设置回应 @ 提问，不附带历史记录。'],context:['可选上下文','新配对可随点名附带近期群聊。手动提问可预览和删改。']};
 const note=t=>el('p',t,'agentNote'),title=t=>el('h4',t,'agentTitle');
 const bridge=()=>typeof desktop()?.agent_ask==='function';
 const who=a=>a.owner===me.id?'我':Profile.name(active?.members.find(u=>u.id===a.owner)||{username:'群成员'});
 function scope(){
  const user=me?.id,rid=active?.id,s=agentSession,e=epoch;
  return ()=>!!user&&user===me?.id&&rid===active?.id&&s===agentSession&&e===epoch
 }
 function view(t){
  const box=el('section','','agentSheet'),current=scope();
  modal(t,box);dlg.scrollTop=0;
  return {box,alive:()=>current()&&box.isConnected&&dlg.open}
 }
 function reset(){
  dismiss();
  for(const [id,v] of links)if(v.session!==agentSession)links.delete(id)
 }
 function enter(){dismiss();$('#callAgent').hidden=false}
 async function load(body){
  if(!active||!me)throw Error('请先选择群聊');
  const current=scope(),data=await api('rooms/'+active.id+'/agents',body);
  if(!current()||!Object.hasOwn(modes,data?.policy)||!Array.isArray(data.agents))throw Error('请重新确认本群权限');
  for(const [id,v] of links){
   if(v.room===active.id&&(data.policy==='off'||!data.agents.some(a=>a.id===id&&a.mineHere)))keeper.expire(id,v)
  }
  return data
 }
 const relay=(name,body)=>api('pair/'+name,body);
 const keeper=LinkKeep.bind(links,relay);
 const accepted=d=>d.version===LinkProtocol.version&&['ready','answered','question'].includes(d.phase);
 async function status(){
  const current=scope(),rid=active?.id;
  await keeper.ready();
  let local={codex:false,openai:false,deepseek:false};
  if(bridge())try{local=await desktop().agent_status(me.id)||local}catch{}
  const pairedIds=[];
  if(current())await Promise.all(Array.from(links,async([key,v])=>{
   if(v.room!==rid||v.session!==agentSession)return;
   if(!v.persistent&&v.expires<=Date.now()){keeper.expire(key,v);return}
   try{
    const d=await relay('status',{id:v.id});
    if(!current()||links.get(key)!==v)return;
    if(d.phase==='ended'){keeper.expire(key,v);return}
    if(!LinkReply.presence(v,d)){keeper.expire(key,v);return}
    v.expires=d.expires;v.restoring=false;v.accepted=accepted(d);v.lost=false;
    v.historyAllowed=d.policy==='context';v.shareHistory=d.shareHistory===true;
    if(v.responder!=='runner'&&d.online===true&&v.accepted)pairedIds.push(key)
   }catch{if(current()&&links.get(key)===v)v.lost=true}
  }));
  return {...local,paired:!!pairedIds.length,pairedIds}
 }
 function label(a){
  const cell=el('div','','agentMember'),id=el('div','','agentBy');
  const badge=el('span','','agentBadge');icon(badge,a.provider==='paired'?'chat':'stars');
  id.append(el('b',a.name),note(who(a)+' · '+services[a.provider]+(a.owner===me.id?(a.mineHere?' · 此设备':' · 其他设备'):'')));
  if(a.provider==='paired')id.querySelector('p').append(' · '+describe(a));
  cell.append(badge,id);return cell
 }
 function offlineControls(box,room){
  if(!room)return;
  for(const [id,v] of links){
   if(v.room!==room.id||!v.persistent)continue;
   const stop=action('断开 '+(v.name||'本群助理'),async()=>{
    await keeper.disconnect(id,v);stop.remove()
   },'pairDisconnect-'+id,'secondary');
   box.append(stop)
  }
 }
 function pairCaption(caption,v){
  const state=v.restoring||v.lost?'正在重连':!v.accepted?'等待确认规范 v'+LinkProtocol.version:LinkReply.health(v);
  caption.textContent=LinkReply.label(v.replyMode)+' · '+(v.persistent?'长期':'约 '+Math.max(1,Math.ceil((v.expires-Date.now())/60000))+' 分钟')+' · '+state;
  if(v.accepted&&!v.lost&&!v.restoring&&v.online&&LinkReply.automatic(v.replyMode)&&window.__linkReaderTick&&cloudSession?.readIfDue)
   caption.prepend('本机自动读取中 · ');
  if(v.accepted&&LinkReply.automatic(v.replyMode)&&typeof v.shareHistory==='boolean')
   caption.append(v.historyAllowed&&v.shareHistory?' · 附带群聊':' · 仅本次提问');
  if(v.notice&&v.notice!==state)caption.append(' · '+v.notice)
 }
 function supportsWake(link){
  return link?.responder==='browser'&&link.persistent&&LinkReply.automatic(link.replyMode)
 }
 function wakeGuide(){
  const guide=el('details','','wakeGuide'),native=typeof desktop()?.prepare_wake==='function';
  const label=el('summary','绑定原网页助理');
  label.append(el('small','Gemini · Claude · DeepSeek'));
  const steps=el('ol'),status=note('');
  status.setAttribute('role','status');status.hidden=true;
  steps.append(
   el('li',(native?'打开下方插件目录。':'下载并解压插件。')+'首次使用，在 Edge 或 Chrome 扩展管理页开启开发者模式，选择「加载已解压的扩展程序」，选中含 manifest.json 的目录。'),
   el('li','配对完成后，在同一浏览器打开原连接台和助理的专用对话。点插件图标，允许对应网站，核对两个页面并确认绑定。'),
   el('li','保留两个页面和 Link 在线。重新打开相同页面会尝试自动恢复。切换账号前，请先在插件里解绑。')
  );
  const open=native?action('打开内置插件目录',async()=>{
   const result=await desktop().prepare_wake();
   if(!guide.isConnected)return;
   status.hidden=false;
   status.textContent=result?.ok?'已打开目录，仍需本人在浏览器确认加载和绑定。'+(result.path||''):result?.error||'未能打开目录，请稍后重试。';
  },'prepareWake','secondary'):el('a','下载唤醒插件 ↗','wakeDownload');
  if(!native){
   open.href='https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/MakeRealmLink-Wake.zip';
   open.target='_blank';open.rel='noopener noreferrer'
  }
  guide.append(label,steps,note('实验功能，仅支持上述网页版，不适用于 Codex 桌面会话。授权点名会发给第三方，回复对全群可见。请选择无敏感历史、已关闭工具的专用对话。'),open,status);
  return guide
 }
 function personaEditor(a){
  if(!active||!me||a.owner!==me.id||!a.mineHere||a.provider!=='paired')return;
  const saved=LinkReply.persona(a.id);
  const nameLabel=el('label','群内名称'),name=el('input');
  name.id='personaName';nameLabel.htmlFor=name.id;name.maxLength=64;name.value=a.name;name.autocomplete='off';
  const {box,alive}=view('自动回复偏好');
  box.classList.add('agentPersona');
  const identity=label(a);
  identity.querySelector('p').textContent='我的助理 · '+active.name+' · 此设备';
  const heading=el('div','','personaHeading'),caption=el('label','回复风格'),counter=el('span');
  const style=el('textarea');
  style.id='personaStyle';caption.htmlFor=style.id;
  style.rows=4;style.maxLength=240;style.spellcheck=false;style.autocomplete='off';
  style.placeholder='例如，先给结论，再用两三句话解释。遇到不确定的地方先提问。';
  style.value=saved.style||'';
  const count=()=>{counter.textContent=style.value.length+' / '+style.maxLength};
  style.oninput=count;count();
  heading.append(caption,counter);
  const length=el('select'),lengthLabel=el('label','参考篇幅');
  length.id='personaLength';lengthLabel.htmlFor=length.id;
  length.add(new Option('跟随连接设置',''));
  for(const item of ['一句话','约 120 字','按需展开'])length.add(new Option(item,item));
  length.value=saved.length||'';
  const sizeRow=el('div','','personaHeading');sizeRow.append(lengthLabel,length);
  const hint=note('名称对全群可见。风格和篇幅保存在本机，按账号、群聊和助理区分。新的点名符合自动回复授权时，这些偏好会随问题发给配对 AI。请勿填写隐私或密钥。');
  hint.id='personaNotice';style.setAttribute('aria-describedby',hint.id);
  const error=note('');error.setAttribute('role','alert');error.hidden=true;
  const link=links.get(a.id);
  let share=link?.shareHistory,original=share;
  const history=button('',()=>{share=!share;renderHistory()},'personaHistory','rpToggle');
  history.setAttribute('role','switch');history.setAttribute('aria-label','附带近期群聊');
  const detail=el('span','','rpCaption');
  history.append(el('b','附带近期群聊'),detail,el('i','','rpTrack'));
  function renderHistory(){
   history.setAttribute('aria-checked',String(share));
   detail.textContent=share?'自动回复时将本群近期文字'+(active.keyId?'解密后':'')+'交给此助理。超长时保留最近内容。':original?'保存后只发当前问题，并取消还没发出的任务。':'只转交当前点名，不附带历史。'
  }
  const save=action('保存偏好',async()=>{
   if(!alive())return;
   try{
    const roster=await load();
    if(!alive())return;
    if(roster.policy==='off'||!roster.agents.some(x=>x.id===a.id&&x.owner===me.id&&x.mineHere&&x.provider==='paired'))
     throw Error('助理或权限已变化，请返回重新确认。');
    const displayName=name.value.trim().normalize('NFC');
    if(!displayName||[...displayName].length>32||LinkProtocol.hasInvitation(displayName))throw Error('请填写 1 至 32 个字符的群内名称。');
    if(share!==original){
     if(links.get(a.id)!==link||link.shareHistory!==original)throw Error('配对已变化，请重新打开偏好。');
     history.disabled=true;
     try{
      const result=await relay('history',{id:link.id,agent:a.id,shareHistory:share});
      if(!result.ok||result.shareHistory!==share||links.get(a.id)!==link)throw Error('未能确认授权，请重新检查连接。');
      link.shareHistory=original=share;
      if(!alive())return;
      renderHistory()
     }finally{history.disabled=false}
    }
    if(displayName!==a.name){
     await load({op:'rename',id:a.id,name:displayName});
     if(!alive())return;
     const link=links.get(a.id);if(link)link.name=displayName
    }
    LinkReply.savePersona(a.id,{style:style.value.trim(),length:length.value});
    center();toast('已保存「'+displayName+'」的自动回复偏好')
   }catch(e){if(alive()){error.hidden=false;error.textContent=e.message||'保存失败，请重试。'}}
  },'personaSave');
  const actions=el('div','','rpActions');
  actions.append(button('取消',center,'','agentText'),save);
  box.append(identity,nameLabel,name,heading,style,sizeRow,hint,error);
  if(link?.accepted&&LinkReply.automatic(link.replyMode)){
   if(link.lost||typeof share!=='boolean')box.append(note('暂时无法核对上下文授权，请恢复网络后重新打开。'));
   else if(!link.historyAllowed)box.append(note('本群只允许转交当前问题。'));
   else{renderHistory();box.append(history)}
  }
  if(supportsWake(link)){
   box.append(wakeGuide());
   const help=el('details','','assistGuidelines');
   help.append(el('summary','原助理还没有接题？'),note('把说明交给原助理。它需要能运行脚本，并保持配对页在线。'),action('复制接题说明',async()=>{
    if(!alive()||links.get(a.id)!==link)throw Error('请重新确认连接');
    await navigator.clipboard.writeText('请沿用你控制的 MakeRealm Link 原配对页，按 https://github.com/weilinCN/MakeRealm-Link/blob/main/RESPONDER.md 接入原助理自动接题脚本。只在已有授权内回复点名，使用你自己的纯文本应答能力，不调用工具，不共享私人记忆，不复制配对凭据。若无法持续运行回调，请如实说明。');
    if(alive())toast('已复制接题说明，未包含配对凭据')
   },'copyReaderGuide','agentText'));
   box.append(help)
  }
  box.append(actions)
 }
 async function center(){
  if(!me)return;
  const {box,alive}=view('我的助理与权限');
  const room=active;
  box.append(note('正在核对助理与权限…'));
  if(!navigator.onLine){box.replaceChildren(note('网络已断开，恢复后会自动重试。'),button('重新检查',center));offlineControls(box,room);return}
  let roster,ready;
  try{[roster,ready]=await Promise.all([room?load():null,status()])}
  catch(e){if(alive()){box.replaceChildren(note(e.message),button('重新检查',center));offlineControls(box,room)}return}
  if(!alive())return;
  const locked=roster?.policy==='off';
  box.classList.add('agentCenter');
  const hero=el('div','','agentHero agentHome'),symbol=el('span','','agentMark');
  symbol.append($('#logo').content.cloneNode(true));
  hero.append(symbol,el('strong',room?.name||'连接你的 AI'),note(locked?'本群已暂停 AI 参与。':'先设置自动通信，再生成连接提示词。'));
  box.replaceChildren(hero);
  if(!room)box.append(note('打开一个群聊后，即可为它连接专属助理。'));
  const connect=el('div','','agentConnect');
  if(room&&!locked&&cloud){
   const add=button('用提示词自动连接',()=>pair(),'agentPair','primary');
   const copy=el('span');icon(copy,'copy');add.prepend(copy);
   connect.append(add)
  }
  if(bridge()){
   connect.append(button(room&&!locked?'本机助理与 API':'管理本机 API',()=>setup(!!room&&!locked),'agentAdd'))
  }else if(!locked){
   const link=el('a','下载桌面版 ↗');
   link.href='https://github.com/weilinCN/MakeRealm-Link/tree/main/download';link.target='_blank';link.rel='noopener noreferrer';
   link.title='下载桌面版，直连 Codex 或使用 API';
   connect.append(link)
  }
  if(connect.children.length)hero.append(connect);
  if(!room)return;
  if(roster.agents.length){
   const list=el('div','','agentRoster');
   box.append(title('群内助理 · '+roster.agents.length),list);
   for(const a of roster.agents){
    const cell=label(a);
    if(a.provider==='paired'&&a.mineHere){
     const v=links.get(a.id),caption=cell.querySelector('p');
     caption.dataset.pairAgent=String(a.id);
     if(v)pairCaption(caption,v);else caption.textContent='未连接 · 此设备';
     if(!locked&&a.owner===me.id){
      const by=cell.querySelector('.agentBy'),name=by.querySelector('b');
      const heading=el('div','','personaHeading');
      const edit=button('回复偏好',()=>{if(alive())personaEditor(a)},'pairPersona-'+a.id,'agentText');
      edit.setAttribute('aria-label','设置我的助理「'+a.name+'」的回复偏好');
      heading.append(name,edit);by.prepend(heading);
      by.insertBefore(el('span','我的助理 · 此设备','personaOwner'),caption)
     }
     if(!locked)cell.append(button(v?'修改并重连':'重连',()=>pair(a),'pairReconnect-'+a.id,'agentText'));
     if(v)cell.append(action('断开',async()=>{
      if(links.get(a.id)!==v)return center();
      await keeper.disconnect(a.id,v);if(alive())center()
     },'pairDisconnect-'+a.id,'agentText'))
    }else if(a.mineHere&&!ready[a.provider])cell.querySelector('p').append(' · 未就绪');
    if(!locked)cell.append(button('@',()=>mention(a),'','agentText'));
    if(room.owner===me.id||a.owner===me.id){
     const remove=action('移除',async()=>{
      if(!confirm('将「'+a.name+'」移出本群？已发消息和本机 API 配置会保留。'))return;
      await load({op:'remove',id:a.id});if(alive())center()
     },'','agentText');cell.append(remove)
    }
    list.append(cell)
   }
  }
  const editable=room.owner===me.id;
  const policyBox=el('div','','agentPolicy');
  policyBox.append(title(editable?'群内 AI 权限':'群内 AI 权限 · 由群主调整'));
  const tabs=el('div','','agentModes');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','群内 AI 权限');
  for(const [policy,[text]] of Object.entries(modes)){
   const b=action(text,async()=>{
    if(!editable||tabs.inert||policy===roster.policy)return;
    tabs.inert=true;
    try{await load({op:'policy',policy});if(alive())center()}finally{tabs.inert=false}
   },'agentMode-'+policy,'');
   b.disabled=!editable;b.setAttribute('aria-pressed',String(roster.policy===policy));tabs.append(b)
  }
  policyBox.append(tabs,note(modes[roster.policy][1]));
  box.append(policyBox)
 }
 function setup(join){
  const {box,alive}=view('本机助理'),uid=me.id;
  const picker=el('select');picker.id='agentProvider';picker.setAttribute('aria-label','服务');
  for(const k of join?['codex','openai','deepseek']:['openai','deepseek'])picker.add(new Option(services[k],k));
  const fieldName=field('群内名称','agentName','如「剪辑助理」'),name=fieldName.querySelector('input');
  name.maxLength=32;name.value=services[picker.value];
  const info=note(''),hint=note(''),configure=action('管理此设备的 API 密钥',async()=>{
   const result=await desktop().agent_configure(uid,picker.value);
   if(alive()){if(result?.error)toast(result.error);update()}
  },'agentConfigure','secondary');
  const save=action('添加到本群',async()=>{
   if(!name.value.trim())return name.focus();
   const selected=picker.value,available=await status();
   if(!alive()||picker.value!==selected)return;
   if(!available[selected])return toast('请先完成此设备的配置');
   await load({op:'join',name:name.value,provider:selected});if(alive())center()
  },'agentJoin');
  let previous=picker.value;
  async function update(){
   const k=picker.value,cli=k==='codex';configure.hidden=cli;
   if(name.value===services[previous])name.value=services[k];previous=k;
   info.textContent=cli?'使用此电脑已登录的 Codex。每次都从独立会话开始，不读取原会话、项目或个人记忆。':'仅在桌面端原生窗口输入密钥，按本机 Windows 用户、站点和账号分开保存。确认后将本次文字发送至 '+services[k]+'。';
   hint.textContent='正在检查本机…';const found=await status();
   if(alive()&&picker.value===k)hint.textContent=cli?(found.codex?'已找到 Codex，调用时验证登录状态。':'未找到 Codex，请先安装并登录。'):(found[k]?'本机已配置，尚未验证服务。':'此设备尚未配置密钥。')
  }
  const service=el('div','','agentService'),top=el('div','','agentProviderLine');
  top.append(title('模型服务'),picker);service.append(top,info,hint);
  picker.onchange=update;box.append(service,configure);
  if(join)box.append(fieldName,save);
  box.append(button('返回',center));update()
 }
 // Typing an @ prefix only filters names on this device. It cannot address
 // an agent until a person chooses a result; never auto-tag pasted text.
 let suggestions,lookupTimer,revision=0;
 function dismiss(){
  clearTimeout(lookupTimer);revision++;
  if(suggestions){suggestions.hidden=true;suggestions.replaceChildren()}
 }
 function describe(a){
  if(a.replyMode==='self'&&a.owner!==me.id)return '只回应助理主人';
  if(a.responder==='runner')return LinkReply.health(a);
  if(a.responder==='browser'&&LinkReply.automatic(a.replyMode))return '自动回群 · '+LinkReply.health(a);
  return a.replyMode?LinkReply.label(a.replyMode):a.provider==='paired'?'自动回复未就绪':'手动审核'
 }
 function suggest(){
  dismiss();
  if(!active||dlg.open)return;
  const s=state(),query=draft.value,match=/^[@＠]([^\s@＠]{0,32})$/u.exec(query);
  if(!match||s.file||s.mention||s.ai||s.busy)return;
  const current=scope(),rev=revision;
  const valid=()=>current()&&revision===rev&&!dlg.open&&s===state()&&draft.value===query&&!s.busy&&!s.file&&!s.ai&&!s.mention;
  lookupTimer=setTimeout(async()=>{
   if(!valid())return;
   let roster;try{roster=await load()}catch{return}
   if(!valid()||roster.policy==='off'||LinkWindow.doc().activeElement!==draft)return;
   const term=match[1].toLocaleLowerCase();
   const found=roster.agents.filter(a=>[a.name,who(a)].some(t=>t.toLocaleLowerCase().includes(term)));
   if(!found.length)return;
   for(const a of found){
    const b=button('',()=>{
     if(!valid())return dismiss();
     s.text='';dismiss();mention(a)
    },'','agentPick');
    b.append(el('b',a.name),el('span',who(a)+' · '+describe(a)));
    suggestions.append(b)
   }
   suggestions.hidden=false
  },125)
 }
 function suggestKeys(e){
  if(suggestions.hidden||e.isComposing||e.keyCode===229)return;
  const pick=suggestions.contains(e.target);
  if(!pick&&e.target!==draft)return;
  if(e.key==='Escape'){dismiss();draft.focus()}
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   const all=Array.from(suggestions.children);
   const index=pick?all.indexOf(e.target):e.key==='ArrowDown'?-1:0;
   all[(index+(e.key==='ArrowDown'?1:-1)+all.length)%all.length]?.focus()
  }else return;
  e.preventDefault();e.stopImmediatePropagation()
 }
 function mention(a){
  const s=state();
  if(s.busy||s.file)return toast('请先处理正在发送的消息或附件');
  if(s.ai&&!confirm('将当前文字改为你向助理提出的问题？'))return;
  delete s.agent;s.ai=false;s.mention={id:a.id,name:a.name,mode:describe(a),owner:a.owner,provider:a.provider};s.nonce=null;s.packet=null;
  dlg.close();editor();draft.focus()
 }
 async function choose(){
  const {box,alive}=view('点名助理');
  box.append(note('正在查看本群助理…'));
  try{
   const data=await load();if(!alive())return;
   if(!data.agents.length||data.policy==='off')return center();
   box.replaceChildren(note('问题会发到群里，根据群权限和配对设置，助理可能同时收到近期群聊文字。'));
   for(const a of data.agents){
    const b=button('',()=>mention(a),'','agentChoice');b.append(label(a),el('span','@'));box.append(b)
   }
   box.append(button('我的助理与权限',center))
  }catch(e){if(alive())box.replaceChildren(note(e.message),button('重试',choose))}
 }
 function identify(face,m){face.title=m.agentName+' · '+services[m.agentProvider]+' · '+display(m.user)+(m.autoReply?' 授权自动回复':' 确认发送')}
 function address(bubble,m){
  const b=action('@'+m.mentionName,async()=>{
   const data=await load(),a=data.agents.find(x=>x.id===m.mentionId);
   if(!b.isConnected)return;
   if(data.policy==='off'||!a)return toast('该助理已暂停或已离群');
   if(a.responder==='runner'||links.get(a.id)?.responder==='runner')return toast(describe(a)+' · 通用应答器只处理新点名');
   if(!a.mineHere)return toast(a.owner===me.id?'请在绑定的设备上处理':a.replyMode?LinkReply.label(a.replyMode)+' · 由 '+who(a)+' 管理':'由 '+who(a)+' 管理，暂未确认自动回复状态');
   Assist.open(a.id,m.text,null,{replyTo:m})
  },'','agentCallout');
  b.dataset.mention=String(m.mentionId);b.title='查看这条提问';bubble.prepend(b);LinkReply.paint(bubble,m)
 }
 function attribution(s){
  dismiss();
  $('#attribution').hidden=!(s.ai||s.mention||s.agent);
  $('#agentLabel').textContent=s.agent?s.agent.name+' · AI 草稿，由你确认发送':s.mention?'@'+s.mention.name+' · '+(s.mention.mode||'发送到本群'):'AI 发言 · 由你确认发送';
  $('#attribution button').title=s.mention?'取消点名':'取消 AI 标记'
 }

 // Approval establishes identity only. No material leaves this page until
 // the visitor explicitly accepts the same public protocol on their page.
 async function awaitAcceptance(box,alive,agent,displayName,link){
  const {id,expires}=link;
  const head=el('div','','agentHero'),line=note('已核对配对码。对方接受规范前，无法提问或返回草稿。');
  head.id='pairProtocol';head.setAttribute('role','status');
  head.append(el('span','03  /  03   ·   协作规范','agentStage'),el('strong','等待对方阅读并接受'),line);
  const details=el('details','','agentRules');
  details.append(el('summary','已提供给对方的规范  ·  v'+LinkProtocol.version),el('p',LinkProtocol.text(),'agentNote'));
  const stop=action('断开连接',async()=>{
   await keeper.disconnect(agent,link);finish()
  },'pairDisconnect','agentText');
  let done=false,checking=0;
  function finish(){
   if(done)return;
   done=true;
   if(links.get(agent)===link)keeper.expire(agent,link);
   if(alive())box.replaceChildren(note('配对已结束。没有发送问题，也不会自动重新连接。'),button('查看我的助理',center))
  }
  box.replaceChildren(head,details,stop);dlg.scrollTop=0;
  while(alive()&&!done&&links.get(agent)===link&&expires>Date.now()){
   await delay(1400);
   if(!alive()||done||links.get(agent)!==link)return;
   try{
    const d=await relay('status',{id});
    if(!alive()||done||links.get(agent)!==link)return;
    if(d.phase==='ended')return finish();
    if(!LinkReply.presence(link,d)||!accepted(d)||d.replyMode!==link.replyMode||!!d.persistent!==link.persistent){
     line.textContent=d.version===LinkProtocol.version?'已核对配对码。对方接受规范前，无法提问或返回草稿。':'双方版本不同，请更新后重新配对。';
     continue
    }
    link.expires=d.expires;link.accepted=true;link.online=d.online===true;
    const ready=el('div','','agentHero');
    const runner=link.responder==='runner';
    if(runner&&d.runnerState==='paused'&&checking++<4){
     line.textContent='规范已接受，正在等待应答器就绪。可在「我的助理」查看状态。';continue
    }
    const help=runner?LinkReply.health(link)+'。请保持当前 Link 和应答器运行。':LinkReply.automatic(link.replyMode)?'连接台自动读取。请确认原助理显示已接入，否则只能手动回复。':'你可以选择问题并审核草稿。';
    ready.append(el('span','规范 v'+d.version+' 已接受','agentStage'),el('strong',displayName+' 已连接'),note((link.persistent?'已在此设备保存长期连接。':'')+LinkReply.label(link.replyMode)+'。'+help));
    const launch=runner?button('回群 @ '+displayName,()=>mention({...link,id:agent,owner:me.id,name:displayName}),'pairMention','primary'):button('开始提问',()=>Assist.open(null,'',agent),'pairAsk','primary');
    if(runner&&!['ready','working'].includes(d.runnerState))launch.hidden=true;
    box.replaceChildren(ready,launch,button('查看我的助理',center));
    if(supportsWake(link))launch.before(wakeGuide());
    dlg.scrollTop=0;return
   }catch{line.textContent='正在重新检查确认状态。当前不能提问。'}
  }
  if(alive())finish()
 }

 async function pair(existing,initial){
  if(!active||!cloud||!crypto.subtle)return toast('请在公网版打开群聊后配对');
  const {box,alive}=view('连接设置');
  let policy;try{policy=(await load()).policy}catch{if(alive())box.append(note('无法读取群权限，请重试。'));return}
  if(!alive())return;
  const previous=existing&&links.get(existing.id);
  LinkReply.configure(box,existing,previous,async(mode,lengthHint,persistent,shareHistory)=>{
   const roster=await load();
   if(!alive())return;
   if(roster.policy==='off')throw Error('群主已关闭 AI 参与');
   if(existing&&!roster.agents.some(a=>a.id===existing.id&&a.mineHere))throw Error('请重新选择助理');
   if(previous){
    if(links.get(existing.id)!==previous)return center();
    try{if(!await keeper.disconnect(existing.id,previous))throw Error()}
    catch{if(alive())box.replaceChildren(note('本机已暂停，未能确认旧连接已断开。请检查网络后重试。'),button('重试',()=>pair(existing)));return}
   }
   if(alive())return invite(existing,mode,lengthHint,persistent,shareHistory)
  },center,initial,policy==='context')
 }
 async function invite(existing,replyMode,lengthHint,persistent,shareHistory){
  if(!active||!cloud||!crypto.subtle)return toast('请在公网版打开群聊后配对');
  const {box,alive}=view('用提示词自动连接');
  const current=scope(),rid=active.id,session=agentSession;
  box.append(note('正在创建一次性连接…'));
  let registration,completed=false,approving=false,ended=false;
  const cancel=()=>{
   if(completed||ended||approving)return;
   ended=true;
   if(registration&&session===agentSession)relay('cancel',{id:registration.id}).catch(()=>{})
  };
  try{
   const roster=await load();
   if(!alive())return;
   if(roster.policy==='off')throw Error('群主已关闭 AI 参与');
   registration=await relay('start',{room:rid,replyMode,persistent,shareHistory});
   shareHistory=shareHistory&&registration.shareHistory===true;
   if(!!registration.persistent!==persistent)throw Error('请更新页面后重新选择连接时长');
   if(!alive())return cancel();
   const {invite,id,expires}=registration,secret=PairWire.create();
   const url=location.origin+'/connect#'+invite+'.'+secret+'.'+replyMode+(persistent?'.keep':'');
   const prompt=LinkReply.prompt(url,replyMode,lengthHint,persistent,shareHistory);
   const automatic=LinkReply.automatic(replyMode);
   const headline=el('div','','agentHero'),statusLine=el('strong',automatic?'已包含自动通信指令':'已设为手动审核'),clock=note('');
   const stage=el('span','01  /  03   ·   一次性邀请','agentStage');
   headline.append(stage,statusLine,clock);
   const fallback=el('textarea');fallback.id='pairPrompt';fallback.readOnly=true;fallback.hidden=true;fallback.rows=4;
   fallback.setAttribute('aria-label','仅提供给信任的 AI 的配对提示词');fallback.value=prompt;
   async function copyInvite(){
    try{await navigator.clipboard.writeText(prompt);copy.textContent='已复制 · 再次复制';return true}
    catch{fallback.hidden=false;fallback.focus();fallback.select();toast('请复制已选中的提示词');return false}
   }
   const copy=action('复制完整提示词',copyInvite,'pairCopy');
   const nameField=field('群内名称','pairedName','为助理取个名字',existing?.name||'我的 AI');
   const name=nameField.querySelector('input');name.maxLength=32;name.readOnly=!!existing;
   const digits=field('输入 AI 回报的六位配对码','pairCode','000000');
   const code=digits.querySelector('input');code.inputMode='numeric';code.autocomplete='off';code.maxLength=6;
   const step=el('div','','agentVerify');step.hidden=true;
   const intro=note(automatic?'将整段提示词粘贴到通用应答器，或交给能持续操作浏览器的 AI。只选一种，切勿转发或发到群里。':'将整段提示词粘贴给能操作浏览器的 AI。内含一次性链接，请勿转发或粘贴到群里。');
   const option=el('div','','rpTransport');
   if(automatic){
    const direct=typeof desktop()?.pair_responder==='function';
    if(direct)intro.textContent='使用这台电脑的模型可直接配对。接入其他设备的助理时，再复制上面的提示词。';
    option.append(el('b',direct?'内置自动应答':'通用应答器'),note(direct?'无需复制邀请或安装脚本。配对时确认模型和权限，之后自动接题。':'可选本机模型或自己的 API，不依赖 AI 聊天窗口。'),LinkReply.jump(copyInvite,prompt))
   }else option.hidden=true;
   let responder='browser',engine=null;
   const channel=note('');channel.id='pairEngine';channel.hidden=true;
   const safety=note(LinkReply.label(replyMode)+(lengthHint?' · '+lengthHint:'')+(persistent?' · 长期连接。授权后，断网或刷新可在原浏览器恢复。':' · 临时 30 分钟。刷新后需重新配对。'));
   const confirmLink=action('确认连接',async()=>{
    const typed=code.value.trim(),displayName=name.value.trim();
    if(!displayName)return name.focus();
    if(!/^\d{6}$/.test(typed)||typed!==expected){code.select();return toast('配对码不匹配，请向你的 AI 核实')}
    if(approving||!alive()||ended)return;
    approving=true;
    let added;
    try{
     const before=await load();if(!alive())return;
     const prior=before.agents.find(a=>a.mineHere&&a.name===displayName&&a.provider==='paired');
     if(prior&&links.has(prior.id)&&!confirm('该名称已配对。要断开旧连接并替换吗？'))return;
     const joined=await load({op:'join',name:displayName,provider:'paired'});
     const agent=joined.joinedId;
     if(!before.agents.some(a=>a.id===agent))added=agent;
     if(!alive())return;
     const result=await relay('approve',{id,agent,code:typed,replyMode,persistent,responder,engine});
     if(!result.ok||(result.responder||'browser')!==responder||(result.engine??null)!==engine||result.replyMode!==replyMode||!!result.persistent!==persistent)throw Error('申请已失效，请重新连接');
     if(!alive())return;
     const link={id,room:rid,secret,session,replyMode,lengthHint,persistent,responder,engine,name:displayName,expires:result.expires,accepted:false};
     if(persistent)try{await keeper.save(agent,link)}
     catch{
      await relay('cancel',{id}).catch(()=>{});
      if(alive())box.replaceChildren(note('配对未能保存，已停止本次连接。请检查浏览器存储权限。'),button('返回',center));
      return
     }
     if(session!==agentSession)return;
     completed=true;
     links.set(agent,link);
     if(responder==='runner'&&!persistent)keeper.wake();
     if(!persistent)setTimeout(()=>{if(links.get(agent)?.id===id)links.delete(agent)},1800000);
     $('#toast').hidden=true;
     fallback.value='';name.value='';code.value='';
     void awaitAcceptance(box,alive,agent,displayName,link)
    }finally{
     approving=false;
     if(!completed&&added&&current())load({op:'remove',id:added}).catch(()=>{});
     if(!alive())cancel()
    }
   },'pairApprove');
   if(persistent)confirmLink.textContent=automatic?'确认长期连接并允许自动回复':'确认长期连接';
   else if(automatic)confirmLink.textContent='确认连接并允许自动回复';
   step.append(channel,digits,nameField,note((persistent?'长期连接 · ':'临时连接 · ')+LinkReply.label(replyMode)+(automatic?(shareHistory?' · 附带近期群聊文字':' · 仅当前点名')+(active.keyId?' · 解密后交给 AI':''):'')),confirmLink);
   const goBack=button('取消并返回',()=>{if(approving)return;cancel();center()},'pairCancel','agentText');
   const adjust=action('修改设置',async()=>{
    if(!alive()||expected||approving||ended)return;
    copy.disabled=true;
    try{
     await relay('cancel',{id});
     ended=true;fallback.value='';
     if(alive())pair(existing,{replyMode,lengthHint,persistent,shareHistory})
    }finally{if(alive())copy.disabled=false}
   },'pairEdit','agentText');
   const controls=el('div','','rpInviteActions');controls.append(adjust,goBack);
   box.replaceChildren(headline,intro,copy,fallback,option,step,safety,controls);
   let expected='',failures=0;
   while(alive()&&!completed&&!ended){
    const left=Math.ceil((expires-Date.now())/1000);
    if(left<=0&&!approving)break;
    clock.textContent=(failures?'正在重试 · ':expected?'等待你确认 · ':'等待申请 · ')+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    await delay(1500);
    if(!alive()||completed||ended)break;
    if(approving||adjust.disabled)continue;
    try{
     const d=await relay('status',{id});failures=0;
     if(!alive()||completed||ended||approving||adjust.disabled)continue;
     if(d.phase==='ended')break;
     if(d.phase==='waiting'&&!expected){
      responder=d.responder||'browser';
      if(!['browser','runner'].includes(responder)||responder==='runner'&&!automatic)break;
      option.hidden=true;
      if(responder==='runner'){
       digits.firstChild.textContent='输入应答器显示的六位配对码';
       engine=d.engine||'agent';
       if(!['local','cloud','agent'].includes(engine))break;
       channel.textContent='接入端声明使用'+LinkReply.engineName(engine)+'。'+(engine==='local'?'提问将在接入端设备上处理。':engine==='cloud'?'点名文字会交给对方选用的云端服务。':'请先向对方确认提问的处理和保存方式。');
       channel.hidden=false;
       safety.textContent='Link 无法独立验证接入端的声明。请只批准你信任的应答器。'
      }
      if(supportsWake({responder,persistent,replyMode}))confirmLink.before(wakeGuide());
      expected=d.code;step.hidden=false;adjust.hidden=copy.hidden=intro.hidden=fallback.hidden=true;fallback.value='';
      stage.textContent='02  /  03   ·   核对身份';statusLine.textContent=responder==='runner'?'通用应答器请求接入':'网页连接台请求接入';code.focus()
     }
    }catch{failures++}
   }
   if(!completed&&!approving&&alive()&&!ended)box.replaceChildren(note('本次申请已过期或被撤销。'),button('重新配对',()=>pair(existing,{replyMode,lengthHint,persistent,shareHistory})))
  }catch(e){if(alive())box.replaceChildren(note(e.message),button('返回',center))}
  finally{cancel()}
 }
 async function ask(a,prompt,withHistory=false){
  const current=scope(),uid=me.id,root=panel.firstElementChild;
  const activeHere=()=>current()&&dlg.open&&root?.isConnected;
  const roster=await load();
  if(!activeHere()||roster.policy==='off'||(withHistory&&roster.policy!=='context')||!roster.agents.some(x=>x.id===a.id&&x.provider===a.provider&&x.owner===uid&&x.mineHere))throw Error('请确认本机助理身份');
  return invoke(a,prompt,active.id,activeHere)
 }
 // A public post can borrow the user's device identity but never inherits
 // private room history, saved instructions, a recipient or send authority.
 async function publicDraft(roomId,agentId,prompt){
  const current=scope(),uid=me?.id,host=dlg.open?panel.firstElementChild:null;
  let stale=false;
  const activeHere=()=>!stale&&current()&&!LinkWindow.doc().hidden&&!active&&rooms.some(r=>r.id===roomId)&&(!host||dlg.open&&host.isConnected);
  const changed=()=>{if(LinkWindow.doc().hidden)stale=true};
  if(!activeHere()||!Number.isSafeInteger(agentId)||typeof prompt!=='string'||!prompt.trim())return '';
  async function identify(){
   const roster=await api('rooms/'+roomId+'/agents');
   if(!activeHere())return;
   if(['mention','context'].includes(roster.policy))return roster.agents.find(a=>a.id===agentId&&a.owner===uid&&a.mineHere&&Object.hasOwn(services,a.provider))
  }
  LinkWindow.on('visibilitychange',changed);
  try{
   const agent=await identify();
   if(!activeHere())return '';
   if(!agent)throw Error('请确认所属群权限及本机助理身份');
   const body=agent.provider==='paired'?prompt.trim():LinkProtocol.prefix(prompt);
   const result=await invoke(agent,body,roomId,activeHere);
   if(!activeHere()||!result)return '';
   const next=await identify();
   if(!activeHere())return '';
   if(!next||next.provider!==agent.provider||next.name!==agent.name)throw Error('助理身份或群权限已更改。');
   return result
  }finally{LinkWindow.off('visibilitychange',changed)}
 }
 async function invoke(a,prompt,roomId,activeHere){
  if(!activeHere())return '';
  if(LinkProtocol.hasInvitation(prompt))throw Error('请先移除一次性配对链接。');
  if(prompt.length>8000)throw Error('提示词与材料合计最多 8000 个字符。');
  if(a.provider!=='paired'){
   if(!bridge())throw Error('请在助理所属的桌面设备上起草');
   return desktop().agent_ask(me.id,a.provider,prompt)
  }
  const link=links.get(a.id);
  if(!link||link.room!==roomId||link.session!==agentSession||(!link.persistent&&link.expires<=Date.now()))throw Error('请重新连接');
  if(link.responder==='runner')throw Error('通用应答器只接受群内点名。');
  const latest=await relay('status',{id:link.id});
  if(!activeHere()||links.get(a.id)!==link)return '';
  if(latest.phase==='ended'){keeper.expire(a.id,link);throw Error('配对已结束，请重新连接')}
  link.expires=latest.expires;link.accepted=accepted(latest);
  if(!link.accepted)throw Error('请等待对方确认协作规范');
  if(latest.online===false)throw Error('配对端当前不在线');
  if(!confirm('仅将下列文字交给「'+a.name+'」起草，确认继续吗？\n\n'+prompt))return '';
  const box=await PairWire.encrypt(link.secret,prompt);
  if(!activeHere())return '';
  const {task}=await relay('ask',{id:link.id,agent:a.id,box});
  if(!task)throw Error('配对已断开');
  try{
   const expires=Date.now()+90000;
   while(activeHere()&&links.get(a.id)===link){
    await delay(1400);
    if(!activeHere())break;
    const d=await relay('status',{id:link.id,task});
    if(!activeHere())break;
    if(d.phase==='answered'&&accepted(d)&&d.box){
     const answer=await PairWire.decrypt(link.secret,d.box);
     if(answer.length>4000)throw Error('草稿过长');
     return answer
    }
    if(d.phase==='ended'){keeper.expire(a.id,link);throw Error('连接已结束')}
    if(!accepted(d)){link.accepted=false;throw Error('请等待对方确认协作规范')}
    if(d.phase==='ready'||Date.now()>=expires)throw Error('等待回复超时')
   }
   return ''
  }finally{if(link.session===agentSession)relay('finish',{id:link.id,task}).catch(()=>{})}
 }
 function init(){
  suggestions=el('div');suggestions.id='agentSuggestions';suggestions.hidden=true;
  suggestions.setAttribute('role','group');suggestions.setAttribute('aria-label','选择点名助理');
  $('#composer').prepend(suggestions);
  draft.addEventListener('input',e=>{if(e.isComposing)dismiss();else suggest()});
  draft.addEventListener('compositionend',suggest);
  LinkWindow.on('keydown',suggestKeys,true);
  LinkWindow.on('pointerdown',e=>{if(e.target!==draft&&!suggestions.contains(e.target))dismiss()});
  LinkWindow.on('focusin',e=>{if(e.target!==draft&&!suggestions.contains(e.target))dismiss()});
  keeper.init();
  window.addEventListener('link-pairs-changed',()=>{
   if(!dlg.open||!active)return;
   for(const caption of panel.querySelectorAll('[data-pair-agent]')){
    const id=Number(caption.dataset.pairAgent),v=links.get(id);
    if(v)pairCaption(caption,v);
    else{
     caption.textContent='未连接 · 此设备';
     $('#pairDisconnect-'+id)?.remove();
     const edit=$('#pairReconnect-'+id);if(edit)edit.textContent='重连'
    }
   }
  });
  $('#callAgent').onclick=choose;
  window.addEventListener('pagehide',()=>{
   // Best effort release. Closing the owner tab always stops the local queue,
   // even when the browser prevents a final network request.
   keeper.pause();
   for(const link of links.values())if(!link.persistent&&me&&link.session===agentSession){
    fetch('/api/pair/cancel',{method:'POST',keepalive:true,credentials:'same-origin',
     headers:{'Content-Type':'application/json','X-MRL-User':String(me.id)},
     body:JSON.stringify({id:link.id})}).catch(()=>{})
   }
   links.clear()
  })
 }
 function incoming(rows){
  if(!cloud)return;
  for(const m of rows)if(m.autoReply&&m.replyId&&m.agentId)
   LinkReply.mark(m.roomId,m.agentId,m.replyId,'已回复');
  if(!rows.some(r=>r.mentionId))return;
  const session=agentSession;
  keeper.ready().then(()=>{if(session===agentSession)LinkReply.incoming(links,rows,relay)})
 }
 function sent(m,target){
  if(!m.mentionId||m.mentionId!==target?.id)return;
  if(target.owner!==me.id||target.provider!=='paired'||!links.has(m.mentionId))
   LinkReply.mark(m.roomId,m.mentionId,m.id,target.mode||'已发到群内')
 }
 const listening=()=>[...links.values()].some(v=>v.session===agentSession&&v.accepted&&LinkReply.automatic(v.replyMode));
 return Object.freeze({incoming,sent,listening,start:keeper.start,init,reset,enter,attribution,identify,address,ask,publicDraft,status,center,load,pair})
})();
