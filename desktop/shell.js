// Runs only in this EXE's trusted chat document, including older websites.
// Preserve the existing controls and semantics. Only theme, availability and
// an aggregate count ever cross the native caption bridge.
(()=>{
 'use strict';
 if(window.top!==window || window.__linkFrameReady)return;
 window.__linkFrameReady=true;
 window.__linkReaderTick=()=>{
  if(typeof cloudSession==='undefined'||!cloudSession?.readIfDue)return;
  cloudSession.readIfDue()
 };
 const root=document.documentElement,gate=document.getElementById('gate');
 const pane=document.querySelector('main'),badge=document.querySelector('#floatExpand .fl-count');
 const skin=document.createElement('style');
 skin.textContent=[
  ':root[data-float-native]{--sheet-edge:#e5eafa;--sheet-lens:linear-gradient(113deg,#faebea,#eee9fc 34%,#ddeaff 67%,#d6f3f2)}',
  ':root[data-float-native][data-theme=dark]{--sheet-edge:#242d44;--sheet-lens:linear-gradient(112deg,#392f45,#292d46 34%,#242f48 67%,#223b4a)}',
  ':root[data-float-native],:root[data-float-native] body{background:var(--sheet-edge)!important;overflow:hidden}',
  ':root[data-float-native] #floatFrame{inset:0!important;width:100vw!important;height:100dvh!important;max-width:none;max-height:none;border-radius:0!important;box-shadow:none!important;background:var(--sheet-lens)!important;backdrop-filter:none!important}',
  ':root[data-float-native] #floatFrame:after{border-radius:var(--fl-radius);box-shadow:inset 0 0 0 1px var(--fl-edge),inset 0 1px 1px var(--fl-glow)}',
  ':root[data-float-native][data-float=mini] #floatFrame:after{border-radius:100vmax}',
  ':root[data-float-native][data-float=open] #floatFrame{background:linear-gradient(118deg,#ffffff32,#ffffff09),linear-gradient(165deg,#eeedf9 0%,#edf3fd 46%,#e3eff8 100%)!important}',
  ':root[data-float-native][data-theme=dark][data-float=open] #floatFrame{background:linear-gradient(158deg,#222740,#171e2d 47%,#182438)!important}',
  ':root[data-float-native] #floatBar{padding-inline:17px 10px}',
  ':root[data-float-native] #floatBar #linkPark:hover{color:#a32e48;background:#ffdbde}',
  ':root[data-float-native][data-theme=dark] #floatBar #linkPark:hover{color:#ffe0e4;background:#883746}',
  '@media(max-width:332px){:root[data-float-native] #floatBar .fl-brand{font-size:0}:root[data-float-native] #floatBar .fl-brand b{font-size:14px}}',
  ':root[data-float-native][data-float=open] #floatFrame.fl-sizing #floatBar{min-width:var(--fl-open-w);opacity:0}',
  ':root[data-float-native][data-float=open] #floatFrame.fl-sizing #floatBar .fl-brand{overflow:visible}',
  ':root[data-float-native] #floatBar .fl-control:focus-visible{outline:1.5px solid color-mix(in srgb,var(--fl-soft) 57%,transparent);outline-offset:-3px}',
  ':root[data-link-pointer] :is(#floatShrink,#floatQuick,#floatHome,#floatExpand):focus{outline:none!important}',
  ':root[data-float-native] #floatBar .fl-control:hover{background:var(--fl-action);box-shadow:inset 0 1px 1px var(--fl-edge)}',
  ':root[data-float-native] #floatExpand:focus-visible{outline:2px solid color-mix(in srgb,var(--fl-soft) 60%,transparent);outline-offset:-5px;border-radius:999px}'
 ].join('\n');
 document.head.append(skin);
 const bar=document.getElementById('floatBar');
 function parkControl(){
   if(!bar || !window.pywebview?.api?.park_float || document.getElementById('linkPark'))return;
   const close=document.createElement('button');
   close.type='button';close.id='linkPark';close.title='收起到系统托盘';
   close.className='fl-control';close.setAttribute('aria-label',close.title);
   close.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>';
   close.addEventListener('click',e=>{if(e.isTrusted)void window.pywebview.api.park_float()});
   bar.append(close)
 }
 window.addEventListener('pywebviewready',parkControl);
 parkControl();
 window.addEventListener('keydown',()=>root.removeAttribute('data-link-pointer'),true);
 window.addEventListener('pointerdown',()=>root.setAttribute('data-link-pointer',''),true);
 let last='',dirty=false;
 async function sync(){
   const send=window.pywebview?.api?.desktop_state;
   if(!send||dirty)return;
   const available=!!(gate?.hidden && pane && !pane.hidden && !pane.inert && !document.querySelector('dialog[open]'));
   const dark=root.dataset.theme==='dark';
   const value=available&&badge&&!badge.hidden ? (badge.textContent==='99+'?100:Math.min(100,parseInt(badge.textContent,10)||0)) : 0;
   const snapshot=[dark,available,value].join('/');
   if(last===snapshot)return;
   dirty=true;
   try{await send(dark,available,value);last=snapshot}
   catch{return}
   finally{dirty=false}
   if(last===snapshot)queueMicrotask(sync)
 }
 const observer=new MutationObserver(sync);
 observer.observe(root,{attributes:true,attributeFilter:['data-theme','data-float']});
 for(const el of [gate,pane])if(el)observer.observe(el,{attributes:true,attributeFilter:['hidden','inert']});
 for(const dialog of document.querySelectorAll('dialog'))observer.observe(dialog,{attributes:true,attributeFilter:['open']});
 if(badge)observer.observe(badge,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true,characterData:true});
 window.addEventListener('pywebviewready',sync);
 sync();
})();
