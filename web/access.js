'use strict';
// These codes never authorize a join. Only the current room owner can admit a requester.
window.GroupAccess=(()=>{
 const request=(op,body)=>api('access/'+op,body);
 const changed=()=>window.dispatchEvent(new CustomEvent('group-access-change'));
 const statuses={pending:'等待审核',rejected:'未通过',withdrawn:'已撤回',closed:'申请已关闭',approved:'已通过',joined:'已加入',left:'已离开'};
 const box=(cls,...children)=>{const n=el('div','',cls);n.append(...children);return n};
 const note=s=>el('p',s,'gaNote');
 const head=s=>el('h4',s);
 const mark=s=>{const n=el('span',statuses[s]||s,'gaState');n.dataset.status=s;return n};
 let notified=0,session=-1;
 async function summary(){
  const generation=agentSession,data=await request('summary');
  if(generation!==agentSession)throw Error('请重新登录。');
  if(session!==generation){session=generation;notified=0}
  if(data.decisions>notified&&!dlg.open&&$('#gate').hidden&&!document.hidden)
   toast('入群申请有新结果，请到「我提交的」查看。');
  notified=data.decisions;
  return data
 }
 function surface(title){
  const generation=agentSession;
  const root=el('section','','accessBoard'),error=el('p','','gaError');
  const alive=()=>generation===agentSession&&root.isConnected&&dlg.open;
  const content=box('gaPane',note('正在载入…'));
  error.hidden=true;error.setAttribute('role','alert');
  root.append(content,error);modal(title,root);dlg.scrollTop=0;
  function show(...items){
   if(!alive())return;
   content.replaceChildren(...items);error.hidden=true;dlg.scrollTop=0;
   LinkMotion.animate(content,[{opacity:.45,translate:'0 4px'},{opacity:1,translate:'0 0'}],180)
  }
  function fail(err){
   if(!alive())return;
   error.hidden=false;error.textContent=err?.message||'暂时无法完成，请稍后重试。';
   error.scrollIntoView({block:'nearest'})
  }
  function control(title,handler,id='',cls='gaText'){
   const b=button(title,async()=>{
    if(!alive()||!b.isConnected||b.disabled)return;
    b.disabled=true;error.hidden=true;
    try{await handler(b)}catch(e){fail(e)}finally{b.disabled=false}
   },id,cls);
   return b
  }
  return {root,alive,show,fail,control}
 }
 function input(id,label,placeholder,maxLength){
  const n=el('input');n.id=id;n.type='text';n.autocomplete='off';n.maxLength=maxLength;
  n.placeholder=placeholder;n.setAttribute('aria-label',label);return n
 }
 function codeOf(raw){
  let code=raw.trim();
  if(/^https?:/i.test(code)){
   let url;
   try{url=new URL(code)}catch{throw Error('请检查链接。')}
   if(url.origin!==location.origin||url.pathname!=='/'||url.username||url.password)throw Error('请使用当前站点的申请链接。');
   code=url.hash
  }
  if(code.startsWith('#join='))throw Error('这是直接邀请，请从「新对话」选择「输入邀请码」。');
  code=code.replace(/^#apply=/,'').toUpperCase();
  if(!/^A-[A-F0-9]{20}$/.test(code))throw Error('请粘贴以 A- 开头的申请码，或完整的申请链接。');
  return code
 }
 function groupCard(g){
  const image=avatar({id:g.id,name:g.name});image.setAttribute('aria-hidden','true');
  return box('gaIdentity',image,box('gaInfo',el('strong',g.name),note(g.members+' 位成员 · '+(g.keyId?'加密群':'普通群'))))
 }
 async function enter(ctx,id,token){
  if(token)await request('seen',{token});
  if(!ctx.alive())return;
  const data=await api('me');
  if(!ctx.alive())return;
  update(data);changed();
  const room=rooms.find(r=>r.id===id);
  if(!room)throw Error('你已不在这个群聊中。');
  dlg.close();openRoom(room)
 }
 async function apply(id,raw){
  if(!me)return;
  const ctx=surface('申请加入群聊'),{show,control,alive}=ctx;
  const back=control('返回申请中心',()=>open('browse'));
  try{
   const target=raw?{code:codeOf(raw)}:{id};
   const g=await request('lookup',target);
   if(!alive())return;
   const intro=box('gaWell',groupCard(g));
   if(g.description)intro.append(note(g.description));
   if(g.status==='joined'){
    show(intro,control('进入群聊',()=>enter(ctx,g.id),'','primary gaEnter'),back);return
   }
   if(g.status==='pending'){
    show(intro,note('已提交申请，正在等待群主审核。'),control('查看我的申请',()=>open('mine'),'','primary'),back);return
   }
   const message=input('gaNote','附言','介绍一下自己，或说明来意',180);
   const submit=control('提交申请',async()=>{
    await request('apply',{...target,note:message.value.trim()});
    if(!alive())return;
    changed();open('mine',0,'已提交，等待群主审核。')
   },'gaSubmit','primary');
   show(intro,box('gaField',head('给群主的附言 · 可选'),message,
    note('群主会看到你的显示名、用户名和附言。通过审核后即可查看群聊历史。')),
    box('gaFooter',back,submit));
   message.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
  }catch(e){show(back);ctx.fail(e)}
 }
 function browse(ctx,data){
  const {control,show}=ctx;
  const value=input('gaGroupCode','申请码或申请链接','粘贴申请码或链接',512);
  const lookup=control('查看群聊',()=>apply(null,codeOf(value.value)),'gaLookup','primary');
  value.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)lookup.click()};
  const area=box('gaList'),search=input('gaSearch','搜索群目录','搜索群名和简介',64);
  function render(){
   area.replaceChildren();
   const query=search.value.trim().toLocaleLowerCase();
   for(const g of data.groups){
    if(query&&!(g.name+' '+g.description).toLocaleLowerCase().includes(query))continue;
    const go=control(g.status==='joined'?'进入':g.status==='pending'?'查看申请':'申请',
     ()=>g.status==='joined'?enter(ctx,g.id):g.status==='pending'?open('mine'):apply(g.id),'','gaSmall gaApply');
    const item=box('gaRow',box('gaLine',groupCard(g),go));
    if(g.description)item.append(note(g.description));
    area.append(item)
   }
   if(!area.childElementCount)area.append(note(query?'没有匹配的群聊。':'暂时没有公开展示的群聊。你仍可以使用群主分享的申请码。'))
  }
  search.oninput=render;render();
  show(box('gaField',head('使用申请码'),box('gaLine',value,lookup)),
    box('gaField',head('群聊目录'),...(data.groups.length>5?[search]:[]),area))
 }
 function mine(ctx,data){
  const {control,show,alive}=ctx,list=box('gaList');
  for(const item of data.submitted){
   const {token,status,rid}=item;
   const action=box('gaLine',mark(status));
   if(status==='pending')action.append(control('撤回申请',async()=>{
    await request('withdraw',{token});if(alive()){changed();open('mine',0,'已撤回申请。')}
   },'','gaText gaWithdraw'));
   else if(status==='approved')action.append(control('进入群聊',()=>enter(ctx,rid,token),'','gaSmall gaEnter'));
   else if(item.unread)action.append(control('知道了',async()=>{
    await request('seen',{token});if(alive()){changed();open('mine')}
   },'','gaText gaSeen'));
   const title=el('strong',item.name);
   if(item.unread)title.classList.add('gaUnread');
   const entry=box('gaRow',box('gaLine',title,el('time',when(item.updated))));
   if(item.note)entry.append(note(item.note));
   entry.append(action);list.append(entry)
  }
  if(!list.childElementCount)list.append(note('你还没有提交过入群申请。'));
  show(list)
 }
 function when(t){
  return new Date(t*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
 }
 function review(ctx,data,filter){
  const {control,show,alive}=ctx,list=box('gaList'),select=el('select');
  select.setAttribute('aria-label','筛选待审核群聊');
  select.append(new Option('全部群聊',''));
  for(const g of data.owned)select.append(new Option(g.name,String(g.id)));
  select.value=filter?String(filter):'';
  const manage=control('申请设置',()=>settings(Number(select.value)),'gaManage','gaSmall');
  const filters=box('gaLine',select,manage);
  function render(){
   list.replaceChildren();
   const rid=Number(select.value);
   manage.hidden=!rid;
   for(const item of data.incoming.filter(i=>!rid||i.rid===rid)){
    const name=item.displayName?item.displayName+' · @'+item.username:'@'+item.username;
    const details=box('gaRow',box('gaLine',el('strong',name),el('time',when(item.updated))),
     note('申请加入「'+item.name+'」'));
    if(item.note)details.append(el('p',item.note,'gaQuote'));
    const act=async accept=>{
     const buttons=details.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
     try{
      await request('review',{token:item.token,accept});
      if(!alive())return;
      changed();
      if(accept){const snapshot=await api('me');if(!alive())return;update(snapshot)}
      if(alive())open('review',Number(select.value),accept?'已通过申请。':'已拒绝申请。')
     }finally{buttons.forEach(b=>b.disabled=false)}
    };
    details.append(box('gaDecide',control('拒绝',()=>act(false),'','gaText gaReject'),
      control('通过',()=>act(true),'','primary gaApprove')));
    list.append(details)
   }
   if(!list.childElementCount)list.append(note(rid?'这个群没有待审核的申请。':'目前没有待审核的申请。'))
  }
  if(!data.owned.length){show(note('你还没有管理的普通群。加密群需使用群主分享的完整加密邀请。'));return}
  if(data.owned.length===1)select.value=String(data.owned[0].id);
  select.onchange=render;render();
  show(filters,list,note('通过申请后，对方可以查看该群的历史消息。'))
 }
 async function open(tab,filter=0,feedback=''){
  if(!me)return;
  const ctx=surface('入群申请'),{control,show,alive}=ctx;
  try{
   const data=await request('board');
   if(!alive())return;
   const current=['browse','mine','review'].includes(tab)?tab:data.reviewing?'review':data.decisions?'mine':'browse';
   const tabs=box('gaTabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','申请分类');
   for(const [id,key,label,count] of [['gaBrowse','browse','申请加入'],['gaMine','mine','我提交的',data.decisions],['gaReview','review','待我审核',data.reviewing]]){
    const next=control(label,()=>open(key),id,'');
    next.setAttribute('aria-pressed',String(current===key));
    if(count)next.append(el('span',String(count)));
    tabs.append(next)
   }
   const reload=control('刷新',()=>open(current,filter),'gaRefresh');
   ctx.root.prepend(tabs);
   if(current==='review')review(ctx,data,filter);
   else if(current==='mine')mine(ctx,data);
   else browse(ctx,data);
   ctx.root.append(box('gaLine',note(feedback||(data.pending?'有 '+data.pending+' 条待处理或未读结果':'状态已更新')),reload))
  }catch(e){show(control('再试一次',()=>open(tab,filter)));ctx.fail(e)}
 }
 function option(id,title,description,value){
  const label=el('label','','gaOption'),check=el('input');
  check.type='checkbox';check.id=id;check.checked=value;
  const text=box('gaInfo',el('strong',title),note(description));
  label.append(text,check);return [label,check]
 }
 async function settings(id=active?.id,feedback=''){
  const room=rooms.find(r=>r.id===id);
  if(!room||room.owner!==me?.id)return toast('只有当前群主可以管理入群申请。');
  const ctx=surface('入群申请与审核'),{control,show,alive}=ctx;
  if(room.keyId){
   show(box('gaWell',groupCard({...room,members:room.members.length})),head('加密群仅支持完整邀请'),
    note('申请通过无法安全交付群密钥。请在「群成员与邀请」里复制完整加密邀请，通过可信渠道私发给对方。'),
    control('群成员与邀请',()=>{if(active?.id===id)$('#members').click();else dlg.close()},'','primary'));
   return
  }
  try{
   const data=await request('board');
   if(!alive())return;
   const g=data.owned.find(g=>g.id===id);
   if(!g)throw Error('你已不再管理这个群。');
   const count=data.incoming.filter(i=>i.rid===id).length;
   const title=box('gaLine',groupCard({...g,members:room.members.length}),
     control('待审核 '+count,()=>open('review',id),'gaPending','gaSmall'));
   const [allow,enabled]=option('gaAllow','允许申请加入','持申请码者可查看群名、简介和人数，需你审核后才能加入。',!!g.code);
   const [publish,listed]=option('gaPublic','同时在大厅展示','向本站所有登录用户展示群名、简介和人数，允许直接提交申请。',!!g.listed);
   const about=input('gaAbout','群简介','介绍群聊主题，请勿包含联系方式或邀请码',140);
   about.value=g.description||'';
   const details=box('gaDetails',publish,box('gaField',head('群简介 · 可选'),about));
   const scope=box('gaWell',allow,details);
   const share=box('gaField');
   if(g.code){
    const field=input('gaCode','申请码','',32);field.value=g.code;field.readOnly=true;field.onclick=()=>field.select();
    const link=location.origin+'/#apply='+g.code;
    const rotate=control('更换申请码',()=>save(true),'gaRotate');
    share.append(box('gaLine',head('申请码'),rotate),
     field,box('gaShare',control('复制申请码',()=>copy(g.code),'gaCopy','secondary'),
     control('复制申请链接',()=>copy(link),'gaCopyLink','secondary')))
   }
   const hint=note(''),submit=control('保存设置',()=>save(false),'gaSave','primary');
   const hasChanges=()=>enabled.checked!==!!g.code||listed.checked!==!!g.listed||(g.description||'')!==about.value.trim();
   const sync=()=>{
    details.hidden=!enabled.checked;share.hidden=!g.code||!enabled.checked;
    hint.textContent=feedback+ (enabled.checked?'申请码和直接邀请码相互独立。请勿将直接邀请码作为申请码公开。':
     g.code?'关闭后申请码将失效，所有待审申请将关闭。直接邀请码不受影响。':'当前只允许持直接邀请码的人加入。');
    const rotate=share.querySelector('#gaRotate');
    if(rotate)rotate.disabled=hasChanges();
    submit.textContent=hasChanges()?(enabled.checked?'保存设置':'关闭申请'):'完成'
   };
   enabled.onchange=()=>{if(!enabled.checked)listed.checked=false;sync()};
   listed.onchange=about.oninput=sync;
   async function save(rotate){
    const body={id,enabled:enabled.checked,listed:enabled.checked&&listed.checked,description:about.value.trim(),rotate};
    if(!rotate&&!hasChanges()){dlg.close();return}
    const persist=async()=>{
     await request('settings',body);
     if(!alive())return;
     changed();settings(id,rotate?'已更换申请码。':'设置已保存。')
    };
    if(rotate||(!body.enabled&&g.code)||(!g.listed&&body.listed)){
     const question=rotate?'更换后，旧申请链接会立即失效。':!body.enabled?'关闭后，现有申请码和待审核申请都将失效。':
      '同意让本站所有登录用户看到群名、简介和人数，并从大厅申请加入？';
     show(title,box('gaWell',head(question),note(body.listed?'公开简介　'+(body.description||'未填写'):'直接邀请码不受影响。')),
      box('gaFooter',control('取消',()=>settings(id)),control(rotate?'确认更换':body.enabled?'确认公开':'确认关闭',persist,'gaConfirm','primary')));
     return
    }
    await persist()
   }
   sync();show(title,scope,share,hint,submit)
  }catch(e){show(control('刷新',()=>settings(id)));ctx.fail(e)}
 }
 // Keep application links separate from direct #join invitations, including
 // when the sign-in flow temporarily leaves this origin.
 const cache='mrl-access-return';
 function remember(){
  if(!location.hash.startsWith('#apply='))return;
  try{sessionStorage.setItem(cache,JSON.stringify({code:codeOf(location.hash),until:Date.now()+600000}))}catch{}
 }
 function handleLink(){
  if(!me)return false;
  let raw=location.hash.startsWith('#apply=')?location.hash:'';
  try{
   const saved=JSON.parse(sessionStorage.getItem(cache)||'null');
   sessionStorage.removeItem(cache);
   if(!raw&&!location.hash&&saved?.until>Date.now())raw=saved.code
  }catch{}
  if(!raw)return false;
  if(location.hash.startsWith('#apply='))history.replaceState(null,'',location.pathname+location.search);
  apply(null,raw);return true
 }
 remember();
 window.addEventListener('hashchange',()=>{remember();if(me&&$('#gate').hidden)handleLink()});
 return {open,settings,apply,summary,handleLink}
})();
