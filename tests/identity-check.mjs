// Node 24, in-memory SQLite and synthetic identity headers only. No Sites login or network.
import assert from "node:assert/strict";
import {createHash,createHmac,randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {registerHooks} from "node:module";
import {DatabaseSync} from "node:sqlite";
import {rooms} from "../cloud/rooms.ts";

const resolver=registerHooks({resolve(specifier,ctx,next){
  if(ctx.parentURL?.endsWith("/cloud/identity.ts") && ["./rooms","./guard"].includes(specifier))
    return next(specifier+".ts",ctx);
  return next(specifier,ctx);
}});
const {identity}=await import("../cloud/identity.ts");
resolver.deregister();
const sql=new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("../cloud/schema.sql",import.meta.url),"utf8"));
const oldClock=Date.now, oldFetch=globalThis.fetch;
let time=1800000000, count=0, interleave;
sql.function("unixepoch",()=>BigInt(time));
Date.now=()=>time*1000;
globalThis.fetch=async()=>{throw new Error("Unexpected outbound request in an offline test")};
const origin="https://identity.example.test", alpha="subject-test-alpha", beta="subject-test-beta";
const password="七月的桔子汽水 🍊 海边晴朗多云", newPassword="Another orange in a mint garden";
const username="桔子汽水";
const row=(query,...args)=>sql.prepare(query).get(...args);
const clear=()=>sql.exec("DELETE FROM limits");
const env={
  MRL_SIWC_ORIGIN:origin,MRL_AUTH_KEY:randomBytes(32).toString("hex"),
  DB:{
    prepare(query) {
      const stmt=sql.prepare(query);
      let args=[];
      return {
        bind(...v){args=v;return this},
        first(){return stmt.get(...args)??null},
        run(){return stmt.run(...args)},
        all(){return {results:stmt.all(...args)}}
      };
    },
    batch(stmts){
      const hook=interleave;
      interleave=null;
      hook?.();
      sql.exec("BEGIN");
      try {
        const out=stmts.map(s=>s.all());
        sql.exec("COMMIT");
        return out;
      } catch(error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    }
  }
};
async function call(route,{session,subject,email="same-mailbox@example.test",host=origin,
    source=host,userId,data,expected=200}={}) {
  const path="/api/"+route;
  const headers={"Content-Type":"application/json","Origin":source,"CF-Connecting-IP":"192.0.2.6"};
  if(subject)headers["oai-authenticated-user-id"]=subject;
  if(email)headers["oai-authenticated-user-email"]=email;
  if(session?.cookie)headers.Cookie=session.cookie;
  if(userId!==undefined)headers["X-MRL-User"]=String(userId);
  const req=new Request(host+path,{headers,method:data?"POST":"GET",body:data?JSON.stringify(data):undefined});
  const run=route.startsWith("chatgpt/") ? identity : rooms;
  const res=await run(req,env,path).catch(err=>{if(err instanceof Response)return err;throw err});
  const body=await res.json();
  const set=res.headers.get("Set-Cookie");
  assert.equal(res.status,expected,route+" yielded "+res.status+" "+(body.error??""));
  if(res.status>=400) {
    assert.deepEqual(Object.keys(body),["error"]);
    assert.equal(set,null);
  }
  count++;
  return {body,set,cookie:set?.split(";")[0]};
}
const status=async(session,subject)=>(await call("chatgpt/status",{session,subject})).body;
const login=(subject=alpha,data={},expected=200)=>call("chatgpt/login",{subject,data,expected});
const bind=(session,subject,data={password},expected=200)=>call("chatgpt/bind",{session,subject,data,expected});
const unlink=(session,data={password},expected=200)=>call("chatgpt/unlink",{session,data,expected});
const countSessions=uid=>row("SELECT count(*) n FROM sessions WHERE uid=?",uid).n;
function nextCode(secret) {
  time+=30;
  const bits=[...secret].map(c=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5,"0")).join("");
  const seed=Buffer.from(bits.match(/.{8}/g).map(x=>parseInt(x,2)));
  const counter=Buffer.from(Math.floor(time/30).toString(16).padStart(16,"0"),"hex");
  const mac=createHmac("sha1",seed).update(counter).digest();
  return ((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1000000).toString().padStart(6,"0");
}
try {
  const alice=await call("register",{data:{username,password}});
  const bob=await call("register",{data:{username:"Bob",password}});
  const a=alice.body.user.id, b=bob.body.user.id;
  await call("chatgpt/status",{expected:401});
  await call("chatgpt/login",{subject:alpha,host:"https://untrusted.example.test",data:{},expected:404});
  await call("chatgpt/login",{subject:alpha,source:"https://untrusted.example.test",data:{},expected:403});
  await call("chatgpt/login",{subject:alpha,email:null,data:{},expected:403});
  await call("chatgpt/login",{data:{subject:alpha,email:"same-mailbox@example.test"},expected:403});
  assert.deepEqual(await status(alice),{linked:false,connected:false,same:false});
  assert.deepEqual(await status(alice,alpha),{linked:false,connected:true,same:false});
  const missing=await login();
  assert.deepEqual(missing.body,{needsLink:true});
  assert.equal(missing.set,null);
  assert.equal(countSessions(a),1);
  await bind(null,alpha,{password},401);
  await bind(alice,null,{password,subject:alpha},403);
  await bind(alice,alpha,{password:newPassword},403);
  await call("chatgpt/bind",{session:alice,subject:alpha,userId:b,data:{password},expected:401});
  await bind(alice,alpha);
  const stored=row("SELECT subject FROM chatgpt_links WHERE uid=?",a);
  assert.equal(stored.subject,createHash("sha256").update(origin+"|"+alpha).digest("hex"));
  assert.deepEqual(await status(alice,alpha),{linked:true,connected:true,same:true});
  assert.deepEqual(await status(alice,beta),{linked:true,connected:true,same:false});
  assert.deepEqual(await status(alice),{linked:true,connected:false,same:false});
  // The same verified email on a different platform subject must not resolve the linked account.
  assert.deepEqual((await login(beta)).body,{needsLink:true});
  await bind(alice,beta,{password},409);
  await bind(bob,alpha,{password},409);
  await bind(bob,beta);
  assert.equal((await login(beta)).body.user.id,b);
  const signed=await call("chatgpt/login",{subject:alpha,email:"new@example.test",data:{remember:true}});
  assert.equal(signed.body.user.id,a);
  assert.match(signed.set,/Max-Age=1209600/);
  assert.equal((await call("me",{session:signed})).body.user.id,a);
  await unlink(alice,{password:"wrong"},403);
  await unlink(alice);
  assert.deepEqual((await login()).body,{needsLink:true});
  assert.deepEqual(await status(bob,beta),{linked:true,connected:true,same:true});
  clear();

  // Revoke the mapping after lookup, while the sign-in is in flight.
  await bind(alice,alpha);
  const before=countSessions(a);
  interleave=()=>sql.prepare("DELETE FROM chatgpt_links WHERE uid=?").run(a);
  await login(alpha,{},401);
  assert.equal(countSessions(a),before);
  const {secret}=(await call("account/totp/start",{session:alice,data:{password}})).body;
  await call("account/totp/enable",{session:alice,data:{password,totp:nextCode(secret)}});
  assert.equal(countSessions(a),1);
  await bind(alice,alpha,{password},403);
  const bindCode=nextCode(secret);
  await bind(alice,alpha,{password,totp:bindCode});
  const prompt=await login();
  assert.deepEqual(prompt.body,{requiresTotp:true});
  assert.equal(prompt.set,null);
  await login(alpha,{totp:bindCode},403);
  await login(alpha,{totp:"BAD"},403);
  const code=nextCode(secret);
  const guarded=await login(alpha,{totp:code});
  assert.equal(guarded.body.user.id,a);
  assert.doesNotMatch(guarded.set,/Max-Age/);
  await login(alpha,{totp:code},403);
  await unlink(alice,{password},403);
  await unlink(alice,{password,totp:nextCode(secret)});
  assert.deepEqual((await login()).body,{needsLink:true});
  clear();
  await bind(alice,alpha,{password,totp:nextCode(secret)});
  const recovery=(await call("account/recovery",{session:alice,data:{password,totp:nextCode(secret)}})).body.code;
  await call("reset",{data:{username,code:recovery,newPassword}});
  assert.equal(countSessions(a),0);
  assert.equal(row("SELECT count(*) n FROM chatgpt_links WHERE uid=?",a).n,0);
  await call("me",{session:guarded,expected:401});
  assert.deepEqual((await login()).body,{needsLink:true});
  const restored=await call("login",{data:{username,password:newPassword}});
  assert.deepEqual(await status(restored,alpha),{linked:false,connected:true,same:false});
  assert.equal((await login(beta)).body.user.id,b);
  assert.deepEqual((await call("logout",{session:restored,subject:alpha,data:{}})).body,{ok:true,signOutSite:true});
  await call("me",{session:restored,expected:401});
  const basic=await call("login",{data:{username,password:newPassword}});
  assert.deepEqual((await call("logout",{session:basic,data:{}})).body,{ok:true});
  console.log("PASS: "+count+" local identity requests, hosted scope, binding, 2FA, unlink races and recovery.");
} finally {
  globalThis.fetch=oldFetch;
  Date.now=oldClock;
  sql.close();
}
