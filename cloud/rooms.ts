/** Independent MakeRealm accounts and private rooms. All SQL values are bound. */
const utf8 = new TextEncoder();
const lifetime = 14 * 86400;
const now = () => Math.floor(Date.now() / 1000);
const hex = (a: Uint8Array) => Array.from(a, x => x.toString(16).padStart(2, "0")).join("");
const random = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const invite = () => random(12).toUpperCase();
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(s))));
const cookie = (value: string) =>
  "__Host-mrl_sid=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + (value ? lifetime : 0);
function fail(error: string, status = 400): never {
  throw Response.json({error}, {status, headers: {"Cache-Control":"no-store"}});
}
async function passwordHash(secret: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const data = await crypto.subtle.deriveBits({
    name: "PBKDF2", salt: utf8.encode(salt), iterations: 100000, hash: "SHA-256"
  }, key, 256);
  return hex(new Uint8Array(data));
}
async function token(req: Request) {
  const raw = /(?:^|;\s*)__Host-mrl_sid=([a-f0-9]{64})(?:;|$)/.exec(req.headers.get("Cookie") || "");
  if (!raw) fail("请先登录",401);
  return sha(raw[1]);
}
export async function auth(req: Request, env: any): Promise<number> {
  const row = await env.DB.prepare("SELECT uid FROM sessions WHERE token=? AND expires>?")
    .bind(await token(req),now()).first();
  if (!row) fail("登录已失效，请重新登录",401);
  return row.uid;
}

async function limit(db: any, key: string, cap: number, ttl = 60) {
  const t = now();
  const row = await db.prepare(`INSERT INTO limits(k,n,expires) VALUES(?,1,?)
    ON CONFLICT(k) DO UPDATE SET n=CASE WHEN expires<=? THEN 1 ELSE n+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING n`)
    .bind(key,t+ttl,t,t).first();
  if (row.n > cap) fail("操作太频繁，请稍后再试",429);
}

async function snapshot(db: any, uid: number, selectedRoom: number|null = null) {
  const [profile,list] = await db.batch([
    db.prepare(`SELECT u.id,u.username,v.avatar FROM users u
      LEFT JOIN user_avatars v ON v.uid=u.id WHERE u.id=?`).bind(uid),
    // One indexed history lookup per joined room, independent of group size.
    db.prepare(`SELECT r.id,r.name,r.owner,CASE WHEN r.owner=s.uid THEN r.invite END invite,
      (SELECT json_group_array(json_object('id',member,'username',label,'avatar',avatar))
       FROM (SELECT u.id member,u.username label,v.avatar FROM members m
             JOIN users u ON u.id=m.uid LEFT JOIN user_avatars v ON v.uid=m.uid
             WHERE m.rid=r.id ORDER BY m.rowid)) roster,
      t.id mid,t.ts,t.uid,a.username,substr(t.text,1,100) snippet,t.ai,t.name filename,t.mime
      FROM members s JOIN rooms r ON r.id=s.rid
      LEFT JOIN messages t ON t.id=(SELECT id FROM messages WHERE rid=s.rid ORDER BY id DESC LIMIT 1)
      LEFT JOIN users a ON a.id=t.uid
      WHERE s.uid=? ORDER BY t.id DESC,s.rowid`).bind(uid)
  ]);
  if(!profile.results.length) fail("请重新登录",401);
  const rooms = list.results.map((r:any)=>({
    id:r.id, name:r.name, owner:r.owner, ...(r.invite ? {invite:r.invite} : {}),
    members:JSON.parse(r.roster),
    last:r.mid==null ? null : {
      id:r.mid, time:r.ts, user:{id:r.uid,username:r.username}, text:r.snippet, ai:!!r.ai,
      file:r.filename ? {name:r.filename,mime:r.mime} : null
    }
  }));
  return Response.json({user:profile.results[0],rooms,selectedRoom});
}

async function login(req: Request, db: any, d: any, create: boolean) {
  const ip = await sha(req.headers.get("CF-Connecting-IP") || "unknown");
  await limit(db,"access:"+ip,36);
  if(create) await limit(db,"signup:"+ip,10,3600);
  const username = typeof d.username==="string" ? d.username.trim().normalize("NFKC") : "";
  const password = d.password;
  if (!/^[\p{L}\p{N}_.-]{2,30}$/u.test(username) || typeof password!=="string" ||
      [...password].length<8 || [...password].length>128)
    fail("用户名为 2–30 个字母、汉字、数字或 _.-，密码为 8–128 位");
  const canonical = username.toLowerCase();
  if(!create) await limit(db,"login:"+await sha(canonical),18);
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
    let diff = 0;
    for(let i=0; i<64; ++i) diff |= digest.charCodeAt(i)^stored.charCodeAt(i);
    if(diff!==0 || !existing) fail("用户名或密码错误",401);
    uid=existing.id;
  }
  const sid = random(32);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires<=?").bind(now()),
    db.prepare("DELETE FROM limits WHERE expires<=?").bind(now()),
    db.prepare("INSERT INTO sessions(token,uid,expires) VALUES(?,?,?)").bind(await sha(sid),uid,now()+lifetime)
  ]);
  const result = await snapshot(db,uid);
  result.headers.set("Set-Cookie",cookie(sid));
  return result;
}

export async function rooms(req: Request, env: any, path: string): Promise<Response|null> {
  const db = env.DB;
  if(req.method==="GET" && path==="/api/me") return snapshot(db,await auth(req,env));
  if(req.method==="GET" && path==="/api/events") {
    const uid = await auth(req,env);
    const {results} = await db.prepare(`SELECT r.id,
      COALESCE((SELECT MAX(id) FROM messages WHERE rid=r.id),0) lastId,
      r.owner || ':' || CASE WHEN r.owner=s.uid THEN r.invite ELSE '' END || ':' ||
      (SELECT GROUP_CONCAT(entry,',') FROM (
        SELECT m.uid || '.' || COALESCE(v.avatar,'-') entry FROM members m
        LEFT JOIN user_avatars v ON v.uid=m.uid WHERE m.rid=r.id ORDER BY m.uid)) rev
      FROM members s JOIN rooms r ON r.id=s.rid WHERE s.uid=? ORDER BY s.rowid`).bind(uid).all();
    return Response.json({rooms:results});
  }
  const match = /^\/api\/rooms\/(\d+)\/(remove|leave|rotate)$/.exec(path);
  if(req.method!=="POST" || (!match && !["/api/login","/api/register","/api/logout","/api/rooms","/api/join","/api/avatar"].includes(path))) return null;
  const origin = req.headers.get("Origin");
  if(origin && origin!==new URL(req.url).origin) fail("请求来源不匹配",403);
  if(!req.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) fail("请使用 JSON 请求");
  if(Number(req.headers.get("Content-Length"))>8192) fail("请求过大",413);
  const d: any = await req.json().catch(()=>null);
  if(!d || typeof d!=="object" || Array.isArray(d)) fail("请求格式不正确");
  if(path==="/api/login" || path==="/api/register") return login(req,db,d,path==="/api/register");
  const uid = await auth(req,env);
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
    return Response.json({ok:true},{headers:{"Set-Cookie":cookie("")}});
  }
  await limit(db,"rooms:"+uid,40);
  const fresh = invite();
  if(path==="/api/rooms") {
    const name = typeof d.name==="string" ? d.name.trim() : "";
    if (!name || [...name].length>64 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) fail("群名请使用 1–64 个字符");
    const [created] = await db.batch([
      db.prepare(`INSERT INTO rooms(name,owner,invite) SELECT ?,?,?
        WHERE (SELECT COUNT(*) FROM members WHERE uid=?)<64 RETURNING id`).bind(name,uid,fresh,uid),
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
    const [updated] = await db.batch([
      db.prepare(`UPDATE rooms SET invite=?,owner=CASE WHEN owner=? THEN
        (SELECT uid FROM members WHERE rid=? AND uid<>? ORDER BY rowid LIMIT 1) ELSE owner END
        WHERE id=? AND (owner=? OR ?=?) AND EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?)
        AND EXISTS(SELECT 1 FROM members WHERE rid=? AND uid<>?) RETURNING id`)
        .bind(fresh,target,rid,target,rid,uid,target,uid,rid,target,rid,target),
      db.prepare("DELETE FROM members WHERE rid=? AND uid=? AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND invite=?)")
        .bind(rid,target,rid,fresh)
    ]);
    if(!updated.results.length) fail(op==="leave"?"请至少保留一名群成员":"仅群主可移除当前群成员",403);
  }
  return snapshot(db,uid);
}
