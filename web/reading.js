'use strict';
// Reading coordinates live only for this sign-in. No search terms or message text
// are written to disk. Numeric message IDs remain stable when pages are prepended.
window.LinkReading=(()=>{
 const positions=new Map();
 let current=null, revision=0;
 const lookup=()=>$('#lookup'), resume=()=>$('#resumeSearch');
 function visible(){
  return !!active&&opening!==epoch&&timeline.clientHeight>0&&!['mini','alert'].includes(document.documentElement.dataset.float)
 }
 function capture(){
  if(!visible())return null;
  const top=timeline.scrollTop,items=list.children,base=timeline.offsetTop+top;
  // Timeline and list children share the positioned #room as their offset parent.
  // Layout offsets exclude any transient WAAPI transforms on individual messages.
  const y=n=>n.offsetParent===timeline.offsetParent?n.offsetTop-base:
   n.getBoundingClientRect().top-timeline.getBoundingClientRect().top;
  let lo=0,hi=items.length;
  while(lo<hi){
   const mid=(lo+hi)>>1;
   if(y(items[mid])+items[mid].offsetHeight<=1)lo=mid+1;else hi=mid
  }
  let node=items[lo];
  while(node&&!node.id)node=node.nextElementSibling;
  return {room:active.id,term:search.value,id:node?Number(node.id.slice(4)):null,
   offset:node?y(node):0,top,end:timeline.scrollHeight-timeline.clientHeight-top<=3}
 }
 function restore(a){
  if(!a||a.room!==active?.id||a.term!==search.value||!visible())return false;
  const node=a.id&&LinkWindow.doc().getElementById('msg-'+a.id);
  if(a.end)timeline.scrollTop=timeline.scrollHeight;
  else if(a.top===0)timeline.scrollTop=0;
  else if(node){
   const delta=node.offsetParent===timeline.offsetParent?node.offsetTop-timeline.offsetTop-timeline.scrollTop:
    node.getBoundingClientRect().top-timeline.getBoundingClientRect().top;
   timeline.scrollTop+=delta-a.offset
  }else timeline.scrollTop=a.top;
  pinnedToEnd=timeline.scrollHeight-timeline.clientHeight-timeline.scrollTop<=3;
  current=capture();scheduleRead();return true
 }
 function track(){if(visible())current=capture()}
 function scrolled(){
  // A scroll event dispatched for the previous resize frame can arrive just
  // before ResizeObserver, while the viewport is already a few pixels smaller.
  if(!visible()||(current?.room===active.id&&current.top===timeline.scrollTop))return;
  pinnedToEnd=near();track()
 }
 function reflow(){
  if(!visible())return;
  if(current&&current.room===active.id&&current.term===search.value)restore(current);
  else if(pinnedToEnd&&lookup().hidden)bottom();
  track()
 }
 function record(){
  if(!positions.has(active.id))positions.set(active.id,{});
  return positions.get(active.id)
 }
 function leave(){
  ++revision;current=null;
  if(active&&opening!==epoch){
   const item=record();
   if(lookup().hidden)item.anchor=capture()||item.anchor;
   else item.filter={term:search.value,anchor:capture()||item.filter?.anchor,oldest:messages[0]?.id}
  }
  if(resume())resume().hidden=true
 }
 function prepare(room,target){
  const saved=positions.get(room.id);
  const f=saved?.filter;
  if(target&&f){saved.resume=f;delete saved.filter}
  const open=!!f&&!target;
  lookup().hidden=!open;search.value=open?f.term:'';
  resume().hidden=!saved?.resume;
  return {anchor:open?f.anchor:saved?.anchor,oldest:open?f.oldest:saved?.resume?.oldest}
 }
 function enter(){
  if(!active||opening===epoch)return;
  const saved=record(),last=saved.resume;
  if(!last)saved.anchor=capture();
  delete saved.resume;resume().hidden=true;
  lookup().hidden=false;search.value=last?.term||'';
  if(last){render();restore(last.anchor)}
  else if(saved.anchor)restore(saved.anchor);
  $('#latest').hidden=true;
  search.focus({preventScroll:true});
  LinkMotion.animate(lookup(),[{opacity:.55,translate:'0 -4px'},{opacity:1,translate:'0 0'}],185)
 }
 function close(temporary=false){
  if(!active||lookup().hidden)return;
  const saved=record();
  if(temporary)saved.resume={term:search.value,anchor:capture(),oldest:messages[0]?.id};
  else delete saved.resume;
  delete saved.filter;resume().hidden=!saved.resume;
  lookup().hidden=true;search.value='';render();
  if(!restore(saved.anchor))bottom();
  if(!temporary)$('#find').focus({preventScroll:true});
  scheduleRead()
 }
 async function reveal(roomId,messageId){
  const room=rooms.find(r=>r.id===roomId);
  if(!room)return;
  const target=messageId||inbox.get(roomId)?.pending.values().next().value;
  if(active?.id!==roomId||opening===epoch)return openRoom(room,target);
  const mark=++revision;
  close(true);
  if(!jumpTo(target)){
   await catchUp(roomId,target||latest(room)?.id||0);
   if(active?.id!==roomId||mark!==revision)return;
   if(!jumpTo(target))return openRoom(room,target)
  }
  track()
 }
 function init(){
  $('#find').onclick=()=>lookup().hidden?enter():close();
  $('#lookup button').onclick=()=>close();
  resume().onclick=enter;
  search.oninput=()=>{render();timeline.scrollTop=0;track()};
  const resize=new ResizeObserver(()=>reflow());
  resize.observe(list);
  resize.observe(timeline)
 }
 function forget(){
  positions.clear();++revision;current=null;
  lookup().hidden=true;resume().hidden=true
 }
 return {capture,restore,leave,prepare,track,scrolled,reflow,init,forget,reveal,close,discard:id=>positions.delete(id)}
})();
window.LinkRevealAlert=LinkReading.reveal;
