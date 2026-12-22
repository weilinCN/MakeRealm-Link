// Node 24. Local-only SQLite/D1 harness. The mail transport is replaced before any API call.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createCipheriv,createHmac,randomBytes} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {rooms} from "../cloud/rooms.ts";
import {verifyTotp} from "../cloud/guard.ts";

const db=new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../cloud/schema.sql",import.meta.url),"utf8"));
assert.ok(db.prepare("PRAGMA table_info(rooms)").all().some(r=>r.name==="key_id"));
const mail=[], jobs=[];
const originalFetch=globalThis.fetch;
let mailStatus=200, clock=1800000000, requests=0;
const oldClock=Date.now;
Date.now=()=>clock*1000;
db.function("unixepoch",()=>BigInt(clock));
globalThis.fetch=async(url,init)=>{
  assert.equal(url,"https://api.resend.com/emails");
  assert.equal(init.redirect,"error");
  assert.equal(init.headers.Authorization,"Bearer stub-api-key");
  mail.push(JSON.parse(init.body));
  return new Response(null,{status:mailStatus});
};
const env={
  DB:{
    prepare(sql) {
      const statement=db.prepare(sql);
      let args=[];
      return {
        bind(...values){args=values;return this},
        first(){return statement.get(...args)??null},
        all(){return {results:statement.all(...args)}},
        run(){return statement.run(...args)}
      };
    },
    batch(statements) {
      db.exec("BEGIN");
      try {
        const results=statements.map(s=>s.all());
        db.exec("COMMIT");
        return results;
      } catch(error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
  },
  MRL_WAIT_UNTIL(task){jobs.push(task)}
};
const email="test@example.test",username="青釉杯",password="Mint 🍵 tea in a quiet room",fresh="三叶🌿竹9p!夕";
const row=(sql,...args)=>db.prepare(sql).get(...args);
const clear=()=>db.exec("DELETE FROM limits");
const drain=async()=>Promise.all(jobs.splice(0));
const otp=()=>mail.at(-1).text.match(/(\d{6})/)[1];
const wrong=code=>code==="000000" ? "111111" : "000000";
const account=s=>call("account",null,s);
const login=(s,expected=200)=>call("login",{username,password,...s},null,expected);
const start=(s,totp,status=200)=>call("account/email/start",{password,email,totp},s,status);
const bind=(s,code,status=200)=>call("account/email/verify",{code},s,status);
const forgot=(address=email,status=200)=>call("email/start",{email:address},null,status);
const reset=(code,totp,status=200)=>call("email/reset",{email,code,newPassword:fresh,totp},null,status);
const totpStart=(s,status=200)=>call("account/totp/start",{password},s,status);
const enable=(s,totp,status=200)=>call("account/totp/enable",{password,totp},s,status);
const disable=(s,totp,status=200)=>call("account/totp/disable",{password,totp},s,status);
async function call(path,data,session=null,status=200) {
  const route="/api/"+path;
  const req=new Request("https://example.test"+route,{method:data?"POST":"GET",
    headers:{"User-Agent":"private-data Windows NT Chrome/125.0 Edg/125.0",
      "CF-Connecting-IP":"192.0.2.10","Content-Type":"application/json","Cookie":session?.cookie??""},
    body:data ? JSON.stringify(data) : undefined});
  const res=await rooms(req,env,route).catch(err=>{if(err instanceof Response)return err;throw err});
  const body=await res.json();
  const cookie=res.headers.get("Set-Cookie")?.split(";")[0];
  if(status!=null)assert.equal(res.status,status,path+" yielded "+res.status+" "+(body.error??""));
  if(res.status>=400) assert.deepEqual(Object.keys(body),["error"]);
  requests++;
  return {body,cookie,status:res.status};
}
// A second implementation uses a binary string and RFC 4226 dynamic truncation for fixtures.
function codeFor(secret,at=clock) {
  const bits=[...secret].map(c=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5,"0")).join("");
  const seed=Buffer.from(bits.match(/.{8}/g).map(byte=>parseInt(byte,2)));
  const step=Buffer.from(Math.floor(at/30).toString(16).padStart(16,"0"),"hex");
  const mac=createHmac("sha1",seed).update(step).digest();
  return ((mac.readUInt32BE(mac.at(-1)%16) & 0x7fffffff)%1e6).toString().padStart(6,"0");
}

try {
  const alice=await call("register",{username,password});
  const uid=alice.body.user.id;
  const second=await login({remember:true});
  const other=await call("register",{username:"Another",password});
  assert.deepEqual((await call("features")).body,{totpAvailable:false,emailAvailable:false});
  await totpStart(alice,503);
  await start(alice,null,503);
  await forgot(email,503);
  assert.equal(mail.length,0);
  env.MRL_AUTH_KEY=randomBytes(32).toString("hex");
  env.RESEND_API_KEY="stub-api-key";
  await forgot(email,503);
  delete env.RESEND_API_KEY;
  env.MRL_MAIL_FROM="support@example.test";
  await forgot(email,503);
  env.RESEND_API_KEY="stub-api-key";
  assert.deepEqual((await call("features")).body,{totpAvailable:true,emailAvailable:true});
  const profile=(await account(alice)).body;
  assert.equal(profile.sessions,2);
  assert.equal(profile.devices.length,2);
  assert.equal(profile.devices[0].current,true);
  assert.equal(profile.devices[1].device,"Windows · Edge");
  assert.deepEqual(Object.keys(profile.devices[0]).sort(),["created","current","device","expires","id"]);
  assert.doesNotMatch(JSON.stringify(profile),/token|private-data|[a-f0-9]{64}/i);
  await call("account/device",{id:profile.devices[0].id},alice,409);
  await call("account/device",{id:profile.devices[1].id},other,409);
  await call("account/device",{id:profile.devices[1].id},alice);
  await call("account",null,second,401);
  assert.equal((await account(alice)).body.sessions,1);
  assert.equal(row("SELECT count(*) n FROM session_info").n,2);
  await account(other);
  clear();

  // RFC 6238 SHA-1 seed at Unix time 59 has 8-digit value 94287082.
  const old=clock;
  clock=59;
  const key=createHmac("sha256",Buffer.from(env.MRL_AUTH_KEY,"hex")).update("MRL/guard/v1/totp").digest();
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,nonce);
  cipher.setAAD(Buffer.from("mrl-totp:"+uid));
  const box=Buffer.concat([nonce,cipher.update("12345678901234567890"),cipher.final(),cipher.getAuthTag()]).toString("hex");
  db.prepare("INSERT INTO account_totp VALUES(?,?,1,-1,0,'')").run(uid,box);
  assert.equal(await verifyTotp(env,uid,"287082"),box);
  await assert.rejects(verifyTotp(env,uid,"287082"),e=>e.status===403);
  db.exec("DELETE FROM account_totp");
  clock=old;
  clear();

  const otherSession=await login();
  const first=(await totpStart(alice)).body;
  assert.match(first.secret,/^[A-Z2-7]{32}$/);
  assert.match(first.uri,/^otpauth:\/\/totp\/MakeRealm%20Link:/);
  assert.equal(new URL(first.uri).searchParams.get("secret"),first.secret);
  assert.doesNotMatch(row("SELECT secret FROM account_totp").secret,new RegExp(first.secret));
  assert.equal((await account(alice)).body.totpEnabled,false);
  await enable(otherSession,codeFor(first.secret),403);
  clock+=601;
  await enable(alice,codeFor(first.secret),403);
  const secret=(await totpStart(alice)).body.secret;
  const current=()=>codeFor(secret);
  const next=()=>{clock+=30;return current()};
  await enable(alice,"BAD",403);
  await enable(alice,current());
  assert.equal((await account(alice)).body.totpEnabled,true);
  await call("account",null,otherSession,401);
  await totpStart(alice,409);
  const prompt=await login();
  assert.deepEqual(prompt.body,{requiresTotp:true});
  assert.equal(prompt.cookie,undefined);
  await login({password:"not the right password"},401);
  await login({totp:current()},403);
  const keyBackup=env.MRL_AUTH_KEY;
  delete env.MRL_AUTH_KEY;
  await login({},503);
  env.MRL_AUTH_KEY=randomBytes(32).toString("hex");
  await login({totp:next()},503);
  env.MRL_AUTH_KEY=keyBackup;
  const challenge=current();
  const competing=await Promise.all([login({totp:challenge},null),login({totp:challenge},null)]);
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,403]);
  const active=competing.find(r=>r.status===200);
  await account(active);
  clear();
  await call("account/recovery",{password},alice,403);
  await call("account/password",{password,newPassword:fresh},alice,403);
  await start(alice,null,403);
  await disable(alice,"BAD",403);
  await call("account/recovery",{password,totp:next()},alice);
  clear();

  // Unverified mailboxes cannot request reset and bind codes do not work in other sessions.
  const unknown=await forgot("unknown@example.test");
  assert.deepEqual(unknown.body,{ok:true});
  await drain();
  assert.equal(mail.length,0);
  await start(alice,next());
  assert.deepEqual(mail.at(-1).to,[email]);
  const bindCode=otp();
  assert.equal((await account(alice)).body.email,null);
  assert.notEqual(row("SELECT digest FROM account_otp").digest,bindCode);
  await forgot();await drain();
  assert.equal(mail.length,1);
  await bind(active,bindCode,403);
  await bind(alice,wrong(bindCode),403);
  await bind(alice,bindCode);
  await bind(alice,bindCode,403);
  assert.equal((await account(alice)).body.email,email);
  await start(other);
  await bind(other,otp(),409);
  assert.equal((await account(other)).body.email,null);
  await account(alice);
  clear();

  // Failure, expiry, per-challenge guess budget, endpoint request limit and single-use reset.
  mailStatus=503;
  await start(other,null,503);
  assert.equal(row("SELECT count(*) n FROM account_otp").n,0);
  assert.deepEqual((await forgot()).body,unknown.body);await drain();
  assert.equal(row("SELECT count(*) n FROM account_otp").n,0);
  mailStatus=200;
  const sent=await forgot("TEST@EXAMPLE.TEST");
  assert.deepEqual(sent.body,unknown.body);
  await drain();
  const expired=otp();
  await call("email/reset",{email,code:expired,newPassword:"三叶🌿竹9p!"},null,400);
  clock+=601;
  await reset(expired,undefined,403);
  await forgot();await drain();
  await forgot(email,429);
  const limited=otp();
  for(let i=0;i<5;i++)await reset(wrong(limited),undefined,403);
  await reset(limited,undefined,403);
  clear();
  await forgot();await drain();
  const challengeCode=otp();
  await reset(challengeCode,undefined,403);
  await reset(challengeCode,"BAD",403);
  db.prepare("INSERT INTO passkeys VALUES ('test',?,'h','p',0,0,0)").run(uid);
  db.prepare("INSERT INTO chatgpt_links VALUES ('subject',?,0)").run(uid);
  const freshStep=next();
  const attempts=await Promise.all([reset(challengeCode,freshStep,null),reset(challengeCode,freshStep,null)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,403]);
  assert.equal(attempts.find(r=>r.status===200).cookie,"__Host-mrl_sid=");
  await reset(challengeCode,undefined,403);
  await call("account",null,alice,401);
  await call("account",null,active,401);
  assert.equal(row("SELECT count(*) n FROM account_otp").n,0);
  assert.equal(row("SELECT count(*) n FROM passkeys").n,0);
  assert.equal(row("SELECT count(*) n FROM chatgpt_links").n,0);
  assert.equal(row("SELECT count(*) n FROM account_recovery").n,0);
  await account(other);
  await login({},401);
  assert.deepEqual((await login({password:fresh})).body,{requiresTotp:true});
  const restored=await login({password:fresh,totp:next()});
  assert.equal((await account(restored)).body.email,email);
  clear();

  // Offline recovery is the only reset path that removes an active authenticator.
  const recovery=(await call("account/recovery",{password:fresh,totp:next()},restored)).body.code;
  await call("reset",{username,code:recovery,newPassword:password});
  await call("reset",{username,code:recovery,newPassword:fresh},null,403);
  await call("account",null,restored,401);
  const recovered=await login();
  assert.equal((await account(recovered)).body.totpEnabled,false);
  const another=(await totpStart(recovered)).body.secret;
  await enable(recovered,codeFor(another));
  clock+=30;
  await disable(recovered,codeFor(another));
  assert.equal((await account(recovered)).body.totpEnabled,false);
  await login();
  assert.equal((await account(other)).body.sessions,1);
  console.log("PASS: "+requests+" local account guard requests, RFC 6238, replay and race checks, "+mail.length+" mocked emails.");
} finally {
  await drain();
  globalThis.fetch=originalFetch;
  Date.now=oldClock;
  db.close();
}
