'use strict';
// Only already-visible text in the active conversation is eligible. The local
// extract and model output are ephemeral. They never update chat or the server.
window.LinkRecap=(()=>{
 let version=0,timer=null,result=null,job=null,last='';
 function reset(){
  version++;clearTimeout(timer);result=null;last='';
  job?.abort();job=null
 }
 const enabled=()=>{try{return localStorage.getItem(inboxKey('recap:'+active.id))!=='off'}catch{return true}};
 const eligible=m=>m.roomId===active?.id&&!m.locked&&m.text?.trim()&&!/(#(?:join|apply)=|\/(?:connect|desk)#|sk-[a-zA-Z0-9_-]{16,})/i.test(m.text);
 function source(){
  return messages.slice(-80).filter(eligible).slice(-32).map(m=>({id:m.id,user:m.user.id,text:m.text.trim().replace(/\s+/g,' ').slice(0,340)}))
 }
 // Sentence similarity graph on word features and Chinese bigrams. Select
 // central, non-redundant excerpts, retaining a link to the original message.
 function extract(rows){
  const points=rows.map((m,index)=>{
   const normal=m.text.toLowerCase().replace(/[^\p{L}\d]/gu,' ');
   const terms=new Set(normal.match(/[a-z\d]{2,}/g)||[]);
   for(const match of normal.matchAll(/(?=([\p{Script=Han}]{2}))/gu))terms.add(match[1]);
   const type=/[？?]|能否|是否|待定|待确认|怎么|如何|为什么/.test(m.text)?'待讨论':
    /负责|截止|跟进|安排|提交|交付|明[天早晚]|下周|今晚|请在|完成|预计|计划/.test(m.text)?'行动相关':
    /决定|确认|达成|选用|敲定|采用|定稿|同意|就按/.test(m.text)?'进展':'讨论';
   return {...m,index,terms,type}
  });
  const weights=points.map((a,i)=>points.map((b,k)=>{
   if(i===k)return 0;
   let common=0;for(const t of a.terms)if(b.terms.has(t))common++;
   return common/Math.sqrt((a.terms.size||1)*(b.terms.size||1))
  }));
  const sums=weights.map(row=>row.reduce((s,w)=>s+w,0)||1);
  let rank=points.map(()=>1);
  for(let turn=0;turn<8;turn++)rank=weights.map(row=>.15+.85*row.reduce((s,w,i)=>s+w*rank[i]/sums[i],0));
  const top=[];
  for(let draw=0;draw<3;draw++){
   let best,score=-Infinity;
   for(const p of points){
    if(top.some(x=>p.text===x.text||weights[p.index][x.index]>.8))continue;
    const s=rank[p.index]+(p.type==='讨论'?0:.72)+.33*(p.index+1)/points.length-
     (p.text.length<5?1.6:0)-Math.max(0,...top.map(x=>weights[p.index][x.index]+(x.type===p.type?.44:0)));
    if(s>score){score=s;best=p}
   }
   if(!best||score<0&&top.length)break;
   top.push(best)
  }
  return top.sort((a,b)=>a.index-b.index)
 }
 function label(){
  const n=$('#meta');
  n.querySelector('.recapLabel')?.remove();
  $('#roomName').title='群成员与邀请';
  if(!active||!result||result.room!==active.id||!enabled())return;
  const mark=el('span',result.text?' · AI 总结':' · 回顾','recapLabel');
  n.append(mark);$('#roomName').title='讨论回顾、群成员与邀请';
  $('#roomName').setAttribute('aria-label',active.name+'，讨论回顾、群成员与邀请')
 }
 function anonymize(rows,limit=3200){
  const ids=new Map(),out=[];let used=0;
  for(const m of rows.slice().reverse()){
   if(!ids.has(m.user))ids.set(m.user,ids.size+1);
   const line=(m.user===me.id?'我':'成员 '+ids.get(m.user))+' · '+m.text;
   if(used+line.length>=limit)break;out.unshift(line);used+=line.length+1
  }
  return out.join('\n')
 }
 function queue(force=false){
  if(!me||!active||!enabled())return;
  const key=version,epochRoom=epoch,rid=active.id;
  const signature=String(rid)+'/'+messages.length+'/'+messages.at(-1)?.id+'/'+messages.filter(m=>m.locked).length;
  if(!force&&signature===last)return;
  clearTimeout(timer);
  timer=setTimeout(async()=>{
   if(key!==version||epochRoom!==epoch||!enabled())return;
   const rows=source();if(rows.length<3){result=null;label();return}
   const task=new AbortController();job?.abort();job=task;
   const live=()=>key===version&&epochRoom===epoch&&!task.signal.aborted&&enabled();
   let policy;
   try{policy=(await LinkAgents.load()).policy}catch{return}
   if(!live())return;
   if(policy==='off'){result=null;last='';label();return}
   last=signature;
   const snap={room:rid,rows,policy,excerpts:extract(rows),text:''};
   result=snap;
   label();
   // No download, request for permission or fallback to a cloud provider.
   if(policy!=='context'||LinkWindow.doc().hidden||!window.Summarizer||rows.length<4)return;
   const config={type:'tldr',format:'plain-text',length:'short',expectedInputLanguages:['zh'],outputLanguage:'zh'};
   let local;
   try{
    if(await window.Summarizer.availability(config)!=='available'||!live())return;
    local=await window.Summarizer.create({...config,signal:task.signal});
    if(!live())return;
    const text=await local.summarize(anonymize(rows),{signal:task.signal});
    if(!live()||!text?.trim())return;
    const fresh=await LinkAgents.load();
    if(!live()||fresh.policy!=='context')return;
    snap.text=text.trim().slice(0,600);label()
   }catch{}finally{local?.destroy?.()}
  },force?0:850)
 }
 function section(open=false){
  const d=el('details','','recap'),head=el('summary','讨论回顾'),body=el('div','','recapBody');
  const rid=active.id,session=agentSession;
  d.open=!!open;d.append(head,body);
  async function draw(){
   if(!d.open||!d.isConnected||rid!==active?.id||session!==agentSession)return;
   const cols=source(),key=version;
   body.replaceChildren(el('small','正在核对本群权限…'));
   let policy;
   try{policy=(await LinkAgents.load()).policy}catch{if(body.isConnected)body.replaceChildren(el('small','暂时无法确认本群权限。'));return}
   if(key!==version||!d.open||!d.isConnected)return;
   body.replaceChildren();
   if(policy==='off'){result=null;label();body.append(el('small','群主已关闭本群的 AI 功能。'));return}
   const pref=el('label'),toggle=el('input');toggle.type='checkbox';toggle.checked=enabled();toggle.id='recapOn';
   pref.append(toggle,el('span','在此设备自动整理本群'));
   toggle.onchange=()=>{
    try{localStorage.setItem(inboxKey('recap:'+rid),toggle.checked?'on':'off')}catch{toggle.checked=enabled();return toast('无法保存此设备上的偏好')}
    reset();label();queue(true);draw()
   };
   if(!enabled()){body.append(pref);return}
   const local=result?.room===rid&&result.rows.at(-1)?.id===cols.at(-1)?.id&&result.policy===policy?result:null;
   if(!cols.length)body.append(el('small','有新的文字对话后，可以在这里回顾。'));
   else{
    body.append(el('small',(local?.text?'设备端 AI 总结':'本机要点摘录')+' · 最近 '+cols.length+' 条可用文字'));
    if(local?.text)body.append(el('p',local.text));
    const points=local?.excerpts||extract(cols);
    for(const p of points){
     const b=button('',()=>{dlg.close();if(search.value){search.value='';render()}jumpTo(p.id)},'','recapLine');
     b.append(el('small',p.type),el('span',p.text));body.append(b)
    }
    if(policy==='context'){
     const deep=button('用 AI 整理讨论',()=>Assist.open(null,'',null,{roomId:rid,material:anonymize(cols.slice(-10))}),'deepSummary','hLink');
     body.append(deep,el('small','可先删改最近 10 条文字，确认后才交给所选 AI。'))
    }else body.append(el('small','仅在本机整理。群主允许可选上下文后，可主动交给助理总结。'))
   }
   body.append(pref)
  }
  d.ontoggle=()=>{if(d.open)draw()};
  return d
 }
 function details(){$('#members').dispatchEvent(new CustomEvent('click',{detail:{recap:true}}))}
 return {queue,section,reset,label,details}
})();
