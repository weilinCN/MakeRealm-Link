/** Cloud account protection. Secrets, raw session IDs and raw UA strings stay off the wire. */
import {Buffer} from "node:buffer";
import {createHmac,randomBytes,randomInt,timingSafeEqual} from "node:crypto";

const now = () => Math.floor(Date.now()/1000);
const utf8 = new TextEncoder();
export const sha = async (s:string) => Buffer.from(await crypto.subtle.digest("SHA-256",utf8.encode(s))).toString("hex");
export function fail(error:string,status=400):never {
  throw Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
}
export async function limit(db:any,key:string,cap:number,ttl=60) {
  const t=now();
  const row=await db.prepare(`INSERT INTO limits(k,n,expires) VALUES(?,1,?)
    ON CONFLICT(k) DO UPDATE SET n=CASE WHEN expires<=? THEN 1 ELSE n+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING n`)
    .bind(key,t+ttl,t,t).first();
  if(row.n>cap) fail("操作太频繁，请稍后再试",429);
}
export function features(env:any) {
  const totpAvailable = typeof env.MRL_AUTH_KEY==="string" && /^[a-f0-9]{64}$/i.test(env.MRL_AUTH_KEY);
  const emailAvailable = totpAvailable && [env.RESEND_API_KEY,env.MRL_MAIL_FROM].every(v=>typeof v==="string" && v.trim());
  return {totpAvailable,emailAvailable};
}
function key(env:any,purpose:string) {
  if(!features(env).totpAvailable) fail("验证器服务尚未配置，暂不可用",503);
  return createHmac("sha256",Buffer.from(env.MRL_AUTH_KEY,"hex")).update("MRL/guard/v1/"+purpose).digest();
}
const ok = () => Response.json({ok:true});
const stale = () => fail("登录已失效，请重新登录",401);
const invalidTotp = () => fail("动态验证码有误、已过期或已使用，请输入下一组验证码",403);
const current = "EXISTS(SELECT 1 FROM sessions s JOIN users u ON s.uid=u.id WHERE u.id=? AND u.digest=? AND s.token=? AND s.expires>unixepoch())";
export const factorVersion = "COALESCE((SELECT secret FROM account_totp WHERE uid=? AND enabled=1),'')=?";

function deviceName(req:Request) {
  const ua = (req.headers.get("User-Agent")||"").slice(0,1024);
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? "Edge" : /(?:Firefox|FxiOS)\//.test(ua) ? "Firefox" :
    /(?:Chrome|CriOS)\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "浏览器";
  const os = /iPhone|iPod/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" :
    /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? os+" · "+browser : browser;
}
export function sessionDevice(req:Request,db:any,hash:string) {
  return db.prepare(`INSERT INTO session_info(token,id,device,created)
    SELECT token,?,?,unixepoch() FROM sessions WHERE token=?`)
    .bind(randomBytes(16).toString("hex"),deviceName(req),hash);
}
export async function securityInfo(env:any,uid:number,sid:string) {
  const [profile,devices] = await env.DB.batch([
    env.DB.prepare(`SELECT u.username,s.expires, e.email,
      EXISTS(SELECT 1 FROM account_recovery WHERE uid=u.id) hasRecovery,
      EXISTS(SELECT 1 FROM account_totp WHERE uid=u.id AND enabled=1) totpEnabled
      FROM users u JOIN sessions s ON s.uid=u.id LEFT JOIN account_email e ON e.uid=u.id
      WHERE u.id=? AND s.token=? AND s.expires>unixepoch()`).bind(uid,sid),
    env.DB.prepare(`SELECT i.id,i.device,i.created,s.expires,s.token=? current
      FROM sessions s JOIN session_info i ON s.token=i.token WHERE s.uid=? AND s.expires>unixepoch()
      ORDER BY current DESC,i.created DESC,s.expires DESC`).bind(sid,uid)
  ]);
  const row = profile.results[0];
  if(!row) stale();
  return Response.json({...features(env),...row,hasRecovery:!!row.hasRecovery,totpEnabled:!!row.totpEnabled,
    sessions:devices.results.length,devices:devices.results.map((r:any)=>({...r,current:!!r.current}))});
}
export async function revokeDevice(db:any,uid:number,sid:string,id:unknown) {
  await limit(db,"device:"+uid,20);
  if(typeof id!=="string" || !/^[0-9a-f]{32}$/.test(id)) fail("请选择有效的设备");
  const removed = await db.prepare(`DELETE FROM sessions WHERE uid=? AND token<>?
    AND token=(SELECT token FROM session_info WHERE id=?)
    AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>unixepoch()) RETURNING uid`)
    .bind(uid,sid,id,sid,uid).first();
  if(!removed) fail("无法移除此设备，可能已退出登录",409);
  return ok();
}

// RFC 4648 Base32 for the 20-byte authenticator secret (no padding is needed).
function base32(bytes:Uint8Array) {
  let result="", bits=0, buffer=0;
  for(const byte of bytes) {
    buffer=(buffer<<8)|byte;
    bits+=8;
    while(bits>=5) {
      bits-=5;
      result+="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[(buffer>>>bits)&31];
    }
  }
  return result;
}
async function seedKey(env:any) {
  return crypto.subtle.importKey("raw",key(env,"totp"),"AES-GCM",false,["encrypt","decrypt"]);
}
async function seal(env:any,uid:number,seed:Uint8Array) {
  const iv=randomBytes(12);
  const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:utf8.encode("mrl-totp:"+uid)},
    await seedKey(env),new Uint8Array(seed));
  return Buffer.concat([iv,Buffer.from(ciphertext)]).toString("hex");
}
async function unseal(env:any,uid:number,box:string) {
  const raw=Buffer.from(box,"hex");
  const aes=await seedKey(env);
  try {
    return Buffer.from(await crypto.subtle.decrypt({name:"AES-GCM",iv:raw.subarray(0,12),
      additionalData:utf8.encode("mrl-totp:"+uid)},aes,raw.subarray(12)));
  } catch {
    fail("无法读取验证器配置，请稍后重试或使用恢复码",503);
  }
}
// RFC 6238. A time step may be consumed once only, even on different sessions.
async function matchingStep(env:any,uid:number,box:string,input:unknown) {
  if(typeof input!=="string" || !/^\d{6}$/.test(input.trim())) return invalidTotp();
  const seed=await unseal(env,uid,box);
  const counter=Math.floor(now()/30);
  let matched=-1;
  for(const step of [counter-1,counter,counter+1]) {
    const bytes=Buffer.alloc(8);
    bytes.writeBigUInt64BE(BigInt(step));
    const mac=createHmac("sha1",seed).update(bytes).digest();
    const expected=((mac.readUInt32BE(mac[19]&15)&0x7fffffff)%1000000).toString().padStart(6,"0");
    if(timingSafeEqual(Buffer.from(expected),Buffer.from(input.trim()))) matched=step;
  }
  if(matched<0) return invalidTotp();
  return matched;
}
export function verifyTotp(env:any,uid:number,input:unknown):Promise<string>;
export function verifyTotp(env:any,uid:number,input:unknown,login:true):Promise<string|null>;
export async function verifyTotp(env:any,uid:number,input:unknown,login=false):Promise<string|null> {
  const db=env.DB;
  const factor=await db.prepare("SELECT secret FROM account_totp WHERE uid=? AND enabled=1").bind(uid).first();
  if(!factor) return "";
  if(!features(env).totpAvailable) fail("验证器服务尚未配置，请稍后重试或使用恢复码",503);
  if(login && (input==null || input==="")) return null;
  await limit(db,"totp:"+uid,8,300);
  const step=await matchingStep(env,uid,factor.secret,input);
  const saved=await db.prepare(`UPDATE account_totp SET step=? WHERE uid=? AND enabled=1
    AND secret=? AND step<? AND abs(unixepoch()/30-?)<=1 RETURNING uid`)
    .bind(step,uid,factor.secret,step,step).first();
  if(!saved) invalidTotp();
  return factor.secret;
}
export async function changeTotp(env:any,user:any,sid:string,path:string,totp:unknown) {
  if(!features(env).totpAvailable) fail("验证器服务尚未配置，暂不可用",503);
  const uid=user.id, db=env.DB;
  if(path==="/api/account/totp/start") {
    const seed=randomBytes(20), secret=base32(seed);
    const saved=await db.prepare(`INSERT INTO account_totp(uid,secret,enabled,step,expires,bound)
      SELECT ?,?,0,-1,unixepoch()+600,? WHERE ${current}
      ON CONFLICT(uid) DO UPDATE SET secret=excluded.secret,expires=excluded.expires,bound=excluded.bound
      WHERE enabled=0 RETURNING uid`).bind(uid,await seal(env,uid,seed),sid,uid,user.digest,sid).first();
    if(!saved) fail("验证器已经开启，或当前登录已失效",409);
    const issuer=encodeURIComponent("MakeRealm Link");
    const uri="otpauth://totp/"+issuer+":"+encodeURIComponent(user.username)+"?secret="+secret+"&issuer="+issuer+
      "&algorithm=SHA1&digits=6&period=30";
    return Response.json({secret,uri},{headers:{"Cache-Control":"no-store"}});
  }
  if(path==="/api/account/totp/enable") {
    const pending=await db.prepare(`SELECT secret FROM account_totp WHERE uid=? AND enabled=0
      AND expires>unixepoch() AND bound=?`).bind(uid,sid).first();
    if(!pending) fail("请重新开始绑定验证器",403);
    const step=await matchingStep(env,uid,pending.secret,totp);
    const confirmed="EXISTS(SELECT 1 FROM account_totp WHERE uid=? AND enabled=1 AND secret=?) AND "+current;
    const [enabled]=await db.batch([
      db.prepare(`UPDATE account_totp SET enabled=1,step=?,expires=0,bound='' WHERE uid=? AND enabled=0
        AND secret=? AND bound=? AND expires>unixepoch() AND abs(unixepoch()/30-?)<=1 AND ${current} RETURNING uid`)
        .bind(step,uid,pending.secret,sid,step,uid,user.digest,sid),
      db.prepare("DELETE FROM sessions WHERE uid=? AND token<>? AND "+confirmed)
        .bind(uid,sid,uid,pending.secret,uid,user.digest,sid),
      db.prepare("DELETE FROM account_otp WHERE uid=? AND "+confirmed)
        .bind(uid,uid,pending.secret,uid,user.digest,sid)
    ]);
    if(!enabled.results.length) fail("绑定请求已失效，请重新开始",403);
    return ok();
  }
  const version=await verifyTotp(env,uid,totp);
  if(!version) fail("验证器未开启",409);
  const [removed]=await db.batch([
    db.prepare(`DELETE FROM account_totp WHERE uid=? AND enabled=1 AND secret=? AND ${current} RETURNING uid`)
      .bind(uid,version,uid,user.digest,sid),
    db.prepare(`DELETE FROM account_otp WHERE uid=? AND ${factorVersion} AND ${current}`)
      .bind(uid,uid,"",uid,user.digest,sid)
  ]);
  if(!removed.results.length) stale();
  return ok();
}

function requireMail(env:any) {
  if(!features(env).emailAvailable) fail("邮件验证服务尚未配置，暂不可用",503);
}
function mailbox(value:unknown) {
  const email=typeof value==="string" ? value.trim().toLowerCase() : "";
  if(email.length>254 || email.includes("..") || email.startsWith(".") || email.includes(".@") ||
    !/^[a-z0-9!#$%&'*+/=?^_{}|~.-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email))
    fail("请输入有效的电子邮箱地址");
  return email;
}
const invalidMail = () => fail("邮箱验证码错误、已使用或已过期，请重试",403);
function mailDigest(env:any,uid:number,purpose:string,email:string,code:string,nonce:string) {
  return nonce+":"+createHmac("sha256",key(env,"email-otp"))
    .update(JSON.stringify([uid,purpose,email,code,nonce])).digest("hex");
}
async function sendCode(env:any,uid:number,purpose:"bind"|"reset",email:string,sid="",digest="",factor="") {
  const db=env.DB;
  const code=randomInt(1000000).toString().padStart(6,"0");
  const proof=mailDigest(env,uid,purpose,email,code,randomBytes(16).toString("hex"));
  const bind=purpose==="bind";
  const condition=bind ? current+" AND "+factorVersion :
    "EXISTS(SELECT 1 FROM account_email WHERE uid=? AND email=?)";
  const args=bind ? [uid,digest,sid,uid,factor] : [uid,email];
  const inserted=await db.prepare(`INSERT INTO account_otp(uid,purpose,email,digest,expires,tries,bound)
    SELECT ?,?,?,?,unixepoch()+600,0,? WHERE ${condition}
    ON CONFLICT(uid,purpose) DO UPDATE SET email=excluded.email,digest=excluded.digest,
      expires=excluded.expires,tries=0,bound=excluded.bound RETURNING uid`).bind(uid,purpose,email,proof,sid,...args).first();
  if(!inserted) {
    if(bind) stale();
    return;
  }
  const label=bind ? "绑定邮箱" : "重置密码";
  try {
    const res=await fetch("https://api.resend.com/emails",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
      headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},
      body:JSON.stringify({from:env.MRL_MAIL_FROM,to:[email],subject:"MakeRealm Link · "+label,
        text:"你的"+label+"验证码是 "+code+"，10 分钟内有效。请勿将验证码告诉他人。如非本人操作，请忽略此邮件。"})
    });
    if(res.ok) return;
  } catch { /* Never return provider errors, recipients, credentials or message contents. */ }
  await db.prepare("DELETE FROM account_otp WHERE uid=? AND purpose=? AND digest=?").bind(uid,purpose,proof).run();
  if(bind) fail("邮件暂时无法发送，请稍后再试",503);
}

export async function startEmail(req:Request,env:any,input:unknown,user?:any,sid="",factor="") {
  requireMail(env);
  const db=env.DB, email=mailbox(input);
  const ip=await sha(req.headers.get("CF-Connecting-IP")||"unknown");
  const scope=user ? "bind:" : "reset:";
  await limit(db,"send-ip:"+scope+ip,12,3600);
  await limit(db,"send-email:"+scope+await sha(email),3,3600);
  if(user) {
    await limit(db,"bind-user:"+user.id,5,3600);
    await sendCode(env,user.id,"bind",email,sid,user.digest,factor);
  } else {
    // The lookup AND delivery happen outside the public request, including unknown addresses.
    const deliver=async()=>{
      const owner=await db.prepare("SELECT uid FROM account_email WHERE email=?").bind(email).first();
      if(owner) await sendCode(env,owner.uid,"reset",email);
    };
    const task=deliver().catch(()=>{});
    if(typeof env.MRL_WAIT_UNTIL==="function") env.MRL_WAIT_UNTIL(task);
    else await task;
  }
  return ok();
}
async function consumeAttempt(env:any,purpose:string,code:unknown,uid:number,sid:string,email:string) {
  if(typeof code!=="string" || !/^\d{6}$/.test(code.trim())) return invalidMail();
  const scope=purpose==="bind" ? "uid=? AND bound=? AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>unixepoch())" :
    "email=? AND uid=(SELECT uid FROM account_email WHERE email=?)";
  const args=purpose==="bind" ? [uid,sid,sid,uid] : [email,email];
  const row=await env.DB.prepare(`UPDATE account_otp SET tries=tries+1 WHERE purpose=? AND expires>unixepoch()
    AND tries<5 AND ${scope} RETURNING uid,email,digest`).bind(purpose,...args).first();
  if(!row) return invalidMail();
  const proof=mailDigest(env,row.uid,purpose,row.email,code.trim(),row.digest.split(":")[0]);
  if(!timingSafeEqual(Buffer.from(proof),Buffer.from(row.digest))) return invalidMail();
  return row;
}

export async function verifyEmail(env:any,uid:number,sid:string,code:unknown) {
  requireMail(env);
  const db=env.DB;
  await limit(db,"verify-email:"+uid,10,600);
  const row=await consumeAttempt(env,"bind",code,uid,sid,"");
  // A challenge is scoped to the same live browser session that proved password + TOTP.
  const [saved]=await db.batch([
    db.prepare(`INSERT INTO account_email(uid,email)
      SELECT uid,email FROM account_otp WHERE uid=? AND purpose='bind' AND digest=? AND bound=? AND expires>unixepoch()
      AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>unixepoch())
      AND NOT EXISTS(SELECT 1 FROM account_email WHERE email=? AND uid<>?)
      ON CONFLICT(uid) DO UPDATE SET email=excluded.email RETURNING uid`)
      .bind(uid,row.digest,sid,sid,uid,row.email,uid),
    db.prepare(`DELETE FROM account_otp WHERE uid=? AND purpose='reset'
      AND EXISTS(SELECT 1 FROM account_otp WHERE uid=? AND purpose='bind' AND digest=?)
      AND EXISTS(SELECT 1 FROM account_email WHERE uid=? AND email=?)`).bind(uid,uid,row.digest,uid,row.email),
    db.prepare("DELETE FROM account_otp WHERE uid=? AND purpose='bind' AND digest=?").bind(uid,row.digest)
  ]);
  if(!saved.results.length) fail("无法绑定此邮箱，请确认地址并重新验证",409);
  return ok();
}
export async function resetEmailProof(req:Request,env:any,d:any) {
  requireMail(env);
  const db=env.DB;
  const ip=await sha(req.headers.get("CF-Connecting-IP")||"unknown");
  await limit(db,"email-check-ip:"+ip,15,600);
  const email=mailbox(d.email);
  await limit(db,"email-check:"+await sha(email),8,600);
  const row=await consumeAttempt(env,"reset",d.code,0,"",email);
  const user=await db.prepare("SELECT id,canonical,salt,digest FROM users WHERE id=?").bind(row.uid).first();
  if(!user) return invalidMail();
  return {user,proof:row.digest};
}
