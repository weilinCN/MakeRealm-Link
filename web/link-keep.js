'use strict';
// Active grants belong to the signed-in account and the original browser.
// The relay must approve every restoration before any message can leave.
window.LinkKeep=(()=>{
 function bind(links,relay){
  let owner=null,timer=0,channel;
  const role=uid=>'owner-'+uid,stops=uid=>'owner-stop-'+uid;
  const current=o=>o&&o===owner&&o.uid===me?.id&&o.session===agentSession;
  const send=(type,uid,ref)=>channel?.postMessage({type,uid,ref});
  const changed=()=>window.dispatchEvent(new Event('link-pairs-changed'));
  const pause=()=>{clearTimeout(timer);owner=null};
  function expire(agent,v){
   if(links.get(agent)!==v)return;
   links.delete(agent);
   if(v.ref){
    LinkStore.remove(role(v.uid),v.ref).catch(()=>{});
    send('forget',v.uid,v.ref)
   }
   changed()
  }
  async function save(agent,v){
   const o=owner;
   if(!current(o)||v.session!==o.session)throw Error('请重新确认账号');
   const {id,secret,room,replyMode,lengthHint,expires}=v;
   const ref=PairWire.create();
   await LinkStore.put(role(o.uid),ref,{id,secret,room,replyMode,lengthHint,expires,agent,responder:v.responder||'browser',engine:v.engine||null,name:v.name,uid:o.uid,persistent:true});
   if(!current(o)){
    await LinkStore.remove(role(o.uid),ref);throw Error('已切换账号')
   }
   v.ref=ref;v.uid=o.uid;
   send('add',o.uid,ref);schedule(o,22000)
  }
  async function revoke(o,ref,id){
   if(!current(o))return false;
   const result=await relay('cancel',{id});
   if(!result.ok&&result.phase!=='ended')return false;
   if(ref){
    await LinkStore.remove(role(o.uid),ref);
    await LinkStore.remove(stops(o.uid),ref)
   }
   return true
  }
  // A tombstone is durable before we acknowledge an offline disconnect.
  // Clearing it requires acknowledgement from the authenticated relay.
  async function disconnect(agent,v){
   if(links.get(agent)!==v)return false;
   const o=owner;
   links.delete(agent);
   if(!v.ref){await relay('cancel',{id:v.id});return true}
   send('forget',v.uid,v.ref);
   let saved=false;
   try{
    await LinkStore.put(stops(v.uid),v.ref,{id:v.id});saved=true;
    await LinkStore.remove(role(v.uid),v.ref)
   }catch{}
   try{if(navigator.onLine!==false&&await revoke(o,v.ref,v.id))return true}catch{}
   if(!saved){
    if(current(o))links.set(agent,v);
    throw Error('未能撤销授权。请恢复网络后再点断开。')
   }
   schedule(o,3000);
   toast('本机已停止，联网后将完成撤销。');
   return false
  }
  function schedule(o,ms){
   if(!current(o))return;
   clearTimeout(timer);
   timer=setTimeout(()=>scan(o),ms)
  }
  async function health(o,agent,v){
   if(!current(o)||links.get(agent)!==v)return;
   try{
    const d=await relay('resume',{id:v.id,agent});
    if(!current(o)||links.get(agent)!==v)return;
    if(!d.phase)throw Error('暂时无法核对连接');
    if(d.phase==='ended'||d.persistent!==true||d.replyMode!==v.replyMode||!LinkReply.presence(v,d)){
     expire(agent,v);return
    }
    v.expires=d.expires;v.restoring=false;v.lost=false;
    v.accepted=d.version===LinkProtocol.version&&['question','ready','answered'].includes(d.phase);
    if(v.accepted&&d.sourceId&&d.task)LinkReply.resume(links,agent,v,relay,d)
   }catch{
    if(current(o)&&links.get(agent)===v){v.lost=true;v.online=false;o.retry=true}
   }
  }
  async function restore(o,ref){
   if(!current(o))return;
   const entry=await LinkStore.get(role(o.uid),ref);
   if(!entry||entry.uid!==o.uid||!entry.persistent||!current(o))return;
   const id=entry.agent;
   if(!rooms.some(r=>r.id===entry.room))return LinkStore.remove(role(o.uid),ref);
   if(await LinkStore.get(stops(o.uid),ref)||!current(o))return;
   let v=links.get(id);
   if(v&&v.ref!==ref){
    // Two records can briefly coexist when replacing a pairing in a
    // different tab. Never let a stale record override a live grant.
    const d=await relay('resume',{id:entry.id,agent:id});
    if(!current(o)||links.get(id)!==v)return;
    if(d.phase==='ended')return LinkStore.remove(role(o.uid),ref);
    if(!d.persistent||d.replyMode!==entry.replyMode)return;
    expire(id,v);v=null
   }
   if(!v){
    v={...entry,session:o.session,ref,restoring:true,accepted:false};
    links.set(id,v)
   }
   await health(o,id,v)
  }
  async function scan(o){
   if(!current(o))return;
   if(o.running){o.again=true;return o.running}
   o.retry=false;
   o.running=(async()=>{
    const pending=await LinkStore.keys(stops(o.uid));
    for(const ref of pending){
     const row=await LinkStore.get(stops(o.uid),ref);
     if(!row||!current(o))continue;
     try{if(!await revoke(o,ref,row.id))o.retry=true}catch{o.retry=true}
    }
    if(!current(o))return;
    const refs=await LinkStore.keys(role(o.uid));
    if(!current(o))return;
    for(const [id,v] of links)if(v.ref&&(!refs.includes(v.ref)||pending.includes(v.ref)))links.delete(id);
    // Bound startup traffic on profiles with many paired rooms.
    for(let n=0;n<refs.length;n+=4){
     await Promise.allSettled(refs.slice(n,n+4).map(ref=>restore(o,ref))).then(results=>{
      if(results.some(r=>r.status==='rejected'))o.retry=true
     });
     if(!current(o))return
    }
    const temporary=[...links].filter(([,v])=>!v.persistent&&v.responder==='runner');
    for(const [id,v] of temporary){
     if(!current(o)||links.get(id)!==v)continue;
     if(v.expires<=Date.now()){expire(id,v);continue}
     try{
      const d=await relay('status',{id:v.id});
      if(!current(o)||links.get(id)!==v)continue;
      if(d.phase==='ended'||!LinkReply.presence(v,d))expire(id,v);
      else v.lost=false
     }catch{v.lost=true;o.retry=true}
    }
    o.hasWork=refs.length>0||temporary.length>0
   })().catch(()=>{o.retry=!!Array.from(links.values()).some(v=>v.ref)}).finally(()=>{
    o.running=null;
    if(!current(o))return;
    const again=o.again;o.again=false;
    o.delay=o.retry?Math.min(25000,o.delay?2*o.delay:2000):0;
    if(again||o.retry||o.hasWork)schedule(o,again?100:o.delay||25000);
    changed()
   });
   return o.running
  }
  function start(){
   pause();
   if(!cloud||!me)return;
   const o=owner={uid:me.id,session:agentSession};
   o.startup=scan(o)
  }
  function wake(){if(current(owner))schedule(owner,50)}
  function init(){
   if(!cloud)return;
   try{
    channel=new BroadcastChannel('mrl-local-grants-v1');
    channel.onmessage=({data})=>{
     if(!current(owner)||data?.uid!==owner.uid)return;
     if(data.type==='forget'){
      for(const [id,v] of links)if(v.ref&&v.ref===data.ref)links.delete(id);
      changed()
     }else if(data.type==='add')wake()
    }
   }catch{}
   window.addEventListener('online',wake);
   window.addEventListener('pageshow',e=>{if(e.persisted&&me)start()});
   LinkWindow.on('visibilitychange',()=>{if(!LinkWindow.doc().hidden)wake()})
  }
  const ready=()=>owner?.startup||Promise.resolve();
  return {init,start,pause,ready,save,disconnect,expire,wake}
 }
 return Object.freeze({bind})
})();
