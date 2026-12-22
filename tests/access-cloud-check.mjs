// Node 24. Stand-in D1 executes each batch as a single transaction in memory.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {access} from '../cloud/access.ts';
const read=name=>readFileSync(new URL('../cloud/'+name,import.meta.url),'utf8');
const sql=new DatabaseSync(':memory:');
sql.exec(read('schema.sql'));
const db={
 prepare(q){
  if(process.argv.includes('--eager'))sql.prepare(q);
  let params=[];
  return {bind(...p){params=p;return this},first(){return sql.prepare(q).get(...params)??null},
   all(){return {results:sql.prepare(q).all(...params)}},run(){return this.all()}};
 },
 batch(statements){
  sql.exec('BEGIN');
  try{const result=statements.map(s=>s.all());sql.exec('COMMIT');return result}
  catch(e){sql.exec('ROLLBACK');throw e}
 }
};
const q=(query,...p)=>sql.prepare(query).get(...p);
const run=(query,...p)=>sql.prepare(query).run(...p);
for(let i=1;i<=4;i++)run('INSERT INTO users(id,username,canonical,salt,digest) VALUES(?,?,?,?,?)',i,'member'+i,'member'+i,'','');
for(let i=1;i<=3;i++){
 run('INSERT INTO rooms(id,name,owner,invite,key_id) VALUES(?,?,?,?,?)',i,'Room '+i,1,'DIRECT-SECRET-'+i,i===2?'KEY-SECRET':null);
 run('INSERT INTO members(rid,uid) VALUES(?,1)',i);
}
run("INSERT INTO messages(rid,uid,text) VALUES(1,1,'MESSAGE-SECRET')");
let calls=0;
async function call(uid,op='board',data,status=200){
 const path='/api/access/'+op;
 const req=new Request('https://example.test'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
 let res;
 try{res=await access(req,{DB:db},path,uid)}
 catch(e){if(!(e instanceof Response))throw e;res=e}
 const raw=await res.text();
 assert.equal(res.status,status,op+' '+raw.slice(0,120));
 assert(!/DIRECT-SECRET|KEY-SECRET|MESSAGE-SECRET/.test(raw),op);
 calls++;return JSON.parse(raw);
}
const settings={id:1,enabled:true,listed:false,description:'公开练习'};
await call(0,'summary',undefined,401);
assert.deepEqual((await call(3,'summary')).groups,[]);
sql.exec(read('upgrade-access.sql'));
await call(3,'settings',settings,403);
await call(1,'settings',{...settings,id:2},403);
await call(1,'settings',{...settings,description:'00cafebabe00cafebabe00aa'},400);
const {code}=await call(1,'settings',settings);
await call(3,'apply',{code,note:'#join=test'},400);
assert.match(code,/^A-[0-9A-F]{20}$/);
await call(3,'lookup',{id:1},404);
await call(3,'apply',{id:1},409);
assert.equal((await call(3,'lookup',{code})).id,1);
assert(!(JSON.stringify(await call(3))).includes(code));
await call(3,'apply',{code,note:'请让我加入'});
await call(3,'apply',{code},409);
const first=(await call(1)).incoming[0].token;
assert.equal((await call(1,'summary')).pending,1);
assert.equal((await call(4)).incoming.length,0);
await call(4,'review',{token:first,accept:true},409);
await call(4,'withdraw',{token:first},409);
await call(3,'withdraw',{token:first});
await call(3,'apply',{code});
const second=(await call(3)).submitted[0].token;
assert.notEqual(first,second);
await call(1,'review',{token:first,accept:true},409);
await call(1,'review',{token:second,accept:false});
assert.equal((await call(3)).submitted[0].status,'rejected');
assert.equal((await call(3,'summary')).pending,1);
await call(3,'seen',{token:second});
assert.equal((await call(3,'summary')).pending,0);
const rotated=(await call(1,'settings',{...settings,listed:true,rotate:true})).code;
assert.notEqual(code,rotated);
await call(3,'lookup',{code},404);
const list=await call(3,'summary');
assert.equal(list.groups.length,1);
assert.equal(list.groups[0].description,'公开练习');
assert(!JSON.stringify(list).includes(rotated));
await call(3,'apply',{id:1});
const token=(await call(1)).incoming[0].token;
await call(1,'review',{token,accept:true});
assert.equal((await call(3)).submitted[0].status,'approved');
assert.equal((await call(3,'summary')).groups[0].status,'joined');
assert.equal(q('SELECT count(*) n FROM members WHERE uid=3').n,1);
run('DELETE FROM members WHERE rid=1 AND uid=3');
await call(1,'review',{token,accept:true},409);
await call(3,'apply',{id:1});
await call(1,'settings',{id:1,enabled:false,listed:false});
assert.equal((await call(3)).submitted[0].status,'closed');
await call(3,'lookup',{code:rotated},404);
await call(1,'settings',{...settings,listed:true});
await call(4,'apply',{id:1});
run('INSERT INTO members(rid,uid) VALUES(1,4)');
assert.equal((await call(1)).incoming.length,0);
await call(3,'apply',{id:1});
run('UPDATE rooms SET owner=4 WHERE id=1');
assert.equal((await call(3)).submitted[0].status,'closed');
assert.equal((await call(3,'summary')).groups.length,0);
console.log('Access board · '+calls+' simulated Worker responses OK');
