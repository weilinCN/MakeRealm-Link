'use strict';
// Six original miniatures. Only a short art ID needs to travel with the profile.
window.Profile=(()=>{
 const scenes=['月岭','汐浪','落日','松间','极光','赤原'];
 const tones=['云灰','雾紫','杏仁','松叶','石青','藕粉','浅沙','海盐','墨黑'];
 const images=new Map();
 function art(index){
  const i=Number.isInteger(index)?((index%6)+6)%6:0;
  if(images.has(i))return images.get(i);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=384;
  const ctx=canvas.getContext('2d');
  ctx.scale(3,3);
  let seed=4175+i;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const grad=(y0,y1,...colors)=>{
   const g=ctx.createLinearGradient(0,y0,0,y1);
   colors.forEach((c,n)=>g.addColorStop(n/(colors.length-1),c));
   return g
  };
  const fill=(color,d)=>{ctx.fillStyle=color;ctx.fill(new Path2D(d))};
  const box=(color,x=0,y=0,w=128,h=128)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h)};
  const disk=(color,x,y,r)=>{
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()
  };
  const sun=(x,y,r,color,light)=>{
   const g=ctx.createRadialGradient(x,y,r,x,y,r*3);
   g.addColorStop(0,light);g.addColorStop(1,'transparent');
   disk(g,x,y,r*3);disk(color,x,y,r)
  };
  const stars=(n,ceiling)=>{
   for(let k=0;k<n;k++)disk('rgba(255,255,243,'+(.16+.72*random())+')',128*random(),ceiling*random(),.1+.57*random())
  };
  function shimmer(x,y,width,color){
   for(let k=0;k<110;k++){
    const off=random()**1.6;
    const w=(1.04-off)*width;
    box(color,x+(random()-.72)*w,y+off*62,.5+random()*w*.6,.2+random()*.8)
   }
  }
  if(i===0){
   box(grad(0,81,'#171852','#5366c9','#cabce9','#ffe4d3'));stars(50,58);
   sun(77,36,15,'#fffbe9','#ffedc897');
   fill('#7c7ed1','M0 86L17 54 33 61 53 45 81 72 104 53 128 64V128H0Z');
   fill('#f2efff','M36 58L53 45 70 61 54 51 50 55 50 52Z');
   fill(grad(46,94,'#4542a4','#5458c2'),'M0 26L17 50 24 45 45 74 70 88 99 66 109 69 128 42V128H0Z');
   fill('#c7c8fb','M10 40L17 50 24 45 40 67 24 53 23 58 17 55Z');
   fill('#2c316e','M0 54L14 64 19 74 36 77 63 98 85 86 104 62 128 54V128H0Z');
   fill(grad(91,123,'#d5c2ff','#728dec'),'M0 94Q50 90 128 91V128H0Z');
   shimmer(73,92,18,'#fffadc8c');
   fill('#171e47','M0 73Q16 78 25 87L62 99 35 101 65 115 52 129H0ZM128 78L100 88 78 96 105 99 70 129H128Z');
  }else if(i===1){
   box(grad(0,82,'#3587c2','#8bcbdd','#f4fce4'));
   sun(50,35,13,'#fffbe0','#fff7cda0');
   fill('#78bec3','M0 43C43 65 38 85 78 56Q104 35 128 44V128H0Z');
   fill('#f4ffef','M-2 64C33 99 65 63 82 51S112 29 130 37V128H-2Z');
   fill(grad(43,98,'#006d83','#2da6b7','#b3eddf'),'M-2 73C46 96 74 32 118 38Q132 38 135 56V128H-2Z');
   fill('#37b7be','M0 102C30 87 59 84 72 68Q85 50 116 39Q88 55 90 68S101 79 128 55V128H0Z');
   fill('#eafff8','M-2 82Q14 98 37 94Q61 90 69 74C67 95 100 84 132 67V130H-2Z');
   fill(grad(49,118,'#98e1d7','#2db6b5','#0d6488'),'M0 91Q41 111 74 79C58 106 112 84 130 55V130H0Z');
   fill('#063c6c','M0 99Q52 138 128 71V130H0Z');
   fill('#185780','M82 27Q89 25 93 29 95 25 103 23 96 26 93 32 88 27 82 27M21 48Q25 46 28 49 32 45 36 46 31 47 28 51Z');
   for(let k=0;k<35;k++)disk('#fbfff5a0',73+random()*41,39+random()*15,.15+.9*random())
  }else if(i===2){
   box(grad(0,79,'#802459','#ed5266','#ffac6c','#ffe99d'));
   sun(60,56,26,grad(31,72,'#fff6cf','#ffe893'),'#ffcb4c77');
   fill('#ffdcc464','M2 36L38 33 56 36ZM78 48L123 42 130 47Z');
   box(grad(66,123,'#fa7344','#d33453','#6c204d'),0,66,128,62);
   shimmer(59,66,39,'#ffdf8cb0');shimmer(60,66,13,'#fff6d2aa');
   fill('#8e2355','M0 50L19 59Q28 64 44 67L0 69ZM128 46Q106 61 80 68L128 73Z');
   fill('#471639','M0 61L19 68 20 76 29 82 45 91 0 97ZM128 60Q110 63 90 95L74 101 128 107Z');
   fill('#291736','M0 84Q31 85 66 118L126 99 128 128H0Z');
  }else if(i===3){
   box(grad(0,92,'#68b4a0','#e7e7a4','#fffbd6'));sun(48,32,14,'#fffde5','#fff7be9e');
   fill('#8fc3a2','M0 21Q32 69 65 46T128 4V128H0Z');
   fill('#73ad88','M0 88Q94 57 128 18V128H0Z');
   fill('#b5d4a7','M0 44Q15 38 79 77T130 77V128H0Z');
   function pine(x,y,h,c){
    ctx.save();ctx.translate(x,y-h);ctx.scale(h/60,h/60);
    fill(c,'M0 0L-5 19 -2 17 -9 30 -5 29 -12 43 -7 41 -15 54 -1 50 -1 60 1 60 1 50 15 54 7 41 12 43 5 29 9 30 2 17 5 19Z');
    ctx.restore()
   }
   for(let j=0;j<3;j++){
    const c=['#428d77','#196758','#0a403e'][j];
    for(let x=-2;x<131;x+=2+random()*5){
     const d=Math.abs(x-58)/65;
     const y=91+j*17-38*d;
     box(c,x-5,y-1,11,128);pine(x,y,5+19*random()+d*18,c)
    }
   }
   pine(94,110,83,'#052d32');pine(20,114,65,'#082d31');pine(78,119,55,'#032930');
   fill('#072c2f','M0 89L36 104 102 115 128 89V128H0Z');
   for(let k=0;k<23;k++)disk('#fff79fba',25+random()*79,60+random()*48,.3+.8*random())
  }else if(i===4){
   box(grad(0,113,'#131433','#17335d','#2c7c9f','#bdcfea'));
   fill(grad(14,76,'#64d4db00','#66d4cb9c','#9affd9'),'M0 30C32 81 52 -18 76 30S111 39 128 23V45C83 116 64 2 47 40S3 75 0 82Z');
   fill(grad(39,84,'#be4aff00','#b783fdb0','#f4d0ff'),'M0 7C37 105 76 -10 135 55V82Q98 37 73 62Q0 122 0 49Z');
   stars(72,80);
   fill('#d5fffb','M47 16L49 28 56 30 49 32 47 43 45 32 37 30 45 28Z');
   fill('#171c48','M0 78L14 71 39 92 64 66 84 90 107 77 128 92V128H0Z');
   fill('#bacaf9','M41 90L64 66 83 88 65 76 54 84 59 77Z');
   box(grad(92,128,'#6fa6bf','#30397c'),0,92,128,36);shimmer(61,93,14,'#c1fdea64');
   fill('#101834','M0 78L48 100 0 107ZM128 72L118 83 81 104 101 109 76 129H128Z');
  }else{
   box(grad(0,67,'#367591','#8bc1c7','#ffe0a8'));
   sun(79,36,17,'#fff6cd','#fff2b696');
   fill('#ecd298','M0 57Q23 48 55 61L88 55 128 45V128H0Z');
   fill(grad(55,92,'#f7b85f','#d97239'),'M0 75Q58 58 86 56T128 50V128H0Z');
   fill('#a94530','M128 42C74 38 82 89 0 94V128H128Z');
   fill(grad(65,123,'#ffb45b','#de6c30'),'M0 51C25 80 81 56 128 107V128H0Z');
   fill('#b94323','M0 51C30 95 52 65 84 105L104 128H0Z');
   fill('#ffcf72','M0 96C68 112 72 75 129 70C81 90 86 117 62 131H0Z');
   fill('#712531','M129 70Q100 74 91 88C62 133 36 92 0 113V128H129Z');
   fill('#351b32','M129 88C97 126 47 103 22 128H129Z')
  }
  // Subtle paper grain keeps the edges tactile even when the portrait is enlarged.
  const pixels=ctx.getImageData(0,0,384,384);
  for(let p=0;p<pixels.data.length;p+=4){
   const n=(random()-.5)*18;
   for(let j=0;j<3;j++)pixels.data[p+j]+=n
  }
  ctx.putImageData(pixels,0,0);
  const src=canvas.toDataURL('image/jpeg',.94);
  images.set(i,src);return src
 }
 const name=user=>user?.displayName?.trim()||user?.username||'';
 const initial=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'grapheme'}):null;
 const locationOf=user=>{
  const ref=user.portrait||'';
  if(/^art:[0-5]$/.test(ref))return art(Number(ref[4]));
  if(/^\/api\/portraits\/\d+\/[a-f0-9]{32}\.jpg$/.test(ref)&&ref.split('/')[3]===String(user.id))return ref;
  return ''
 };
 function picture(user,n){
  const label=name(user),src=locationOf(user);
  n.title=label;n.setAttribute('aria-label',label);
  n.dataset.tone=String(user.avatar??Math.max(0,(Number(user.id||1)-1)%9));
  const monogram=()=>{n.textContent=(initial?[...initial.segment(label)][0]?.segment:[...label][0])?.toUpperCase()||'·'};
  if(!src)monogram();
  else if(n.firstElementChild?.getAttribute('src')!==src){
   const image=new Image();image.alt='';image.draggable=false;
   image.onerror=()=>{if(n.firstElementChild===image)monogram()};
   image.src=src;n.replaceChildren(image)
  }
  return n
 }

 // All transforms are in units of the circular crop's diameter. The original
 // file never leaves this page. Drawing to a new canvas removes file metadata.
 function cropper(photo,container,area){
  const pad=el('canvas','','pf-crop');pad.id='profileCrop';pad.tabIndex=0;pad.width=pad.height=384;
  pad.setAttribute('aria-label','裁切头像，拖动或按方向键移动照片');
  const range=el('input');range.type='range';range.min=1;range.max=4;range.step=.01;range.value=1;
  range.setAttribute('aria-label','缩放照片');
  const turn=button('旋转',()=>{quarter=(quarter+1)%4;[dx,dy]=[-dy,dx];draw()},'profileTurn','');
  const reset=button('重置',()=>{quarter=dx=dy=0;range.value=1;draw()},'profileReset','');
  const tools=el('div','','pf-tools');tools.append(turn,range,reset);
  let quarter=0,dx=0,dy=0,drag;
  function draw(target=pad){
   const zoom=Number(range.value);
   const s=zoom/Math.min(photo.width,photo.height);
   const w=s*photo.width,h=s*photo.height;
   const limit=(v,length)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,(length-1)/2));
   dx=limit(dx,quarter%2?h:w);dy=limit(dy,quarter%2?w:h);
   const c=target.getContext('2d',{alpha:false}),size=target.width;
   c.fillStyle='#fff';c.fillRect(0,0,size,size);c.save();
   c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
   c.scale(size,size);c.translate(.5+dx,.5+dy);c.rotate(quarter*Math.PI/2);
   c.drawImage(photo,-w/2,-h/2,w,h);c.restore();
   range.setAttribute('aria-valuetext',Math.round(zoom*100)+'%')
  }
  range.oninput=()=>draw();
  pad.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0)return;
   pad.setPointerCapture(e.pointerId);
   drag={x:e.clientX,y:e.clientY,id:e.pointerId,scale:pad.getBoundingClientRect().width}
  };
  pad.onpointermove=e=>{
   if(!drag||e.pointerId!==drag.id)return;
   dx+=(e.clientX-drag.x)/drag.scale;dy+=(e.clientY-drag.y)/drag.scale;
   drag.x=e.clientX;drag.y=e.clientY;draw()
  };
  pad.onlostpointercapture=()=>{drag=null};
  pad.onkeydown=e=>{
   const step=e.shiftKey ? .1 : .025;
   if(e.key==='ArrowUp')dy-=step;else if(e.key==='ArrowDown')dy+=step;
   else if(e.key==='ArrowLeft')dx-=step;else if(e.key==='ArrowRight')dx+=step;
   else return;
   e.preventDefault();draw()
  };
  return {
   show(){area.replaceChildren(pad);container.replaceChildren(tools);draw()},
   encode(){
    const out=el('canvas');out.width=out.height=128;draw(out);
    for(const quality of [.92,.86,.76,.62]){
     const url=out.toDataURL('image/jpeg',quality);
     if(url.startsWith('data:image/jpeg;base64,')&&url.length<=32768)return url
    }
    throw Error('照片暂时无法处理，请换一张试试。')
   }
  }
 }
 async function decode(file){
  if(file.size>16*1024*1024)throw Error('请使用 16 MB 以内的照片。');
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('请选择 JPG、PNG 或 WebP 图片。');
  const object=URL.createObjectURL(file);
  try{
   const photo=new Image();photo.src=object;
   try{await photo.decode()}catch{throw Error('无法读取这张照片，请换一张试试。')}
   const w=photo.naturalWidth,h=photo.naturalHeight;
   if(!w||!h||w*h>50000000)throw Error('请使用 5000 万像素以内的照片。');
   const copy=el('canvas'),scale=Math.min(1,2048/Math.max(w,h));
   copy.width=Math.max(1,Math.round(w*scale));copy.height=Math.max(1,Math.round(h*scale));
   copy.getContext('2d').drawImage(photo,0,0,copy.width,copy.height);
   return copy
  }finally{URL.revokeObjectURL(object)}
 }
 function edit(onSaved,preset,onLateSaved){
  if(!me)return;
  const user=me;
  let ref=user.portrait||'',tone=user.avatar??((user.id-1)%9),crop=null,busy=false;
  const form=el('form');form.id='profileForm';form.noValidate=true;
  const preview=el('div','','pf-preview'),area=el('div','','pf-window'),face=el('span','','avatar');
  const caption=el('div','','pf-caption');caption.setAttribute('aria-live','polite');
  const upload=el('input');upload.id='profileUpload';upload.type='file';upload.hidden=true;
  upload.accept='image/jpeg,image/png,image/webp';
  const choose=button('选择照片',()=>upload.click(),'profileChoose','pf-choose');
  const camera=el('span');
  camera.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.8h4.3l1.9-3h5.6l1.9 3H21a1 1 0 0 1 1 1v11a1.7 1.7 0 0 1-1.7 1.7H3.7A1.7 1.7 0 0 1 2 18.8v-11a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4.3"/></svg>';
  choose.prepend(camera);preview.append(area,caption);
  const tabs=el('div','','pf-modes');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','头像样式');
  const shelf=el('div','','pf-shelf');shelf.setAttribute('role','group');
  const artTab=button('风景',()=>switchTo('art'),'profileArt','');
  const letterTab=button('首字',()=>switchTo('letter'),'profileLetters','');
  const photoTab=button('照片',()=>switchTo('photo'),'profilePhoto','');
  tabs.append(artTab,letterTab,photoTab);
  const fieldLabel=el('label','','pf-field'),line=el('span','显示名称','pf-fieldLabel');
  const count=el('span');count.id='profileCount';line.append(count);
  const input=el('input');input.id='profileName';input.autocomplete='nickname';
  input.placeholder=user.username;input.value=user.displayName||'';input.dir='auto';
  input.setAttribute('aria-label','显示名称');input.setAttribute('aria-describedby','profileHint profileCount');
  const hint=el('p','','pf-hint');hint.id='profileHint';
  const error=el('p','','pf-error');error.setAttribute('role','alert');error.hidden=true;
  const save=button(typeof onSaved==='function'?'保存并继续':'保存',null,'profileSave','primary');
  save.type='submit';
  fieldLabel.append(line,input);
  form.append(preview,tabs,shelf,upload,fieldLabel,hint,error,save);
  const storedPhoto=ref.startsWith('/api/portraits/')?ref:'';
  let selected=ref.startsWith('art:')?Number(ref[4]):0;
  let mode=storedPhoto?'photo':ref?'art':'letter';
  if(Number.isInteger(preset)&&preset>=0&&preset<6){selected=preset;mode='art';ref='art:'+preset}
  function fail(text){
   error.hidden=!text;error.textContent=text;
   if(text)error.scrollIntoView({block:'nearest'})
  }
  function setBusy(state){busy=state;form.inert=state;form.setAttribute('aria-busy',String(state));save.disabled=state}
  function switchTo(tab){
   if(tab==='photo'&&!storedPhoto&&!crop){upload.click();return}
   if(tab===mode&&tab!=='photo')return;
   mode=tab;fail('');render();
   LinkMotion.animate(shelf,[{opacity:.26,translate:'0 4px'},{opacity:1,translate:'0 0'}],210)
  }
  function refresh(){
   const value=input.value.normalize('NFC').trim(),length=[...value].length;
   count.textContent=length+' / 24';count.classList.toggle('invalid',length>24);
   const valid=length<=24&&!/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Cf}]/u.test(input.value.replace(/[\u200c\u200d]/g,''));
   input.setAttribute('aria-invalid',String(!valid));
   if(mode!=='photo'||!crop)picture({...user,avatar:tone,portrait:ref,displayName:value},face);
   if(mode==='letter')for(const b of shelf.children)b.firstChild.textContent=face.textContent;
   return valid
  }
  function render(){
   ref=mode==='photo'?storedPhoto:mode==='art'?'art:'+selected:'';
   const cropping=!!crop&&mode==='photo';
   form.dataset.mode=mode;
   for(const [n,type] of [[artTab,'art'],[letterTab,'letter'],[photoTab,'photo']])n.setAttribute('aria-pressed',String(mode===type));
   area.replaceChildren(face);shelf.replaceChildren();shelf.setAttribute('aria-label',mode==='art'?'风景头像':mode==='letter'?'头像底色':'调整照片');
   if(mode==='photo'){
    if(crop)crop.show();
    const text=el('p',cropping?'拖动照片调整位置':'当前照片','pf-photoLabel');
    caption.replaceChildren(text,choose);
    choose.lastChild.textContent='更换照片';
    if(!cropping)shelf.append(el('p','也可以使用风景或首字替换这张照片。'))
   }else{
    const options=mode==='art'?scenes:tones;
    caption.textContent=options[mode==='art'?selected:tone];
    for(let n=0;n<options.length;n++){
     const b=button('',()=>{
      if(mode==='art')selected=n;else tone=n;
      ref=mode==='art'?'art:'+n:'';
      caption.textContent=options[n];
      for(const s of shelf.children)s.setAttribute('aria-pressed',String(s===b));
      refresh();fail('')
     },'','pf-option');
     b.title=options[n];b.setAttribute('aria-label',options[n]);
     b.setAttribute('aria-pressed',String(n===(mode==='art'?selected:tone)));
     const mini=el('span','','avatar');mini.setAttribute('aria-hidden','true');mini.dataset.tone=n;
     if(mode==='art'){const pic=new Image();pic.alt='';pic.src=art(n);mini.append(pic)}
     b.append(mini);shelf.append(b)
    }
   }
   hint.textContent=cropping?'将上传裁切后的 128 × 128 像素头像，群成员可见。':'群成员可见你的头像和显示名称。登录名不变。';
   refresh()
  }
  upload.onchange=async()=>{
   const file=upload.files[0];upload.value='';
   if(!file||busy)return;
   fail('');setBusy(true);
   try{
    const photo=await decode(file);
    if(!form.isConnected||me?.id!==user.id)return;
    crop=cropper(photo,shelf,area);switchTo('photo')
   }catch(e){fail(e.message)}
   finally{setBusy(false)}
   if(form.isConnected&&dlg.open)(area.querySelector('canvas')||photoTab).focus({preventScroll:true})
  };
  input.oninput=()=>{refresh();fail('')};
  form.onsubmit=async e=>{
   e.preventDefault();if(busy)return;
   if(!refresh()){fail('请使用最多 24 个可见字符。');input.focus();return}
   setBusy(true);fail('');
   try{
    const portrait=mode==='photo'&&crop?crop.encode():ref;
    const data=await api('profile',{displayName:input.value.normalize('NFC').trim(),avatar:tone,portrait});
    if(me?.id!==user.id)return;
    update(data);
    if(!form.isConnected||!dlg.open){
     // Closing an in-flight editor cannot recall an acknowledged save. Do
     // not advance the guide or close a different dialog opened since then.
     onLateSaved?.(data.user);toast('个人资料已更新');return
    }
    if(typeof onSaved==='function')onSaved(data.user);
    else{dlg.close();toast('个人资料已更新')}
   }catch(e){
    if(me?.id!==user.id)return;
    if(form.isConnected&&dlg.open)fail(e.message);
    else toast(e.message)
   }
   finally{setBusy(false)}
  };
  render();modal('个人资料',form);
  dlg.scrollTop=0;
  tabs.querySelector('[aria-pressed=true]').focus({preventScroll:true})
 }
 return {art,picture,name,edit}
})();
