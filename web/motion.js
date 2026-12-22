'use strict';
// Motion never delays a message, a navigation request or authentication.
const LinkMotion=(()=>{
 const preference=matchMedia('(prefers-reduced-motion: reduce)');
 const root=document.documentElement;
 let muted=false;
 try{muted=localStorage.getItem('mrl-motion')==='reduced'}catch{}
 const enabled=()=>!preference.matches&&!muted&&!LinkWindow.doc().hidden;
 const settle='cubic-bezier(.17,.84,.25,1)',slide='cubic-bezier(.2,.66,.19,1)';
 const tracked=new Set();
 function animate(node,frames,duration=300,delay=0,easing=settle){
  if(!enabled()||!node?.animate||!node.isConnected)return;
  const job=node.animate(frames,{duration,easing,delay,fill:'backwards'});
  tracked.add(job);
  job.finished.then(()=>tracked.delete(job),()=>tracked.delete(job));return job
 }
 let themeJob;
 function apply(){
  root.classList.toggle('still',muted||preference.matches);
  if(!enabled()){
   for(const job of tracked)job.cancel();
   themeJob?.skipTransition()
  }
 }
 apply();preference.addEventListener('change',apply);
 function toggle(){
  muted=!muted;try{localStorage.setItem('mrl-motion',muted?'reduced':'auto')}catch{}
  apply()
 }
 function theme(origin,paint){
  const rect=origin?.getBoundingClientRect();
  if(LinkWindow.attached()||!enabled()||!rect?.width||!document.startViewTransition){paint();return}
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
  rows.reverse().forEach((r,i)=>animate(r,[{opacity:.38,transform:'translateY(4px)'},{opacity:1,transform:'none'}],175,6*i));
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
  const from=mine?'translateY(18px) scale(.98)':'translateY(7px)';
  animate(body,[{opacity:.16,transform:from},{opacity:1,transform:'none'}],mine?260:195);
  for(const n of item.querySelectorAll('small,.avatar'))animate(n,[{opacity:0},{opacity:1}],160,35)
 }
 let arrow;
 function press(button){
  arrow?.cancel();
  arrow=animate(button.querySelector('svg'),[
   {transform:'none',opacity:1},{transform:'translateY(-15px)',opacity:0,offset:.42},
   {transform:'translateY(10px)',opacity:0,offset:.43},{transform:'none',opacity:1}
  ],310,0,slide)
 }
 // Grow the shell from its bottom edge. Never scale text, animate the caret
 // or steal the user's selection. Retarget from the painted height mid-gesture.
 const autoSize=CSS.supports('field-sizing','content');
 let shell,watchWidth;
 function fitDraft(input,room){
  const form=input.form;
  if(!autoSize){
   if(!watchWidth){
    let lastWidth=input.clientWidth;
    watchWidth=new ResizeObserver(()=>{
     if(input.clientWidth===lastWidth)return;
     lastWidth=input.clientWidth;
     if(lastWidth&&shell)fitDraft(input,shell.room)
    });
    watchWidth.observe(input)
   }
   input.style.height='auto';input.style.height=input.scrollHeight+'px'
  }
  const width=form.offsetWidth;
  const shape=[...form.children].map(el=>el.offsetHeight).join('/');
  const same=shell?.room===room&&shell.width===width;
  if(same&&shape===shell.shape)return;
  const start=shell?.job?.playState==='running'?form.offsetHeight:shell?.height;
  shell?.job?.cancel();
  const height=form.offsetHeight;
  shell={room,width,height,shape};
  if(!same||!width||!start||!height||Math.abs(height-start)<2)return;
  shell.job=animate(form,[{height:start+'px'},{height:height+'px'}],
   Math.min(238,155+Math.abs(start-height)*.58),0,slide);
  // Measuring a shorter draft can clamp the log to its future bottom before
  // the first frame. Reinstate the saved reading anchor at the starting size.
  if(shell.job&&start>height)window.LinkReading?.reflow?.()
 }
 // Keep one owner for the active sheet. A new panel or an interrupted close
 // invalidates earlier completions, including delayed image load events.
 let surface;
 function forgetPhoto(){
  const old=surface;surface=null;
  if(!old)return;
  old.job?.cancel();
  old.dialog.classList.remove('photoZoom','originSheet','folding')
 }
 function present(dialog,origin){
  const title=dialog.querySelector('h3');
  if(title){title.id||='sheetTitle';dialog.setAttribute('aria-labelledby',title.id)}
  const rect=enabled()&&origin?.matches('button')&&origin.getBoundingClientRect();
  if(rect?.width)dialog.classList.add('originSheet');
  dialog.showModal();
  if(!rect?.width)return;
  const bounds=dialog.getBoundingClientRect();
  const dx=rect.left+rect.width/2-bounds.left-bounds.width/2;
  const dy=rect.top+rect.height/2-bounds.top-bounds.height/2;
  const shift=Math.min(.1,28/Math.max(1,Math.hypot(dx,dy)));
  const start={transform:'translate('+dx*shift+'px,'+dy*shift+'px) scale(.944)',opacity:0};
  surface={dialog,start,job:animate(dialog,[start,{transform:'none',opacity:1}],255)}
 }
 function photoOrigin({dialog,thumb,img}){
  if(!thumb.isConnected||!thumb.naturalWidth||!img.naturalWidth)return;
  const src=thumb.getBoundingClientRect(),dst=img.getBoundingClientRect(),box=dialog.getBoundingClientRect();
  if(!src.width||!dst.width||src.bottom<0||src.top>innerHeight)return;
  const scale=src.width/dst.width;
  const x=dst.left-box.left,y=dst.top-box.top;
  // Translate the photo itself to the thumbnail. The chrome is revealed
  // from the rounded image bounds, with no shrunken title bar at the origin.
  const dx=src.left-box.left-scale*x,dy=src.top-box.top-scale*y;
  return {
   transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')',
   clipPath:'inset('+[y,box.width-x-dst.width,box.height-y-dst.height,x].map(v=>v+'px').join(' ')+' round '+(16/scale)+'px)',
   opacity:1
  }
 }
 function zoom(dialog,img,thumb){
  if(!enabled()||!thumb?.isConnected||!thumb.naturalWidth)return;
  forgetPhoto();
  dialog.classList.add('photoZoom');
  const frame=surface={dialog,img,thumb};
  function run(){
   if(surface!==frame||!dialog.open||!img.isConnected||!enabled())return;
   frame.start=photoOrigin(frame);
   if(!frame.start)return;
   frame.job=animate(dialog,[frame.start,{transform:'none',clipPath:'inset(0 round 28px)',opacity:1}],315,0,slide)
  }
  if(img.complete)run();else img.addEventListener('load',run,{once:true})
 }
 function canDismiss(dialog){return surface?.dialog===dialog&&surface.start&&enabled()}
 function dismiss(dialog){
  if(!canDismiss(dialog)){dialog.close();return}
  const current=surface;
  if(current.closing)return;
  current.closing=true;
  const css=getComputedStyle(dialog);
  const from={transform:css.transform,opacity:css.opacity};
  if(current.img)from.clipPath=css.clipPath==='none'?'inset(0 round 28px)':css.clipPath;
  current.job?.cancel();
  const target=current.img?photoOrigin(current):current.start;
  const done=()=>{if(surface===current){forgetPhoto();dialog.close()}};
  if(!target){done();return}
  dialog.classList.add('folding');
  const job=current.job=animate(dialog,[from,target],current.img?225:162,0,'cubic-bezier(.34,.02,.26,1)');
  if(job)job.finished.then(done,done);else done()
 }
 return {animate,enabled,theme,positions,reorder,history,arrived,fitDraft,press,present,forgetPhoto,zoom,canDismiss,dismiss,toggle,get muted(){return muted},get reduced(){return preference.matches||muted}}
})();
