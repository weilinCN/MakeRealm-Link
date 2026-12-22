'use strict';
// One continuous scene. The canvas only adds light, never samples the photograph.
const Guide=(()=>{
 let gate,form,journey,page,skip,next,prev,step=0,leaving,flight,started=false;
 let sample=2;
 const headings=['在群里，怎么称呼你？','接上某一句话','让 AI 一起想想'];
 function lights(){
  const btn=$('#playArt'),canvas=$('#glints'),c=canvas.getContext('2d');
  const gl=$('#refraction'),picture=$('#vista img'),root=document.documentElement;
  let lake=false,render,age=0,px=0,py=0,tx=0,ty=0,broken=false;
  try{lake=localStorage.getItem('mrl-light')==='lake'}catch{}
  if(innerWidth<800){gl.width=912;gl.height=513}
  gl.addEventListener('webglcontextlost',()=>{gl.hidden=true;broken=true;sync()});
  gate.addEventListener('pointermove',e=>{
   if(e.pointerType!=='mouse')return;
   tx=e.clientX/innerWidth-.5;ty=.5-e.clientY/innerHeight
  },{passive:true});
  function scene(){
   root.dataset.light=lake?'lake':'prism';picture.src=lake?'/shore.webp':'/prism.webp';
   const name=lake?'切换为棱镜':'切换为湖景';
   $('#changeScene').title=name;$('#changeScene').setAttribute('aria-label',name);
   canvas.hidden=!lake;gl.hidden=true;sync()
  }
  // Decode before changing the scene. A second click cancels a pending
  // choice, even if the previous bitmap is still loading.
  let requested=lake,cycle=0,dissolve;
  $('#changeScene').onclick=async()=>{
   requested=!requested;
   const ticket=++cycle,target=requested;
   dissolve?.skipTransition();
   if(target===lake)return;
   const image=new Image();image.src=target?'/shore.webp':'/prism.webp';
   try{await image.decode()}catch{
    if(ticket===cycle){requested=lake;toast('暂时无法载入背景，请稍后重试')}
    return
   }
   const change=()=>{
    if(ticket!==cycle)return;
    lake=target;age=0;
    try{localStorage.setItem('mrl-light',lake?'lake':'prism')}catch{}
    scene()
   };
   if(ticket!==cycle)return;
   if(!LinkMotion.enabled()||!document.startViewTransition||gate.hidden){change();return}
   const job=dissolve=document.startViewTransition(change);
   job.ready.catch(()=>{});
   job.finished.then(()=>{if(job===dissolve)dissolve=null})
  };
  let paused=false,frame=0,last=0,time=0,warm=0;
  try{paused=localStorage.getItem('mrl-art')==='paused'}catch{}
  const glow=(x,y,r,alpha)=>{
   const g=c.createRadialGradient(x,y,0,x,y,r);
   g.addColorStop(0,'rgba(255,250,217,'+alpha+')');g.addColorStop(.2,'rgba(255,192,117,'+alpha*.72+')');g.addColorStop(1,'rgba(255,122,50,0)');
   c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2)
  };
  function draw(t){
   frame=0;
   if(paused||gate.hidden||!LinkMotion.enabled())return;
   frame=requestAnimationFrame(draw);
   // Paint the static background immediately. Compile WebGL only once
   // the form has painted and the first interaction has settled.
   if(!lake&&!render){
    if(!warm)warm=t;
    if(t-warm<140||moves.size)return;
    try{render=Prism.renderer(gl)}catch{}
    if(!render){broken=true;sync();return}
    last=t
   }
   const tracking=!lake&&(Math.abs(tx-px)+Math.abs(ty-py)>.008);
   if(t-last<(moves.size?65:tracking?15:age>2?57:31))return;
   const dt=Math.min(t-last,95)*.001;last=t;
   if(!lake){
    const blend=1-Math.exp(-dt*7);
    age+=dt;px+=(tx-px)*blend;py+=(ty-py)*blend;
    render(Math.max(0,age-1.55)*.61,Math.min(1,age/1.82),px,py);
    if(gl.hidden){
     gl.hidden=false;
     LinkMotion.animate(gl,[{opacity:0},{opacity:1}],270)
    }
    return
   }
   time+=dt;
   c.clearRect(0,0,820,941);
   const a=time*.29-2.17, x=504+240*Math.cos(a),y=377+234*Math.sin(a);
   glow(x,y,90,.34);glow(x,y,23,.92);glow(x,y,5,1);
   glow(373,184,85,.25+.15*Math.sin(time*1.4));glow(661,552,76,.26-.16*Math.sin(time*1.4));
   for(let i=0;i<108;i++){
    const h=(i*113%307)/307,z=631+h*308;
    const w=14+8*Math.sin(i*11.71+time),s=.5+.5*Math.sin(time*2.3+i*17.15);
    c.fillStyle='rgba(255,211,153,'+(s*s*.61)+')';
    c.fillRect(504+Math.sin(i*1.68)*(115+h*128)+Math.sin(time+i)*15,z,w,.45+h)
   }
  }
  function sync(){
   if(!LinkMotion.enabled()||gate.hidden)dissolve?.skipTransition();
   cancelAnimationFrame(frame);frame=0;
   btn.hidden=LinkMotion.reduced||(lake?!c:broken);btn.title=paused?'播放光影':'暂停光影';btn.setAttribute('aria-label',btn.title);btn.setAttribute('aria-pressed',String(paused));
   if(!gate.hidden&&(!form.hidden||started)&&!paused&&!btn.hidden&&LinkMotion.enabled()){
    frame=requestAnimationFrame(draw)
   }
   else if(!lake){if(LinkMotion.reduced||gate.hidden)gl.hidden=true}
   else if(LinkMotion.reduced)c?.clearRect(0,0,1672,941)
  }
  btn.onclick=()=>{paused=!paused;try{localStorage.setItem('mrl-art',paused?'paused':'auto')}catch{}sync()};
  new MutationObserver(sync).observe(gate,{attributes:true,attributeFilter:['hidden']});
  new MutationObserver(sync).observe(form,{attributes:true,attributeFilter:['hidden']});
  new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',sync);scene()
 }
 const key=()=>'mrl-guide-1:'+me.id;
 // Read the visible geometry first, including an interrupted transition. Then
 // cancel only the entry animations. Password fields are never cloned.
 const moves=new Set(),ease='cubic-bezier(.22,.74,.18,1)';
 const bounds=node=>node?.getBoundingClientRect();
 const shown=r=>r?.width>0&&r.height>0&&r.bottom>=0&&r.top<innerHeight;
 let returnScroll=0;
 function move(target,frames,ms=320,delay=0){
  const job=LinkMotion.animate(target,frames,ms,delay,ease);
  if(job){
   moves.add(job);
   const clear=()=>moves.delete(job);job.finished.then(clear,clear)
  }
  return job
 }
 function stopMoves(){
  for(const job of moves)job.cancel();
  moves.clear()
 }
 function measure(panel,submit){
  if(!LinkMotion.enabled()||panel.hidden)return;
  const box=bounds(panel),button=bounds(submit),items=new Map();
  if(!shown(box))return;
  for(const node of panel.children)items.set(node,bounds(node));
  stopMoves();
  return {box,button,items}
 }
 function measureAuth(){return LinkMotion.enabled()?measure(form,$('#enter')):{}}
 // Keep text and icons at their physical size while the translucent sheet
 // changes dimensions. Only compositor transforms and opacity are animated.
 function morph(previous,panel,submit,ms){
  if(!previous||!LinkMotion.enabled())return;
  const {box,items,button}=previous,now=bounds(panel);
  if(!shown(box)||!shown(now))return;
  const sx=box.width/now.width,sy=box.height/now.height;
  const close=sx>.7&&sx<1.4&&sy>.67&&sy<1.5&&Math.abs(box.top-now.top)<190;
  const parts=Array.from(panel.children,node=>[node,bounds(node)]);
  if(close){
   move(panel,[
    {transformOrigin:'0 0',transform:'translate('+(box.x-now.x)+'px,'+(box.y-now.y)+'px) scale('+sx+','+sy+')'},
    {transformOrigin:'0 0',transform:'none'}
   ],ms)
  }else move(panel,[{opacity:.45},{opacity:1}],210);
  for(const [node,r] of parts){
   if(!shown(r))continue;
   const old=items.get(node)||(node.contains(submit)?button:null);
   if(!close||!shown(old)||Math.abs(old.y-r.y)>195||Math.abs(old.x-r.x)>80){
    const shared=items.has(node);
    move(node,[{opacity:shared?0:.08,translate:'0 7px'},{opacity:1,translate:'0 0'}],245,close&&shared?ms*.19:0);
    continue
   }
   const frames=[0,.25,.5,.75,1].map(t=>{
    const x=sx+(1-sx)*t,y=sy+(1-sy)*t;
    const dx=(old.x-box.x)*(1-t)+(r.x-now.x)*t;
    const dy=(old.y-box.y)*(1-t)+(r.y-now.y)*t;
    return {transformOrigin:'0 0',translate:(dx/x-r.x+now.x)+'px '+(dy/y-r.y+now.y)+'px',scale:((1-t)*old.width/r.width+t)/x+' '+(1/y)}
   });
   move(node,frames,ms)
  }
 }
 function changeAuth(previous){
  const swap=$('.switch [aria-pressed=false]');
  if(register&&$('#pwd').clientWidth<177)$('#pwd').placeholder=passwordRange;
  if(swap&&(document.activeElement===document.body||document.activeElement.matches('.switch button')))swap.focus({preventScroll:true});
  // Keep the active switch reachable without scrolling a long form by hand.
  if(swap&&bounds(swap).bottom>innerHeight)swap.scrollIntoView({block:'nearest',behavior:'instant'});
  morph(previous,form,$('#enter'),340)
 }
 function restoreLogin(){
  const previous=measure(journey,next);
  reset();gate.scrollTop=returnScroll;
  const preview=$('#tourPreview'),r=bounds(preview);
  if(r.top<0||r.bottom>innerHeight)gate.scrollTop=0;
  preview.focus({preventScroll:true});
  morph(previous,form,$('#enter'),380)
 }
 function reset(){
  stopMoves();
  started=false;leaving?.cancel();leaving=null;flight?.remove();flight=null;
  journey.hidden=true;page.replaceChildren();gate.inert=false;gate.removeAttribute('data-step');$('main').inert=false;form.hidden=false;
  gate.scrollTop=0
 }
 function finish(){
  if(!started)return;
  if(!me){restoreLogin();return}
  started=false;
  try{localStorage.setItem(key(),'done')}catch{}
  const from=$('#guideFace'),to=$('#avatar');
  const a=bounds(from),b=bounds(to);
  stopMoves();gate.inert=true;$('main').inert=false;
  if(a?.width&&b.width&&LinkMotion.enabled()&&a.top>=0&&a.bottom<innerHeight){
   const clone=flight=from.cloneNode(true);clone.removeAttribute('id');clone.setAttribute('aria-hidden','true');
   Object.assign(clone.style,{position:'fixed',zIndex:18,pointerEvents:'none',left:a.x+'px',top:a.y+'px',width:a.width+'px',height:a.height+'px',transformOrigin:'0 0',fontSize:getComputedStyle(from).fontSize});
   document.body.append(clone);from.style.visibility='hidden';
   const job=LinkMotion.animate(clone,[{transform:'none'},{transform:'translate('+(b.x-a.x)+'px,'+(b.y-a.y)+'px) scale('+b.width/a.width+')'} ],475,0,'cubic-bezier(.42,0,.17,1)');
   LinkMotion.animate(to,[{opacity:0},{opacity:0,offset:.93},{opacity:1}],475);
   const clear=()=>{clone.remove();if(flight===clone)flight=null};
   if(job)job.finished.then(clear,clear);else clear()
  }
  const job=leaving=LinkMotion.animate(gate,[{opacity:1},{opacity:0}],435,0,'cubic-bezier(.42,0,.28,1)');
  LinkMotion.animate(journey,[{transform:'none'},{transform:'translateY(-14px) scale(.94)',opacity:0}],310);
  const done=()=>{
   if(job!==leaving)return;
   gate.hidden=true;gate.inert=false;journey.hidden=true;page.replaceChildren();gate.removeAttribute('data-step');
   if(active)scheduleRead();
   if(!dlg.open&&document.activeElement===document.body)$('#new').focus({preventScroll:true})
  };
  if(job)job.finished.then(done,done);else done()
 }
 function show(){
  if(dlg.open)dlg.close();
  if(started||$('#enter').disabled&&!me)return;
  started=true;leaving?.cancel();leaving=null;flight?.remove();
  const entering=!!me&&$('#enter').disabled;
  if(entering)gate.hidden=false;
  const previous=measureAuth();
  returnScroll=gate.scrollTop;
  $('main').inert=true;gate.hidden=false;gate.inert=false;form.hidden=true;journey.hidden=false;
  gate.scrollTop=0;
  draw(0,true);
  if(previous)morph(previous,journey,next,410);
  else move(journey,[{opacity:.2,translate:'0 11px'},{opacity:1,translate:'0 0'}],375)
 }
 function illustration(i){
  const img=el('img');img.alt='';img.src=Profile.art(i);return img
 }
 function draw(n,first=false){
  if(!started)return;
  const oldStep=step,face=bounds($('#guideFace')),action=bounds(next);
  if(!first)stopMoves();
  const dir=n<step?-1:1;step=n;gate.dataset.step=n;
  $('#guideProgress').style.setProperty('--selection',n);
  Array.from($('#guideProgress').children).forEach((b,i)=>b.setAttribute('aria-current',n===i?'step':'false'));
  const h=el('h2',headings[n]);h.tabIndex=-1;
  const visual=el('div','','lesson lesson'+n),text=el('p'),cta=el('div','','guideAction');
  prev.hidden=n===0;next.textContent=n===2?(me?'进入聊天':'返回登录'):'继续';
  const badge=$('#guideFace')||el('span','','avatar');badge.id='guideFace';
  if(me)avatar(me,badge);else badge.replaceChildren(illustration(sample));
  if(n===0){
   const set=el('div','','sampleFaces');
   const edit=i=>Profile.edit(()=>{dlg.close();if(started)draw(1)},i,()=>{
    if(!started)return;
    avatar(me,$('#guideFace'));
    const name=$('.lesson0>strong');if(name)name.textContent=Profile.name(me)
   });
   const current=me?(me.portrait?.startsWith('art:')?Number(me.portrait[4]):-1):sample;
   const choices=[5,0,4,1,2,3].filter(i=>i!==current).slice(0,4);
   for(const [position,id] of [choices[0],choices[1],current,choices[2],choices[3]].entries()){
    const centered=position===2;
    const b=button('',()=>{if(me)edit(centered?undefined:id);else{sample=centered?(sample+1)%6:id;draw(0)}},'','pickFace');
    b.setAttribute('aria-label',centered?(me?'编辑当前头像':'换一款预览'):'试选第 '+(id+1)+' 款风景头像');
    b.append(centered?badge:illustration(id));set.append(b)
   }
   visual.append(set,el('strong',me?Profile.name(me):'你的名字'));
   text.textContent='选一幅风景，或上传自己的照片。显示名可以随时修改，登录名保持不变。';
   if(me)cta.append(button('编辑头像与显示名',()=>edit(),'guideEdit','guideText'));
   else cta.append(el('small','点按头像预览，登录后可保存'))
  }else if(n===1){
   const example=el('div','','example'),head=el('div','','exampleHead');
   head.append(illustration(1),el('strong','陆遥'),el('small','示例 · 仅你可见'));
   const quote=el('div','明天一起去看日出吗？','sampleLine');
   const myLine=el('div','','myLine');
   const test=button('试试引用',()=>{
    if(myLine.classList.toggle('quoted')){
     myLine.lastChild.textContent='回复陆遥　六点，湖边见。';test.textContent='撤销引用'
    }else{myLine.lastChild.textContent='六点，湖边见。';test.textContent='试试引用'}
    const content=myLine.lastChild;
    for(const job of content.getAnimations())job.cancel();
    move(content,[{opacity:.5,translate:'0 5px'},{opacity:1,translate:'0 0'}],225)
   },'tryReply','guideText');
   myLine.append(badge,el('span','六点，湖边见。'));example.append(head,quote,myLine);visual.append(example);
   text.textContent='加入群聊后，悬停或轻点消息就能引用。试试下面的按钮，示例不会发出去。';
   cta.append(test)
  }else{
   const mark=el('div','','orbitBrand');mark.append($('#logo').content.cloneNode(true));
   const pair=el('div','','orbitPair');pair.append(badge,mark);visual.append(pair);
   text.textContent=desktop()?.ask?'桌面版可调用本机 Codex 起草。每次先确认，改好后由你点发送。':'复制提示词到 ChatGPT，把答复贴回草稿。分享哪些消息、最终发什么，都由你决定。';
   if(me)cta.append(button('连接 AI',()=>Assist.setup(()=>{dlg.close();if(started)draw(2)}),'guideAssist','guideText'));
   else cta.append(button('复制示例提示词',async()=>{try{await copy('请帮我整理下面这段群聊中已确认的共识、分歧和待决定的事项。只引用我提供的内容，不代我承诺或发送消息。')}catch{toast('复制失败，请检查剪贴板权限')}} ,'guideCopy','guideText'))
  }
  page.replaceChildren(visual,h,text,cta);
  page.scrollTop=0;
  if(!first&&n===oldStep&&n===0){
   const center=$('.pickFace:nth-child(3)');
   center.focus({preventScroll:true});
   move(badge,[{opacity:.55,scale:'.92'},{opacity:1,scale:'1'}],235);
   return
  }
  h.focus({preventScroll:true});
  if(!first&&LinkMotion.enabled()){
   // Move the same avatar around the lesson rather than fading it away.
   const dest=bounds(badge),target=bounds(next);
   if(shown(face)&&shown(dest)){
    const dx=face.x-dest.x+(face.width-dest.width)/2,dy=face.y-dest.y+(face.height-dest.height)/2;
    move(badge,[{transform:'translate('+dx+'px,'+dy+'px) scale('+(face.width/dest.width)+')'},{transform:'none'}],405)
   }
   if(shown(action)&&shown(target)&&Math.abs(action.width-target.width)>1){
    move(next,[{transformOrigin:'right',scale:(action.width/target.width)+' 1'},{transformOrigin:'right',scale:'1 1'}],315);
    if(!prev.hidden)move(prev,[{opacity:0,scale:'.87'},{opacity:1,scale:'1'}],210,55)
   }
   const figures=visual.querySelectorAll('.pickFace:not(:nth-child(3)),.exampleHead,.sampleLine,.myLine span+span,.orbitBrand,.lesson>strong');
   for(const item of figures)move(item,[{opacity:0,translate:(dir*10)+'px 0'},{opacity:1,translate:'0 0'}],290,75);
   [h,text,cta].forEach((node,i)=>move(node,[{opacity:.08,translate:(dir*12)+'px 0'},{opacity:1,translate:'0 0'}],260,i*26))
  }
 }
 function first(){
  try{if(localStorage.getItem(key()))return false}catch{}
  show();return started
 }
 // Only the small rim highlight follows the pointer. Never move a control's hit area.
 function gleam(){
  let over,frame=0,x=0,y=0;
  function paint(){
   frame=0;
   if(!over?.isConnected||!LinkMotion.enabled())return;
   const rect=over.getBoundingClientRect();
   over.style.setProperty('--gx',Math.round(x-rect.left)+'px');
   over.style.setProperty('--gy',Math.round(y-rect.top)+'px')
  }
  function clear(){
   if(over){over.style.removeProperty('--gx');over.style.removeProperty('--gy');over=null}
  }
  document.addEventListener('pointermove',e=>{
   if(e.pointerType!=='mouse'||!LinkMotion.enabled())return;
   const target=e.target.closest('#access,#journey,#composer,.actions,#members,#floatCapsule,#floatBar,nav .active,dialog');
   if(target!==over)clear();
   if(!target||target.closest('[data-float-still]'))return;
   over=target;x=e.clientX;y=e.clientY;
   if(!frame)frame=requestAnimationFrame(paint)
  },{passive:true});
  document.documentElement.addEventListener('pointerleave',clear);
 }
 function init(){
  gate=$('#gate');journey=$('#journey');form=$('#access');page=$('#guidePage');skip=$('#guideSkip');next=$('#guideNext');prev=$('#guidePrev');
  lights();gleam();
  headings.forEach((name,i)=>{const b=button('',()=>{if(i!==step)draw(i)},'','');b.setAttribute('aria-label',(i+1)+' / 3　'+name);$('#guideProgress').append(b)});
  $('#tourPreview').onclick=show;skip.onclick=finish;prev.onclick=()=>draw(Math.max(0,step-1));next.onclick=()=>step===2?finish():draw(step+1);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!dlg.open&&started){e.preventDefault();finish()}})
 }
 function arrive(){
  if(started||!LinkMotion.enabled()||form.hidden)return;
  gate.hidden=false;gate.inert=true;
  const job=leaving=LinkMotion.animate(gate,[{opacity:1},{opacity:0}],440);
  LinkMotion.animate(form,[{opacity:1,transform:'none'},{opacity:0,transform:'scale(.962)'}],285);
  const done=()=>{if(leaving===job){gate.hidden=true;gate.inert=false;scheduleRead()}};
  if(job)job.finished.then(done,done);else done();
  LinkMotion.animate($('aside'),[{transform:'translateX(-14px)',opacity:0},{transform:'none',opacity:1}],480)
 }
 return {init,reset,first,show,arrive,measureAuth,changeAuth}
})();
