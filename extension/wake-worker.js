'use strict';
const link='https://makerealm-link.pristinechant1.chatgpt.site';
const providers={
 'https://gemini.google.com':['Gemini',/^\/(?:u\/\d+\/)?app\/[\w-]{6,128}\/?$/],
 'https://claude.ai':['Claude',/^\/chat\/[\w-]{6,128}\/?$/],
 'https://chat.deepseek.com':['DeepSeek',/^\/a\/chat\/s\/[\w-]{6,128}\/?$/]
};
const work=new Map();
const run=async(tabId,func,args=[],world='ISOLATED')=>
 (await chrome.scripting.executeScript({target:{tabId},func,args,world}))[0]?.result;
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const saved=async()=> (await chrome.storage.local.get('wake')).wake||[];
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
async function pages(){
 const out=[];
 for(const tab of await chrome.tabs.query({})){
  if(!tab.url||tab.incognito||tab.discarded||tab.status!=='complete'||!tab.url.startsWith('https://'))continue;
  const u=new URL(tab.url),provider=providers[u.origin];
  if(u.username||u.password)continue;
  const pair=u.origin===link&&u.pathname==='/connect'&&/^#resume=[a-f0-9]{64}$/.test(u.hash);
  if(!pair&&!provider?.[1].test(u.pathname))continue;
  const key=await digest(u.origin+u.pathname+(pair?u.hash:''));
  out.push({id:String(tab.id),tab:tab.id,key,pair,origin:u.origin,path:u.pathname,
    label:pair?'连接台 · '+u.hash.slice(-6):provider[0]+' · '+u.pathname.replace(/\/$/,'').slice(-8)});
 }
 return out
}
function unique(tabs,key){
 const found=tabs.filter(t=>t.key===key);
 return found.length===1?found[0]:null
}
function relay(key){
 const g=globalThis;
 if(g.mrlPort===key)return;
 g.mrlOff?.();g.mrlPort=key;
 const ask=e=>{
  const {id,text,deadline}=e.detail||{};
  if(document.getElementById('delivery')?.hidden!==false||document.getElementById('material')?.textContent!==text)return;
  const keep=setInterval(()=>chrome.runtime.sendMessage({op:'ping'}).catch(()=>{}),18000);
  chrome.runtime.sendMessage({op:'answer',key,id,text,deadline}).catch(()=>null).then(result=>{
   clearInterval(keep);window.dispatchEvent(new CustomEvent(key+id,{detail:result?.text||''}))
  })
 };
 const abort=e=>chrome.runtime.sendMessage({op:'cancel',key,id:e.detail}).catch(()=>{});
 window.addEventListener(key,ask);window.addEventListener(key+'Cancel',abort);
 g.mrlOff=()=>{window.removeEventListener(key,ask);window.removeEventListener(key+'Cancel',abort)}
}
async function hook(key){
 const w=window;
 if(w.__mrlWake?.key===key)return true;
 for(let i=0;i<20&&!document.getElementById('scopeLine')?.textContent;i++)
  await new Promise(resolve=>setTimeout(resolve,100));
 if(!w.MakeRealmLink||!document.getElementById('scopeLine')?.textContent.includes('自动回群'))return false;
 try{
  const stop=w.MakeRealmLink.onMention(({text,deadline,signal,delivery})=>new Promise(resolve=>{
   if(signal.aborted||delivery!=='reply')return resolve(null);
   const id=crypto.randomUUID();
   const end=value=>{clearTimeout(timer);w.removeEventListener(key+id,receive);signal.removeEventListener('abort',abort);resolve(value)};
   const receive=e=>end(e.detail);
   const abort=()=>{w.dispatchEvent(new CustomEvent(key+'Cancel',{detail:id}));end(null)};
   const timer=setTimeout(abort,Math.max(0,deadline-Date.now()-500));
   signal.addEventListener('abort',abort);w.addEventListener(key+id,receive);
   w.dispatchEvent(new CustomEvent(key,{detail:{id,text,deadline}}))
  }));
  w.__mrlWake={key,stop};return true
 }catch{return false}
}
async function detach(r){
 await run(r.p,(k)=>{if(window.__mrlWake?.key===k){window.__mrlWake.stop();delete window.__mrlWake}},[r.id],'MAIN').catch(()=>{});
 await cancel(r)
}
async function cancel(r){
 const job=work.get(r.id);
 if(job){job.cancelled=true;await run(r.c,id=>globalThis.mrlJob?.id===id&&globalThis.mrlJob.ctrl.abort(),[job.id]).catch(()=>{})}
}
async function reconcile(){
 const tabs=await pages(), records=await saved(), bindings=[];
 const old=(await chrome.storage.session.get('live')).live||{};
 for(const r of Object.values(old)){
  if(!records.some(x=>x.id===r.id)||unique(tabs,r.pair)?.tab!==r.p||unique(tabs,r.chat)?.tab!==r.c){
   await detach(r);delete old[r.id]
  }
 }
 await chrome.storage.session.set({live:old});
 for(const b of records){
  const p=unique(tabs,b.pair),c=unique(tabs,b.chat);
  let status='请打开原连接台和原对话，每个只保留一页';
  if(p&&c){
   try{
    const r={...b,p:p.tab,c:c.tab};
    old[b.id]=r;await chrome.storage.session.set({live:old});
    await run(p.tab,relay,[b.id]);
    const ok=await run(p.tab,hook,[b.id],'MAIN');
    status=ok?'已挂接 · 等待点名':'等待自动回群授权，或已有应答器'
   }catch{status='未能连接，请检查网页权限'}
  }
  bindings.push({id:b.id,provider:b.provider,status,label:p&&c?p.label+' → '+c.label:b.provider+' · '+b.id.slice(-5)})
 }
 return {bindings,pairs:tabs.filter(t=>t.pair).map(({id,label})=>({id,label})),
 chats:tabs.filter(t=>!t.pair).map(({id,label,origin})=>({id,label,origin}))}
}
async function config(m){
 if(m.op==='list')return reconcile();
 const records=await saved();
 if(m.op==='remove'){
  await chrome.storage.local.set({wake:records.filter(b=>b.id!==m.id)});
  await reconcile();return {ok:true}
 }
 if(m.op!=='bind'||m.consent!==true)return {ok:false};
 const tabs=await pages(),p=tabs.find(t=>t.pair&&t.id===m.pair),c=tabs.find(t=>!t.pair&&t.id===m.chat);
 if(!p||!c||!unique(tabs,p.key)||!unique(tabs,c.key))return {ok:false,error:'请确认页面仍然打开，且没有重复标签页'};
 if(records.some(b=>b.pair===p.key||b.chat===c.key))return {ok:false,error:'该页面已绑定，请先解除原绑定'};
 await chrome.scripting.executeScript({target:{tabId:c.tab},files:['wake-host.js']});
 const probe=await run(c.tab,()=>globalThis.mrlHostProbe());
 if(!probe?.ok)return {ok:false,error:probe?.reason||'未识别到原会话'};
 const b={id:crypto.randomUUID(),pair:p.key,chat:c.key,provider:providers[c.origin][0]};
 await chrome.storage.local.set({wake:[...records,b]});
 const result=await reconcile();
 if(!result.bindings.find(x=>x.id===b.id)?.status.startsWith('已挂接')){
  await chrome.storage.local.set({wake:records});await reconcile();
  return {ok:false,error:'请确认连接台已授权自动回群，且没有其他应答器'}
 }
 return {ok:true}
}
async function handle(m,s){
 const r=(await chrome.storage.session.get('live')).live?.[m.key];
 if(!r||s.frameId!==0||s.tab?.id!==r.p||s.origin!==link||!s.url?.startsWith(link+'/connect#resume='))return;
 if(m.op==='cancel'){if(work.get(r.id)?.id===m.id)await cancel(r);return}
 if(m.op!=='answer'||work.has(r.id)||typeof m.text!=='string'||!m.text.trim()||m.text.length>9000||
    !Number.isSafeInteger(m.deadline)||m.deadline<Date.now()+2500||m.deadline>Date.now()+95000)return;
 const job={id:m.id};work.set(r.id,job);
 try{
  const valid=async()=>{
   const tabs=await pages(),c=unique(tabs,r.chat);
   return !job.cancelled&&c?.tab===r.c&&unique(tabs,r.pair)?.tab===r.p&&
    (await saved()).some(b=>b.id===r.id)&&Date.now()<m.deadline?c:null
  };
  if(!await valid())return;
  await chrome.scripting.executeScript({target:{tabId:r.c},files:['wake-host.js']});
  const c=await valid();if(!c||job.cancelled)return;
  const text=await run(r.c,async(path,origin,id,text,end)=>{
   if(location.pathname!==path||location.origin!==origin||globalThis.mrlJob)return null;
   const ctrl=new AbortController();globalThis.mrlJob={ctrl,id};
   try{return await globalThis.mrlHostAnswer(text,end,ctrl.signal)}catch{return null}
   finally{delete globalThis.mrlJob}
  },[c.path,c.origin,m.id,m.text,m.deadline]);
  if(text&&await valid())return {text}
 }finally{work.delete(r.id)}
}
let queue=Promise.resolve();
function serial(fn){const q=queue.then(fn);queue=q.catch(()=>{});return q}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m.op==='ping'){reply(true);return}
 const job=s.url===chrome.runtime.getURL('wake.html')?serial(()=>config(m)):handle(m,s);
 job.then(v=>reply(v||null),()=>reply({ok:false,error:'操作未完成，请检查页面与授权'}));return true
});
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());
const sync=()=>serial(async()=>{if((await saved()).length||Object.keys((await chrome.storage.session.get('live')).live||{}).length)await reconcile()}).catch(()=>{});
chrome.tabs.onUpdated.addListener((_,info)=>{if(info.status==='complete'||info.url)sync()});
chrome.tabs.onRemoved.addListener(sync);
chrome.permissions.onRemoved.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
