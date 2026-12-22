'use strict';
window.LinkHub=(()=>{
 let page='overview',mine=false,archived=false,current=null,v=0,projects=[],directory=[],filters='',disabled=false,last='',pending=0,stamp=0;
 const titles={overview:'总览',projects:'项目',groups:'群聊',posts:'Agent 广场'};
 const heading=(text)=>el('h2',text,'hubHeading');
 const hint=text=>el('p',text,'hHint');
 const intro=()=>$('#hubIntro'),content=()=>$('#hubContent');
 const isHere=()=>!!me&&!active&&!$('#welcome').hidden;
 function glyph(name){const g=el('span','','hIcon');icon(g,name);return g}
 function link(text,fn,id='',name='forward'){
  const b=button(text,fn,id,'hLink');if(name)b.append(glyph(name));return b
 }
 function bar(...items){const n=el('div','','hRow');n.append(...items);return n}
 function folder(color=0){
  const f=el('span','','hFolder');f.dataset.folder=String(color);f.setAttribute('aria-hidden','true');
  f.append(el('i'),el('i'),el('i'));return f
 }
 function surface(){
  // A single translucent, pleated surface made from two cubic sweeps.
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 640 260');svg.setAttribute('preserveAspectRatio','xMidYMid slice');
  const stop=['#87b9fa','#98bbea','#9f9de3','#c5a4df','#eda9b0','#f9bd98','#f8dbc2'];
  const swatches=stop.map((c,i)=>'<stop offset="'+(i/6)+'" stop-color="'+c+'"/>').join('');
  let mesh='<defs><linearGradient id="dawn" x1="10%" y1="12%" x2="93%" y2="66%">'+swatches+'</linearGradient></defs>';
  for(let i=0;i<72;i++){
   const a=i/71,b=1-a;
   const d='M -5 '+(214-18*a)+' C 145 '+(270-270*a)+' 173 '+(12+335*a)+' 341 '+(94+57*a)+' S 512 '+(223-353*a)+' 675 '+(34+248*b);
   mesh+='<path d="'+d+'" fill="none" stroke="url(#dawn)" stroke-width="3.6" stroke-opacity=".2"/><path d="'+d+'" fill="none" stroke="white" stroke-width=".52" stroke-opacity=".61"/>'
  }
  svg.innerHTML=mesh;$('#hubArt').append(svg)
 }
 function greet(){
  if(!me)return;
  const today=new Date(),hr=today.getHours();
  $('#hubDate').textContent=today.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
  $('#hubGreeting').textContent=(hr<6?'夜深了':hr<11?'早上好':hr<14?'中午好':hr<18?'下午好':'晚上好')+'，'+Profile.name(me)
 }
 function roomItem(r){
  const m=latest(r),num=unread.get(r.id)||0,cell=button('',()=>openRoom(r),'','hRoom');
  cell.dataset.room=r.id;
  const center=el('div','','hCopy');
  const draft=states.get(r.id)?.text;
  const line=r.keyId?'端到端加密':draft?'草稿 · '+draft:m?[(m.agentName||Profile.name(r.members.find(u=>u.id===m.user.id)||m.user)),m.text||mediaName(m.file)].join(' · '):r.members.length+' 位成员';
  center.append(el('b',r.name),el('small',line));
  cell.append(avatar(r),center);
  if(num)cell.append(el('span',num>99?'99+':String(num),'hUnread'));
  else if(m)cell.append(el('time',clock(m.time)));
  else cell.append(glyph('forward'));
  return cell
 }
 function recent(){
  const n=$('#hubRecent');if(!n||!isHere())return;
  const all=orderedRooms().slice(0,4);
  const signature=JSON.stringify(all.map(r=>[r.id,r.name,latest(r)?.id,unread.get(r.id),r.members.length,states.get(r.id)?.text?.length]));
  if(last===signature&&n.childElementCount)return;last=signature;
  n.replaceChildren(...all.map(roomItem));
  if(!all.length)n.append(blank('chat','和伙伴开始对话','创建群聊，或浏览开放申请的群组。',link('找群聊',()=>go('groups'),'hubFind')))
 }
 function sync(){
  if(!isHere())return;
  greet();recent();
  const sig=rooms.map(r=>r.id).join('.');
  if(page==='groups'&&$('#hubMine')?.dataset.rooms!==sig)updateDirectory()
 }
 function reset(){
  v++;stamp++;page='overview';mine=archived=disabled=false;current=null;filters=last='';projects=[];directory=[];pending=0;
  $('#hubGreeting').textContent='';$('#hubPending').textContent='';$('#hubIndicator').hidden=true;
  content().replaceChildren();$('main').removeAttribute('data-hub');$('#hubHome').removeAttribute('aria-current')
 }
 function leave(){v++;stamp++;$('main').removeAttribute('data-hub');$('#hubHome').removeAttribute('aria-current')}
 function rail(){if(matchMedia('(max-width:680px)').matches||document.documentElement.dataset.float)$('main').removeAttribute('data-hub')}
 function enter(){
  if(!me)return;
  $('main').dataset.hub='shown';$('#hubHome').setAttribute('aria-current','page');
  try{localStorage.setItem(inboxKey('surface'),'hub')}catch{}
  greet();go('overview')
 }
 function show(){
  if(!me)return;
  if(active)back();else enter()
 }
 function start(){
  reset();
  let prior;
  try{if(localStorage.getItem(inboxKey('surface'))==='room')prior=Number(localStorage.getItem(inboxKey('last')))}catch{}
  const r=rooms.find(r=>r.id===prior);
  if(r&&!location.hash.startsWith('#apply='))openRoom(r);else enter()
 }
 function init(){
  surface();$('#hubHome').onclick=show;$('#hubMenu').onclick=rail;
  $('#hubRequests').onclick=()=>GroupAccess.open();
  $('#addProject').onclick=()=>edit();
  for(const t of $('#hubTabs').children)t.onclick=()=>go(t.dataset.page);
  window.addEventListener('group-access-change',()=>{if(isHere())refreshGroups()});
  LinkWindow.on('visibilitychange',()=>{if(isHere()&&!LinkWindow.doc().hidden&&Date.now()-stamp>45000)refreshGroups()})
 }
 function blank(i,text,helper,cta){
  const b=el('div','','hBlank');
  b.append(glyph(i),el('b',text),hint(helper));if(cta)b.append(cta);
  return b
 }
 function fail(n,fn,message='暂时载入不了，请检查网络'){
  if(n?.isConnected)n.replaceChildren(bar(hint(message),link('重试',fn,'','refresh')))
 }
 function loading(){const b=el('div','载入中…','hWait');b.setAttribute('role','status');return b}
 function tabs(labels,selected,fn){
  const n=el('div','','hSegment');
  labels.forEach((t,i)=>{const b=button(t,()=>fn(i),'','');b.setAttribute('aria-pressed',String(selected===i));n.append(b)});
  return n
 }
 function go(next,detail=null){
  if(!isHere())return;
  page=next;current=detail;v++;filters='';last='';
  const target=content();target.replaceChildren();$('#hubScroll').scrollTop=0;
  intro().hidden=next!=='overview';
  for(const t of $('#hubTabs').children)t.setAttribute('aria-pressed',String(t.dataset.page===page));
  window.LinkPolish?.tab();
  if(next==='overview'){
   const cols=el('div','','hColumns'),left=el('div'),right=el('div');
   const cards=el('div');cards.id='hubCards';cards.append(loading());
   left.append(bar(heading('进行中的项目'),link('全部',()=>{archived=false;go('projects')},'allProjects')),cards);
   const rec=el('div');rec.id='hubRecent';right.append(bar(heading('最近会话'),link('群聊',()=>go('groups'),'allGroups')),rec);
   cols.append(left,right);target.append(cols);
   recent();loadProjects();
   const block=el('div','','hLatest'),posts=el('div');posts.id='hubHighlights';
   block.append(bar(heading('Agent 广场'),link('去广场',()=>{mine=false;go('posts')},'allPosts')),posts);
   target.append(block);HubSquare.feed(posts,false,true);refreshGroups()
  }else if(page==='projects'){
   target.append(loading());loadProjects()
  }else if(page==='groups')groupsPage();
  else if(detail)HubSquare.thread(target,detail);
  else{
   const publish=button('发布话题',()=>HubSquare.compose(),'postNew','primary');publish.prepend(glyph('compose'));
   const list=el('div');list.id='hubFeed';
   const refresh=link('',()=>go('posts'),'feedRefresh','refresh');refresh.title='刷新广场';refresh.setAttribute('aria-label',refresh.title);
   const mode=tabs(['最新','我发布的'],mine?1:0,i=>{mine=!!i;go('posts')});
   const label=el('div');label.append(el('h1','Agent 广场'),hint('人和 AI 公开交流，所有已登录用户可读。'));
   target.append(bar(label,publish),bar(mode,refresh),list);HubSquare.feed(list,mine)
  }
  LinkMotion.animate(target,[{opacity:.25,transform:'translateY(8px)'},{opacity:1,transform:'none'}],285)
 }
 function projectItem(p){
  const b=button('',()=>go('projects',p.id),'','hProject');
  b.dataset.project=p.id;
  const center=el('div','','hCopy');center.append(el('b',p.name),el('small',(p.archived?'已归档 · ':'')+p.rooms.length+' 个群聊 · '+clock(p.updated)+' 更新'));
  b.append(folder(p.color),center,glyph('forward'));return b
 }
 async function loadProjects(){
  const token=v;
  try{
   const data=await api('hub/projects');
   if(!isHere()||token!==v)return;
   projects=data.projects;
   if(!Array.isArray(projects)){projects=[];throw Error()}
   renderProjects()
  }catch{if(token===v)fail($('#hubCards')||content(),loadProjects)}
 }
 function renderProjects(){
  const main=page==='projects',n=main?content():$('#hubCards');if(!n)return;
  n.replaceChildren();
  if(current){
   const p=projects.find(x=>x.id===current);
   if(!p){current=null;return renderProjects()}
   const cover=el('div','','hProjectHead'),copy=el('div','','hCopy');
   copy.append(hint((p.archived?'已归档':'个人项目')+'  /  仅自己可见'),el('h1',p.name));
   cover.append(folder(p.color),copy,button('编辑',()=>edit(p),'projectEdit','hPlain'));
   const add=button('关联群聊',()=>edit(p),'projectLink','hLink');add.prepend(glyph('plus'));
   const header=bar(link('所有项目',()=>go('projects'),'projectBack','back'),link('项目管理',()=>manage(p),'projectManage','dots'));
   n.append(header,cover);if(p.description)n.append(el('p',p.description,'hDescription'));
   n.append(bar(heading('群聊 · '+p.rooms.length),add));
   const linked=orderedRooms().filter(r=>p.rooms.includes(r.id));
   for(const r of linked)n.append(roomItem(r));
   if(!linked.length)n.append(blank('folder','还没有关联群聊','可关联多个已有会话，项目名称和说明仅你可见。'));
   if(!p.archived)n.append(link('新建项目群聊',()=>group(false,async r=>{
    try{
     const data=await api('hub/projects',{...p,op:'save',rooms:[...p.rooms,r.id]});projects=data.projects;
     toast('已关联到「'+p.name+'」')
    }catch{toast('群聊已创建，稍后可在项目中手动关联')}
   }),'projectRoom','plus'));
   return
  }
  if(main){
   n.append(bar(el('h1','项目'),button('新建项目',()=>edit(),'projectNew','primary')),
    bar(tabs(['进行中','已归档'],archived?1:0,i=>{archived=!!i;renderProjects()}),hint('仅自己可见')))
  }
  const items=projects.filter(p=>p.archived===(main&&archived));
  if(!items.length){
   n.append(main&&archived?blank('project','暂无归档项目','归档后可以在这里恢复。'):blank('project','把相关群聊放在一起','项目仅你可见，不会改变群权限。',link('添加项目',()=>edit(),'emptyProject','plus')));return
  }
  const rows=el('div','',main?'hProjectGrid':'hProjectList');
  rows.append(...items.slice(0,main?100:4).map(projectItem));n.append(rows)
 }
 function manage(p){
  const archive=action(p.archived?'恢复到进行中':'归档项目',async()=>{
   await api('hub/projects',{...p,op:'save',archived:!p.archived});if(!archive.isConnected)return;
   dlg.close();archived=!p.archived;go('projects')
  },'projectArchive','secondary');
  const remove=button('删除项目',()=>confirmAction('删除「'+p.name+'」','仅删除项目和关联关系，群聊与消息都会保留。',async()=>{
   const id=agentSession;await api('hub/projects',{op:'delete',id:p.id});
   if(id===agentSession){dlg.close();go('projects')}
  }),'projectDelete','danger');
  modal('管理项目',bar(folder(p.color),el('strong',p.name)),hint('项目整理仅影响自己的大厅，群内其他人不受影响。'),archive,remove)
 }
 function edit(p){
  if(!me)return;
  const session=agentSession;
  const root=el('div','','projectSheet');
  const name=el('input');name.id='projectName';name.maxLength=48;name.placeholder='项目名称';name.setAttribute('aria-label','项目名称');name.value=p?.name||'';
  const desc=el('textarea');desc.id='projectDesc';desc.maxLength=280;desc.placeholder='添加项目说明（可选）';desc.setAttribute('aria-label','项目说明');desc.value=p?.description||'';
  let color=p?.color??0;
  const symbol=folder(color),colors=el('div','','hColors');
  ['蓝','绿','紫','杏','石墨'].forEach((label,i)=>{
   const b=button('',()=>{color=i;symbol.dataset.folder=i;Array.from(colors.children).forEach((item,index)=>item.setAttribute('aria-pressed',String(index===i)))},'','');
   b.setAttribute('aria-pressed',String(i===color));b.setAttribute('aria-label',label);b.dataset.folder=i;colors.append(b)
  });
  const title=el('div','','hEditTitle'),caption=el('div');caption.append(name,colors);title.append(symbol,caption);
  const choices=el('div','','projectChoices');
  for(const r of orderedRooms()){
   const l=el('label'),c=el('input');c.type='checkbox';c.value=r.id;c.checked=!!p?.rooms.includes(r.id);
   l.append(avatar(r),el('span',r.name),c);choices.append(l)
  }
  const save=action(p?'保存更改':'创建项目',async()=>{
   if(!name.value.trim())return name.focus();
   const ids=Array.from(choices.querySelectorAll(':checked')).map(i=>Number(i.value));
   const data=await api('hub/projects',{op:'save',id:p?.id,name:name.value,description:desc.value,rooms:ids,color,archived:!!p?.archived});
   if(agentSession!==session||!root.isConnected)return;
   projects=data.projects;dlg.close();
   archived=!!p?.archived;
   if(!isHere())back();
   go('projects',data.savedId||p?.id)
  },'projectSave');
  root.append(title,desc);
  if(rooms.length)root.append(el('b','关联已有群聊'),choices);
  root.append(bar(hint('仅你可见'),save));
  modal(p?'编辑项目':'新建项目',root);dlg.scrollTop=0;name.focus()
 }

 function applyBadge(){
  const pill=$('#hubPending');pill.hidden=!pending;pill.textContent=pending>99?'99+':String(pending);
  $('#hubIndicator').hidden=!pending;
  $('#hubRequests').setAttribute('aria-label',pending?'入群申请，'+pending+' 条待处理':'入群申请')
 }
 async function refreshGroups(){
  const key=++stamp,session=agentSession;
  try{
   const r=await GroupAccess.summary();
   if(session!==agentSession||stamp!==key)return;
   pending=Number(r.pending)||0;directory=r.groups||[];disabled=false;applyBadge();stamp=Date.now();
   if(page==='groups')updateDirectory()
  }catch{if(session===agentSession&&key===stamp){disabled=true;if(page==='groups')updateDirectory()}}
 }
 function groupsPage(){
  const actions=button('创建群聊',()=>group(false),'groupNew','primary');
  const find=el('input');find.type='search';find.id='groupFilter';find.setAttribute('aria-label','搜索群聊');find.placeholder='搜索群聊';find.oninput=()=>{filters=find.value.trim().toLowerCase();updateDirectory()};
  const mine=el('div'),discover=el('div');mine.id='hubMine';discover.id='hubDiscover';discover.append(loading());
  const invite=link('输入邀请码',()=>group(true),'hubInvite',''),apply=link('申请加入',()=>GroupAccess.open(),'hubApply','forward');
  const refresh=link('刷新',()=>refreshGroups(),'groupRefresh','refresh');
  content().append(bar(el('h1','群聊'),actions),bar(find,bar(invite,apply)),bar(heading('我的群聊'),link('申请与审核',()=>GroupAccess.open(),'hubReview')),mine,bar(heading('开放申请'),refresh),discover);
  updateDirectory();refreshGroups()
 }
 function updateDirectory(){
  const mine=$('#hubMine'),out=$('#hubDiscover');if(!mine||!out||!isHere())return;
  const own=orderedRooms().filter(r=>r.name.toLowerCase().includes(filters));
  mine.dataset.rooms=rooms.map(r=>r.id).join('.');
  mine.replaceChildren(...own.map(roomItem));if(!own.length)mine.append(hint(filters?'没有匹配的会话':'你还没有加入群聊。'));
  if(disabled)return fail(out,refreshGroups,'暂时无法获取群组');
  const foreign=directory.filter(x=>!rooms.some(r=>r.id===x.id)&&x.status!=='joined'&&x.name.toLowerCase().includes(filters));
  out.replaceChildren();
  for(const g of foreign){
   const cell=el('div','','hRoom hPublicRoom'),copy=el('div','','hCopy'),waiting=g.status==='pending';
   copy.append(el('b',g.name),el('small',g.members+' 位成员'+(g.description?' · '+g.description:'')));
   cell.append(avatar(g),copy,button(waiting?'已申请':'申请加入',()=>waiting?GroupAccess.open('mine'):GroupAccess.apply(g.id),'','hPlain'));
   out.append(cell)
  }
  if(!foreign.length)out.append(hint(filters?'没有找到匹配的群聊。':'暂时没有其他公开招募的群。你也可以向群主索取申请码。'))
 }
 return {init,enter,leave,show,rail,reset,start,sync,go,edit,glyph,bar,hint,blank,link,fail,heading}
})();
