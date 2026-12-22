// Node 24, in-memory D1 stand-in. No requests leave this process.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {rooms,auth} from '../cloud/rooms.ts';
import {media} from '../cloud/media.ts';
import {relay} from '../cloud/pairing.ts';

const schema = name=>readFileSync(new URL('../cloud/'+name,import.meta.url),'utf8');
const sql=new DatabaseSync(':memory:');
// Start from 2.8 and exercise an additive first use migration.
sql.exec(schema('schema.sql').split('CREATE TABLE IF NOT EXISTS agent_policy')[0]);
let beforeBatch,requests=0;
const db={
  prepare(q){
    const s=sql.prepare(q); let params=[];
    return {
      bind(...p){params=p;return this},
      first(){return s.get(...params)??null},
      all(){
        const n=sql.prepare('SELECT total_changes() n');
        const before=n.get().n,results=s.all(...params);
        return {results,meta:{changes:n.get().n-before}};
      },
      run(){return this.all()}
    };
  },
  batch(statements){
    const race=beforeBatch;beforeBatch=null;race?.();
    sql.exec('BEGIN');
    try{const result=statements.map(s=>s.all());sql.exec('COMMIT');return result}
    catch(e){sql.exec('ROLLBACK');throw e}
  }
};
const files=new Map();
const env={DB:db,BUCKET:{put:(k,v)=>files.set(k,v),delete:k=>files.delete(k)}};
async function call(client,path,data,status=200){
  requests++;
  const route='/api/'+path;
  const headers={cookie:[client.session,client.binding].filter(Boolean).join('; ')};
  const upload=data instanceof FormData;
  if(!upload)headers['Content-Type']='application/json';
  const req=new Request('https://example.test'+route,
    {headers,method:data?'POST':'GET',body:upload?data:JSON.stringify(data)});
  let res;
  try{
    res=path.endsWith('/messages')?await media(req,env,route,await auth(req,env)):await rooms(req,env,route);
  }catch(e){if(!(e instanceof Response))throw e;res=e}
  const body=await res.json();
  assert.equal(res.status,status,path+' '+JSON.stringify(body).slice(0,200));
  const cookie=res.headers.get('set-cookie')||'';
  if(cookie.startsWith('__Host-mrl_sid='))client.session=cookie.split(';')[0];
  if(cookie.startsWith('__Host-mrl_agent=')){
    for(const s of ['; Secure','; HttpOnly','; Path=/','; SameSite=Strict'])assert(cookie.includes(s));
    client.binding=cookie.split(';')[0];
    assert(!JSON.stringify(body).includes(client.binding.split('=')[1]));
  }
  return body;
}
const a={},b={},other={},b2={};
const credentials=username=>({username,password:'LocalOnly_q7!$'});
for(const [client,user] of [[a,'Alice'],[b,'Bob'],[other,'Carol']])await call(client,'register',credentials(user));
await call(b2,'login',credentials('Bob'));
const first=(await call(a,'rooms',{name:'Studio'})).rooms[0];
await call(b,'join',{invite:first.invite});
const agents='rooms/1/agents',messages='rooms/1/messages';
const join={op:'join',provider:'codex',name:'设计助理'};
sql.exec("INSERT INTO messages(rid,uid,text,ai,nonce,ts) VALUES(1,1,'old',0,'v28',0)");
assert.deepEqual(await call(a,agents),{policy:'context',agents:[]});
sql.exec(schema('upgrade-2.9.sql'));
assert.equal((await call(a,messages)).messages[0].text,'old');
await call(other,agents,undefined,403);
await call(other,agents,join,403);
await call(b,agents,{...join,provider:'unknown'},400);
const bb=await call(b,agents,join);
assert.deepEqual(bb.agents,[{id:bb.joinedId,owner:2,name:join.name,provider:'codex',mineHere:true}]);
const id=bb.joinedId;
assert.equal((await call(b,agents,join)).joinedId,id);
const paired=(await call(b,agents,{...join,name:'远程',provider:'paired'})).joinedId;
assert.notEqual(paired,id);
assert.equal((await call(b2,agents)).agents[0].mineHere,false);
const mine=(await call(a,agents,{...join,provider:'deepseek'})).joinedId;
assert.notEqual(mine,id);
assert.equal((await call(a,agents)).agents[0].mineHere,false);
const send={text:'你好',agentId:id,ai:false,nonce:'actor1',agentName:'ignored'};
for(const wrong of [a,b2,{...a,binding:b.binding}])await call(wrong,messages,send,403);
const sent=await call(b,messages,send);
assert.equal(sent.agentId,id);assert.equal(sent.agentName,join.name);
assert.equal(sent.agentProvider,'codex');assert.equal(sent.ai,true);
assert.equal((await call(b,messages,send)).id,sent.id);
await call(b,messages,{...send,agentId:paired},409);
await call(b,messages,{...send,mentionId:mine},400);
await call(b,messages,{...send,agentId:[]},400);
await call(b,messages,{text:'伪造',agentName:'codex',nonce:'none'});
const ping=await call(a,messages,{text:'请看',mentionId:id,nonce:'ping'});
assert.equal(ping.mentionName,join.name);assert.equal(ping.ai,false);
const form=new FormData();form.set('file',new File(['abc'],'demo.txt'));form.set('agentId',String(id));
await call(b,messages,form,400);assert.equal(files.size,0);
// Ordinary rooms reject actual private links in messages, mentions, AI
// replies and upload captions without applying the broader public-feed rule.
const privatePair='a'.repeat(64)+'.'+'B'.repeat(64);
const priorCount=sql.prepare('SELECT COUNT(*) n FROM messages').get().n;
for(const text of ['请看\nhttps://example.test/connect#'+privatePair+'.mention.keep',
  'https://example.test/desk#'+privatePair+'.device','/DESK#'+privatePair+'.helper']){
 const error=await call(a,messages,{text},400);
 assert(!JSON.stringify(error).includes(privatePair));
 await call(a,messages,{text,mentionId:id},400);
 await call(b,messages,{text,agentId:id},400);
 const caption=new FormData();
 caption.set('file',new File(['abc'],'demo.txt'));caption.set('text',text);
 await call(a,messages,caption,400);
}
assert.equal(sql.prepare('SELECT COUNT(*) n FROM messages').get().n,priorCount);
assert.equal(files.size,0);
for(const text of ['介绍 https://example.test/desk 与 https://example.test/connect',
  '/desk#help /connect?version=1 #apply=example /connect#'+privatePair.slice(0,-1)]){
 assert.equal((await call(a,messages,{text})).text,text);
}
await call(b,agents,{op:'policy',policy:'off'},403);
await call(b,agents,{op:'remove',id:mine},403);
await call(a,agents,{op:'policy',policy:'off'});
await call(a,agents,join,403);
await call(b,messages,{...send,nonce:'off'},403);
await call(b,messages,{text:'old',ai:true},403);
await call(a,messages,{text:'new',mentionId:id},403);
await call(a,messages,{text:'human'});
await call(a,agents,{op:'policy',policy:'context'});
beforeBatch=()=>sql.exec("UPDATE agent_policy SET policy='off' WHERE rid=1");
await call(b,messages,{...send,nonce:'blocked'},403);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM messages WHERE nonce='blocked'").get().n,0);
await call(a,agents,{op:'policy',policy:'mention'});
beforeBatch=()=>sql.exec("INSERT INTO messages(rid,uid,text,ai,nonce,ts) VALUES(1,2,'你好',1,'race',0)");
await call(b,messages,{...send,nonce:'race'},409);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM message_agents WHERE nonce='race'").get().n,0);
const secure=(await call(a,'rooms',{name:'Encrypted',keyId:'a'.repeat(64)})).selectedRoom;
const sas='rooms/'+secure+'/agents',sms='rooms/'+secure+'/messages';
const secureId=(await call(a,sas,{...join,provider:'openai'})).joinedId;
const sealed='MRL1.'+'a'.repeat(48);
await call(a,sms,{text:'clear',agentId:secureId},400);
await call(a,sms,{text:sealed,mentionId:id},403);
assert.equal((await call(a,sms,{text:sealed,agentId:secureId})).text,sealed);
const longSealed='MRL1.'+'a'.repeat(51995);
assert.equal((await call(a,sms,{text:longSealed})).text,longSealed);
await call(b,sas,undefined,403);
await call(a,agents,{op:'remove',id});
await call(b,messages,{...send,nonce:'gone'},403);
const history=(await call(b,messages)).messages;
assert.equal(history.find(m=>m.id===sent.id).agentName,join.name);
assert.equal(history.find(m=>m.id===ping.id).mentionName,join.name);
assert(!history.find(m=>m.nonce==='none').agentName);
await call(a,'rooms/1/remove',{userId:2});
assert.equal((await call(a,agents)).agents.length,1);
await call(b,agents,undefined,403);
const updated=(await call(a,'me')).rooms.find(r=>r.id===1);
await call(b,'join',{invite:updated.invite});
await call(b,messages,{text:'no',agentId:paired},403);
assert.equal((await call(a,agents)).agents[0].id,mine);
await call(a,agents,{op:'remove',id:mine});
assert.deepEqual((await call(a,agents)).agents,[]);
// A paired visitor only has a short-lived draft channel. Exercise the real
// handler and storage code with opaque fixture values. Nothing goes to a model.
const draftBase=sql.prepare('SELECT count(*) n FROM messages').get().n;
const question='q'.repeat(64),answer='a'.repeat(64);
const visitor={},room=first.id;
const pairedJoin={...join,name:'配对助手',provider:'paired'};
let agent=(await call(b,agents,pairedJoin)).joinedId;
const ordinary=(await call(b,agents,join)).joinedId;
async function pair(client,op,data,status=200){
  requests++;
  const req=new Request('https://example.test/api/pair/'+op,{
    method:'POST',headers:{cookie:[client.session,client.binding].filter(Boolean).join('; '),
      'Content-Type':'application/json'},body:JSON.stringify(data)});
  let res;
  try{res=await relay(req,env,op)}catch(e){if(!(e instanceof Response))throw e;res=e}
  assert.equal(res.status,status,'relay '+op);
  assert(!res.headers.has('set-cookie'));
  const payload=await res.json();
  for(const field of ['owner','session','device','rid','messages','username','question','answer'])
    assert(!Object.hasOwn(payload,field),'relay should not disclose '+field);
  return payload;
}
const ended=state=>assert.deepEqual(state,{phase:'ended',expires:0});
const version="1.1";
async function link(accept=true){
  const {id,invite}=await pair(b,'start',{room});
  const {pass,code}=await pair(visitor,'claim',{invite});
  await pair(b,'approve',{id,agent,code});
  if(accept)await pair(visitor,'accept',{pass,version});
  return {id,pass};
}

await pair(visitor,'start',{room},401);
await pair(other,'start',{room},403);
const offer=await pair(b,'start',{room});
assert.equal((await pair(b,'status',{id:offer.id})).phase,'unused');
const peer=await pair(visitor,'claim',{invite:offer.invite});
assert.match(peer.code,/^\d{6}$/);
await pair(visitor,'claim',{invite:offer.invite},410);
const approval={id:offer.id,agent,code:peer.code};
const read={pass:peer.pass},status={id:offer.id},ask={...status,agent,box:question};
assert.equal((await pair(visitor,'check',read)).phase,'waiting');
await pair(visitor,'accept',{...read,version},409);
await pair(b,'ask',ask,409);
await pair(b,'approve',{...approval,code:'000000'},403);
await pair(b,'approve',{...approval,agent:ordinary},403);
await pair({session:b.session},'approve',approval,403);
ended(await pair(b2,'approve',approval)); // same owner, another session
await pair(b,'approve',approval);
await pair(b,'approve',approval,403);
for(const view of [await pair(visitor,'check',read),await pair(b,'status',status)]){
  assert.equal(view.phase,'protocol');
  assert.equal(view.version,version);
  assert.equal(view.box,undefined)
}
await pair(b,'ask',ask,409);
await pair(visitor,'answer',{...read,task:'0'.repeat(64),box:answer},409);
await pair(visitor,'accept',{...read,version:'stale'},409);
assert.equal((await pair(b,'status',status)).phase,'protocol');
assert.equal((await pair(visitor,'accept',{...read,version})).ok,true);
assert.equal((await pair(visitor,'check',read)).phase,'ready');
await pair(visitor,'ask',{...read,...ask},401);
await pair(b,'ask',{...ask,agent:ordinary},409);
await pair(b,'ask',{...ask,box:'x'.repeat(44001)},400);
const {task}=await pair(b,'ask',ask);
await pair(visitor,'accept',{...read,version});
await pair(b,'ask',ask,409);
const inbound=await pair(visitor,'check',read);
assert.equal(inbound.task,task);
assert.equal(inbound.box,question);
assert.equal(inbound.phase,'question');
assert.equal((await pair(b,'status',status)).box,undefined);
const response={...read,task,box:answer};
await pair(visitor,'answer',{...response,task:'0'.repeat(64)},409);
await pair(visitor,'answer',response);
await pair(visitor,'answer',response,409);
assert.equal((await pair(visitor,'check',read)).box,undefined);
assert.equal((await pair(b,'status',status)).box,undefined);
ended(await pair(b2,'status',{...status,task}));
ended(await pair({session:b.session},'status',{...status,task}));
assert.equal((await pair(b,'status',{...status,task})).box,answer);
// Possession of the relay pass never grants messaging or group access.
await call(visitor,messages,undefined,401);
await call(visitor,messages,{...read,text:'attempt',agentId:agent},401);
await call(a,messages,{...read,text:'attempt',agentId:agent},403);
await call(visitor,agents,{...read,...join},401);
await pair(b,'finish',{...status,task});
assert.equal((await pair(visitor,'check',read)).phase,'ready');
await pair(visitor,'answer',response,409);
await pair(visitor,'stop',read);
ended(await pair(b,'status',status));
ended(await pair(visitor,'check',read));

const declined=await link(false);
await pair(visitor,'stop',{pass:declined.pass});
ended(await pair(b,'status',{id:declined.id}));
ended(await pair(visitor,'accept',{pass:declined.pass,version}));
// Existing questions must not resurface after an upgrade, even after consent.
const stale=await link(),fromVisitor={pass:stale.pass};
const prior=await pair(b,'ask',{...ask,id:stale.id});
sql.prepare('UPDATE link_pairings SET protocol=NULL WHERE id=?').run(stale.id);
const blocked=await pair(visitor,'check',fromVisitor);
assert.equal(blocked.phase,'protocol');
assert.equal(blocked.box,undefined);
await pair(visitor,'answer',{...fromVisitor,task:prior.task,box:answer},409);
await pair(visitor,'accept',{...fromVisitor,version});
assert.equal((await pair(visitor,'check',fromVisitor)).phase,'ready');
await pair(visitor,'answer',{...fromVisitor,task:prior.task,box:answer},409);
await pair(visitor,'stop',fromVisitor);
const cancelled=await link();
await pair(b,'ask',{...ask,id:cancelled.id});
await pair(b,'cancel',{id:cancelled.id});
ended(await pair(visitor,'check',{pass:cancelled.pass}));
const timed=await link();
const timedTask=await pair(b,'ask',{...ask,id:timed.id});
sql.prepare('UPDATE link_pairings SET deadline=1 WHERE id=?').run(timed.id);
await pair(visitor,'answer',{pass:timed.pass,task:timedTask.task,box:answer},409);
sql.prepare('UPDATE link_pairings SET expires=1 WHERE id=?').run(timed.id);
ended(await pair(visitor,'check',{pass:timed.pass}));
const paused=await link();
await pair(b,'ask',{...ask,id:paused.id});
const waiting=await pair(a,'start',{room});
const separate=await pair(a,'start',{room:secure});
await call(b,agents,{op:'policy',policy:'off'},403);
assert.equal((await pair(visitor,'check',{pass:paused.pass})).phase,'question');
await call(a,agents,{op:'policy',policy:'off'});
ended(await pair(visitor,'check',{pass:paused.pass}));
await pair(b,'start',{room},403);
await call(a,agents,{op:'policy',policy:'mention'});
ended(await pair(visitor,'check',{pass:paused.pass}));
ended(await pair(b,'status',{id:paused.id}));
await pair(visitor,'claim',{invite:waiting.invite},410);
assert.equal((await pair(a,'status',{id:separate.id})).phase,'unused');
assert.equal(sql.prepare('SELECT count(*) n FROM link_pairings WHERE rid=?').get(room).n,0);
const removed=await link();
await pair(b,'ask',{...ask,id:removed.id});
await call(a,agents,{op:'remove',id:agent});
ended(await pair(visitor,'check',{pass:removed.pass}));
agent=(await call(b,agents,pairedJoin)).joinedId;
const closed=await link();
await pair(b,'ask',{...ask,id:closed.id,agent});
await call(b,'logout',{});
ended(await pair(visitor,'check',{pass:closed.pass}));
assert.equal(sql.prepare('SELECT count(*) n FROM messages').get().n,draftBase);
// Start a fresh rate-limit window and exercise the 2.10 -> 2.12 migration
// with a real outstanding offer. All relay bodies are opaque local fixtures.
sql.exec('DELETE FROM limits');
await call(b,'login',credentials('Bob'));
await pair(b,'start',{room,replyMode:'always'},400);
const old=await pair(b,'start',{room});
sql.exec(`ALTER TABLE link_pairings DROP COLUMN replyMode;
  ALTER TABLE link_pairings DROP COLUMN floor;
  ALTER TABLE link_pairings DROP COLUMN consumed;
  ALTER TABLE link_pairings DROP COLUMN sourceId;
  ALTER TABLE link_pairings DROP COLUMN persistent;
  ALTER TABLE link_pairings DROP COLUMN ownerSeen;
  ALTER TABLE link_pairings DROP COLUMN originSession;
  ALTER TABLE link_pairings DROP COLUMN engine;
  ALTER TABLE link_pairings DROP COLUMN runnerState;
  ALTER TABLE link_pairings DROP COLUMN responder;
  DROP TABLE agent_auto_replies;`);
const legacyClaim=await pair(visitor,'claim',{invite:old.invite});
assert.equal(legacyClaim.replyMode,'manual');
assert.equal(legacyClaim.persistent,false);
assert.equal(legacyClaim.responder,'browser');
assert.equal(legacyClaim.runnerState,null);
assert.equal(legacyClaim.engine,null);
const oldApproval={id:old.id,agent,code:legacyClaim.code};
await pair(b,'approve',{...oldApproval,replyMode:'mention'},409);
await pair(b,'approve',oldApproval);
await pair(visitor,'accept',{pass:legacyClaim.pass,version});
assert.equal((await call(a,messages)).messages[0].text,'old');
const mention=(client=b,opts={})=>call(client,messages,{text:'只回答这条问题',mentionId:agent,...opts});
const oldMessage=await mention(a);
await pair(b,'ask',{id:old.id,agent,sourceId:oldMessage.id,box:question,replyMode:'mention'},403);
const rosterMode=async()=> (await call(a,agents)).agents.find(t=>t.id===agent).replyMode;
assert.equal(await rosterMode(),'manual');

async function grant(mode,client=b,rid=room,actor=agent,shareHistory=false){
  const {id,invite,replyMode}=await pair(client,'start',{room:rid,replyMode:mode,shareHistory});
  assert.equal(mode,replyMode);
  const {pass,code,replyMode:claimed}=await pair(visitor,'claim',{invite});
  assert.equal(mode,claimed);
  assert.equal((await pair(visitor,'check',{pass})).replyMode,mode);
  const approve={id,agent:actor,code};
  await pair(client,'approve',approve,409);
  assert.equal((await pair(client,'approve',{...approve,replyMode})).replyMode,mode);
  await pair(visitor,'accept',{pass,version},409);
  await pair(visitor,'accept',{pass,version:'1.0',replyMode},409);
  const consent=await pair(visitor,'accept',{pass,version,replyMode});
  assert.equal(consent.replyMode,mode);
  const ready=await pair(client,'status',{id});
  assert.equal(ready.replyMode,mode);assert.equal(ready.shareHistory,shareHistory);
  assert.equal(ready.floor,consent.floor);
  return {id,pass,floor:ready.floor};
}
const on=await grant('mention');
assert.equal(on.floor,oldMessage.id);
ended(await pair(visitor,'check',{pass:legacyClaim.pass}));
assert.equal(await rosterMode(),'mention');
sql.prepare('UPDATE link_pairings SET seen=? WHERE id=?').run(Date.now()-31000,on.id);
assert.equal(await rosterMode(),undefined);
await pair(visitor,'check',{pass:on.pass});
const askFor=(session,m,status=200)=>pair(b,'ask',{id:session.id,agent,sourceId:m.id,box:question},status);
const visitorReply=(session,task)=>pair(visitor,'answer',{pass:session.pass,task,box:answer});
const post=(session,task,m)=>({text:'仅针对提问的回复',agentId:agent,replyId:m.id,ai:true,
  nonce:'response-'+m.id,autoPair:session.id,autoTask:task});
const wrongAgent=await mention(a,{mentionId:ordinary});
const oldText=await mention(a);
sql.prepare('UPDATE messages SET ts=? WHERE id=?').run(Date.now()-91000,oldText.id);
const attachment=new FormData();
attachment.set('file',new File(['data'],'opaque.txt'));
attachment.set('text','hello');attachment.set('mentionId',String(agent));
for(const invalid of [oldMessage,wrongAgent,oldText,await mention(a,{ai:true}),
  await call(a,messages,attachment),await call(a,messages,{text:'@配对助手 hello'})]){
  await askFor(on,invalid,409)
}
const manualTask=await pair(b,'ask',{id:on.id,agent,box:question});
const handoff=await pair(visitor,'check',{pass:on.pass});
assert.equal(handoff.sourceId,undefined);
await visitorReply(on,manualTask.task);
await call(b,messages,post(on,manualTask.task,oldText),403);
await pair(b,'finish',{id:on.id,task:manualTask.task});
const firstQuestion=await mention(a);
assert.equal((await pair(visitor,'accept',{pass:on.pass,version,replyMode:'mention'})).floor,on.floor);
await call(a,agents,{op:'policy',policy:'context'});
await pair(b,'ask',{id:on.id,agent,sourceId:firstQuestion.id,box:question,context:true},403);
const {task:automated}=await askFor(on,firstQuestion);
const packet=post(on,automated,firstQuestion);
assert.equal((await pair(visitor,'check',{pass:on.pass})).sourceId,firstQuestion.id);
await askFor(on,firstQuestion,409);
await call(b,messages,packet,403); // cannot send before an answer
await visitorReply(on,automated);
assert.equal((await pair(visitor,'check',{pass:on.pass})).sourceId,firstQuestion.id);
const reply=await pair(b,'status',{id:on.id,task:automated});
assert.equal(reply.box,answer);
assert.equal(reply.sourceId,firstQuestion.id);
await call(b,messages,{...packet,autoTask:undefined},400);
await call(b,messages,{...packet,autoTask:'0'.repeat(64)},403);
await call(b,messages,{...packet,agentId:ordinary},403);
await call(b,messages,{...packet,replyId:oldMessage.id},403);
await call({...b2,binding:b.binding},messages,packet,403);
const posted=await call(b,messages,packet);
assert.equal(posted.autoReply,true);
const preview=(await call(a,'me')).rooms.find(r=>r.id===room).last;
assert.equal(preview.agentId,agent);assert.equal(preview.agentName,posted.agentName);assert.equal(preview.autoReply,true);
assert.equal(posted.replyId,firstQuestion.id);
assert.equal(posted.agentId,agent);
assert.equal((await call(b,messages,packet)).id,posted.id);
await call(b,messages,{...packet,nonce:'replay'},403);
await call(b,messages,{...packet,autoPair:undefined,autoTask:undefined},409);
await askFor(on,firstQuestion,409);
const past=(await call(a,messages)).messages.at(-1);
assert.equal(past.autoReply,true);
assert.equal(past.autoPair,undefined);
assert.equal(past.autoTask,undefined);
assert(!JSON.stringify(past).includes(automated));
assert.equal((await pair(b,'status',{id:on.id})).phase,'ready');
let turn=posted;
for(let i=1;i<5;i++){
  const m=await mention(a,{replyId:turn.id});
  const t=await askFor(on,m);
  await visitorReply(on,t.task);
  turn=await call(b,messages,post(on,t.task,m))
}
assert.match((await askFor(on,await mention(a,{replyId:turn.id}),409)).error,/5/);
// A fresh topic is independent. A different scope requires a new handshake.
const pending=await mention(a);
const {task:abandoned}=await askFor(on,pending);
await visitorReply(on,abandoned);
const restricted=await grant('self');
ended(await pair(visitor,'check',{pass:on.pass}));
await call(b,messages,post(on,abandoned,pending),403);
assert.equal(await rosterMode(),'self');
await askFor(restricted,await mention(a),409);
const own=await mention(b);
const selfTask=await askFor(restricted,own);
await visitorReply(restricted,selfTask.task);
assert.equal((await call(b,messages,post(restricted,selfTask.task,own))).autoReply,true);
const revoke=await mention(b);
const revokeTask=await askFor(restricted,revoke);
await visitorReply(restricted,revokeTask.task);
beforeBatch=()=>sql.prepare('DELETE FROM link_pairings WHERE id=?').run(restricted.id);
await call(b,messages,post(restricted,revokeTask.task,revoke),403);
assert.equal(sql.prepare("SELECT count(*) n FROM agent_auto_replies WHERE sourceId=?").get(revoke.id).n,0);
assert.equal(sql.prepare("SELECT count(*) n FROM messages WHERE reply=?").get(revoke.id).n,0);
sql.exec("DELETE FROM limits");
const suspended=await grant('mention');
const historyGrant={id:suspended.id,agent,shareHistory:true};
ended(await pair(a,'history',historyGrant));
await pair({session:b.session},'history',historyGrant,403);
await pair(b,'history',{...historyGrant,agent:ordinary},403);
await pair(b,'history',{...historyGrant,shareHistory:'true'},400);
assert.equal((await pair(visitor,'check',{pass:suspended.pass})).shareHistory,false);
assert.deepEqual(await pair(b,'history',historyGrant),{ok:true,shareHistory:true});
assert.equal((await pair(visitor,'check',{pass:suspended.pass})).shareHistory,true);
const preRevoke=await mention(a);
const pendingHistory=await pair(b,'ask',{id:suspended.id,agent,sourceId:preRevoke.id,box:question,context:true});
await visitorReply(suspended,pendingHistory.task);
assert.deepEqual(await pair(b,'history',{...historyGrant,shareHistory:false}),{ok:true,shareHistory:false});
assert.equal((await pair(b,'status',{id:suspended.id,task:pendingHistory.task})).phase,'ready');
await call(b,messages,post(suspended,pendingHistory.task,preRevoke),403);
await askFor(suspended,preRevoke,409);
await pair(b,'ask',{id:suspended.id,agent,sourceId:(await mention(a)).id,box:question,context:true},403);
await pair(b,'history',historyGrant);
assert.equal((await pair(b,'status',{id:suspended.id})).policy,'context');
const historyJob={id:suspended.id,agent,sourceId:(await mention(a)).id,box:question,context:true};
await pair(b,'ask',historyJob);
await call(a,agents,{op:'policy',policy:'mention'});
await pair(b,'history',historyGrant,403);
await pair(b,'history',{...historyGrant,shareHistory:false});
assert.equal((await pair(visitor,'check',{pass:suspended.pass})).box,undefined);
await pair(b,'ask',{...historyJob,sourceId:(await mention(a)).id},403);
const newer=await mention(a);
const lastTask=await askFor(suspended,newer);
await visitorReply(suspended,lastTask.task);
await call(a,agents,{op:'policy',policy:'off'});
await call(a,agents,{op:'policy',policy:'mention'});
ended(await pair(visitor,'check',{pass:suspended.pass}));
await call(b,messages,post(suspended,lastTask.task,newer),403);
assert.equal(await rosterMode(),undefined);
const sealedActor=(await call(a,sas,pairedJoin)).joinedId;
const privateLink=await grant('self',a,secure,sealedActor);
const ciphertext=await call(a,sms,{text:sealed,mentionId:sealedActor});
const inSecret=await pair(a,'ask',{id:privateLink.id,agent:sealedActor,sourceId:ciphertext.id,box:question});
await visitorReply(privateLink,inSecret.task);
const privatePost={...post(privateLink,inSecret.task,ciphertext),agentId:sealedActor};
await call(a,sms,privatePost,400);
const privateReply=await call(a,sms,{...privatePost,text:sealed});
assert.equal(privateReply.autoReply,true);
assert.equal(privateReply.text,sealed);

// A browser is never a background responder. A runner is a self-reported
// dedicated client, never a bearer of login/session or group-post authority.
sql.exec("DELETE FROM limits");
const manualOffer=await pair(b,'start',{room});
await pair(visitor,'claim',{invite:manualOffer.invite,responder:'bad'},400);
await pair(visitor,'claim',{invite:manualOffer.invite,engine:'agent'},400);
await pair(visitor,'claim',{invite:manualOffer.invite,responder:'runner'},409);
const browser=await pair(visitor,'claim',{invite:manualOffer.invite,engine:null});
assert.equal(browser.responder,'browser');
assert.equal(browser.runnerState,null);
assert.equal(browser.engine,null);
await pair(visitor,'check',{pass:browser.pass,engine:'local'},400);
assert.equal((await pair(visitor,'check',{pass:browser.pass,engine:null})).engine,null);
await pair(visitor,'check',{pass:browser.pass,runnerState:'ready'},409);
await pair(b,'approve',{id:manualOffer.id,agent,code:browser.code,responder:'runner'},409);
await pair(b,'approve',{id:manualOffer.id,agent,code:browser.code,engine:'local'},400);
await pair(b,'approve',{id:manualOffer.id,agent,code:browser.code});
await pair(visitor,'accept',{pass:browser.pass,version,responder:'runner'},409);
await pair(visitor,'accept',{pass:browser.pass,version,engine:'cloud'},400);
await pair(visitor,'accept',{pass:browser.pass,version});
await pair(b,'history',{id:manualOffer.id,agent,shareHistory:true},409);
const browserPing=await pair(b,'status',{id:manualOffer.id,runnerState:'ready'});
assert.equal(browserPing.online,true);assert.equal(browserPing.runnerState,null);
assert.equal(browserPing.responder,'browser');
assert.equal(browserPing.engine,null);
const publicAgent=async()=> (await call(a,agents)).agents.find(t=>t.id===agent);
assert.equal((await publicAgent()).runnerState,null);
assert.equal((await publicAgent()).engine,null);
const runConfig={responder:'runner',replyMode:'self',persistent:true};
const runOffer=await pair(b,'start',{room,replyMode:'self',persistent:true});
for(const engine of ['unspecified','',null,[],false,{name:'local'}]){
 await pair(visitor,'claim',{invite:runOffer.invite,responder:'runner',engine},400);
}
const machine=await pair(visitor,'claim',{invite:runOffer.invite,responder:'runner'});
const runOwner={id:runOffer.id},runPass={pass:machine.pass};
const runCheck=runnerState=>pair(visitor,'check',{...runPass,responder:'runner',runnerState});
const runStatus=()=>pair(b,'status',runOwner);
assert.equal(machine.responder,'runner');assert.equal(machine.runnerState,'paused');
assert.equal(machine.engine,'agent');
assert.equal((await runStatus()).responder,'runner');
await pair(visitor,'check',{...runPass,runnerState:'offline'},400);
await pair(visitor,'check',{...runPass,responder:'browser'},409);
const approvalData={...runOwner,agent,code:machine.code,...runConfig};
await pair(b,'approve',{...approvalData,responder:undefined},409);
await pair(b,'approve',{...approvalData,responder:'browser'},409);
const machineApproval=await pair(b,'approve',approvalData);
assert.equal(machineApproval.responder,'runner');
assert.equal(machineApproval.runnerState,'paused');
assert.equal(machineApproval.engine,'agent');
ended(await pair(visitor,'check',{pass:browser.pass}));
assert.equal((await runCheck('paused')).phase,'protocol');
const consentData={...runPass,version,...runConfig};
await pair(visitor,'accept',{...consentData,responder:undefined},409);
await pair(visitor,'accept',{...consentData,responder:'browser'},409);
const machineConsent=await pair(visitor,'accept',consentData);
assert.equal(machineConsent.responder,'runner');
assert.equal(machineConsent.runnerState,'paused');
assert.equal(machineConsent.engine,'agent');
// Already approved responders from before category reporting remain generic.
sql.exec('ALTER TABLE link_pairings DROP COLUMN engine');
assert.equal((await runStatus()).engine,'agent');
assert.equal((await runCheck('paused')).engine,'agent');
const beforeReady=await mention(b);
await askFor(runOwner,beforeReady,409);
await runCheck('error');
assert.equal((await runStatus()).runnerState,'error');
await askFor(runOwner,beforeReady,409);
await runCheck('ready');
await askFor(runOwner,beforeReady,409);
const forMe=await mention(b);
const readyMachine=await pair(b,'resume',{...runOwner,agent});
assert.equal(readyMachine.responder,'runner');assert.equal(readyMachine.runnerState,'ready');
assert.equal(readyMachine.online,true);
assert.equal(readyMachine.engine,'agent');
const shown=await publicAgent();
assert.equal(shown.replyMode,'self');assert.equal(shown.responder,'runner');assert.equal(shown.runnerState,'ready');
assert.equal(shown.engine,'agent');
for(const field of ['peer','device','seen','session','pass','task','code','question','answer'])assert(!Object.hasOwn(shown,field));
// A runner cannot pick up manually commissioned drafts, attachments, other
// people's questions in self mode, or any automatic AI-to-AI chain.
await pair(b,'ask',{...runOwner,agent,box:question},403);
await askFor(runOwner,await mention(a),409);
await askFor(runOwner,await mention(b,{ai:true}),409);
await askFor(runOwner,await mention(b,{replyId:turn.id}),409);
sql.prepare('UPDATE link_pairings SET seen=? WHERE id=?').run(Date.now()-31000,runOwner.id);
assert.equal((await runStatus()).runnerState,'offline');
assert.equal((await runStatus()).online,false);
assert.equal((await publicAgent()).replyMode,undefined);
assert.equal((await publicAgent()).engine,undefined);
await askFor(runOwner,forMe,409);
// A poll without a progress report must not manufacture readiness.
assert.equal((await runCheck()).runnerState,'offline');
await runCheck('working');
const autoJob=await askFor(runOwner,forMe);
const unreported=await runCheck();
assert.equal(unreported.phase,'paused');
for(const k of ['box','task','sourceId'])assert(!Object.hasOwn(unreported,k));
const job=await runCheck('working');
assert.equal(job.task,autoJob.task);assert.equal(job.sourceId,forMe.id);
assert.equal(job.box,question);assert.equal(job.ownerOnline,true);
assert.equal(job.runnerState,'working');
sql.prepare('UPDATE link_pairings SET ownerSeen=? WHERE id=?').run(Date.now()-61000,runOwner.id);
const unattended=await runCheck('working');
assert.equal(unattended.phase,'paused');assert.equal(unattended.ownerOnline,false);
assert.equal(unattended.box,undefined);
await pair(visitor,'answer',{...runPass,task:autoJob.task,box:answer},409);
assert.equal((await runStatus()).phase,'question');
await visitorReply(runPass,autoJob.task);
const payload=post(runOwner,autoJob.task,forMe);
await call(visitor,messages,payload,401);
assert.equal((await pair(b,'status',{...runOwner,task:autoJob.task})).box,answer);
const delivered=await call(b,messages,payload);
assert.equal(delivered.autoReply,true);
await call(b,messages,{...payload,nonce:'duplicate-runner'},403);
await askFor(runOwner,forMe,409);
// Paused/failed responders must not block a fresh question for 90 seconds,
// or resurrect a pending reply even if the owner already fetched the answer.
for(const runnerState of ['paused','error'])for(const answered of [false,true]){
 const target=await mention(b);
 const {task}=await askFor(runOwner,target);
 assert.equal((await runCheck('working')).task,task);
 if(answered){
  await visitorReply(runPass,task);
  assert.equal((await pair(b,'status',{...runOwner,task})).box,answer);
 }
 const discarded=await runCheck(runnerState);
 assert.equal(discarded.phase,'ready');assert.equal(discarded.runnerState,runnerState);
 const status=await pair(b,'status',{...runOwner,task});
 assert.equal(status.phase,'ready');assert.equal(status.consumed,target.id);
 for(const field of ['box','task','sourceId','deadline']){
  assert(!Object.hasOwn(discarded,field));assert(!Object.hasOwn(status,field));
 }
 const cleared=sql.prepare('SELECT * FROM link_pairings WHERE id=?').get(runOwner.id);
 for(const field of ['question','answer','task','sourceId','deadline'])assert.equal(cleared[field],null);
 const whilePaused=await mention(b);
 await mention(a); // Out of scope for this self-only grant.
 await mention(b,{ai:true});
 await runCheck('ready');
 assert.equal((await runStatus()).consumed,whilePaused.id);
 await askFor(runOwner,whilePaused,409);
 await pair(visitor,'answer',{...runPass,task,box:answer},409);
 await call(b,messages,post(runOwner,task,target),403);
 await askFor(runOwner,target,409);
}
const secondJob=await mention(b);
const activeJob=await askFor(runOwner,secondJob);
await pair(b,'cancel',runOwner);
ended(await runCheck('ready'));
ended(await visitorReply(runPass,activeJob.task));
await call(b,messages,post(runOwner,activeJob.task,secondJob),403);

// The responder may declare only a category. Changing it requires a fresh
// invitation, even if both parties previously accepted the same reply scope.
sql.exec('DELETE FROM limits');
for(const engine of ['local','cloud','agent']){
 const other=engine==='local'?'cloud':'local';
 const {id,invite}=await pair(b,'start',{room,replyMode:'self',persistent:true});
 const claim=await pair(visitor,'claim',{invite,responder:'runner',engine,model:'private-name',apiKey:'not-a-real-key'});
 const {pass,code}=claim;
 const approval={id,agent,code,...runConfig,engine};
 const accept={pass,version,...runConfig,engine};
 assert.equal(claim.engine,engine);
 assert.equal((await pair(b,'status',{id})).engine,engine);
 await pair(b,'approve',{...approval,engine:other},409);
 if(engine!=='agent')await pair(b,'approve',{...approval,engine:undefined},409);
 assert.equal((await pair(b,'approve',approval)).engine,engine);
 assert.equal((await pair(b,'resume',{id,agent})).engine,engine);
 await pair(visitor,'accept',{...accept,engine:other},409);
 if(engine!=='agent')await pair(visitor,'accept',{...accept,engine:undefined},409);
 assert.equal((await pair(visitor,'accept',accept)).engine,engine);
 assert.equal((await pair(visitor,'check',{pass,runnerState:'ready',engine})).engine,engine);
 assert.equal((await pair(visitor,'check',{pass})).engine,engine);
 const restored=await pair(b,'resume',{id,agent});
 assert.equal(restored.engine,engine);
 const publicRow=await publicAgent();
 assert.equal(publicRow.engine,engine);
 for(const data of [claim,restored,publicRow])for(const privateField of ['apiKey','model'])assert(!Object.hasOwn(data,privateField));
 const source=await mention(b);
 const {task}=await askFor({id},source);
 await pair(visitor,'check',{pass,runnerState:'paused',engine:other},409);
 const stillActive=await pair(visitor,'check',{pass,runnerState:'working',engine});
 assert.equal(stillActive.task,task);assert.equal(stillActive.engine,engine);
 await pair(b,'cancel',{id});
 ended(await pair(visitor,'check',{pass,engine}));
}

// Permanent grants are device-bound authorizations, never account sessions.
// Test the real sign-in / sign-out flow including cleanup of expired sessions.
sql.exec('DELETE FROM limits');
const forever=253402300799000;
const selection={replyMode:'mention',persistent:true};
const readLink=p=>pair(visitor,'check',{pass:p.pass});
const resumeLink=(p,cli=b)=>pair(cli,'resume',{id:p.id,agent});
const linkedRow=id=>sql.prepare("SELECT * FROM link_pairings WHERE id=?").get(id);
const expireLogin=id=>sql.prepare('UPDATE sessions SET expires=1 WHERE token=?').run(linkedRow(id).session);
const sessionExpiry=id=>sql.prepare('SELECT expires FROM sessions WHERE token=?').get(linkedRow(id).session).expires;
const startPersistent=async(approveOnly=false)=>{
  const start=Date.now();
  const offered=await pair(b,'start',{room,...selection});
  assert.equal(offered.persistent,true);
  assert(offered.expires>=start+300000 && offered.expires<=Date.now()+300000);
  const {id,invite}=offered;
  const arriving=await pair(visitor,'claim',{invite});
  assert.equal(arriving.persistent,true);
  assert.equal(arriving.expires,offered.expires);
  const {pass,code}=arriving;
  await pair(b,'approve',{id,agent,code,replyMode:'mention'},409);
  const allowed=await pair(b,'approve',{id,agent,code,...selection});
  assert(allowed.expires>=start+300000 && allowed.expires<=Date.now()+300000);
  assert.equal(allowed.persistent,true);
  assert.equal((await pair(b,'resume',{id,agent})).phase,'protocol');
  ended(await pair({session:b.session},'resume',{id,agent}));
  if(b2.session)ended(await pair({session:b2.session,binding:b.binding},'resume',{id,agent}));
  await pair(visitor,'accept',{pass,version,replyMode:'mention'},409);
  if(approveOnly)return {id,pass};
  const accepted=await pair(visitor,'accept',{pass,version,...selection});
  assert.equal(accepted.persistent,true);
  assert.equal(accepted.expires,forever);
  return {id,pass}
};
const expiryStart=Date.now(),shortLink=await link();
const shortStatus=await pair(b,'status',{id:shortLink.id});
assert.equal(shortStatus.persistent,false);
assert(shortStatus.expires>=expiryStart+1800000&&shortStatus.expires<=Date.now()+1800000);
ended(await resumeLink(shortLink));
await pair(visitor,'accept',{pass:shortLink.pass,version,persistent:true},409);
await pair(b,'start',{room,persistent:1},400);
const ignored=await startPersistent(true);
sql.prepare('UPDATE link_pairings SET expires=1 WHERE id=?').run(ignored.id);
ended(await pair(visitor,'accept',{pass:ignored.pass,version,...selection}));
ended(await resumeLink(ignored));
const durable=await startPersistent();
{
const queued=await mention(a);
sql.prepare('UPDATE messages SET ts=? WHERE id=?').run(Date.now()-601000,queued.id);
await askFor(durable,queued,409);
sql.prepare('UPDATE messages SET ts=? WHERE id=?').run(Date.now()-590000,queued.id);
const queuedDelivery=await askFor(durable,queued);
await pair(b,'finish',{id:durable.id,task:queuedDelivery.task});
await askFor(durable,queued,409);
}
const activeTime=sessionExpiry(durable.id);
assert.equal((await readLink(durable)).ownerOnline,true);
ended(await resumeLink(durable,a)); // different user
ended(await resumeLink(durable,b2)); // different device
ended(await pair(b,'resume',{id:durable.id,agent:ordinary}));
await pair(visitor,'resume',{id:durable.id,agent},401);
assert.equal((await resumeLink(durable)).phase,'ready');
assert.equal((await resumeLink(durable)).persistent,true);
assert.equal(sessionExpiry(durable.id),activeTime);
const realNow=Date.now;
try{
  Date.now=()=>realNow()+60*60*1000;
  const stalePeer=await readLink(durable);
  assert.equal(stalePeer.phase,'ready');
  assert.equal(stalePeer.ownerOnline,false);
  assert.equal((await pair(b,'status',{id:durable.id})).online,true);
  assert.equal((await readLink(durable)).ownerOnline,true);
  Date.now=()=>realNow()+7*86400000;
  const paused=await readLink(durable);
  assert.equal(paused.phase,'paused');
  assert.equal(paused.persistent,true);
  assert.equal(paused.ownerOnline,false);
  assert.equal(paused.task,undefined);
  assert.equal(paused.box,undefined);
  assert.equal(paused.consumed,undefined);
  assert.equal(paused.expires,forever);
  await pair(b,'resume',{id:durable.id,agent},401);
  assert.equal(sessionExpiry(durable.id),activeTime)
}finally{Date.now=realNow}
expireLogin(durable.id);
await call(b,'login',credentials('Bob'));
assert.equal(linkedRow(durable.id).session,'');
assert.equal((await readLink(durable)).phase,'paused');
ended(await pair(b,'status',{id:durable.id}));
for(const concurrent of await Promise.all([resumeLink(durable),resumeLink(durable)]))assert.equal(concurrent.phase,'ready');
assert.equal((await readLink(durable)).ownerOnline,true);
const lost=await mention(a);
await askFor(durable,lost);
sql.prepare('UPDATE link_pairings SET deadline=1 WHERE id=?').run(durable.id);
assert.equal((await resumeLink(durable)).phase,'ready');
assert.equal(linkedRow(durable.id).question,null);
assert.equal(linkedRow(durable.id).consumed,lost.id);
const interrupted=await mention(a);
const pendingAuto=await askFor(durable,interrupted);
const questionView=await readLink(durable);
const pendingView=await resumeLink(durable);
assert.equal(pendingView.phase,'question');
assert.equal(pendingView.task,pendingAuto.task);
assert.equal(pendingView.deadline,questionView.deadline);
assert.equal(pendingView.consumed,interrupted.id);
assert.equal(pendingView.sourceId,interrupted.id);
assert.equal(questionView.consumed,undefined);
await visitorReply(durable,pendingAuto.task);
const doneView=await resumeLink(durable);
assert.equal(doneView.task,pendingAuto.task);
assert.equal(doneView.phase,'answered');
assert.equal(doneView.box,undefined);
assert.equal((await readLink(durable)).task,undefined);
const answerView=await pair(b,'status',{id:durable.id,task:doneView.task});
assert.equal(answerView.box,answer);
assert.equal(answerView.deadline,pendingView.deadline);
const relayed=post(durable,doneView.task,interrupted);
assert.equal((await call(b,messages,relayed)).autoReply,true);
assert.equal((await resumeLink(durable)).task,undefined);
await askFor(durable,interrupted,409);
const review=await pair(b,'ask',{id:durable.id,agent,box:question});
assert.equal((await resumeLink(durable)).task,undefined);
assert.equal((await resumeLink(durable)).deadline,undefined);
expireLogin(durable.id);
assert.equal((await readLink(durable)).phase,'paused');
await pair(visitor,'answer',{pass:durable.pass,task:review.task,box:answer},409);
await pair(visitor,'stop',{pass:durable.pass});
await call(b,'login',credentials('Bob'));
ended(await resumeLink(durable));

// A queued cancellation takes priority over automatic reattachment.
const queued=await startPersistent();
expireLogin(queued.id);
await call(b,'login',credentials('Bob'));
ended(await pair(b2,'cancel',{id:queued.id}));
assert.equal((await readLink(queued)).phase,'paused');
assert.equal((await pair(b,'cancel',{id:queued.id})).ok,true);
ended(await resumeLink(queued));
ended(await readLink(queued));
const out=await startPersistent();
await call(b,'logout',{});
await call(b,'login',credentials('Bob'));
ended(await resumeLink(out));
ended(await readLink(out));
// Even after a replacement login, revoking the original live device wins.
const replaceLogin=await startPersistent();
const originalDevice=sql.prepare('SELECT id FROM session_info WHERE token=?').get(linkedRow(replaceLogin.id).session);
await call(b,'login',credentials('Bob'));
assert.equal((await resumeLink(replaceLogin)).phase,'ready');
await call(b,'account/device',originalDevice);
ended(await resumeLink(replaceLogin));
ended(await readLink(replaceLogin));
const locked=await startPersistent();
expireLogin(locked.id);
await call(b,'login',credentials('Bob'));
const newPassword='Fruit-River_94!q';
await call(b,'account/password',{password:credentials('Bob').password,newPassword});
delete b2.session;
await call(b,'login',{username:'Bob',password:newPassword});
ended(await resumeLink(locked));
ended(await readLink(locked));
const leftGroup=await startPersistent();
await call(a,'rooms/1/remove',{userId:2});
assert.equal(linkedRow(leftGroup.id),undefined);
ended(await readLink(leftGroup));
ended(await resumeLink(leftGroup));
console.log('PASS',requests,'local requests, browser and runner isolation, readiness, scoped automation, five-turn limit, encrypted rooms, migration, persistence, recovery and revocation');
sql.close();
