'use strict';
// Motion never delays a message, a navigation request or authentication.
const LinkMotion=(()=>{
 const preference=matchMedia('(prefers-reduced-motion: reduce)');
 const root=document.documentElement;
 let muted=false;
 try{muted=localStorage.getItem('mrl-motion')==='reduced'}catch{}
 const enabled=()=>!preference.matches&&!muted&&!document.hidden;
 const settle='cubic-bezier(.17,.84,.25,1)',slide='cubic-bezier(.2,.66,.19,1)';
 const tracked=new Set();
 function animate(node,frames,duration=300,delay=0,easing=settle){
  if(!enabled()||!node?.animate||!node.isConnected)return;
  const job=node.animate(frames,{duration,easing,delay,fill:'backwards'});
  tracked.add(job);
  job.finished.then(()=>tracked.delete(job),()=>tracked.delete(job));return job
 }
 let themeJob,resetArt=()=>{};
 function apply(){
  root.classList.toggle('still',muted||preference.matches);
  if(!enabled()){
   for(const job of tracked)job.cancel();
   themeJob?.skipTransition();resetArt()
  }
 }
 apply();preference.addEventListener('change',apply);
 function toggle(){
  muted=!muted;try{localStorage.setItem('mrl-motion',muted?'reduced':'auto')}catch{}
  apply()
 }
 function theme(origin,paint){
  const rect=origin?.getBoundingClientRect();
  if(!enabled()||!rect?.width||!document.startViewTransition){paint();return}
  const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  const reach=Math.ceil(Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y)));
  themeJob?.skipTransition();
  root.style.setProperty('--reveal-x',x+'px');root.style.setProperty('--reveal-y',y+'px');
  root.style.setProperty('--reveal-size',reach+'px');
  root.classList.add('revealing');
  const job=themeJob=document.startViewTransition(paint);
  job.ready.catch(()=>{});
  job.finished.finally(()=>{
   if(themeJob===job){root.classList.remove('revealing');themeJob=null}
  })
 }
 function rings(svg){
  const pair=Array.from(svg.children),gate=document.querySelector('#gate');
  let x=0,y=0,tx=0,ty=0,frame=0,last=0;
  function redraw(){
   pair.forEach((group,i)=>{
    const side=i?1:-1;
    group.setAttribute('transform','translate(320 275) rotate('+(-31+5*x)+') translate('+(side*(118+8*y))+' '+(side*x*13)+') rotate('+(side*(x*13-y*18))+')')
   })
  }
  resetArt=()=>{cancelAnimationFrame(frame);frame=tx=ty=x=y=0;redraw()};
  function tick(now){
   frame=0;if(!enabled()||gate.hidden)return resetArt();
   const mix=1-Math.exp(-Math.min(42,now-last)/135);last=now;
   x+=(tx-x)*mix;y+=(ty-y)*mix;redraw();
   if(Math.abs(tx-x)+Math.abs(ty-y)>.002)frame=requestAnimationFrame(tick)
  }
  function move(a,b){
   if(!enabled()||gate.hidden||!svg.clientWidth)return;
   tx=a;ty=b;if(!frame){last=performance.now();frame=requestAnimationFrame(tick)}
  }
  gate.addEventListener('pointermove',e=>{
   if(e.pointerType==='mouse')move(2*e.clientX/innerWidth-1,2*e.clientY/innerHeight-1)
  },{passive:true});
  gate.addEventListener('pointerleave',()=>move(0,0));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)resetArt()});
  gate.querySelectorAll('.switch button').forEach((button,i)=>button.addEventListener('click',()=>{
   move(i ? .68 : -.65,i ? .54 : -.44);
   animate(gate.querySelector('h1'),[{opacity:.4,transform:'translateY(6px)'},{opacity:1,transform:'none'}],260)
  }))
 }
 function positions(nav){
  if(!enabled()||!nav.clientWidth)return;
  const rows=new Map();
  for(const row of nav.querySelectorAll('[data-rid]'))rows.set(row.dataset.rid,row.getBoundingClientRect().top);
  return {rows,current:nav.querySelector('[aria-current]')?.dataset.rid}
 }
 function reorder(nav,prev){
  if(!prev||!enabled())return;
  const rows=Array.from(nav.querySelectorAll('[data-rid]'));
  const next=rows.map(b=>b.getBoundingClientRect().top);
  rows.forEach((b,i)=>{
   const y=prev.rows.get(b.dataset.rid)-next[i];
   if(Math.abs(y)>1&&Math.abs(y)<nav.clientHeight)
    animate(b,[{transform:'translateY('+y+'px)'},{transform:'none'}],350);
   if(b.matches('.active')&&b.dataset.rid!==prev.current){
    const offset=prev.rows.get(prev.current)-next[i];
    if(Number.isFinite(offset)&&Math.abs(offset)<=nav.clientHeight){
     b.style.setProperty('--travel',offset+'px');b.classList.add('arriving')
    }
   }
  })
 }
 function history(list){
  if(!enabled())return;
  // Only animate visible rows and cap work on long histories.
  const bounds=list.parentElement.getBoundingClientRect();
  const rows=[];
  for(let r=list.lastElementChild;r&&rows.length<7;r=r.previousElementSibling){
   const box=r.getBoundingClientRect();if(box.bottom<bounds.top)break;
   if(box.top<bounds.bottom)rows.push(r)
  }
  rows.reverse().forEach((r,i)=>animate(r,[{opacity:0,transform:'translateY(11px)'},{opacity:1,transform:'none'}],290,24*i));
 }
 function arrived(item,viewport,previousTop){
  if(!enabled()||!item)return;
  const p=item.previousElementSibling;
  if(previousTop!=null&&p?.matches('.item')){
   const delta=previousTop-p.getBoundingClientRect().top;
   if(delta>3&&delta<viewport.clientHeight*.65){
    const limit=viewport.getBoundingClientRect().top;
    for(let old=p;old&&old.getBoundingClientRect().bottom+delta>limit;old=old.previousElementSibling){
     animate(old,[{transform:'translateY('+delta+'px)'},{transform:'none'}],290)
    }
   }
  }
  const mine=item.classList.contains('mine');
  const body=item.querySelector('.bubble');
  animate(body,[{opacity:0,transform:'translate('+ (mine?8:-7)+'px,'+(mine?29:14)+'px) scale(.92)'},{opacity:1,transform:'none'}],335);
  for(const n of item.querySelectorAll('small,.avatar'))animate(n,[{opacity:0},{opacity:1}],220,70)
 }
 function press(button){
  animate(button.querySelector('svg'),[{transform:'translateY(0)'},{transform:'translateY(-14px)',opacity:0,offset:.42},{transform:'translateY(12px)',opacity:0,offset:.43},{transform:'none',opacity:1}],375,0,slide)
 }
 let photo,closing=false;
 function forgetPhoto(){
  if(photo){const {dialog,job}=photo;job?.cancel();dialog.classList.remove('photoZoom')}
  photo=null;closing=false
 }
 function zoom(dialog,img,thumb){
  if(!enabled()||!thumb?.isConnected||!thumb.naturalWidth)return;
  dialog.classList.add('photoZoom');
  const frame={img,thumb,dialog};photo=frame;
  function run(){
   if(photo!==frame||!img.isConnected||!img.naturalWidth||!dialog.open)return;
   const r=thumb.getBoundingClientRect(),dest=img.getBoundingClientRect(),bounds=dialog.getBoundingClientRect();
   if(!dest.width||!r.width)return;
   const x=dest.x+dest.width/2,y=dest.y+dest.height/2;
   dialog.style.transformOrigin=(x-bounds.left)+'px '+(y-bounds.top)+'px';
   frame.start='translate('+(r.x+r.width/2-x)+'px,'+(r.y+r.height/2-y)+'px) scale('+(r.width/dest.width)+')';
   frame.job=animate(dialog,[{transform:frame.start,opacity:.25},{transform:'none',opacity:1}],370)
  }
  if(img.complete)run();else img.addEventListener('load',run,{once:true})
 }
 function dismiss(dialog){
  const current=photo;
  if(!current?.start||!enabled()||!current.thumb.isConnected||!current.thumb.clientWidth){dialog.close();return}
  if(closing)return;
  closing=true;
  const start=getComputedStyle(dialog).transform;
  current.job?.cancel();
  const job=current.job=animate(dialog,[{transform:start,opacity:1},{transform:current.start,opacity:0}],195,0,'cubic-bezier(.4,0,.8,.46)');
  const done=()=>{if(photo===current){forgetPhoto();dialog.close()}};
  if(job)job.finished.then(done,done);else done()
 }
 return {animate,enabled,theme,rings,positions,reorder,history,arrived,press,forgetPhoto,zoom,dismiss,toggle,get muted(){return muted},get reduced(){return preference.matches||muted}}
})();
