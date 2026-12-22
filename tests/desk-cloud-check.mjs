// node tests/desk-cloud-check.mjs. In memory only. No devices, external
// traffic, model calls, account secrets or real media are involved.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {sha} from '../cloud/guard.ts';
import {desk} from '../cloud/desk.ts';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
 CREATE TABLE limits(k TEXT PRIMARY KEY,n INTEGER,expires INTEGER)`);
let race=null,requests=0,now=Date.now();
const db={
 prepare(q){
  const s=sql.prepare(q);
  let values=[];
  return {
   bind(...params){values=params;return this},
   first(){return s.get(...values)??null},
   all(){return {results:s.all(...values)}},
   run(){return this.all()}
  }
 },
 batch(steps){
  const act=race;race=null;act?.();
  sql.exec('BEGIN');
  try{const results=steps.map(s=>s.all());sql.exec('COMMIT');return results}
  catch(e){sql.exec('ROLLBACK');throw e}
 }
};
Date.now=()=>now;
const key=()=>randomBytes(32).toString('hex');
const box=()=>randomBytes(32).toString('base64url');
const login=async(uid,seconds=43200)=>{
 const value=key();
 sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await sha(value),uid,Math.floor(now/1000)+seconds);
 return value
};
const h=await login(1),h2=await login(1),elsewhere=await login(2);
async function call(op,d,session='',expected=200,override={}){
 requests++;
 const req=new Request('https://example.test/api/desk/'+op,{
  method:'POST',headers:{'content-type':'application/json',cookie:session?'__Host-mrl_sid='+session:''},
  body:JSON.stringify(d),...override
 });
 let response;
 try{response=await desk(req,{DB:db},op)}catch(e){if(!(e instanceof Response))throw e;response=e}
 const out=await response.json();
 assert.equal(response.status,expected,op+' '+JSON.stringify(out).slice(0,80));
 assert(response.headers.get('Cache-Control').includes('no-store'));
 assert(!response.headers.has('set-cookie'));
 for(const f of ['owner','guest','session','host','hostSeen','guestSeen','uid','token','link'])assert(!Object.hasOwn(out,f));
 return out
}
const poll=(pass,session='',after=0)=>call('poll',{pass,after},session);
const post=(pass,kind,more={})=>({pass,kind,nonce:key(),box:box(),...more});
const rows=table=>sql.prepare('SELECT COUNT(*) n FROM '+table).get().n;
function empty(){
 for(const t of ['desk_task_links','desk_task_events','desk_task_receipts'])assert.equal(rows(t),0,t)
}
async function activate(side='device',session=h){
 const start=await call('start',{side},session);
 const guest=await call('claim',{invite:start.invite,side:side==='device'?'helper':'device'});
 const reply=await call('approve',{pass:start.pass,code:guest.code},session);
 assert.equal(reply.phase,'active');
 assert.equal(reply.side,side);
 return {host:start.pass,guest:guest.pass,endsAt:reply.endsAt}
}
const finish=pass=>call('stop',{pass});
const invalid=async(pass)=>{
 const ended=await poll(pass);
 assert.equal(ended.phase,'ended');assert.equal(ended.expires,0);
 assert.equal(ended.peerOnline,false);assert.deepEqual(ended.events,[]);
 assert.equal(ended.more,false);assert(!ended.code)
};

await call('start',{side:'device'},'',401);
await call('start',{side:'admin'},h,400);
await call('start',{},h,405,{method:'GET',body:undefined});
await call('start',{},h,415,{headers:{'content-type':'text/plain'}});
await call('start',[],h,400);
await call('start',{},h,400,{body:'broken'});
await call('post',{box:'z'.repeat(280001)},'',413);
await call('post',{},h,413,{headers:{'content-type':'application/json','content-length':'280001'}});
await call('unknown',{},'',404);
await invalid(key());
const start=await call('start',{side:'device'},h);
for(const credential of [start.invite,start.pass])assert.match(credential,/^[a-f0-9]{64}$/);
assert.notEqual(start.invite,start.pass);
assert.equal(start.expires,now+300000);
const stored=JSON.stringify(sql.prepare('SELECT * FROM desk_task_links').get());
for(const credential of [start.invite,start.pass,h])assert(!stored.includes(credential));
const before=await poll(start.pass,h);
assert.equal(before.phase,'inviting');assert.equal(before.peerOnline,false);
await call('claim',{invite:start.invite,side:'device'},'',410);
now+=277000;
const claim={invite:start.invite,side:'helper'};
const visitor=await call('claim',claim);
assert.equal(visitor.side,'helper');assert.match(visitor.code,/^[1-9]\d{5}$/);
assert.equal(visitor.expires,now+300000);
await call('claim',claim,'',410);
const host=start.pass,guest=visitor.pass;
assert(!JSON.stringify(sql.prepare("SELECT * FROM desk_task_links").get()).includes(guest));
const waiting=await poll(host,h);
assert.equal(waiting.phase,'waiting');assert.equal(waiting.code,visitor.code);
assert.equal(waiting.peerOnline,true);assert.equal((await poll(guest)).side,'helper');
await call('post',post(host,'note'),h,409);
await call('post',post(guest,'task'),'',409);
await call('approve',{pass:guest,code:visitor.code},h,403);
await call('approve',{pass:host,code:visitor.code},h2,403);
await call('approve',{pass:host,code:'000000'},h,409);
await call('approve',{pass:host,code:visitor.code},'',401);
const live=await call('approve',{pass:host,code:visitor.code},h);
assert.equal(live.expires,now+120000);assert.equal(live.endsAt,now+7200000);
await call('approve',{pass:host,code:visitor.code},h,409);
await call('poll',{pass:host},'',401);
await call('poll',{pass:host},h2,403);
await call('poll',{pass:host},elsewhere,403);
await call('poll',{pass:guest,after:-1},'',400);
await call('poll',{pass:guest,after:1.5},'',400);
assert(!(await poll(guest)).code);
for(const kind of ['task','cancel'])await call('post',post(host,kind),h,403);
for(const kind of ['progress','finish','detail'])await call('post',post(guest,kind),'',403);
await call('post',post(guest,'note',{side:'device'}),'',403);
await call('post',post(guest,'other'),'',400);
await call('post',post(guest,'cancel'),'',400);
await call('post',post(guest,'cancel',{ref:key()}),'',409);
await call('post',post(host,'progress',{ref:key()}),h,409);
await call('post',post(guest,'note',{ref:key()}),'',400);
await call('post',post(guest,'task',{ref:key()}),'',400);
await call('post',post(guest,'note',{nonce:'not a nonce'}),'',400);
for(const value of ['x','X'.repeat(23)+'=','Z'.repeat(18004),'Z'.repeat(41)])
 await call('post',post(guest,'note',{box:value}),'',400);
const one=post(guest,'task',{box:'x'.repeat(18000)});
const asked=await call('post',one);
assert.equal((await call('post',one)).id,asked.id);
await call('post',{...one,box:box()},'',409);
await call('post',post(guest,'task'),'',409);
const ref=one.nonce;
const progress=post(host,'progress',{ref});
const step=await call('post',progress,h);
const latest=post(host,'progress',{ref});
const step2=await call('post',latest,h);
assert(step2.id>step.id);
assert.equal((await call('post',progress,h)).id,step.id); // no resurrection
await call('post',post(host,'detail',{ref}),h,409);
const comment=post(guest,'note');
await call('post',comment);
await call('post',{...comment,pass:host},h,409);
await call('post',post(host,'note'),h2,403);
await call('post',post(host,'note'),h);
const viewer=await poll(guest);
assert.equal(viewer.side,'helper');assert.equal(viewer.endsAt,live.endsAt);
assert.deepEqual(viewer.events.map(e=>e.kind),['task','progress','note','note']);
assert.equal(viewer.events[0].id,asked.id);
assert.equal(viewer.events[0].box,one.box);
assert.equal(viewer.events[1].ref,ref);
assert.equal((await poll(host,h,asked.id)).events[0].id,step2.id);
for(const e of viewer.events){
 assert(Number.isSafeInteger(e.id)&&e.id>0);
 assert.deepEqual(Object.keys(e).sort(),['box','id','kind','nonce','side',...(e.ref?['ref']:[])].sort())
}
const done=post(host,'finish',{ref});
const posted=await call('post',done,h);
assert.equal((await call('post',done,h)).id,posted.id);
await call('post',post(host,'progress',{ref}),h,409);
await call('post',post(host,'finish',{ref}),h,409);
await call('post',post(guest,'cancel',{ref}),'',409);
assert.deepEqual((await poll(guest)).events.map(e=>e.kind),['task','note','note','finish']);
const secondTask=post(guest,'task');
await call('post',secondTask);
const nextRef=secondTask.nonce;
await call('post',post(host,'progress',{ref:nextRef}),h);
// Explicitly shared text can be attached to a completed task only once,
// even while a different task is awaiting a decision.
const share=post(host,'detail',{ref,box:'z'.repeat(36000)});
await call('post',{...share,box:'z'.repeat(36004)},h,400);
const shared=await call('post',share,h);
assert.equal((await call('post',share,h)).id,shared.id);
await call('post',post(host,'detail',{ref}),h,409);
await call('post',post(host,'detail',{ref:nextRef}),h,409);
await call('post',post(guest,'cancel',{ref:nextRef}));
await call('post',post(host,'detail',{ref:nextRef}),h,409);
await call('post',post(host,'finish',{ref:nextRef}),h,409);
assert.equal((await poll(guest)).events.at(-1).kind,'cancel');
assert.equal(sql.prepare("SELECT count(*) n FROM desk_task_events WHERE kind='progress'").get().n,0);
// Inverse host role. Distinct rooms cannot refer to one another's events.
const second=await activate('helper');
assert.equal((await poll(second.host,h)).side,'helper');
assert.deepEqual((await poll(second.guest)).events,[]);
const otherTask=post(second.host,'task');
assert.equal((await call('post',otherTask,h)).id,1);
await call('post',post(second.guest,'progress',{ref:otherTask.nonce}));
await call('post',post(second.host,'progress',{ref:otherTask.nonce}),h,403);
await call('post',post(guest,'cancel',{ref:otherTask.nonce}),'',409);
await call('post',post(second.guest,'detail',{ref}),'',409);
await finish(second.host);await invalid(second.guest);
assert.equal(rows('desk_task_links'),1);
// Race cancellation against completion after authorization but before write.
const contested=post(guest,'task');
await call('post',contested);
race=()=>sql.prepare(`INSERT INTO desk_task_events(link,id,side,kind,nonce,ref,box,tag)
 SELECT id,n+1,'helper','cancel',?,?,?,? FROM desk_task_links`).run(key(),contested.nonce,box(),key());
await call('post',post(host,'finish',{ref:contested.nonce}),h,409);
assert.equal((await poll(guest)).events.at(-1).kind,'cancel');
assert.equal(sql.prepare("SELECT count(*) n FROM desk_task_events WHERE ref=?").get(contested.nonce).n,1);
await finish(guest);await finish(guest);await invalid(host);
await call('post',comment,'',410);
empty();

// Verify bounded history, pagination and task quotas. Retrying a pruned note
// cannot insert it again, even after the original ciphertext is gone.
now+=61000;
const busy=await activate();
const first=post(busy.guest,'note',{box:'x'.repeat(18000)});
const firstID=await call('post',first);
for(let i=0;i<55;i++)await call('post',post(busy.guest,'note',{box:'x'.repeat(18000)}));
assert.equal((await call('post',first)).id,firstID.id);
for(let i=0;i<30;i++){
 const task=post(busy.guest,'task');
 await call('post',task);
 if(i%2===0)await call('post',post(busy.guest,'cancel',{ref:task.nonce}));
 else{
  await call('post',post(busy.host,'finish',{ref:task.nonce}),h);
  await call('post',post(busy.host,'detail',{ref:task.nonce}),h)
 }
}
await call('post',post(busy.guest,'task'),'',409);
const all=[];
for(let i=0;i<16;i++){
 const page=await poll(busy.host,h,all.at(-1)?.id||0);
 assert(page.events.length<=24);
 assert(page.events.reduce((n,e)=>n+e.box.length,0)<=300000);
 assert(!page.more||page.events.length>0);
 all.push(...page.events);
 if(!page.more)break
}
assert.equal(all.length,48+30+15+15+15);
assert(!all.some(m=>m.nonce===first.nonce));
assert(all.every((e,i)=>!i||all[i-1].id<e.id));
for(let i=0;i<17;i++)await call('post',post(busy.guest,'note'));
await call('post',post(busy.guest,'note'),'',429);
await finish(busy.guest);empty();
now+=61000;
const capped=await activate();
const last=post(capped.guest,'task');
await call('post',last);
sql.exec('UPDATE desk_task_links SET n=2047');
assert.equal((await call('post',post(capped.host,'progress',{ref:last.nonce}),h)).id,2048);
await call('post',post(capped.guest,'note'),'',409);
await call('post',post(capped.host,'finish',{ref:last.nonce}),h);
await call('post',post(capped.host,'detail',{ref:last.nonce}),h);
await finish(capped.host);empty();
const opened=[];
for(let i=0;i<6;i++)opened.push(await call('start',{side:'helper'},h));
await call('start',{side:'helper'},h,429);
for(const record of opened)await finish(record.pass);
empty();

// Neither polling side can keep the other one connected forever.
now+=61000;
const idle=await activate();
now+=31000;
assert.equal((await poll(idle.host,h)).peerOnline,false);
now+=88000;
assert.equal((await poll(idle.host,h)).phase,'active');
now+=1000;await invalid(idle.host);empty();
const idleHost=await activate('helper');
now+=119000;await poll(idleHost.guest);
now+=1000;await invalid(idleHost.guest);empty();
const lapsed=await call('start',{side:'helper'},h);
now+=300000;
await call('claim',{invite:lapsed.invite,side:'device'},'',410);empty();
const timed=await call('start',{side:'helper'},h);
const pending=await call('claim',{invite:timed.invite,side:'device'});
now+=300000;
await call('approve',{pass:timed.pass,code:pending.code},h,410);empty();
const active=await activate();
for(let i=1;i<72;i++){
 now+=100000;
 const snapshot=await poll(active.host,h);
 assert.equal(snapshot.phase,'active');assert.equal(snapshot.endsAt,active.endsAt);
 assert.equal((await poll(active.guest)).phase,'active')
}
now+=100000;await invalid(active.guest);empty();
const short=await login(3,60);
const expires=await activate('device',short);
assert(expires.endsAt<=now+60000);
now+=60000;await invalid(expires.guest);empty();
const cancelled=await activate();
await call('post',post(cancelled.host,'note'),h);
race=()=>sql.exec('DELETE FROM sessions WHERE uid=1');
await call('post',post(cancelled.guest,'note'),'',410);
await invalid(cancelled.guest);empty();
console.log('PASS',requests,'local desk requests, host auth, consent, task lifecycle, scoped disclosure, replay, quotas, timeout, revocation and atomic cleanup');
sql.close();
