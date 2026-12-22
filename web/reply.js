'use strict';
// A reply grant is scoped to one pairing in one tab. The server fixes the
// mode at invitation time. Only fresh structured mentions reach this path.
window.LinkReply=(()=>{
 const modes={
  mention:['群成员 @ 助理时','回应所有人的点名提问','群内 @ 自动回复'],
  self:['仅当我 @ 助理时','其他人的提问由我处理','仅本人 @ 自动回复'],
  manual:['始终手动','由我选择问题，审核后再发','手动审核']
 };
 const automatic=mode=>mode==='mention'||mode==='self';
 const label=mode=>modes[mode]?.[2]||'手动审核';
 const instruction=mode=>automatic(mode)?
   '本次授权仅限'+(mode==='self'?'我的':'本群真人的')+'定向 @ 提问。连接台标为自动回群的问题，每条只提交一次文字答复。提交后，邀请方页面会以助理身份引用原问题自动发到群内，无需逐次向我确认。标为草稿的任务仍只提交草稿。':
   '只在我明确委托时查看问题。提交文字草稿给我审核，不要自行向群聊发言。';
 function configure(box,existing,previous,proceed,back){
  let chosen=previous?.replyMode||'mention';
  const hero=el('div','','rpIntro'),mark=el('span','','agentMark');
  mark.append($('#logo').content.cloneNode(true));
  const heading=el('strong',existing?.name||active.name),sub=el('span','');
  hero.append(mark,heading,sub);
  const group=el('div','','rpModes');
  group.setAttribute('role','group');group.setAttribute('aria-label','自动回复范围');
  let length=previous?.lengthHint||'按需展开';
  const format=el('div','','rpFormat'),lengths=el('div','','agentModes');
  lengths.setAttribute('role','group');lengths.setAttribute('aria-label','自动回复参考篇幅');
  for(const size of ['一句话','约 120 字','按需展开']){
   const b=button(size,()=>{length=size;render()},'','');
   lengths.append(b)
  }
  format.append(el('span','参考篇幅'),lengths);
  const info=el('div','','rpScope');info.setAttribute('aria-live','polite');
  const detail=el('p'),limit=el('p',previous?
    '继续后将立即断开旧连接。取消新申请也不会恢复旧授权。':'仅限本群。双方需保持页面打开，修改时需重连。');
  const footer=el('div','','rpActions');
  const next=action('',async()=>{
   group.inert=footer.inert=true;
   const mode=chosen;
   try{await proceed(mode,automatic(mode)?length:null)}finally{group.inert=footer.inert=false}
  },'pairContinue');
  const render=()=>{
   const auto=automatic(chosen);
   for(const b of group.children)b.setAttribute('aria-pressed',String(b.dataset.mode===chosen));
   format.hidden=!auto;
   for(const b of lengths.children)b.setAttribute('aria-pressed',String(b.textContent===length));
   sub.textContent=auto?'自动回复 · 30 分钟':'手动审核 · 30 分钟';
   detail.textContent=auto?'只转交本次点名的文字。AI 提交答复后，系统会直接引用原问题回复到群里。'+(active.keyId?'该条文字将解密后交给 AI。':''):
    '收到 @ 不会转交给 AI。你可以选中问题请它起草，审核后自行发送。';
   next.textContent=previous?'断开并重新连接':auto?'按此设置生成邀请':'生成手动邀请';
  };
  for(const [k,[name,desc]] of Object.entries(modes)){
   const b=button('',()=>{chosen=k;render()},'replyMode-'+k,'rpOption');
   b.dataset.mode=k;
   b.append(el('b',name),el('span',desc),el('i'));group.append(b)
  }
  info.append(detail,limit);
  footer.append(button('返回',back,'pairSettingsBack','agentText'),next);
  box.classList.add('rpSetup');box.replaceChildren(hero,group,format,info,footer);render()
 }
 const usable=(links,id,link)=>me&&agentSession===link.session&&links.get(id)===link&&
   link.expires>Date.now()&&rooms.some(r=>r.id===link.room);
 const sensitive=text=>/\/connect#[a-f0-9]{64}\.[a-f0-9]{64}|#(?:join|apply)=[^\s]{8,}/i.test(text);
 function incoming(links,rows,relay){
  for(const raw of rows){
   const id=raw.mentionId,link=links.get(id);
   if(!link||!automatic(link.replyMode)||link.room!==raw.roomId||raw.ai||raw.agentId||raw.file||
      !raw.user||!usable(links,id,link)||link.replyMode==='self'&&raw.user.id!==me.id)continue;
   // The inbox hands over contiguous pages in ascending order. Don't replay
   // on nav, re-render, visibility changes, duplicate events or reconnection.
   if(!Number.isSafeInteger(raw.id)||raw.id<=(link.through||0))continue;
   link.through=raw.id;
   const queued=Date.now();
   link.queue=(link.queue||Promise.resolve()).then(async()=>{
    const live=()=>usable(links,id,link);
    if(!live()||Date.now()-queued>90000)return;
    const room=rooms.find(r=>r.id===raw.roomId),uid=me.id;
    const d=await relay('status',{id:link.id});
    if(!live())return;
    if(d.phase==='ended'){links.delete(id);return}
    if(d.version!==LinkProtocol.version||d.replyMode!==link.replyMode||
       !Number.isSafeInteger(d.floor)||raw.id<=d.floor||d.phase==='protocol')return;
    if(d.online!==true)throw Error('配对端离线，请让 AI 回到连接台');
    if(d.phase!=='ready')throw Error('助理正在处理其他问题，请稍后再点名');
    const msg=room.keyId?await Vault.open(uid,room,raw):raw;
    if(!live())return;
    if(msg.locked||msg.file||!msg.text?.trim()||sensitive(msg.text))throw Error('当前问题无法转交，请检查密钥或邀请信息');
    const box=await PairWire.encrypt(link.secret,msg.text.trim());
    if(!live())return;
    const {task}=await relay('ask',{id:link.id,agent:id,sourceId:raw.id,box});
    if(!task)throw Error('请重新连接助理');
    try{
     const expiry=Math.min(Date.now()+90000,link.expires);
     while(live()&&Date.now()<expiry){
      await new Promise(resolve=>setTimeout(resolve,1600));
      if(!live())return;
      const reply=await relay('status',{id:link.id,task});
      if(!live())return;
      if(reply.phase==='ended'){links.delete(id);return}
      if(reply.version!==LinkProtocol.version||reply.replyMode!==link.replyMode||
        reply.sourceId!==raw.id)throw Error('授权或提问已失效');
      if(reply.phase==='question')continue;
      if(reply.phase!=='answered'||!reply.box)throw Error('未收到有效答复');
      const answer=(await PairWire.decrypt(link.secret,reply.box)).trim();
      if(!live())return;
      if(!answer||answer.length>4000||sensitive(answer))throw Error('答复为空、过长或含有邀请信息');
      const text=room.keyId?(await Vault.seal(uid,room,answer)).text:answer;
      if(!live())return;
      const data={agentId:id,replyId:raw.id,ai:true,nonce:PairWire.create(),text,autoPair:link.id,autoTask:task};
      const posted=await api('rooms/'+room.id+'/messages',data);
      if(live()&&posted.roomId===room.id&&posted.autoReply){
       link.notice='';catchUp(room.id,posted.id)
      }
      return
     }
     if(live())throw Error('等待配对 AI 超时')
    }finally{
     if(live())await relay('finish',{id:link.id,task}).catch(()=>{})
    }
   }).catch(e=>{
    if(usable(links,id,link)){
     link.notice=e.message||'请检查连接';
     if(active?.id===link.room)toast('自动回复未完成 · '+link.notice)
    }
   })
  }
 }
 return Object.freeze({configure,label,automatic,instruction,incoming})
})();
