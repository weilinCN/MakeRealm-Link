'use strict';
// One owner for the chat, session and message stream. A Document PiP window
// borrows the live controls. There is no iframe, history copy or second login.
window.LinkWindow=(()=>{
 const origin=document.documentElement;
 const standalone=new URL(location.href).searchParams.get('window')==='chat';
 if(standalone)origin.dataset.chatWindow='';
 const canPin=()=>window.isSecureContext&&window.top===window&&
  typeof window.documentPictureInPicture?.requestWindow==='function';
 const dimensions={small:[368,560],medium:[420,680],large:[490,780]};
 const bindings=new Set();
 let slot=null,inflight=null,spare=null;
 const attached=()=>!!slot;
 const doc=()=>slot?.doc||document;
 const view=()=>slot?.win||window;
 function find(q){return slot?.doc.querySelector(q)||document.querySelector(q)}
 // Bind application events only, never proxy key or pointer data between windows.
 function on(type,fn,options){
  bindings.add({type,fn,options});
  document.addEventListener(type,fn,options);slot?.doc.addEventListener(type,fn,options)
 }
 function off(type,fn){
  for(const b of bindings)if(type===b.type&&fn===b.fn){
   document.removeEventListener(type,fn,b.options);slot?.doc.removeEventListener(type,fn,b.options);
   bindings.delete(b)
  }
 }
 function sync(){
  if(!slot)return;
  const root=slot.doc.documentElement;
  for(const k of ['theme','light','float','floatSize','floatCorner','floatStill']){
   const val=origin.dataset[k];
   if(val===undefined)delete root.dataset[k];else root.dataset[k]=val
  }
  root.toggleAttribute('data-float-native',true);
  root.classList.toggle('still',origin.classList.contains('still'));
  root.style.setProperty('--realm-art',origin.style.getPropertyValue('--realm-art'))
 }
 function adjust(next,size){
  if(!slot)return;
  sync();
  const {win}=slot,mini=next==='mini'||next==='alert',was=slot.mode;
  const restart=slot.size!==size;
  slot.size=size;slot.mode=next;
  if(!was||!restart&&(was==='open')===(next==='open'))return;
  if(next==='alert'||win.closed)return;
  // Chromium owns minimum size, drag position and transient user activation.
  // Never grow an alert over another application without a direct click.
  const [w,h]=mini?[336,90]:dimensions[size];
  try{win.resizeTo(w+Math.max(0,win.outerWidth-win.innerWidth),h+Math.max(0,win.outerHeight-win.innerHeight))}catch{}
 }
 function updateInput(btn,value){
  btn.title=value;btn.setAttribute('aria-label',value)
 }
 function labels(native,surface){
  const pin=canPin()&&(standalone||surface!=='window');
  const text=native?'进入悬浮窗':pin?'跨应用置顶':standalone?'窗口选项':'打开独立聊天窗';
  for(const id of ['#floatQuick','#floatHome'])updateInput(find(id),text)
 }
 function popup(size){
  if(standalone){toast('当前已是独立窗口，可在支持画中画的浏览器中选择置顶。');return}
  if(spare&&!spare.closed){try{spare.focus();return}catch{spare=null}}
  const [width,height]=dimensions[size]||dimensions.medium;
  const url=new URL('/',location.origin);url.searchParams.set('window','chat');
  const child=window.open('about:blank','_blank','popup=yes,width='+width+',height='+height+',resizable=yes');
  if(!child){toast('浏览器没有打开窗口，请允许本站弹出窗口后重试。');return}
  try{
   child.opener=null;child.location.replace(url.href);
   spare=child
  }catch{child.close();toast('打开独立窗口失败，请在桌面浏览器重试。')}
 }
 function page(back){
  const host=el('section');host.id='pipReturn';
  const logo=el('div','','pr-motif');logo.append(find('#logo').content.cloneNode(true));
  host.append(logo,el('h1','聊天已移到悬浮窗'),el('p','保持此页打开。关闭悬浮窗后，聊天和草稿会回到这里。'),
    button('回到此页',back,'pipBack','primary'));
  return host
 }
 function copyStyles(d){
  d.documentElement.lang='zh-CN';d.documentElement.dataset.linkPip='';
  d.title='MakeRealm Link';
  // Reuse the browser's already parsed, same-origin styles. Opening a
  // window must not depend on loading 15 more files in a background tab.
  const rules=[];
  for(const source of document.querySelectorAll('link[rel="stylesheet"]')){
   const url=new URL(source.href);
   if(url.origin!==location.origin||!/^\/[a-z0-9-]+\.css$/i.test(url.pathname))continue;
   for(const rule of source.sheet.cssRules)rules.push(rule.cssText)
  }
  const style=d.createElement('style');
  style.textContent=rules.join('\n');d.head.append(style);
  if(!style.sheet?.cssRules.length)throw Error('Missing styles')
 }
 function release(){
  const s=slot;if(!s)return;
  slot=null;s.watch.disconnect();
  for(const b of bindings)s.doc.removeEventListener(b.type,b.fn,b.options);
  if(s.dialog.open)s.dialog.close();
  // Reattach even on the system X / return-to-tab controls. The child
  // document can become unavailable immediately after its pagehide event.
  s.host.replaceWith(s.frame);
  document.body.append(s.dialog,s.toast);
  delete origin.dataset.pipSource;
  updateInput(find('#floatRestore'),'还原主窗口');updateInput(find('#floatRestoreMini'),'还原主窗口');
  if(s.listing&&!active)$('main').dataset.hub='shown';
  window.dispatchEvent(new Event('link-surface'));
  if(!s.win.closed)try{s.win.close()}catch{}
 }
 function cancel(){
  const pending=inflight;inflight=null;
  if(pending?.win)try{pending.win.close()}catch{}
 }
 async function launch(size,valid,before,enter,back){
  if(inflight||slot||!valid())return;
  const [width,height]=dimensions[size]||dimensions.medium;
  const req=inflight={};
  try{
   // This is intentionally the first asynchronous operation in the click.
   const win=req.win=await window.documentPictureInPicture.requestWindow({width,height});
   if(inflight!==req||!valid()){win.close();return}
   const d=win.document;
   win.addEventListener('pagehide',()=>{if(slot?.win===win)back()},{once:true});
   copyStyles(d);
   if(win.closed||inflight!==req||!valid()){win.close();return}
   const frame=find('#floatFrame'),dialog=find('dialog'),toast=find('#toast'),host=page(back);
   const watch=new MutationObserver(sync);
   const selected=active?.id,listing=$('main').hasAttribute('data-hub');
   const anchor=before();
   frame.before(host);
   slot={win,doc:d,host,frame,dialog,toast,watch,listing,mode:null,size};
   origin.dataset.pipSource='';
   watch.observe(origin,{attributes:true});
   for(const b of bindings)d.addEventListener(b.type,b.fn,b.options);
   sync();d.body.append(frame,dialog,toast);
   for(const id of ['#floatRestore','#floatRestoreMini'])updateInput(find(id),'回到原标签页');
   if(!selected)$('main').removeAttribute('data-hub');
   enter(anchor);
   window.dispatchEvent(new Event('link-surface'));
   win.addEventListener('resize',()=>{if(slot?.win===win)window.dispatchEvent(new Event('link-resize'))})
  }catch{
   if(inflight!==req)return;
   if(slot?.win===req.win&&slot)back();
   try{req.win?.close()}catch{}
   if(valid())blocked(size)
  }finally{if(inflight===req)inflight=null}
 }
 function blocked(size){
  const actions=[button('返回聊天',()=>dlg.close())];
  if(!standalone)actions.push(button('打开独立窗口',()=>{dlg.close();popup(size)},'fallbackWindow','primary'));
  modal('未能打开置顶窗',el('p','请在支持文档画中画的桌面浏览器中直接点击置顶按钮。独立聊天窗可以跨标签使用，无法保证始终置顶。'),...actions)
 }
 return {canPin,standalone,doc,view,find,on,off,attached,launch,adjust,release,cancel,labels,popup}
})();
