'use strict';
// A local index of the rendered conversation. No storage, file downloads or read
// receipts here. The existing timeline owns scrolling and the unread cursor.
window.Thread=(()=>{
 function init(){
  const room=$('#room'),log=$('#timeline'),list=$('#list'),dock=$('#dock');
  if(!room||!log||!list||$('#threadRail'))return;
  const wide=matchMedia('(min-width: 761px)');
  const rail=el('div'),track=el('div','','threadTrack'),tip=el('div','','threadTip');
  const meta=el('div'),who=el('b'),when=el('time'),snippet=el('div','','threadSnippet');
  rail.id='threadRail';rail.tabIndex=0;rail.hidden=true;
  rail.setAttribute('role','slider');rail.setAttribute('aria-orientation','vertical');
  rail.setAttribute('aria-controls',log.id);rail.setAttribute('aria-valuemin','1');
  rail.setAttribute('aria-label','回看聊天记录');
  rail.setAttribute('aria-description','上下键逐条预览，首页和末尾键选择首尾，按回车定位。');
  track.setAttribute('aria-hidden','true');tip.setAttribute('aria-hidden','true');tip.hidden=true;
  meta.append(who,when);tip.append(meta,snippet);rail.append(track,tip);log.after(rail);
  let rows=[],marks=[],selected=-1,current=-1,session='',frame=0,dirty=false;
  const available=()=>wide.matches&&!LinkWindow.attached()&&!document.hidden&&me&&active&&!room.hidden&&!dock.hidden
   &&$('#gate').hidden&&$('#lookup').hidden&&$('#locked').hidden;
  const key=()=>me?.id+'/'+active?.id+'/'+epoch;
  const valid=()=>!rail.hidden&&available()&&session===key();
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  function dismiss(){
   selected=-1;tip.hidden=true;who.textContent=when.textContent=snippet.textContent='';
   for(const mark of marks)mark.tick.classList.remove('chosen','adjacent')
  }
  function clear(){
   dismiss();rail.hidden=true;rows=[];marks=[];session='';current=-1;track.replaceChildren();
   for(const attr of ['aria-valuemax','aria-valuenow','aria-valuetext'])rail.removeAttribute(attr)
  }
  function measure(){
   if(!available()||log.clientHeight<164||log.scrollHeight-log.clientHeight<64||room.clientWidth<370)return clear();
   const index=new Map(messages.map(m=>['msg-'+m.id,m]));
   const next=[];
   for(const node of list.querySelectorAll(':scope > .item[id^="msg-"]')){
    const m=index.get(node.id);
    if(!m||m.locked||m.roomId!=null&&m.roomId!==active.id)continue;
    const image=m.file?.mime?.startsWith('image/');
    next.push({node,m,kind:image?'image':m.ai?'ai':'line'})
   }
   if(next.length<5)return clear();
   const previous=session===key()?rows[selected]?.m.id:null;
   dismiss();session=key();rows=next;marks=[];current=-1;
   // Keep the ruler compact and legible. In dense history, group nearby lines
   // and preserve image / AI landmarks. Arrow keys still reach every message.
   const height=Math.min(log.clientHeight-32,rows.length*19,642);
   const count=Math.min(rows.length,Math.floor(height/12));
   const ticks=document.createDocumentFragment();
   for(let i=0;i<count;i++){
    const a=Math.floor(i*rows.length/count),b=Math.floor((i+1)*rows.length/count)-1;
    let target=i===count-1?b:a;
    if(i>0&&i<count-1)for(let j=a;j<=b;j++){
     if(rows[j].kind!=='line'){target=j;break}
    }
    const {m,kind}=rows[target],tick=el('span','','threadMark '+kind);
    if(kind==='line'){
     const long=i%5===0||i===count-1;
     tick.style.setProperty('--length',(long?15:6+Math.min(5,Math.floor((m.text?.length||0)/12)))+'px')
    }
    ticks.append(tick);marks.push({a,b,target,tick})
   }
   track.replaceChildren(ticks);
   rail.style.height=height+'px';rail.style.top=Math.round(log.offsetTop+(log.clientHeight-height)/2)+'px';
   rail.setAttribute('aria-valuemax',rows.length);rail.hidden=false;
   if(previous!=null)selected=rows.findIndex(r=>r.m.id===previous)
  }
  function stamp(m){
   const d=new Date(m.time),two=n=>String(n).padStart(2,'0');
   return d.getMonth()+1+'月'+d.getDate()+'日 '+two(d.getHours())+':'+two(d.getMinutes())
  }
  function update(){
   frame=0;
   if(dirty){dirty=false;measure()}
   if(!valid())return;
   const box=log.getBoundingClientRect(),mid=(box.top+box.bottom)/2;
   // Read bounds before writing styles. At most two rectangles per visible tick,
   // regardless of the number of older pages loaded.
   let nearest=0,distance=Infinity;
   for(const mark of marks){
    const y=rows[mark.a].node.getBoundingClientRect().top;
    const z=rows[mark.b].node.getBoundingClientRect().bottom;
    mark.visible=z>box.top+4&&y<box.bottom-4;
    const d=Math.abs((y+z)*.5-mid);
    if(d<distance){distance=d;nearest=mark.target}
   }
   current=nearest;
   for(const mark of marks)mark.tick.classList.toggle('inView',mark.visible);
   preview(selected)
  }
  function queue(rescan=false){
   dirty=dirty||rescan;
   if(!frame)frame=requestAnimationFrame(update)
  }
  // Prefer whitespace between bubbles for the floating label. Search only the
  // visible part of the list, even after many older pages have been loaded.
  function tipTop(at){
   const edge=rail.getBoundingClientRect(),view=log.getBoundingClientRect();
   const ideal=edge.top+(at+.5)*edge.height/marks.length;
   let y=view.top+36,best=Infinity,place=clamp(ideal,y,view.bottom-36);
   let left=0,right=rows.length;
   while(left<right){
    const mid=(left+right)>>1;
    if(rows[mid].node.getBoundingClientRect().bottom<view.top)left=mid+1;
    else right=mid
   }
   function gap(end){
    if(end<y)return;
    const val=clamp(ideal,y,end),d=Math.abs(ideal-val);
    if(d<best){best=d;place=val}
   }
   for(let i=left;i<rows.length;i++){
    const box=rows[i].node.querySelector('.bubble')?.parentElement?.getBoundingClientRect();
    if(!box)continue;
    if(box.top>view.bottom)break;
    if(box.right<=edge.left-224)continue;
    gap(box.top-36);y=Math.max(y,box.bottom+36)
   }
   gap(view.bottom-36);
   return place-edge.top
  }
  function preview(i){
   if(!valid())return;
   selected=i;
   const n=i<0?current:i,{m,kind}=rows[n],date=stamp(m);
   const label=(m.ai?'AI · ':'')+(m.user?.id===me.id?'我':display(m.user));
   const content=(kind==='image'?'图片':m.file?'附件':'')+(m.file?' · ':'')+
    (m.text||m.file?.name||'').slice(0,72).replace(/\s+/g,' ');
   rail.setAttribute('aria-valuenow',n+1);
   rail.setAttribute('aria-valuetext',date+'，'+label+(i<0?'':'，'+content));
   if(i<0)return;
   const at=marks.findIndex(t=>i>=t.a&&i<=t.b);
   const position=tipTop(at);
   marks.forEach(({tick},j)=>{
    tick.classList.toggle('chosen',j===at);tick.classList.toggle('adjacent',Math.abs(at-j)===1)
   });
   who.textContent=label;when.textContent=date;snippet.textContent=content;
   tip.style.top=position+'px';
   tip.hidden=false
  }
  function pick(e){
   const rect=rail.getBoundingClientRect();
   return marks[clamp(Math.floor((e.clientY-rect.top)/rect.height*marks.length),0,marks.length-1)].target
  }
  function jump(i){
   const row=rows[i];
   if(!valid()||!row||row.m.locked||!list.contains(row.node))return;
   dismiss();jumpTo(row.m.id);queue()
  }
  rail.addEventListener('pointermove',e=>{
   if(!valid()||e.pointerType==='touch')return;
   const i=pick(e);if(i!==selected)preview(i)
  });
  rail.addEventListener('pointerleave',()=>{dismiss();queue()});
  rail.addEventListener('click',e=>{if(valid())jump(e.detail?pick(e):selected<0?current:selected)});
  rail.addEventListener('focus',()=>{if(valid()&&selected<0)preview(current)});
  rail.addEventListener('blur',()=>{dismiss();queue()});
  rail.addEventListener('keydown',e=>{
   if(!valid()||e.altKey||e.metaKey||e.ctrlKey)return;
   const base=selected<0?current:selected;
   const steps={ArrowUp:base-1,ArrowLeft:base-1,ArrowDown:base+1,ArrowRight:base+1,
    Home:0,End:rows.length-1,PageUp:base-10,PageDown:base+10};
   if(Object.hasOwn(steps,e.key))preview(clamp(steps[e.key],0,rows.length-1));
   else if(e.key==='Enter'||e.key===' ')jump(base);
   else if(e.key==='Escape')log.focus({preventScroll:true});
   else return;
   e.preventDefault();e.stopPropagation()
  });
  rail.addEventListener('wheel',e=>{
   if(!valid()||e.ctrlKey||!e.deltaY)return;
   e.preventDefault();dismiss();log.scrollTop+=e.deltaY*(e.deltaMode===1?18:e.deltaMode===2?log.clientHeight:1)
  },{passive:false});
  log.addEventListener('scroll',()=>{if(!rail.hidden)queue()},{passive:true});
  function refresh(){
   if(!available()||session&&session!==key())clear();
   if(available())queue(true)
  }
  const observer=new MutationObserver(refresh);
  observer.observe(list,{childList:true});observer.observe(log,{childList:true});
  for(const node of [room,dock,$('#lookup'),$('#locked'),$('#gate'),$('#older')])
   observer.observe(node,{attributes:true,attributeFilter:['hidden']});
  const sizes=new ResizeObserver(refresh);
  for(const node of [room,log,list,dock,room.querySelector('header')])sizes.observe(node);
  wide.addEventListener('change',refresh);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('link-surface',refresh);window.addEventListener('pagehide',clear);window.addEventListener('pageshow',refresh);
  refresh()
 }
 return {init}
})();
