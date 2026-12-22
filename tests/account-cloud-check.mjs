// Run with Node 24. No fetch calls, no real accounts, database entirely in memory.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,pbkdf2Sync} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {rooms} from '../cloud/rooms.ts';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../cloud/schema.sql',import.meta.url),'utf8'));
const digest = text => createHash("sha256").update(text).digest("hex");
const time = () => Math.floor(Date.now()/1000);
const resetLimits = () => sql.exec('DELETE FROM limits');
let beforeBatch;
const env = {DB:{
  prepare(query) {
    const s = sql.prepare(query);
    let args = [];
    return {
      bind(...values) {args=values;return this},
      first() {return s.get(...args) ?? null},
      all() {return {results:s.all(...args)}},
      run() {return s.run(...args)}
    };
  },
  batch(statements) {
    const interleave = beforeBatch;
    beforeBatch = null;
    interleave?.();
    sql.exec("BEGIN");
    try {
      const result = statements.map(s=>s.all());
      sql.exec("COMMIT");
      return result;
    } catch(error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }
}};
let count = 0;
async function call(route, data, cookie='', expected=200, account, ip="192.0.2.1") {
  const path = "/api/"+route;
  const headers = {"CF-Connecting-IP":ip, cookie,"Content-Type":"application/json"};
  if(account!==undefined) headers["X-MRL-User"] = String(account);
  const req = new Request("https://example.test"+path, {
    method:data ? "POST" : "GET", headers,body:data ? JSON.stringify(data) : undefined
  });
  const response = await rooms(req,env,path).catch(err=>{
    if(err instanceof Response) return err;
    throw err;
  });
  const body = await response.json();
  const status = response.status;
  if(expected!==null) assert.equal(status, expected, route+" returned "+status+" "+(body.error??""));
  if(status>=400) assert.deepEqual(Object.keys(body),["error"]);
  const set = response.headers.get("Set-Cookie") ?? "";
  count++;
  return {body,status,set,cookie:set.split(";")[0]};
}
const username="Lake_Stone";
// Count Unicode code points, not UTF-16 code units, at both boundaries.
const password="雨夜7Q🌿山4!";
const tooShort="雨夜7Q🌿山4";
const newPassword="绿茶9k🪴湖2?";
const third="Lemon🍋4#";
const longest="山".repeat(120)+password;
const login=(secret,remember,status=200)=>call("login",{username,password:secret,remember},"",status);
const get=(s,status=200,uid)=>call("account",null,s.cookie,status,uid);
const revoke=(s,pass,status=200)=>call("account/revoke",{password:pass},s.cookie,status);
const recover=async(s,pass)=>(await call("account/recovery",{password:pass},s.cookie)).body.code;
const reset=(code,secret,status=200)=>call("reset",{username,code,newPassword:secret},"",status);
const change=(s,pass,secret,status=200)=>call("account/password",{password:pass,newPassword:secret},s.cookie,status);

await call("account",null,"",401);
for(const weak of [tooShort,longest+"x","password123456789","abcdefghijklmno","123456789012345","🍵🔥".repeat(9),"a".repeat(16)," ".repeat(17),"a".repeat(14)+"bc"]) {
  await call("register",{username,password:weak},"",400);
}
await call("register",{username:"UsernameIsLongEnough",password:"usernameislongenough"},"",400);
resetLimits();
const t0=time();
const s1=await call("register",{username,password});
const uid=s1.body.user.id;
assert.match(s1.set,/^__Host-mrl_sid=[\da-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
const a1=(await get(s1,200,uid)).body;
assert.deepEqual({username:a1.username,expires:a1.expires,sessions:a1.sessions,hasRecovery:a1.hasRecovery},
  {username,expires:a1.expires,sessions:1,hasRecovery:false});
assert.ok(a1.expires>=t0+43200 && a1.expires<=time()+43200);
await get(s1,401,uid+1);
await get(s1,401,"");
await call("rooms",{name:"Never created"},s1.cookie,401,uid+1);
assert.equal(sql.prepare("SELECT count(*) n FROM rooms").get().n,0);
const s2=await login(password,true);
assert.match(s2.set,/; Max-Age=1209600$/);
const a2=(await get(s2)).body;
assert.ok(a2.expires>=t0+1209600 && a2.expires<=time()+1209600);
assert.equal(a2.sessions,2);
sql.prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest("expired"),uid,time()-1);
assert.equal((await get(s1)).body.sessions,2);
const other=await call("register",{username:"Unrelated",password:longest,remember:true});
assert.match(other.set,/; Max-Age=1209600$/);
await revoke(s1,third,403);
await call("account/recovery",{password:third},s1.cookie,403);
await change(s1,third,newPassword,403);
await change(s1,password,password,400);
await change(s1,password,tooShort,400);
assert.equal((await get(s2)).body.sessions,2);
assert.deepEqual((await revoke(s1,password)).body,{ok:true});
await get(s2,401);
assert.equal((await get(s1)).body.sessions,1);
await get(other);
resetLimits();
const oldCode=await recover(s1,password);
const code=await recover(s1,password);
assert.match(code,/^[A-F0-9]{5}(-[A-F0-9]{5}){7}$/);
assert.notEqual(oldCode,code);
assert.equal(sql.prepare("SELECT digest FROM account_recovery WHERE uid=?").get(uid).digest,digest(code.replaceAll("-","")));
assert.equal((await get(s1)).body.hasRecovery,true);
await reset(oldCode,newPassword,403);
await reset("invalid",newPassword,403);
await reset(code,tooShort,400);
await reset(code,password,400);
resetLimits();
const s3=await login(password,"true");
assert.doesNotMatch(s3.set,/Max-Age/i);
// An interrupted password update must leave both sessions and recovery code intact.
sql.exec("CREATE TRIGGER abort_delete BEFORE DELETE ON account_recovery BEGIN SELECT RAISE(ABORT,'injected failure'); END;");
await assert.rejects(change(s1,password,third),/injected failure/);
sql.exec("DROP TRIGGER abort_delete");
assert.equal((await get(s3)).body.sessions,2);
assert.equal((await get(s1)).body.hasRecovery,true);
const race=await Promise.all([reset(code.toLowerCase().replaceAll("-"," "),newPassword,null),reset(code,third,null)]);
assert.deepEqual(race.map(r=>r.status).sort(),[200,403]);
const winner=race.find(r=>r.status===200);
assert.match(winner.set,/^__Host-mrl_sid=; .*Max-Age=0/);
assert.deepEqual(winner.body,{ok:true});
const current=race[0]===winner ? newPassword : third;
await reset(code,password,403);
await get(s1,401);
await get(s3,401);
await get(other);
await login(password,false,401);
const s4=await login(current,true);
assert.equal((await get(s4)).body.hasRecovery,false);
const code2=await recover(s4,current);
const s5=await login(current);
const changed=await change(s5,current,password);
assert.deepEqual(changed.body,{ok:true});
assert.match(changed.set,/^__Host-mrl_sid=; .*Max-Age=0/);
await get(s4,401);
await get(s5,401);
await reset(code2,newPassword,403);
await login(current,false,401);
const s6=await login(password);
assert.equal((await get(s6)).body.hasRecovery,false);
await get(other);

// Simulate a password change just before a login session would be issued.
const existing=sql.prepare("SELECT digest FROM users WHERE id=?").get(uid);
beforeBatch=()=>sql.prepare("UPDATE users SET digest=? WHERE id=?").run("0".repeat(64),uid);
await login(password,false,401);
sql.prepare("UPDATE users SET digest=? WHERE id=?").run(existing.digest,uid);
assert.equal((await get(s6)).body.sessions,1);
// A revoked session cannot commit a password change or revoke other sessions.
for(const action of [s=>change(s,password,newPassword,401),s=>revoke(s,password,401)]) {
  const transient=await login(password);
  beforeBatch=()=>sql.prepare("DELETE FROM sessions WHERE token=?").run(digest(transient.cookie.split("=")[1]));
  await action(transient);
  assert.equal((await get(s6)).body.sessions,1);
}

resetLimits();
const salt='f3'.repeat(16);
const legacy="12345678";
sql.prepare("INSERT INTO users(username,canonical,salt,digest) VALUES(?,?,?,?)")
  .run("Legacy","legacy",salt,pbkdf2Sync(legacy,salt,100000,32,"sha256").toString("hex"));
const old=await call("login",{username:"legacy",password:legacy});
await change(old,legacy,newPassword);
await get(old,401);
await call("login",{username:"Legacy",password:newPassword});

resetLimits();
for(let i=0;i<10;i++) await revoke(s6,"bad",403);
await revoke(s6,password,429);
for(let i=0;i<5;i++) await reset("BAD",password,403);
await reset("BAD",password,429);
for(let i=0;i<10;i++) await login("no",false,401);
await login(password,false,429);
resetLimits();
for(let i=0;i<12;i++) await call("reset",{username:"User"+i,code:"BAD",newPassword},"",403);
await call("reset",{username:"AnotherUser",code:"BAD",newPassword},"",429);
sql.prepare("UPDATE sessions SET expires=? WHERE uid=?").run(time()-1,uid);
await get(s6,401);
await get(other);
sql.close();
console.log("PASS: "+count+" local requests, auth, recovery, race, rollback, revocation, rate limits, older accounts");
