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
  $('#changeScene').onclick=()=>{
   lake=!lake;age=0;
   try{localStorage.setItem('mrl-light',lake?'lake':'prism')}catch{}
   scene()
  };
  let paused=false,frame=0,last=0,time=0;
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
   if(t-last<(age>2?57:31))return;
   const dt=Math.min(t-last,150)*.001;last=t;
   if(!lake){
    if(!render||broken)return;
    age+=dt;px+=(tx-px)*.09;py+=(ty-py)*.09;
    render(Math.max(0,age-1.55)*.61,Math.min(1,age/1.82),px,py);
    gl.hidden=false;return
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
   cancelAnimationFrame(frame);frame=0;
   if(!lake&&!render&&!broken&&!gate.hidden&&(!form.hidden||started)&&LinkMotion.enabled()&&!paused){
    try{render=Prism.renderer(gl);broken=!render}catch{broken=true}
   }
   btn.hidden=LinkMotion.reduced||(lake?!c:broken);btn.title=paused?'播放光影':'暂停光影';btn.setAttribute('aria-label',btn.title);btn.setAttribute('aria-pressed',String(paused));
   if(!gate.hidden&&!paused&&!btn.hidden&&LinkMotion.enabled()){
    if(!lake&&render){render(Math.max(0,age-1.55)*.61,Math.min(1,age/1.82),px,py);gl.hidden=false}
    frame=requestAnimationFrame(draw)
   }
   else if(!lake){if(LinkMotion.reduced||gate.hidden)gl.hidden=true}
   else if(LinkMotion.reduced)c.clearRect(0,0,1672,941)
  }
  btn.onclick=()=>{paused=!paused;try{localStorage.setItem('mrl-art',paused?'paused':'auto')}catch{}sync()};
  new MutationObserver(sync).observe(gate,{attributes:true,attributeFilter:['hidden']});
  new MutationObserver(sync).observe(form,{attributes:true,attributeFilter:['hidden']});
  new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',sync);scene()
 }
 const key=()=>'mrl-guide-1:'+me.id;
 function reset(){
  started=false;leaving?.cancel();leaving=null;flight?.remove();flight=null;
  journey.hidden=true;page.replaceChildren();gate.inert=false;gate.removeAttribute('data-step');$('main').inert=false;form.hidden=false
 }
 function finish(){
  if(!started)return;
  started=false;
  if(!me){
   reset();$('#tourPreview').focus({preventScroll:true});return
  }
  try{localStorage.setItem(key(),'done')}catch{}
  const from=$('#guideFace'),to=$('#avatar');
  const a=from?.getBoundingClientRect(),b=to.getBoundingClientRect();
  gate.inert=true;$('main').inert=false;
  if(a?.width&&b.width&&LinkMotion.enabled()&&a.top>=0&&a.bottom<innerHeight){
   const clone=flight=from.cloneNode(true);clone.removeAttribute('id');clone.setAttribute('aria-hidden','true');
   Object.assign(clone.style,{position:'fixed',zIndex:18,pointerEvents:'none',left:a.x+'px',top:a.y+'px',width:a.width+'px',height:a.height+'px',transformOrigin:'0 0',fontSize:getComputedStyle(from).fontSize});
   document.body.append(clone);from.style.visibility='hidden';
   const job=LinkMotion.animate(clone,[{transform:'none'},{transform:'translate('+(b.x-a.x)+'px,'+(b.y-a.y)+'px) scale('+b.width/a.width+')'}],610,0,'cubic-bezier(.53,0,.15,1)');
   LinkMotion.animate(to,[{opacity:0},{opacity:0,offset:.93},{opacity:1}],610);
   job?.finished.then(()=>clone.remove(),()=>clone.remove())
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
  $('main').inert=true;gate.hidden=false;form.hidden=true;journey.hidden=false;
  draw(0,true);
  LinkMotion.animate(journey,[{opacity:.25,transform:'scale(.978)'},{opacity:1,transform:'none'}],390)
 }
 function illustration(i){
  const img=el('img');img.alt='';img.src=Profile.art(i);return img
 }
 function draw(n,first=false){
  const dir=n<step?-1:1;step=n;gate.dataset.step=n;
  Array.from($('#guideProgress').children).forEach((b,i)=>b.setAttribute('aria-current',n===i?'step':'false'));
  const h=el('h2',headings[n]);h.tabIndex=-1;
  const visual=el('div','','lesson lesson'+n),text=el('p'),cta=el('div','','guideAction');
  prev.hidden=n===0;next.textContent=n===2?(me?'进入聊天':'返回登录'):'继续';
  const badge=$('#guideFace')||el('span','','avatar');badge.id='guideFace';
  if(me)avatar(me,badge);else badge.replaceChildren(illustration(sample));
  if(n===0){
   const set=el('div','','sampleFaces');
   const edit=i=>Profile.edit(()=>{dlg.close();if(started)draw(0)},i);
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
   if(me)cta.append(button('编辑头像与显示名',()=>Profile.edit(()=>{dlg.close();if(started)draw(0)}),'guideEdit','guideText'));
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
    LinkMotion.animate(myLine,[{opacity:.25,transform:'translateY(8px)'},{opacity:1,transform:'none'}],330)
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
  page.replaceChildren(visual,h,text,cta);h.focus({preventScroll:true});
  for(const [i,node] of [...page.children].entries())LinkMotion.animate(node,[{opacity:0,transform:'translate('+dir*(first?0:16)+'px,8px)'},{opacity:1,transform:'none'}],370,i*35);
  if(!first&&journey.getBoundingClientRect().top<0)journey.scrollIntoView({block:'nearest'})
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
  headings.forEach((name,i)=>{const b=button('',()=>draw(i),'','');b.setAttribute('aria-label',(i+1)+' / 3　'+name);$('#guideProgress').append(b)});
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
 return {init,reset,first,show,arrive}
})();
