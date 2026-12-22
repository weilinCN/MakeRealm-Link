'use strict';
// Only the frame changes. The existing timeline, drafts, cursor and room keys
// stay in the chat application. Never send message data to the window bridge.
window.FloatLink=(()=>{
 const root=document.documentElement;
 const defaults={corner:'br',size:'medium',pin:true,alerts:true,detail:false,seconds:5,motion:true};
 const key=id=>'mrl-float-v1:'+id;
 const native=()=>typeof desktop()?.float_mode==='function';
 const ready=()=>!!me&&$('#gate').hidden&&!$('main').hidden&&!$('main').inert;
 const reduced=()=>LinkMotion.reduced||!config.motion;
 let config={...defaults},owner=null,state='full',serial=0,queue=Promise.resolve(),timer;
 let capsule,expand,title,description,badge,target,lastMessage=0,focusWas,progress,animation;
 function preferences(id){
  if(owner===id)return config;
  const out={...defaults};
  let stored;
  try{stored=JSON.parse(localStorage.getItem(key(id)))}catch{}
  for(const [k,v] of Object.entries(out)){
   const choices={corner:['tl','tr','bl','br'],size:['small','medium','large'],seconds:[3,5,10]}[k];
   if(choices?choices.includes(stored?.[k]):typeof stored?.[k]===typeof v)out[k]=stored[k]
  }
  owner=id;config=out;return out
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
  badge.hidden=!n;badge.textContent=count;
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
 function bridge(next,rev,wasNative){
  if(!wasNative)return Promise.resolve(true);
  const {corner,pin,size}=config;
  queue=queue.then(async()=>{
   if(rev!==serial)return false;
   try{
    const r=await desktop().float_mode(next,corner,pin,size);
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
 function change(next){
  if(next!=='full'&&(!ready()||dlg.open))return Promise.resolve(false);
  const prev=state,rev=++serial;
  if(next!=='full')preferences(me.id);
  const useDesktop=next==='full'?root.hasAttribute('data-float-native'):native();
  if(next!=='alert')clearAlert();
  state=next;
  if(next==='full'){
   for(const name of ['float','floatCorner','floatSize','floatNative','floatStill'])delete root.dataset[name];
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
   if(next==='mini'||next==='alert'){
    $('#toast').hidden=true;
    if(prev==='full'||prev==='open')for(const video of document.querySelectorAll('main video'))video.pause();
    refresh()
   }
  }
  if(next==='mini'&&prev!=='alert')expand.focus({preventScroll:true});
  else if(next==='open')$('#floatShrink').focus({preventScroll:true});
  else if(next==='full'&&ready())$(active?'#floatQuick':'#floatHome')?.focus({preventScroll:true});
  if(next==='open'&&!reduced()&&prev!==next){
   const pane=$('#room').hidden?$('aside'):$('#room');
   LinkMotion.animate(pane,[{opacity:.35,transform:'translateY(7px)'},{opacity:1,transform:'none'}],275)
  }
  if((next==='mini'||next==='alert')&&!reduced()&&prev!==next)
   LinkMotion.animate(capsule,[{opacity:.78,transform:'scale(.95)'},{opacity:1,transform:'none'}],270);
  return bridge(next,rev,useDesktop)
 }
 function reset(){
  clearAlert();
  if(state!=='full')change('full');
  owner=null;config={...defaults}
 }
 function open(){
  if(!ready()||owner!==me.id)return reset();
  const room=target&&rooms.find(r=>r.id===target);
  change('open');
  if(room&&active?.id!==room.id)openRoom(room);
  else if(active&&firstUnread()&&$('#lookup').hidden)jumpUnread()
 }
 function toggle(){
  if(!ready()||dlg.open)return;
  if(state==='mini'||state==='alert')open();
  else change('mini')
 }
 function notify(id,message){
  if(!ready()||owner!==me.id||!config.alerts||dlg.open||(state!=='mini'&&state!=='alert'))return;
  const room=rooms.find(r=>r.id===id);
  if(!room||!unread.get(id)||!message?.user||message.user.id===me.id||(message.roomId!=null&&message.roomId!==id))return;
  if(target===id&&lastMessage&&message.id<=lastMessage)return;
  target=id;lastMessage=message.id;
  // No room name, author, filename or text in count-only mode or encrypted rooms.
  const detail=config.detail&&!room.keyId&&!message.locked&&!message.encrypted;
  title.textContent=detail?room.name:'收到新消息';
  description.textContent=detail?(message.text?.trim().replace(/\s+/g,' ').slice(0,72)||'收到一份附件'):'展开查看';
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
  $('main').before(capsule,bar);
  new MutationObserver(refresh).observe($('nav'),{childList:true});
  const watch=new MutationObserver(()=>{if(state!=='full'&&!ready())reset()});
  for(const n of [$('#gate'),$('main')])watch.observe(n,{attributes:true,attributeFilter:['hidden','inert']});
  document.addEventListener('click',e=>{
   if(state!=='full'&&e.target.closest('#prefs,#guideReplay'))change('full')
  },true);
  document.addEventListener('keydown',e=>{
   if(state==='full'||dlg.open||e.isComposing)return;
   if(e.key==='Escape'&&(state!=='open'||$('#lookup').hidden)&&!e.repeat){
    e.preventDefault();e.stopImmediatePropagation();change(state==='mini'?'full':'mini')
   }else if((e.metaKey||e.ctrlKey)&&['k','f'].includes(e.key.toLowerCase())&&state!=='open')change('open')
  },true);
  window.addEventListener('pagehide',reset)
 }
 function settings(){
  if(!ready())return;
  const previous=state==='alert'?'mini':state,id=me.id,options={...preferences(id)},hasBridge=native();
  if(previous!=='full')change('full');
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
  let example='mini';
  function render(){
   preview.dataset.view=example;preview.dataset.size=options.size;preview.dataset.corner=options.corner;
   preview.classList.toggle('quiet',!options.motion||LinkMotion.reduced);
   reminder.hidden=!options.alerts;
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
  palette.append(field('位置',location),field('大小',choice));
  if(hasBridge)palette.append(check('悬浮时始终置顶','pin'));
  palette.append(check('收起时提醒新消息','alerts'));
  reminder.append(check('预览普通群内容','detail'),field('停留时间',segmented('停留时间','seconds',[[3,'3 秒'],[5,'5 秒'],[10,'10 秒']])));
  palette.append(reminder,check(LinkMotion.reduced?'动效已跟随减少动态效果':'切换动效','motion',LinkMotion.reduced));
  const note=el('p',hasBridge?'加密群始终隐藏内容。':desktop()?.pin?'当前客户端使用窗口内悬浮，可在设置中单独切换置顶。加密群始终隐藏内容。':'网页悬浮窗只在当前标签页内显示。加密群始终隐藏内容。','fl-note');
  function save(destination){
   if(!ready()||me.id!==id||!sheet.isConnected)return;
   config=options;owner=id;
   let failed=false;
   try{localStorage.setItem(key(id),JSON.stringify(options))}catch{failed=true}
   dlg.close();
   if(destination!=='full')change(destination);
   if(failed)toast('浏览器未允许保存，仅本次生效。')
  }
  const actions=el('div','','fl-actions');
  if(previous==='full')actions.append(button('仅保存',()=>save('full'),'floatSave','secondary'));
  actions.append(button(previous==='full'?'保存并收起':'保存并返回悬浮窗',()=>save(previous==='full'?'mini':previous),'floatApply','primary'));
  sheet.append(preview,segmented('预览效果','example',[['mini','收起'],['open','展开'],['alert','提醒']]),palette,note,actions);
  render();modal('悬浮窗',sheet);dlg.scrollTop=0
 }
 return {init,reset,toggle,settings,notify}
})();
