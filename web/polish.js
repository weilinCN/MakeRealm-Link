'use strict';
(()=>{
 const route=cloud?location.origin+'/desk':'https://makerealm-link.pristinechant1.chatgpt.site/desk';
 const entry=document.getElementById('openDesk');
 entry.href=route;
 const launch=async e=>{
  if(desktop()?.open_desk){
   e.preventDefault();
   if(!await desktop().open_desk().catch(()=>false))toast('请在浏览器中打开远程任务');
   return
  }
  if(e.currentTarget!==entry)window.open(route,'_blank','noopener,noreferrer')
 };
 entry.addEventListener('click',launch);
 document.getElementById('deskHome').onclick=launch;
})();

// All movement here is presentation only. Existing controls retain focus,
// selection, network behavior and scroll ownership, including in PiP.
window.LinkPolish=(()=>{
 const tabs=$('#hubTabs'),art=$('#hubArt'),root=document.documentElement;
 let pending,paintJob,tabTarget,roomJob,glowJob;
 const paintTab=()=>{
  const b=tabs.querySelector('[aria-pressed=true]');
  if(!b||!b.offsetWidth)return;
  const first=!tabs.classList.contains('tabGlass'),x=b.offsetLeft,box=b.offsetWidth;
  tabs.style.setProperty('--pill-left',x+'px');tabs.style.setProperty('--pill-width',box+'px');
  tabs.classList.add('tabGlass');
  if(!first&&tabTarget!==b)LinkMotion.animate(b,[{opacity:.62},{opacity:1}],240);
  tabTarget=b
 };
 function tab(){
  cancelAnimationFrame(paintJob);paintJob=requestAnimationFrame(paintTab)
 }
 const watch=new ResizeObserver(tab);watch.observe(tabs);
 for(const v of tabs.children)watch.observe(v);
 tab();
 function room(r){
  const target=$('#room'),name=$('#title'),hue=[211,187,271,229,204,248,192,216,270,208,184,223][(r.id-1)%12];
  target.style.setProperty('--room-hue',hue);
  roomJob?.cancel();glowJob?.cancel();
  roomJob=LinkMotion.animate(name,[{opacity:.3,transform:'translateY(4px)'},{opacity:1,transform:'none'}],290);
  glowJob=LinkMotion.animate(target.querySelector('header'),[{backgroundPosition:'34% 0%'},{backgroundPosition:'100% 0%'}],630)
 }
 function toast(t){
  t.classList.remove('overConversation');
  if(!active||dlg.open||root.dataset.float||!$('#gate').hidden)return;
  const dock=$('#dock'),panel=$('#room');
  if(dock.hidden||!dock.offsetHeight||panel.hidden)return;
  const r=panel.getBoundingClientRect();
  t.style.setProperty('--center',r.left+r.width*.5+'px');
  t.style.setProperty('--lift',Math.min(innerHeight*.55,dock.offsetHeight+13)+'px');
  t.classList.add('overConversation')
 }
 const fine=matchMedia('(pointer:fine) and (hover:hover)');
 const light=(surface,el,px,py,amount)=>{
  let frame=0;
  surface.addEventListener('pointermove',e=>{
   if(frame||!fine.matches||!LinkMotion.enabled()||root.dataset.float)return;
   frame=requestAnimationFrame(()=>{
    frame=0;
    const box=surface.getBoundingClientRect();
    if(!box.width)return;
    el.style.setProperty(px,Math.round(((e.clientX-box.x)/box.width-.5)*amount)+'px');
    el.style.setProperty(py,Math.round(((e.clientY-box.y)/box.height-.5)*amount*.54)+'px')
   })
  },{passive:true});
  surface.addEventListener('pointerleave',()=>{cancelAnimationFrame(frame);frame=0;el.style.removeProperty(px);el.style.removeProperty(py)})
 };
 light($('#welcome'),art,'--art-x','--art-y',34);
 light($('#access'),$('#access'),'--foil-x','--foil-y',300);
 const resetFocus=()=>{
  if(pending)cancelAnimationFrame(pending);
  pending=requestAnimationFrame(()=>{if(!$('#toast').hidden)toast($('#toast'))})
 };
 const resize=new ResizeObserver(resetFocus);resize.observe($('#dock'));
 addEventListener('resize',resetFocus,{passive:true});
 return Object.freeze({tab,room,toast})
})();
