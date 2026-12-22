'use strict';
// Only the frame changes. The existing timeline, drafts, cursor and room keys
// stay in the chat application. Never send message data to the window bridge.
window.FloatLink=(()=>{
 const root=document.documentElement;
 const defaults={surface:'pin',corner:'br',size:'medium',pin:true,alerts:true,detail:false,seconds:5,motion:true};
 const key=id=>'mrl-float-v1:'+id;
 const native=()=>typeof desktop()?.float_mode==='function';
 const ready=()=>!!me&&$('#gate').hidden&&!$('main').hidden&&!$('main').inert;
 const reduced=()=>LinkMotion.reduced||!config.motion;
 let config={...defaults},owner=null,state='full',serial=0,queue=Promise.resolve(),timer;
 let frame,capsule,expand,title,description,badge,target,lastMessage=0,focusWas,progress,animation;
 let parked,flight,countMotion,carrier,returnPoint,settle;
 const collapsed=mode=>mode==='mini'||mode==='alert';
 function preferences(id){
  if(owner===id)return config;
  const out={...defaults};
  let stored;
  try{stored=JSON.parse(localStorage.getItem(key(id)))}catch{}
  for(const [k,v] of Object.entries(out)){
   const choices={surface:['pin','window'],corner:['tl','tr','bl','br'],size:['small','medium','large'],seconds:[3,5,10]}[k];
   if(choices?choices.includes(stored?.[k]):typeof stored?.[k]===typeof v)out[k]=stored[k]
  }
  owner=id;config=out;LinkWindow.labels(native(),config.surface);return out
 }
 const icons={
  restore:'M15 4h5v5m0-5-6 6M4 15v5h5m-5 0 6-6M4 9V4h5m6 16h5v-5',
  shrink:'M5 12h14',
  options:'M4 7h4m5 0h7M4 17h8m5 0h3M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  close:'M6 6l12 12M6 18 18 6'
 };
 function control(id,label,shape,action){
  const b=button('',action,id,'fl-control');b.title=label;b.setAttribute('aria-label',label);
  b.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[shape]+'"/></svg>';
  return b
 }
 function halo(){
  const ring=el('span','','fl-halo');ring.setAttribute('aria-hidden','true');ring.append($('#logo').content.cloneNode(true));return ring
 }
 function branding(){
  const brand=el('span','MakeRealm','fl-brand');brand.append(el('b',' Link'));return brand
 }
 function total(){return rooms.reduce((n,r)=>n+(unread.get(r.id)||0),0)}
 function refresh(){
  if(state!=='mini'&&state!=='alert')return;
  if(!ready()||owner!==me.id)return reset();
  const n=total(),count=n>99?'99+':String(n);
  const changed=badge.hidden||badge.textContent!==count;
  badge.hidden=!n;badge.textContent=count;
  if(n&&changed&&!reduced()){
   countMotion?.cancel();
   countMotion=LinkMotion.animate(badge,[{opacity:.45,transform:'translateY(3px) scale(.88)'},{opacity:1,transform:'none'}],210)
  }
  const room=target&&rooms.find(r=>r.id===target);
  if(!room)target=null;
  if(state==='alert'&&(!target||!unread.get(target)))return change('mini');
  if(state==='alert'&&room.keyId){title.textContent='收到新消息';description.textContent='展开查看'}
  expand.setAttribute('aria-label',(n?count+' 条未读，':'')+'展开聊天')
 }
 function clearAlert(){
  clearTimeout(timer);target=null;lastMessage=0;animation?.cancel();
  title.textContent='';description.textContent=''
 }
 // Serialize native resizes. A stale completion can never redraw a new
 // account, override a later user action or revive a dismissed alert.
 function bridge(next,rev,wasNative,glide){
  if(!wasNative)return Promise.resolve(true);
  const {corner,pin,size}=config;
  queue=queue.then(async()=>{
   if(rev!==serial)return false;
   try{
    // Older installations implement only the immediate, four-argument method.
    const api=desktop(),method=glide&&api.float_glide?'float_glide':'float_mode';
    const r=await api[method](next,corner,pin,size);
    if(rev!==serial)return false;
    if(!r?.ok||r.state!==next)throw Error(r?.error||'无法切换悬浮窗，请稍后重试。');
    return true
   }catch(e){
    if(rev!==serial)return false;
    if(next!=='full')change('full');
    if(ready())toast(e.message||'无法连接桌面窗口，请稍后重试。');
    return false
   }
  });
  return queue
 }
 function stopFlight(){
  const current=flight;flight=null;
  if(!current)return;
  current.forEach(job=>job.cancel());
  frame.classList.remove('fl-moving','fl-carry','fl-sizing')
 }
 function bounds(){
  const node=state==='full'&&!frame.classList.contains('fl-moving')?$('main'):frame;
  const box=node.getBoundingClientRect();
  const logo=frame.classList.contains('fl-carry')?carrier:
   $(state==='full'?'aside .mark':state==='open'?'#floatBar .fl-halo':'#floatExpand .fl-halo');
  const mark=logo.getBoundingClientRect();
  const pose=mark.width&&mark.x>=0&&mark.x<innerWidth?
   'translate('+(mark.x-box.x)+'px,'+(mark.y-box.y+(mark.height-mark.width)/2)+'px) scale('+(mark.width/32)+')':null;
  return {box,pose,radius:Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius)||0,box.height/2)}
 }
 // A shorter line after rewrapping can hide the sliver of the original first
 // row. Preserve it for the return trip only while this exact view is untouched.
 function capture(){
  const view=window.LinkReading?.capture(),last=returnPoint?.view;
  if(view&&last&&['room','term','top','id','offset','end'].every(k=>last[k]===view[k]))
   return returnPoint.anchor;
  return view
 }
 function restore(anchor){
  if(!anchor||!window.LinkReading?.restore(anchor))return;
  if(state==='open')returnPoint={anchor,view:window.LinkReading.capture()}
 }
 function moved(){
  returnPoint=null;
  if(settle)settle.anchor=null
 }
 function resized(){
  if(!settle)return;
  clearTimeout(settle.timer);
  settle.timer=setTimeout(()=>finishResize(true),100)
 }
 function finishResize(apply=false){
  if(!settle)return;
  clearTimeout(settle.timer);
  if(apply)restore(settle.anchor);
  frame.classList.remove('fl-layout');settle=null
 }
 // Move the actual clipping surface. Its contents lay out once at their final
 // width, so wrapping, scroll offsets and hit testing stay in real CSS pixels.
 // Sampling before cancellation also makes a reversal start on the visible edge.
 function morph(from,prev,next,useDesktop){
  const jobs=flight=[];
  const run=(node,keys,ms,delay=0,curve)=>{
   const job=LinkMotion.animate(node,keys,ms,delay,curve);
   if(job)jobs.push(job)
  };
  const mini=collapsed(next),notice=mini&&collapsed(prev);
  const ms=notice?200:mini?260:300,curve='cubic-bezier(.24,.74,.22,1)';
  const dest=bounds();
  if(next!=='full')frame.classList.add('fl-sizing');
  // Only the public M mark travels. It remains sharp throughout and does not
  // require a snapshot of the outgoing room, account or message history.
  if(prev!==next&&from.pose&&dest.pose&&(!useDesktop||next!=='full'&&prev!=='full')){
   frame.classList.add('fl-carry');
   run(carrier,[{transform:from.pose},{transform:dest.pose}],ms,0,curve)
  }
  if(!useDesktop){
   frame.classList.add('fl-moving');
   const {box:to,radius}=dest,a=from.box;
   const x=next==='full'||config.corner[1]==='l'?'left':'right';
   const y=next==='full'||config.corner[0]==='t'?'top':'bottom';
   const shape=(b,r)=>({width:b.width+'px',height:b.height+'px',borderRadius:r+'px',
    transform:'translate('+(b[x]-to[x])+'px,'+(b[y]-to[y])+'px)'});
   run(frame,[shape(a,from.radius),shape(to,radius)],ms,0,curve)
  }
  if(prev!==next){
   // No message snapshots are made. Content vanishes immediately on collapse.
   const fade=[{opacity:0},{opacity:1}];
   if(mini){
    run(capsule,fade,notice?135:145,notice?30:90)
   }else{
    if(next==='open')run($('#floatBar'),fade,145,30);
    run($('main'),fade,195,70)
   }
  }
  const finish=()=>{if(flight===jobs)stopFlight()};
  Promise.allSettled(jobs.map(job=>job.finished)).then(finish)
 }
 function change(next,instant=false,initial=null){
  if(next!=='full'&&(!ready()||dlg.open))return Promise.resolve(false);
  const prev=state,rev=++serial;
  if(next!=='full')preferences(me.id);
  const useDesktop=next==='full'?root.hasAttribute('data-float-native'):native();
  const pip=LinkWindow.attached();
  const glide=!pip&&!instant&&ready()&&!reduced()&&LinkMotion.enabled();
  const from=glide?bounds():null;
  if(!collapsed(prev)&&ready()&&!instant)parked=initial||settle?.anchor||capture();
  finishResize();stopFlight();returnPoint=null;
  if(next!=='alert')clearAlert();
  frame.classList.add('fl-layout');
  state=next;
  if(next==='full'){
   // The returning grid must use its final rail width on the very first
   // measurement, rather than animating from the compact 100% sidebar.
   if(glide&&!useDesktop)frame.classList.add('fl-moving');
   for(const name of ['float','floatCorner','floatSize','floatNative','floatStill'])delete root.dataset[name];
   if(pip)LinkWindow.release();
   badge.hidden=true;badge.textContent='';expand.setAttribute('aria-label','展开聊天');
   if(focusWas&&ready()&&active)setFocusView(true);
   focusWas=false
  }else{
   if(prev==='full'){
    focusWas=$('main').classList.contains('focusView');
    if(focusWas)setFocusView(false)
   }
   root.dataset.float=next;root.dataset.floatCorner=config.corner;root.dataset.floatSize=config.size;
   root.toggleAttribute('data-float-native',useDesktop);
   root.toggleAttribute('data-float-still',reduced());
   if(pip)LinkWindow.adjust(next,config.size);
   if(next==='mini'||next==='alert'){
    $('#toast').hidden=true;
    if(prev==='full'||prev==='open')for(const video of LinkWindow.doc().querySelectorAll('main video'))video.pause();
    refresh()
   }
  }
  if(next==='mini'&&prev!=='alert')expand.focus({preventScroll:true});
  else if(next==='open')$('#floatShrink').focus({preventScroll:true});
  else if(next==='full'&&ready())$(active?'#floatQuick':'#floatHome')?.focus({preventScroll:true});
  if(glide)morph(from,prev,next,useDesktop);
  if(!collapsed(next)&&!instant){
   restore(parked);
   if(useDesktop||pip){
    // Client dimensions settle asynchronously, after the native acknowledgement.
    settle={anchor:parked,timer:setTimeout(()=>finishResize(true),500)}
   }
   parked=null
  }
  if(!collapsed(next))void $('#room').offsetWidth;
  if(!settle)frame.classList.remove('fl-layout');
  return bridge(next,rev,useDesktop,glide)
 }
 function reset(){
  LinkWindow.cancel();
  clearAlert();finishResize();stopFlight();parked=returnPoint=null;countMotion?.cancel();
  if(state!=='full')change('full',true);
  owner=null;config={...defaults}
 }
 async function open(){
  if(!ready()||owner!==me.id)return reset();
  const room=target&&rooms.find(r=>r.id===target),messageId=lastMessage;
  if(!await change('open')||!room||!ready()||owner!==me.id||state!=='open')return;
  moved();
  try{
   if(window.LinkRevealAlert)await window.LinkRevealAlert(room.id,messageId);
   else if(active?.id!==room.id)await openRoom(room);
   else jumpUnread()
  }catch(e){if(ready()&&owner===me.id)toast(e)}
 }
 function launch(){
  if(!ready()||dlg.open||state!=='full')return;
  const session=agentSession,uid=me.id;
  preferences(uid);
  if(native())return change('mini');
  if(!LinkWindow.canPin()||config.surface==='window'&&!LinkWindow.standalone){
   if(LinkWindow.standalone)return settings();
   return LinkWindow.popup(config.size)
  }
  const valid=()=>session===agentSession&&ready()&&me.id===uid&&!dlg.open&&state==='full';
  return LinkWindow.launch(config.size,valid,capture,anchor=>change('open',false,anchor),()=>{
   if(LinkWindow.attached())change('full')
  })
 }
 function toggle(){
  if(!ready()||dlg.open)return;
  if(state==='full')return launch();
  if(state==='mini'||state==='alert')open();
  else change('mini')
 }
 function notify(id,message){
  if(!ready()||owner!==me.id||!config.alerts||dlg.open||(state!=='mini'&&state!=='alert'))return;
  const room=rooms.find(r=>r.id===id);
  if(!room||!unread.get(id)||!message?.user||!incomingMessage(message)||(message.roomId!=null&&message.roomId!==id))return;
  if(target===id&&lastMessage&&message.id<=lastMessage)return;
  target=id;lastMessage=message.id;
  // No room name, author, filename or text in count-only mode or encrypted rooms.
  const detail=config.detail&&!room.keyId&&!message.locked&&!message.encrypted;
  title.textContent=detail?room.name:'收到新消息';
  description.textContent=detail?(message.ai?messageAuthor(message,room)+'：':'')+(message.text?.trim().replace(/\s+/g,' ').slice(0,72)||'收到一份附件'):'展开查看';
  if(state==='mini')change('alert');else refresh();
  clearTimeout(timer);animation?.cancel();
  if(!reduced())animation=LinkMotion.animate(progress,[{transform:'scaleX(1)'},{transform:'scaleX(0)'}],config.seconds*1000,0,'linear');
  timer=setTimeout(()=>{if(state==='alert')change('mini')},config.seconds*1000)
 }
 function init(){
  if(capsule)return;
  capsule=el('div');capsule.id='floatCapsule';
  expand=button('',open,'floatExpand','');
  const lines=el('span','','fl-lines');
  title=el('strong');description=el('span');lines.setAttribute('aria-live','polite');
  lines.append(title,description);
  badge=el('span','','fl-count');badge.hidden=true;
  expand.append(halo(),branding(),lines,badge);
  const restore=control('floatRestoreMini','还原主窗口','restore',()=>change('full'));
  const dismiss=control('floatDismiss','收起提醒','close',()=>{change('mini');expand.focus({preventScroll:true})});
  progress=el('span','','fl-timer');
  capsule.append(expand,restore,dismiss,progress);
  const bar=el('div');bar.id='floatBar';bar.setAttribute('role','group');bar.setAttribute('aria-label','悬浮窗工具栏');
  const openSettings=control('floatOptions','悬浮窗设置','options',settings);
  bar.append(halo(),branding(),openSettings,
   control('floatRestore','还原主窗口','restore',()=>change('full')),
   control('floatShrink','收起悬浮窗','shrink',toggle));
  frame=el('div');frame.id='floatFrame';
  carrier=halo();carrier.id='floatMark';
  const main=$('main');main.before(frame);frame.append(capsule,bar,main,carrier);
  LinkWindow.labels(native(),config.surface);
  window.addEventListener('pywebviewready',()=>LinkWindow.labels(native(),config.surface));
  window.addEventListener('link-resize',resized);
  window.addEventListener('resize',()=>{resized();if(frame.classList.contains('fl-moving'))stopFlight()});
  for(const event of ['wheel','pointerdown','input','keydown'])
   main.addEventListener(event,moved,{capture:true,passive:true});
  new MutationObserver(refresh).observe($('nav'),{childList:true});
  const watch=new MutationObserver(()=>{if(state!=='full'&&!ready())reset()});
  for(const n of [$('#gate'),$('main')])watch.observe(n,{attributes:true,attributeFilter:['hidden','inert']});
  LinkWindow.on('click',e=>{
   if(state!=='full'&&e.target.closest('#guideReplay'))change('full')
  },true);
  LinkWindow.on('keydown',e=>{
   if(state==='full'||dlg.open||e.isComposing||$('#agentSuggestions:not([hidden])'))return;
   if(e.key==='Escape'&&(state!=='open'||$('#lookup').hidden)&&!e.repeat){
    e.preventDefault();e.stopImmediatePropagation();change(state==='mini'?'full':'mini')
   }else if((e.metaKey||e.ctrlKey)&&['k','f'].includes(e.key.toLowerCase())&&state!=='open')change('open')
  },true);
  window.addEventListener('pagehide',reset)
 }
 function settings(){
  if(!ready())return;
  const previous=state==='alert'?'mini':state,id=me.id,options={...preferences(id)},hasBridge=native();
  // A real modal, in the invoking frame. Escape, backdrop and X simply discard
  // the local options object and restore focus without a native window change.
  const sheet=el('section');sheet.id='floatEditor';
  const preview=el('div','','fl-preview');
  preview.setAttribute('aria-hidden','true');
  const frame=el('div','','fl-sample');
  const sample=el('span','','fl-sampleText');
  sample.append(el('strong','造境互联'),el('span','收到新消息'));
  const mock=el('div','','fl-sampleChat');
  mock.append(el('i'),el('i'),el('i'));
  frame.append(halo(),sample,el('span','3','fl-count'),mock);preview.append(frame);
  const reminder=el('div','','fl-subset');
  const location=el('div','','fl-positions');location.setAttribute('role','group');location.setAttribute('aria-label','停靠位置');
  const palette=el('div','','fl-choices');
  const browser=!hasBridge,canPin=LinkWindow.canPin(),external=LinkWindow.attached()||LinkWindow.standalone;
  if(browser&&(!canPin||external))options.surface=canPin?'pin':'window';
  let example=previous==='open'||browser&&previous==='full'?'open':'mini';
  function render(){
   preview.dataset.view=example;preview.dataset.size=options.size;preview.dataset.corner=options.corner;
   preview.classList.toggle('quiet',!options.motion||LinkMotion.reduced);
   const separate=browser&&options.surface==='window';
   reminder.hidden=!options.alerts||separate;
   if(browser){
    preview.hidden=previews.hidden=separate;
    for(const n of palette.querySelectorAll('button[role=switch]'))n.hidden=separate;
    note.textContent=separate?(external?'这是独立聊天窗，当前浏览器不支持跨应用置顶。':'独立窗口可单独移动和关闭，不会一直置顶。它沿用登录，草稿和配对仍留在原页面。'):
     '浏览器画中画会跨应用置顶。可拖动系统标题栏，保留原标签页，关闭后自动归还聊天。加密群提醒始终隐藏正文。';
    if(previous==='full'){
     apply.textContent=separate?(external?'保存':'打开独立窗口'):'打开置顶窗';
     saveOnly.hidden=separate&&external
    }
   }
   sample.lastChild.textContent=options.detail?'周六去看日出吗？':'收到新消息';
   for(const b of sheet.querySelectorAll('[data-option]')){
    const v=b.dataset.option==='example'?example:options[b.dataset.option];
    b.setAttribute('aria-pressed',String(String(v)===b.dataset.value))
   }
  }
  function segmented(label,k,values,node){
   const group=node||el('div','','fl-segments');
   group.setAttribute('role','group');group.setAttribute('aria-label',label);
   for(const [v,t] of values){
    const b=button(t,()=>{
     if(k==='example')example=v;else options[k]=v;
     if(k==='seconds')example='alert';
     if(k==='size'&&example==='alert')example='open';
     render()
    },'','');
    b.dataset.option=k;b.dataset.value=v;b.title=t;group.append(b)
   }
   return group
  }
  function field(label,control){
   const item=el('div','','fl-item');item.append(el('span',label),control);return item
  }
  function check(label,k,disabled=false){
   const b=button('',()=>{options[k]=!options[k];b.setAttribute('aria-checked',String(options[k]));if(k==='detail'||k==='alerts')example=options.alerts?'alert':'mini';render()},'float-'+k,'fl-item');
   b.setAttribute('role','switch');b.setAttribute('aria-checked',String(options[k]&&!disabled));b.disabled=disabled;
   b.append(el('span',label),el('i','','fl-switch'));return b
  }
  segmented('停靠位置','corner',[['tl','左上'],['tr','右上'],['bl','左下'],['br','右下']],location);
  const choice=segmented('悬浮窗大小','size',[['small','小'],['medium','中'],['large','大']]);
  if(hasBridge)palette.append(field('位置',location));
  palette.append(field('大小',choice));
  if(hasBridge)palette.append(check('悬浮时始终置顶','pin'));
  palette.append(check('收起时提醒新消息','alerts'));
  reminder.append(check('预览普通群内容','detail'),field('停留时间',segmented('停留时间','seconds',[[3,'3 秒'],[5,'5 秒'],[10,'10 秒']])));
  palette.append(reminder,check(LinkMotion.reduced?'动效已跟随减少动态效果':'切换动效','motion',LinkMotion.reduced));
  const platforms=el('div','','fl-platforms');
  platforms.setAttribute('role','group');platforms.setAttribute('aria-label','窗口类型');
  platforms.hidden=hasBridge||external;
  for(const [value,label,detail] of [['pin','跨应用置顶',canPin?'画中画 · 共用草稿':'当前浏览器不支持'],['window','独立聊天窗','可单独关闭 · 不置顶']]){
   const b=button('',()=>{options.surface=value;render()},'floatType-'+value,'');
   b.append(el('b',label),el('small',detail));b.dataset.option='surface';b.dataset.value=value;
   b.disabled=value==='pin'&&!canPin;platforms.append(b)
  }
  const note=el('p','加密群始终隐藏内容。',hasBridge?'fl-note':'fl-note fl-launchNote');
  function save(destination){
   if(!ready()||me.id!==id||!sheet.isConnected)return;
   config=options;owner=id;
   let failed=false;
   try{localStorage.setItem(key(id),JSON.stringify(options))}catch{failed=true}
   dlg.close();
   if(destination==='launch')launch();
   else if(destination!=='full')change(destination);
   if(browser)LinkWindow.labels(false,config.surface);
   if(failed)toast('浏览器未允许保存，仅本次生效。')
  }
  const actions=el('div','','fl-actions');
  const saveOnly=button('仅保存',()=>save('full'),'floatSave','secondary');
  if(previous==='full')actions.append(saveOnly);
  else actions.append(button('取消',()=>dlg.close(),'floatCancel','secondary'));
  const apply=button(previous==='full'?'保存并收起':'保存并返回悬浮窗',()=>{
   const dest=previous!=='full'?previous:hasBridge?'mini':external&&!canPin?'full':'launch';
   save(dest)
  },'floatApply','primary');
  actions.append(apply);
  const previews=segmented('预览效果','example',[['mini','收起'],['open','展开'],['alert','提醒']]);
  if(browser)sheet.append(platforms);
  sheet.append(preview,previews,palette,note,actions);
  render();modal('悬浮窗',sheet);dlg.scrollTop=0
 }
 return {init,reset,toggle,settings,notify,signedIn:()=>preferences(me.id)}
})();
