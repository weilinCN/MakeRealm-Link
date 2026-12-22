/** Independent MakeRealm accounts and private rooms. All SQL values are bound. */
import {timingSafeEqual} from "node:crypto";
import {Buffer} from "node:buffer";
import {agentFields,roomAgents,withAgentSchema} from "./agents.ts";
import {changeTotp,fail,factorVersion,features,limit,resetEmailProof,revokeDevice,securityInfo,
  sessionDevice,sha,startEmail,verifyEmail,verifyTotp} from "./guard.ts";
export {limit,sha};

const utf8 = new TextEncoder();
const rememberedLifetime = 14 * 86400;
const browserLifetime = 12 * 3600;
const now = () => Math.floor(Date.now() / 1000);
const hex = (a: Uint8Array) => Array.from(a, x => x.toString(16).padStart(2, "0")).join("");
const random = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const invite = () => random(12).toUpperCase();
export const cookie = (value: string, remember = false) =>
  "__Host-mrl_sid=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict" +
  (!value ? "; Max-Age=0" : remember ? "; Max-Age="+rememberedLifetime : "");
async function passwordHash(secret: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const data = await crypto.subtle.deriveBits({
    name: "PBKDF2", salt: utf8.encode(salt), iterations: 100000, hash: "SHA-256"
  }, key, 256);
  return hex(new Uint8Array(data));
}
function checkNewPassword(value: unknown, canonical: string): asserts value is string {
  if(typeof value!=="string" || [...value].length<8 || [...value].length>128 || /\p{Cs}/u.test(value))
    fail("新密码请使用 8–128 个字符");
  // Normalization is only for detecting weak choices. Hash the exact original string.
  const simple = value.normalize("NFKC").trim().toLowerCase();
  const compact = simple.replace(/[\p{P}\p{Z}\s]/gu,"");
  if(!compact || simple===canonical || new Set(simple).size<4 || /^(.+)\1+$/su.test(compact) ||
      /^(?:password|passw0rd|qwerty|administrator|admin|letmein|iloveyou|welcome|makerealm(?:link)?|密码)[\p{N}\p{S}]*$/u.test(compact) ||
      ["1234567890","0987654321","abcdefghijklmnopqrstuvwxyz","qwertyuiopasdfghjklzxcvbnm"].some(
        seq => seq.repeat(13).includes(compact)))
    fail("请使用更难猜的密码，避开用户名、常见密码、重复字符和连续序列");
}
export async function matchesPassword(value: unknown, user: any) {
  if(typeof value!=="string" || [...value].length<8 || [...value].length>128) return false;
  const digest = await passwordHash(value,user.salt);
  return timingSafeEqual(utf8.encode(digest),utf8.encode(user.digest));
}
export async function token(req: Request) {
  const raw = /(?:^|;\s*)__Host-mrl_sid=([a-f0-9]{64})(?:;|$)/.exec(req.headers.get("Cookie") || "");
  if (!raw) fail("请先登录",401);
  return sha(raw[1]);
}
export async function auth(req: Request, env: any): Promise<number> {
  const row = await env.DB.prepare("SELECT uid FROM sessions WHERE token=? AND expires>?")
    .bind(await token(req),now()).first();
  const expected = req.headers.get("X-MRL-User");
  if (!row || (expected!==null && expected!==String(row.uid))) fail("登录已失效，请重新登录",401);
  return row.uid;
}

export async function snapshot(db: any, uid: number, selectedRoom: number|null = null) {
  const [profile,list] = await withAgentSchema<any[]>(db,()=>db.batch([
    db.prepare(`SELECT u.id,u.username,v.avatar,COALESCE(p.display_name,'') displayName,
      COALESCE(p.portrait,'') portrait FROM users u LEFT JOIN user_avatars v ON v.uid=u.id
      LEFT JOIN user_profiles p ON p.uid=u.id WHERE u.id=?`).bind(uid),
    // One indexed history lookup per joined room, independent of group size.
    db.prepare(`SELECT r.id,r.name,r.owner,r.key_id,CASE WHEN r.owner=s.uid THEN r.invite END invite,
      (SELECT json_group_array(json_object('id',member,'username',label,'avatar',avatar,
                 'displayName',COALESCE(display_name,''),'portrait',COALESCE(portrait,'')))
       FROM (SELECT u.id member,u.username label,v.avatar,p.display_name,p.portrait FROM members m
             JOIN users u ON u.id=m.uid LEFT JOIN user_avatars v ON v.uid=m.uid
             LEFT JOIN user_profiles p ON p.uid=m.uid
             WHERE m.rid=r.id ORDER BY m.rowid)) roster,
      t.id mid,t.ts,t.uid,a.username,substr(t.text,1,100) snippet,t.ai,t.name filename,t.mime,
      g.agentId,g.agentName,g.agentProvider,g.mentionId,g.mentionName,b.sourceId autoSource
      FROM members s JOIN rooms r ON r.id=s.rid
      LEFT JOIN messages t ON t.id=(SELECT id FROM messages WHERE rid=s.rid ORDER BY id DESC LIMIT 1)
      LEFT JOIN users a ON a.id=t.uid
      LEFT JOIN message_agents g ON g.rid=t.rid AND g.uid=t.uid AND g.nonce=t.nonce
      LEFT JOIN agent_auto_replies b ON b.rid=g.rid AND b.uid=g.uid AND b.nonce=g.nonce AND b.agentId=g.agentId
      WHERE s.uid=? ORDER BY t.id DESC,s.rowid`).bind(uid)
  ]));
  if(!profile.results.length) fail("请重新登录",401);
  const rooms = list.results.map((r:any)=>({
    id:r.id, name:r.name, owner:r.owner, ...(r.key_id?{keyId:r.key_id}:{}), ...(r.invite ? {invite:r.invite} : {}),
    members:JSON.parse(r.roster),
    last:r.mid==null ? null : {
      id:r.mid, time:r.ts, user:{id:r.uid,username:r.username}, text:r.key_id?"加密消息":r.snippet, ai:!!r.ai,...agentFields(r),
      file:r.filename ? {name:r.filename,mime:r.mime} : null
    }
  }));
  return Response.json({user:profile.results[0],rooms,selectedRoom});
}

async function login(req: Request, env: any, d: any, create: boolean) {
  const db=env.DB;
  const ip = await sha(req.headers.get("CF-Connecting-IP") || "unknown");
  await limit(db,"access:"+ip,36);
  if(create) await limit(db,"signup:"+ip,10,3600);
  const username = typeof d.username==="string" ? d.username.trim().normalize("NFKC") : "";
  const password = d.password;
  if (!/^[\p{L}\p{N}_.-]{2,30}$/u.test(username))
    fail("用户名为 2–30 个字母、汉字、数字或 _.-");
  const canonical = username.toLowerCase();
  if(create) checkNewPassword(password,canonical);
  else {
    await limit(db,"login:"+await sha(canonical),10);
    if(typeof password!=="string" || [...password].length<8 || [...password].length>128)
      fail("用户名或密码错误",401);
  }
  const existing = create ? null : await db.prepare("SELECT id,salt,digest FROM users WHERE canonical=?")
    .bind(canonical).first();
  const salt = existing?.salt || random(16);
  const digest = await passwordHash(password,salt);
  let uid: number;
  if(create) {
    const row = await db.prepare("INSERT OR IGNORE INTO users(username,canonical,salt,digest) VALUES(?,?,?,?) RETURNING id")
      .bind(username,canonical,salt,digest).first();
    if(!row) fail("用户名已被使用",409);
    uid=row.id;
  } else {
    const stored = existing?.digest || "0".repeat(64);
    if(!timingSafeEqual(utf8.encode(digest),utf8.encode(stored)) || !existing) fail("用户名或密码错误",401);
    uid=existing.id;
  }
  const factor = create ? "" : await verifyTotp(env,uid,d.totp,true);
  if(factor===null) return Response.json({requiresTotp:true},{headers:{"Cache-Control":"no-store"}});
  return successSession(req,db,{id:uid,salt,digest,factor},d.remember===true);
}

export async function successSession(req:Request,db:any,user:{id:number,salt:string,digest:string,factor?:string,subject?:string},remember:boolean) {
  const {id:uid,salt,digest,factor=""} = user;
  const sid = random(32), hash=await sha(sid);
  const [,,issued] = await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires<=?").bind(now()),
    db.prepare("DELETE FROM limits WHERE expires<=?").bind(now()),
    // Recheck both credentials after PBKDF2 and TOTP verification.
    db.prepare(`INSERT INTO sessions(token,uid,expires)
      SELECT ?,id,? FROM users WHERE id=? AND salt=? AND digest=? AND ${factorVersion} ${user.subject?" AND EXISTS (SELECT 1 FROM chatgpt_links WHERE uid=users.id AND subject=?)":""} RETURNING uid`)
      .bind(hash,now()+(remember ? rememberedLifetime : browserLifetime),uid,salt,digest,uid,factor,...(user.subject?[user.subject]:[])),
    sessionDevice(req,db,hash)
  ]);
  if(!issued.results.length) fail("用户名或密码错误",401);
  const result = await snapshot(db,uid);
  result.headers.set("Set-Cookie",cookie(sid,remember));
  return result;
}

const badCode = "用户名或恢复码不正确，或恢复码已失效";
const signedOut = (signOutSite=false) => Response.json(signOutSite?{ok:true,signOutSite:true}:{ok:true},{headers:{"Set-Cookie":cookie("")}});
async function replacePassword(db: any, user: any, password: string, proof: string,
    mode:"recovery"|"email"|"session",factor="") {
  const salt = random(16);
  const digest = await passwordHash(password,salt);
  const validProof = {
    recovery:"SELECT 1 FROM account_recovery WHERE uid=users.id AND digest=?",
    email:`SELECT 1 FROM account_otp a JOIN account_email e ON e.uid=a.uid AND e.email=a.email
      WHERE a.uid=users.id AND a.purpose='reset' AND a.digest=? AND a.expires>unixepoch()`,
    session:"SELECT 1 FROM sessions WHERE uid=users.id AND token=? AND expires>unixepoch()"
  }[mode];
  // Only the one-time offline recovery code can recover a lost authenticator.
  const factorCheck=mode==="recovery" ? "" : " AND "+factorVersion;
  const params=mode==="recovery" ? [] : [user.id,factor];
  // D1 executes a batch transactionally. The fresh salt and digest tie all cleanup
  // statements to this update, so a losing concurrent request cannot log anyone out.
  const updated = "uid IN (SELECT id FROM users WHERE id=? AND salt=? AND digest=?)";
  const [result] = await db.batch([
    db.prepare(`UPDATE users SET salt=?,digest=? WHERE id=? AND digest=? AND EXISTS(${validProof})${factorCheck} RETURNING id`)
      .bind(salt,digest,user.id,user.digest,proof,...params),
    ...["sessions","account_recovery","account_otp","passkey_challenges",...(mode==="session" ? [] : ["passkeys","chatgpt_links"])]
      .map(table=>db.prepare("DELETE FROM "+table+" WHERE "+updated).bind(user.id,salt,digest)),
    db.prepare("DELETE FROM account_totp WHERE "+updated+(mode==="recovery" ? "" : " AND enabled=0")).bind(user.id,salt,digest)
  ]);
  if(!result.results.length) {
    if(mode==="recovery") fail(badCode,403);
    if(mode==="email") fail("邮箱验证码错误、已使用或已过期，请重试",403);
    fail("登录已失效，请重新登录",401);
  }
  return signedOut();
}

async function resetPassword(req: Request, db: any, d: any) {
  const ip = await sha(req.headers.get("CF-Connecting-IP") || "unknown");
  await limit(db,"reset-ip:"+ip,12,600);
  const canonical = typeof d.username==="string" ? d.username.trim().normalize("NFKC").toLowerCase() : "";
  await limit(db,"reset:"+await sha(canonical),5,600);
  const code = typeof d.code==="string" ? d.code.replace(/[\s-]/g,"").toUpperCase() : "";
  if(!/^[0-9A-F]{40}$/.test(code)) fail(badCode,403);
  const proof = await sha(code);
  const user = await db.prepare(`SELECT u.id,u.salt,u.digest FROM users u
    JOIN account_recovery a ON a.uid=u.id WHERE u.canonical=? AND a.digest=?`).bind(canonical,proof).first();
  if(!user) fail(badCode,403);
  checkNewPassword(d.newPassword,canonical);
  if(await matchesPassword(d.newPassword,user)) fail("新密码不能与原密码相同");
  return replacePassword(db,user,d.newPassword,proof,"recovery");
}

async function manageAccount(req: Request, env: any, uid: number, path: string, d: any) {
  const db=env.DB;
  const sid = await token(req);
  if(path==="/api/account/device") return revokeDevice(db,uid,sid,d.id);
  if(path==="/api/account/email/verify") return verifyEmail(env,uid,sid,d.code);
  await limit(db,"account:"+uid,10,300);
  const user = await db.prepare("SELECT id,username,canonical,salt,digest FROM users WHERE id=?").bind(uid).first();
  if(!user) fail("登录已失效，请重新登录",401);
  if(!await matchesPassword(d.password,user)) fail("当前密码不正确",403);
  if(path.startsWith("/api/account/totp/")) return changeTotp(env,user,sid,path,d.totp);
  if(path==="/api/account/email/start")
    return startEmail(req,env,d.email,user,sid,await verifyTotp(env,uid,d.totp));
  if(path==="/api/account/password") {
    checkNewPassword(d.newPassword,user.canonical);
    if(d.newPassword===d.password) fail("新密码不能与原密码相同");
    return replacePassword(db,user,d.newPassword,sid,"session",await verifyTotp(env,uid,d.totp));
  }
  const live = `FROM users u JOIN sessions s ON s.uid=u.id
    WHERE u.id=? AND u.digest=? AND s.token=? AND s.expires>unixepoch()`;
  if(path==="/api/account/recovery") {
    const code = random(20).toUpperCase();
    const factor = await verifyTotp(env,uid,d.totp);
    const saved = await db.prepare(`INSERT INTO account_recovery(uid,digest) SELECT u.id,? ${live} AND ${factorVersion}
      ON CONFLICT(uid) DO UPDATE SET digest=excluded.digest RETURNING uid`)
      .bind(await sha(code),uid,user.digest,sid,uid,factor).first();
    if(!saved) fail("登录已失效，请重新登录",401);
    return Response.json({code:code.match(/.{5}/g)!.join("-")},{headers:{"Cache-Control":"no-store"}});
  }
  const [session] = await db.batch([
    db.prepare("SELECT u.id "+live).bind(uid,user.digest,sid),
    db.prepare(`DELETE FROM sessions WHERE uid=? AND token<>? AND EXISTS(SELECT 1 ${live})`)
      .bind(uid,sid,uid,user.digest,sid)
  ]);
  if(!session.results.length) fail("登录已失效，请重新登录",401);
  return Response.json({ok:true});
}

const portraitPrefix="data:image/jpeg;base64,";
const badPhoto=():never=>fail("请使用 128 × 128 的 JPEG 头像，最大 32 KB");
// Accept only a small, structurally valid JPEG. Remove application metadata and
// comments (including EXIF location) before storing the image outside the roster.
function jpeg(raw:string) {
  if(raw.length>43692) badPhoto();
  const bytes=Buffer.from(raw,"base64");
  if(bytes.length>32768||bytes.toString("base64")!==raw||bytes[0]!==255||bytes[1]!==216) badPhoto();
  const chunks=[bytes.subarray(0,2)];
  let i=2,components=0,scans=0,huffman=false,quant=false;
  while(i+1<bytes.length) {
    const start=i;
    if(bytes[i++]!==255) badPhoto();
    while(bytes[i]===255)i++;
    const tag=bytes[i++];
    if(tag===0xd9 && scans && i===bytes.length) {
      chunks.push(bytes.subarray(start,i));
      return Buffer.concat(chunks).toString("base64");
    }
    if(i+2>bytes.length) badPhoto();
    const n=bytes.readUInt16BE(i),end=i+n;
    if(n<2||end>bytes.length) badPhoto();
    if(tag===0xfe||(tag>=0xe0 && tag<=0xef)) {i=end;continue}
    if(tag===0xc0||tag===0xc1||tag===0xc2) {
      if(components||n<11||bytes[i+2]!==8||bytes.readUInt16BE(i+3)!==128||bytes.readUInt16BE(i+5)!==128) badPhoto();
      components=bytes[i+7];
      if(![1,3].includes(components)||n!==8+3*components) badPhoto();
    } else if(tag===0xdb && n>=67) quant=true;
    else if(tag===0xc4 && n>=20) huffman=true;
    else if(tag===0xda) {
      if(!components||!huffman||!quant||++scans>48||n<8||bytes[i+2]>components||n!==6+2*bytes[i+2]) badPhoto();
      i=end;
      while(i<bytes.length) {
        if(bytes[i]!==255) i++;
        else if(bytes[i+1]===0 || (bytes[i+1]>=0xd0 && bytes[i+1]<=0xd7)) i+=2;
        else break;
      }
      if(i===end) badPhoto();
      chunks.push(bytes.subarray(start,i));
      continue;
    } else if(tag!==0xdd||n!==4) badPhoto();
    chunks.push(bytes.subarray(start,end));
    i=end;
  }
  return badPhoto();
}

async function profileBody(req:Request) {
  const max=49152;
  if(Number(req.headers.get("Content-Length"))>max) fail("请求过大",413);
  // A chunked request can lack Content-Length.
  if(!req.body) fail("请求格式不正确");
  const reader=req.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  for(;;) {
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>max) {void reader.cancel().catch(()=>{});fail("请求过大",413)}
    chunks.push(value);
  }
  try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)))}
  catch{fail("请求格式不正确")}
}

async function updateProfile(req:Request,env:any) {
  const uid=await auth(req,env),db=env.DB;
  await limit(db,"avatar:"+uid,24);
  const d=await profileBody(req);
  if(!d||typeof d.displayName!=="string"||typeof d.portrait!=="string"||
     !Number.isInteger(d.avatar)||d.avatar<0||d.avatar>8) fail("请检查个人资料");
  const label=d.displayName.normalize("NFC").trim();
  if([...label].length>24||/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]|(?!(?:\u200C|\u200D))\p{Cf}/u.test(d.displayName)||
     (label&&!/[^\p{Z}\p{Cf}\p{M}]/u.test(label))) fail("显示名最多 24 个字符，请移除不可见字符");
  let portrait=d.portrait;
  const keep=portrait.startsWith("/api/portraits/");
  let data="";
  if(portrait.startsWith(portraitPrefix)) {
    data=jpeg(portrait.slice(portraitPrefix.length));
    portrait="/api/portraits/"+uid+"/"+random(16)+".jpg";
  } else if(!keep&&portrait!==""&&!/^art:[0-5]$/.test(portrait)) fail("请选择有效的头像");

  // Check the session again inside the transaction. The browser might have
  // signed out while uploading the photo. Use one expiry cutoff for all writes.
  const live="SELECT uid FROM sessions WHERE token=? AND uid=? AND expires>?";
  const session=[await token(req),uid,now()];
  // Retaining a photo requires a match on this account's *current* URL.
  const save=keep?
    db.prepare("UPDATE user_profiles SET display_name=?,revision=revision+1 WHERE uid=("+live+") AND portrait=? RETURNING uid")
      .bind(label,...session,portrait):
    db.prepare("INSERT INTO user_profiles(uid,display_name,portrait,revision) SELECT ?,?,?,1 WHERE EXISTS("+live+") "+
      "ON CONFLICT(uid) DO UPDATE SET display_name=excluded.display_name,portrait=excluded.portrait,revision=revision+1 RETURNING uid")
      .bind(uid,label,portrait,...session);
  const writes=[save,db.prepare("INSERT INTO user_avatars(uid,avatar) SELECT uid,? FROM user_profiles "+
    "WHERE uid=("+live+") AND portrait=? ON CONFLICT(uid) DO UPDATE SET avatar=excluded.avatar").bind(d.avatar,...session,portrait)];
  if(!keep) writes.push(data?
    db.prepare("INSERT INTO user_portraits(uid,data) SELECT ?,? WHERE EXISTS("+live+") ON CONFLICT(uid) DO UPDATE SET data=excluded.data")
      .bind(uid,data,...session):
    db.prepare("DELETE FROM user_portraits WHERE uid=("+live+")").bind(...session));
  const [changed]=await db.batch(writes);
  if(!changed.results.length) {
    await auth(req,env);
    fail("头像已更改，请刷新资料后重试",409);
  }
  return snapshot(db,uid);
}

export async function rooms(req: Request, env: any, path: string): Promise<Response|null> {
  const db = env.DB;
  if(req.method==="GET" && path==="/api/features") return Response.json(features(env));
  if(req.method==="GET" && path==="/api/account") return securityInfo(env,await auth(req,env),await token(req));
  if(req.method==="GET" && path==="/api/me") return snapshot(db,await auth(req,env));
  const agents=/^\/api\/rooms\/(\d+)\/agents$/.exec(path);
  if(agents)return roomAgents(req,db,Number(agents[1]),await auth(req,env));
  const image=/^\/api\/portraits\/([1-9]\d{0,15})\/[0-9a-f]{32}\.jpg$/.exec(path);
  if(req.method==="GET"&&image) {
    const uid=await auth(req,env);
    const row=await db.prepare("SELECT f.data FROM user_profiles p JOIN user_portraits f ON f.uid=p.uid "+
      "WHERE p.uid=? AND p.portrait=? AND (p.uid=? OR EXISTS (SELECT 1 FROM members a "+
      "JOIN members b ON a.rid=b.rid WHERE a.uid=? AND b.uid=p.uid))").bind(Number(image[1]),path,uid,uid).first();
    if(!row) fail("头像不可用",404);
    return new Response(Buffer.from(row.data,"base64"),{headers:{"Content-Type":"image/jpeg",
      "Cache-Control":"private, no-store","Content-Security-Policy":"default-src 'none'; sandbox"}});
  }
  if(req.method==="GET" && path==="/api/events") {
    const uid = await auth(req,env);
    const {results} = await db.prepare(`SELECT r.id,
      COALESCE((SELECT MAX(id) FROM messages WHERE rid=r.id),0) lastId,
      r.owner || ':' || CASE WHEN r.owner=s.uid THEN r.invite ELSE '' END || ':' ||
      (SELECT GROUP_CONCAT(entry,',') FROM (
        SELECT m.uid || '.' || COALESCE(v.avatar,'-') || '.' || COALESCE(p.revision,0) entry FROM members m
        LEFT JOIN user_avatars v ON v.uid=m.uid LEFT JOIN user_profiles p ON p.uid=m.uid
        WHERE m.rid=r.id ORDER BY m.uid)) rev
      FROM members s JOIN rooms r ON r.id=s.rid WHERE s.uid=? ORDER BY s.rowid`).bind(uid).all();
    return Response.json({rooms:results});
  }
  const match = /^\/api\/rooms\/(\d+)\/(remove|leave|rotate)$/.exec(path);
  const account = ["/api/account/password","/api/account/recovery","/api/account/revoke","/api/account/device",
    "/api/account/totp/start","/api/account/totp/enable","/api/account/totp/disable",
    "/api/account/email/start","/api/account/email/verify"].includes(path);
  const email = path==="/api/email/start" || path==="/api/email/reset";
  if(req.method!=="POST" || (!match && !account && !email && !["/api/login","/api/register","/api/logout","/api/reset","/api/rooms","/api/join","/api/avatar","/api/profile"].includes(path))) return null;
  const origin = req.headers.get("Origin");
  if(origin && origin!==new URL(req.url).origin) fail("请求来源不匹配",403);
  if(!req.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) fail("请使用 JSON 请求");
  if(path==="/api/profile") return updateProfile(req,env);
  if(Number(req.headers.get("Content-Length"))>8192) fail("请求过大",413);
  const d: any = await req.json().catch(()=>null);
  if(!d || typeof d!=="object" || Array.isArray(d)) fail("请求格式不正确");
  if(path==="/api/login" || path==="/api/register") return login(req,env,d,path==="/api/register");
  if(path==="/api/reset") return resetPassword(req,db,d);
  if(path==="/api/email/start") return startEmail(req,env,d.email);
  if(path==="/api/email/reset") {
    const {user,proof}=await resetEmailProof(req,env,d);
    checkNewPassword(d.newPassword,user.canonical);
    if(await matchesPassword(d.newPassword,user)) fail("新密码不能与原密码相同");
    return replacePassword(db,user,d.newPassword,proof,"email",await verifyTotp(env,user.id,d.totp));
  }
  const uid = await auth(req,env);
  if(account) return manageAccount(req,env,uid,path,d);
  if(path==="/api/avatar") {
    await limit(db,"avatar:"+uid,24);
    if(!Number.isInteger(d.avatar) || d.avatar<0 || d.avatar>8) fail("请选择有效的头像");
    await db.prepare(`INSERT INTO user_avatars(uid,avatar) VALUES(?,?)
      ON CONFLICT(uid) DO UPDATE SET avatar=excluded.avatar WHERE avatar<>excluded.avatar`)
      .bind(uid,d.avatar).run();
    return snapshot(db,uid);
  }
  if(path==="/api/logout") {
    await db.prepare("DELETE FROM sessions WHERE token=?").bind(await token(req)).run();
    const signOutSite=new URL(req.url).origin===env.MRL_SIWC_ORIGIN && !!req.headers.get("oai-authenticated-user-id");
    return signedOut(signOutSite);
  }
  await limit(db,"rooms:"+uid,40);
  const fresh = invite();
  if(path==="/api/rooms") {
    const name = typeof d.name==="string" ? d.name.trim() : "";
    if (!name || [...name].length>64 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) fail("群名请使用 1–64 个字符");
    const keyId=d.keyId??null;
    if(keyId!==null&&(typeof keyId!=="string"||!(/^[a-f0-9]{64}$/).test(keyId))) fail("无效的群密钥指纹");
    const [created] = await db.batch([
      db.prepare(`INSERT INTO rooms(name,owner,invite,key_id) SELECT ?,?,?,?
        WHERE (SELECT COUNT(*) FROM members WHERE uid=?)<64 RETURNING id`).bind(name,uid,fresh,keyId,uid),
      db.prepare("INSERT INTO members(rid,uid) SELECT id,? FROM rooms WHERE invite=?").bind(uid,fresh)
    ]);
    if(!created.results.length) fail("最多加入 64 个群聊");
    return snapshot(db,uid,created.results[0].id);
  }
  if(path==="/api/join") {
    const code = typeof d.invite==="string" ? d.invite.trim().toUpperCase() : "";
    const [,found] = await db.batch([
      db.prepare(`INSERT OR IGNORE INTO members(rid,uid) SELECT id,? FROM rooms r WHERE invite=?
        AND (SELECT COUNT(*) FROM members WHERE uid=?)<64
        AND (SELECT COUNT(*) FROM members WHERE rid=r.id)<128`).bind(uid,code,uid),
      db.prepare(`SELECT r.id,m.uid FROM rooms r LEFT JOIN members m ON r.id=m.rid AND m.uid=?
        WHERE r.invite=?`).bind(uid,code)
    ]);
    const row = found.results[0];
    if(!row) fail("邀请码无效或已更新",404);
    if(!row.uid) fail("群聊人数或已加入的群聊数量已达上限");
    return snapshot(db,uid,row.id);
  }
  if(!match) return null;
  const rid = Number(match[1]), op=match[2];
  if(!Number.isSafeInteger(rid) || rid<1) fail("群聊编号无效");
  if(op==="rotate") {
    const row = await db.prepare("UPDATE rooms SET invite=? WHERE id=? AND owner=? RETURNING id")
      .bind(fresh,rid,uid).first();
    if(!row) fail("只有群主可以管理",403);
  } else {
    const target = op==="leave" ? uid : d.userId;
    if(!Number.isSafeInteger(target) || target<1 || (op==="remove" && target===uid)) fail("请选择其他群成员");
    // Both owner transfer and removal must succeed in the same D1 transaction.
    const [updated] = await withAgentSchema<any>(db,()=>db.batch([
      db.prepare(`UPDATE rooms SET invite=?,owner=CASE WHEN owner=? THEN
        (SELECT uid FROM members WHERE rid=? AND uid<>? ORDER BY rowid LIMIT 1) ELSE owner END
        WHERE id=? AND (owner=? OR ?=?) AND EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?)
        AND EXISTS(SELECT 1 FROM members WHERE rid=? AND uid<>?) RETURNING id`)
        .bind(fresh,target,rid,target,rid,uid,target,uid,rid,target,rid,target),
      db.prepare("DELETE FROM members WHERE rid=? AND uid=? AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND invite=?)")
        .bind(rid,target,rid,fresh),
      db.prepare("DELETE FROM room_agents WHERE rid=? AND owner=? AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND invite=?)")
        .bind(rid,target,rid,fresh)
    ]));
    if(!updated.results.length) fail(op==="leave"?"请至少保留一名群成员":"仅群主可移除当前群成员",403);
  }
  return snapshot(db,uid);
}
