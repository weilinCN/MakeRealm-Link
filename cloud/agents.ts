/** Explicit room-scoped identities. No API keys, model calls or background jobs. */
import {createHash,randomBytes} from "node:crypto";
import {fail,limit} from "./guard.ts";

// Additive migrations. Existing deployments do not need an ALTER on the
// messages table. A successful warm read has no schema probe.
const schema = `
CREATE TABLE IF NOT EXISTS agent_policy (
  rid INTEGER PRIMARY KEY,
  policy TEXT NOT NULL CHECK(policy IN ('off','mention','context'))
);
CREATE TABLE IF NOT EXISTS room_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rid INTEGER NOT NULL,
  owner INTEGER NOT NULL,
  device TEXT NOT NULL,
  name TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('codex','openai','deepseek','paired')),
  UNIQUE (rid,owner,device,name,provider)
);
CREATE TABLE IF NOT EXISTS message_agents (
  rid INTEGER NOT NULL,
  uid INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  agentId INTEGER,
  agentName TEXT,
  agentProvider TEXT,
  mentionId INTEGER,
  mentionName TEXT,
  PRIMARY KEY (rid,uid,nonce),
  CHECK ((agentId IS NULL) <> (mentionId IS NULL))
);
CREATE TABLE IF NOT EXISTS agent_auto_replies (
  rid INTEGER NOT NULL, uid INTEGER NOT NULL, nonce TEXT NOT NULL,
  agentId INTEGER NOT NULL, sourceId INTEGER NOT NULL,
  PRIMARY KEY (rid,uid,nonce), UNIQUE(agentId,sourceId)
);
`;

export async function withAgentSchema<T>(db:any, read:()=>Promise<T>):Promise<T> {
  try { return await read(); }
  catch (err) {
    const reason=String(err)+" "+String((err as any)?.cause);
    if(!/no such table:\s*(?:main\.)?(?:room_agents|message_agents|agent_policy|agent_auto_replies)\b/i.test(reason))throw err;
    await db.batch(schema.split(";").filter(s=>s.trim()).map(s=>db.prepare(s.trim())));
    return read();
  }
}

const deviceCookie = (req:Request) =>
  /(?:^|;\s*)__Host-mrl_agent=([a-f0-9]{64})(?:;|$)/.exec(req.headers.get("Cookie")||"")?.[1] ?? "";
const digest = (raw:string,uid:number,rid:number) =>
  raw?createHash("sha256").update("mrl-agent-v1/"+uid+"/"+rid+"/"+raw).digest("hex"):"";
export const deviceProof = (req:Request,uid:number,rid:number) => digest(deviceCookie(req),uid,rid);
export const enabled = "NOT EXISTS(SELECT 1 FROM agent_policy WHERE rid=? AND policy='off')";
export const denied = "请检查群聊的 AI 权限、成员身份和绑定设备。";
const access = "EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?)";

// Shared by the relay and the transaction that authorizes a room post.
// Keep in sync with the public, account-independent web/protocol.js.
export const protocol="1.1";
const pairColumns=[
  "protocol TEXT",
  "replyMode TEXT NOT NULL DEFAULT 'manual' CHECK(replyMode IN ('manual','mention','self'))",
  "floor INTEGER NOT NULL DEFAULT 0",
  "consumed INTEGER NOT NULL DEFAULT 0",
  "sourceId INTEGER",
  "persistent INTEGER NOT NULL DEFAULT 0 CHECK(persistent IN (0,1))",
  "ownerSeen INTEGER",
  "originSession TEXT",
  "responder TEXT NOT NULL DEFAULT 'browser' CHECK(responder IN ('browser','runner'))",
  "receipt TEXT",
  "readerSeen INTEGER",
  "shareHistory INTEGER NOT NULL DEFAULT 0 CHECK(shareHistory IN (0,1))",
  "runnerState TEXT CHECK(runnerState IN ('ready','working','paused','error'))",
  "engine TEXT CHECK(engine IS NULL OR (responder='runner' AND engine IN ('local','cloud','agent')))"
];
const pairingSchema=`CREATE TABLE IF NOT EXISTS link_pairings (
  id TEXT PRIMARY KEY, owner INTEGER NOT NULL, session TEXT NOT NULL,
  rid INTEGER NOT NULL, agent INTEGER, invite TEXT UNIQUE, peer TEXT UNIQUE,
  code TEXT, expires INTEGER NOT NULL, task TEXT, question TEXT,
  answer TEXT, deadline INTEGER, seen INTEGER, ${pairColumns.join(",")}
)`;
const dbError=(e:unknown)=>String(e)+' '+String((e as any)?.cause);
export async function ensurePairings(db:any){
  try{await db.prepare("SELECT protocol,replyMode,floor,consumed,sourceId,persistent,ownerSeen,originSession,responder,runnerState,engine,receipt,readerSeen,shareHistory FROM link_pairings LIMIT 1").first()}
  catch(e){
    if(dbError(e).includes('no such table')){await db.prepare(pairingSchema).run();return}
    if(!dbError(e).includes('no such column'))throw e;
    // Older connections always remain manual. Retry-safe even if an earlier
    // migration was interrupted or two requests arrived simultaneously.
    for(const column of pairColumns){
      try{await db.prepare("ALTER TABLE link_pairings ADD COLUMN "+column).run()}
      catch(err){if(!dbError(err).includes("duplicate column name"))throw err}
    }
  }
}

// Install before issuing a renewable grant. No new account credentials are
// created. A normal expiration may pause the link while a deliberate sign-out,
// device revocation, password change or loss of group access destroys it.
export async function ensurePersistentRevocation(db:any){
  await withAgentSchema<any>(db,()=>db.prepare("SELECT id FROM room_agents LIMIT 1").first());
  const ddl=[
    'CREATE INDEX IF NOT EXISTS pair_owner ON link_pairings(owner,rid)',
    'CREATE INDEX IF NOT EXISTS pair_agent ON link_pairings(agent)',
    `CREATE TRIGGER IF NOT EXISTS pair_session_deleted AFTER DELETE ON sessions BEGIN
       DELETE FROM link_pairings WHERE owner=OLD.uid AND (session=OLD.token OR originSession=OLD.token)
         AND (OLD.expires>unixepoch() OR persistent=0 OR protocol IS NULL);
       UPDATE link_pairings SET session='',ownerSeen=NULL
         WHERE owner=OLD.uid AND session=OLD.token AND persistent=1 AND OLD.expires<=unixepoch();
     END`,
    `CREATE TRIGGER IF NOT EXISTS pair_password_changed AFTER UPDATE OF salt,digest ON users
     WHEN NEW.salt IS NOT OLD.salt OR NEW.digest IS NOT OLD.digest BEGIN
       DELETE FROM link_pairings WHERE owner=OLD.id;
     END`,
    `CREATE TRIGGER IF NOT EXISTS pair_member_left AFTER DELETE ON members BEGIN
       DELETE FROM link_pairings WHERE owner=OLD.uid AND rid=OLD.rid;
     END`,
    `CREATE TRIGGER IF NOT EXISTS pair_agent_removed AFTER DELETE ON room_agents BEGIN
       DELETE FROM link_pairings WHERE agent=OLD.id;
     END`
  ];
  await db.batch(ddl.map(q=>db.prepare(q)));
}

async function disableAgents(db:any,rid:number,uid:number,policy:any){
  // Clear active sessions, pending invitations and any draft ciphertext in
  // the same transaction. Re-enabling AI always requires a fresh pairing.
  const revoke=async()=>{
    const [result]=await db.batch([policy,db.prepare(`DELETE FROM link_pairings WHERE rid=?
      AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND owner=?) AND ${access}`).bind(rid,rid,uid,rid,uid)]);
    return result.results[0];
  };
  try{return await revoke()}
  catch(err){
    // A room can be switched off before the first relay request. Initialize
    // pairing.ts's table only on that path, then repeat the atomic transaction.
    if(!/no such table:\s*(?:main\.)?link_pairings\b/i.test(String(err)+" "+String((err as any)?.cause)))throw err;
    await db.prepare(pairingSchema).run();
    return revoke();
  }
}

export function agentFields(row:any){
  if(row.agentId!=null)return {agentId:row.agentId,agentName:row.agentName,agentProvider:row.agentProvider,
    ...(row.autoSource!=null?{autoReply:true}:{})};
  if(row.mentionId!=null)return {mentionId:row.mentionId,mentionName:row.mentionName};
  return {};
}

export function actorId(value:any):number|null {
  if(value==null||value==="")return null;
  const n=typeof value==="string"&&/^[1-9]\d{0,15}$/.test(value)?Number(value):value;
  if(!Number.isSafeInteger(n)||n<1)fail("AI 编号无效");
  return n;
}

// A runner declares its processing category, not a verified model identity.
// Pre-migration runners are generic agents. Never infer local execution.
export function responderEngine(row:any){
  if(row.responder!=='runner')return null;
  return row.engine==='local'||row.engine==='cloud'?row.engine:'agent'
}

async function roster(db:any,rid:number,uid:number,proof:string){
  const now=Date.now();
  // A heartbeat describes a connected client. Only a dedicated responder
  // may report readiness, and even that is a self-report, not a model probe.
  const {results}=await db.prepare(`SELECT COALESCE(p.policy,'context') policy,
    a.id,a.name,a.owner,a.provider,(a.owner=? AND a.device=?) mineHere,
    peer.replyMode,peer.responder,peer.runnerState,peer.engine,peer.readerSeen,peer.receipt,peer.deadline
    FROM members m LEFT JOIN agent_policy p ON p.rid=m.rid
    LEFT JOIN room_agents a ON a.rid=m.rid
    LEFT JOIN link_pairings peer ON a.provider='paired' AND COALESCE(p.policy,'context')<>'off' AND peer.id=(
      SELECT l.id FROM link_pairings l
        JOIN sessions s ON s.token=l.session AND s.uid=l.owner
        JOIN members u ON u.uid=l.owner AND u.rid=l.rid
      WHERE l.agent=a.id AND l.owner=a.owner AND l.rid=a.rid
        AND l.protocol=? AND l.expires>? AND l.seen>? AND s.expires>?
        AND ((l.persistent=0 AND l.responder='browser') OR l.ownerSeen>?) LIMIT 1
    )
    WHERE m.rid=? AND m.uid=? ORDER BY a.id`).bind(uid,proof,protocol,now,now-30000,Math.floor(now/1000),now-60000,rid,uid).all();
  if(!results.length)fail("你不在这个群聊中",403);
  return {policy:results[0].policy,agents:results.filter((a:any)=>a.id!=null)
    .map(({id,name,owner,provider,mineHere,replyMode,responder,runnerState,engine,readerSeen,receipt,deadline}:any)=>({id,name,owner,provider,mineHere:!!mineHere,
      ...(replyMode?{replyMode,responder,...(responder==='browser'&&readerSeen>now-30000?{readerState:deadline>now&&receipt==='working'?'working':'ready'}:{}),engine:responderEngine({responder,engine}),runnerState:responder==='runner'?runnerState:null}:{})}))};
}
export async function roomAgents(req:Request,db:any,rid:number,uid:number){
  if(!Number.isSafeInteger(rid)||rid<1)fail("群聊编号无效");
  await ensurePairings(db);
  const current=deviceCookie(req);
  const before=await withAgentSchema(db,()=>roster(db,rid,uid,digest(current,uid,rid)));
  if(req.method==="GET")return Response.json(before);
  if(req.method!=="POST")fail("请求方式无效",405);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))fail("请使用 JSON 请求");
  if(Number(req.headers.get("Content-Length"))>4096)fail("请求过大",413);
  const d:any=await req.json().catch(()=>null);
  if(!d||typeof d!=="object"||Array.isArray(d))fail("请检查提交内容");
  await limit(db,"agents:"+uid,40);
  let raw=current,joinedId:number|undefined;
  if(d.op==="join"||d.op==="rename"){
    if(before.policy==="off")fail("群主已关闭 AI 参与",403);
    const name=typeof d.name==="string"?d.name.normalize("NFC").trim():"";
    if(!name||[...name].length>32||/[\p{C}\p{Zl}\p{Zp}]/u.test(name)||!/[\p{L}\p{N}\p{S}]/u.test(name))
      fail("请为 AI 设置 1–32 个可见字符的名称");
    if(d.op==="rename"){
      const id=actorId(d.id);
      if(!id||!current)fail("请在助理所属设备上设置名称",403);
      const row=await db.prepare(`UPDATE OR IGNORE room_agents SET name=? WHERE id=? AND rid=? AND owner=?
        AND device=? AND provider='paired' AND ${access} AND ${enabled} RETURNING id`)
        .bind(name,id,rid,uid,digest(current,uid,rid),rid,uid,rid).first();
      if(!row)fail("请核对设备、助理归属和名称是否重复",403);
      return Response.json(await roster(db,rid,uid,digest(current,uid,rid)))
    }
    if(!["codex","deepseek","openai","paired"].includes(d.provider))fail("请选择已支持的 AI 服务");
    if(!raw)raw=randomBytes(32).toString("hex");
    const row=await db.prepare(`INSERT INTO room_agents(rid,owner,device,name,provider)
      SELECT ?,?,?,?,? WHERE ${access} AND ${enabled}
      AND (SELECT COUNT(*) FROM room_agents WHERE rid=?)<128
      ON CONFLICT(rid,owner,device,name,provider) DO UPDATE SET name=excluded.name RETURNING id`)
      .bind(rid,uid,digest(raw,uid,rid),name,d.provider,rid,uid,rid,rid).first();
    if(!row)fail("无权添加 AI 或该群已达到上限",403);
    joinedId=row.id;
  }else if(d.op==="remove"){
    const id=actorId(d.id);
    if(!id)fail("请选择群聊中的 AI");
    const row=await db.prepare(`DELETE FROM room_agents WHERE id=? AND rid=? AND ${access}
      AND (owner=? OR EXISTS(SELECT 1 FROM rooms WHERE id=? AND owner=?)) RETURNING id`)
      .bind(id,rid,rid,uid,uid,rid,uid).first();
    if(!row)fail("仅群主或 AI 所属用户可以移除它",403);
  }else if(d.op==="policy"){
    if(!["mention","context","off"].includes(d.policy))fail("请选择有效的 AI 权限");
    const policy=db.prepare(`INSERT INTO agent_policy(rid,policy)
      SELECT id,? FROM rooms WHERE id=? AND owner=? AND ${access}
      ON CONFLICT(rid) DO UPDATE SET policy=excluded.policy RETURNING rid`)
      .bind(d.policy,rid,uid,rid,uid);
    let row;
    if(d.policy==="mention"){
      // Cancel any in-flight automatic task potentially carrying room history.
      await ensurePairings(db);
      const [result]=await db.batch([policy,db.prepare(`UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,deadline=NULL,sourceId=NULL
        WHERE rid=? AND shareHistory=1 AND sourceId IS NOT NULL AND EXISTS(SELECT 1 FROM rooms WHERE id=? AND owner=?) AND ${access}`)
        .bind(rid,rid,uid,rid,uid)]);
      row=result.results[0];
    }else row=d.policy==="off"?await disableAgents(db,rid,uid,policy):await policy.first();
    if(!row)fail("仅群主可以管理 AI 权限",403);
  }else fail("请选择有效的操作");
  const response=Response.json({...await roster(db,rid,uid,digest(raw,uid,rid)),joinedId});
  if(raw!==current)response.headers.set("Set-Cookie","__Host-mrl_agent="+raw+
    "; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict");
  return response;
}

// D1 executes these statements and the caller's message INSERT in a single
// transaction. A conflicting normal send can never acquire attribution, even
// if it reuses this nonce. Do not depend on cross-statement last_insert_rowid().
type AutoGrant={pair:string,task:string,source:number,session:string};
export async function sendTagged(db:any,req:Request,rid:number,uid:number,nonce:string,
  agentId:number|null,mentionId:number|null,insert:any,auto?:AutoGrant) {
  const identity=agentId?"a.id,a.name,a.provider,NULL,NULL":"NULL,NULL,NULL,a.id,a.name";
  const proof=agentId?deviceProof(req,uid,rid):"";
  if(agentId&&!proof)fail(denied,403);
  if(auto)await ensurePairings(db);
  const now=Date.now();
  const grant=auto?`AND a.provider='paired' AND EXISTS(
    SELECT 1 FROM link_pairings p JOIN sessions s ON s.token=p.session AND s.uid=p.owner
    WHERE p.id=? AND p.task=? AND p.session=? AND p.agent=a.id AND p.owner=a.owner AND p.rid=a.rid
      AND s.expires>? AND p.expires>? AND p.deadline>? AND p.protocol=?
      AND p.replyMode IN ('self','mention') AND p.sourceId=? AND p.answer IS NOT NULL
      AND (p.responder='browser' OR (p.responder='runner' AND p.runnerState IN ('ready','working')
        AND p.ownerSeen>? AND p.seen>?))
      AND NOT EXISTS(SELECT 1 FROM agent_auto_replies WHERE agentId=p.agent AND sourceId=p.sourceId)
  )`:"";
  const stamp=db.prepare(`INSERT INTO message_agents
      (rid,uid,nonce,agentId,agentName,agentProvider,mentionId,mentionName)
    SELECT ?,?,?,${identity} FROM room_agents a
    WHERE a.rid=? AND a.id=? AND ${access} AND ${enabled}
    ${agentId?"AND a.owner=? AND a.device=?":""}
    ${grant}
    AND NOT EXISTS(SELECT 1 FROM messages WHERE rid=? AND uid=? AND nonce=?)`)
    .bind(rid,uid,nonce,rid,agentId??mentionId,rid,uid,rid,...(agentId?[uid,proof]:[]),
      ...(auto?[auto.pair,auto.task,auto.session,Math.floor(now/1000),now,now,protocol,auto.source,now-60000,now-30000]:[]),rid,uid,nonce);
  const clean=db.prepare(`DELETE FROM message_agents WHERE rid=? AND uid=? AND nonce=?
    AND NOT EXISTS(SELECT 1 FROM messages WHERE rid=? AND uid=? AND nonce=?)`)
    .bind(rid,uid,nonce,rid,uid,nonce);
  if(auto){
    // Mark only a freshly stamped message. Keep the marker and consume the
    // grant iff the post succeeded. There is no second write after commit.
    const mark=db.prepare(`INSERT INTO agent_auto_replies(rid,uid,nonce,agentId,sourceId)
      SELECT rid,uid,nonce,agentId,? FROM message_agents WHERE rid=? AND uid=? AND nonce=? AND agentId=?
      AND NOT EXISTS(SELECT 1 FROM messages WHERE rid=? AND uid=? AND nonce=?)`)
      .bind(auto.source,rid,uid,nonce,agentId,rid,uid,nonce);
    const unmark=db.prepare(`DELETE FROM agent_auto_replies WHERE rid=? AND uid=? AND nonce=?
      AND NOT EXISTS(SELECT 1 FROM messages WHERE rid=? AND uid=? AND nonce=?)`)
      .bind(rid,uid,nonce,rid,uid,nonce);
    const release=db.prepare(`UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,deadline=NULL,sourceId=NULL
      WHERE id=? AND task=? AND EXISTS(SELECT 1 FROM agent_auto_replies
        WHERE rid=? AND uid=? AND nonce=? AND agentId=? AND sourceId=?)`)
      .bind(auto.pair,auto.task,rid,uid,nonce,agentId,auto.source);
    const [tag,,stored]=await db.batch([stamp,mark,insert,clean,unmark,release]);
    return {tag,stored};
  }
  const [tag,stored]=await db.batch([stamp,insert,clean]);
  return {tag,stored};
}
