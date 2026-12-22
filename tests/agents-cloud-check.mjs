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
assert.deepEqual(await call(a,agents),{policy:'mention',agents:[]});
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
const version="1.0";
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
console.log('PASS',requests,'local requests, agent ACLs, migration, history, revocation, one-use pairing and private drafts');
sql.close();
