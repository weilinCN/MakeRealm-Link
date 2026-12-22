/** Ephemeral consent-based text tasks. Opaque events describe work the
 * receiving person can review locally. The relay never interprets their contents. It has no command channel, device API, file access or AI capability. */
import {randomBytes, randomInt} from "node:crypto";
import {auth, token} from "./rooms.ts";
import {fail, limit, sha} from "./guard.ts";

const minute=60000, inviteTime=5*minute, maxAge=120*minute, idle=2*minute;
const random=()=>randomBytes(32).toString('hex');
const hex=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const json=(v:unknown)=>Response.json(v,{headers:{"Cache-Control":"private, no-store"}});
const ok=()=>json({ok:true});
const ended=()=>json({phase:"ended",expires:0,peerOnline:false,events:[],more:false});
const gone=()=>fail("本次协作已结束，请重新邀请。",410);
const sides=["device","helper"];
const flip=(side:string)=>side==="device"?"helper":"device";
const live="b.deadline>? AND EXISTS(SELECT 1 FROM sessions s WHERE s.token=b.session AND s.uid=b.owner AND s.expires>?)";

// All bearer credentials are hashed. The receipt table preserves replay
// protection after an event is pruned. Only the ID and a fingerprint survive pruning.
const tables=[
 `CREATE TABLE IF NOT EXISTS desk_task_links(
  id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER NOT NULL,session TEXT NOT NULL,
  side TEXT NOT NULL,host TEXT NOT NULL UNIQUE,invite TEXT UNIQUE,guest TEXT UNIQUE,
  code TEXT,phase TEXT NOT NULL,hostSeen INTEGER NOT NULL,guestSeen INTEGER,
  began INTEGER,endsAt INTEGER,deadline INTEGER NOT NULL,currentTask TEXT,
  tasks INTEGER NOT NULL DEFAULT 0,n INTEGER NOT NULL DEFAULT 0
 )`,
 `CREATE TABLE IF NOT EXISTS desk_task_events(
  id INTEGER NOT NULL,link INTEGER NOT NULL,side TEXT NOT NULL,
  kind TEXT NOT NULL,nonce TEXT NOT NULL,ref TEXT,box TEXT NOT NULL,tag TEXT NOT NULL,
  PRIMARY KEY(link,id),UNIQUE(link,nonce)
 )`,
 `CREATE TABLE IF NOT EXISTS desk_task_receipts(
  link INTEGER NOT NULL,nonce TEXT NOT NULL,id INTEGER NOT NULL,tag TEXT NOT NULL,PRIMARY KEY(link,nonce)
 )`
];
const schema=[
 "CREATE INDEX IF NOT EXISTS desk_task_session ON desk_task_links(session)",
 "CREATE INDEX IF NOT EXISTS desk_task_owner ON desk_task_links(owner)",
 `CREATE TRIGGER IF NOT EXISTS desk_task_revoked AFTER DELETE ON sessions BEGIN
  DELETE FROM desk_task_links WHERE session=OLD.token;
 END`,
 `CREATE TRIGGER IF NOT EXISTS desk_task_closed AFTER DELETE ON desk_task_links BEGIN
  DELETE FROM desk_task_events WHERE link=OLD.id;
  DELETE FROM desk_task_receipts WHERE link=OLD.id;
 END`,
 "CREATE UNIQUE INDEX IF NOT EXISTS desk_task_terminal ON desk_task_events(link,ref) WHERE kind IN ('finish','cancel')",
 "CREATE UNIQUE INDEX IF NOT EXISTS desk_task_shared ON desk_task_events(link,ref) WHERE kind='detail'",
 // Keep the current task and deduplication record in the same transaction
 // as the event. A competing finish or cancel can no longer match the task.
 `CREATE TRIGGER IF NOT EXISTS desk_task_posted AFTER INSERT ON desk_task_events BEGIN
  INSERT INTO desk_task_receipts(link,nonce,id,tag) VALUES(NEW.link,NEW.nonce,NEW.id,NEW.tag);
  UPDATE desk_task_links SET n=n+1,tasks=tasks+(NEW.kind='task'),
    currentTask=CASE WHEN NEW.kind='task' THEN NEW.nonce
                     WHEN NEW.kind IN ('finish','cancel') THEN NULL ELSE currentTask END
    WHERE id=NEW.link;
  DELETE FROM desk_task_events WHERE NEW.kind IN ('progress','finish','cancel') AND link=NEW.link
    AND kind='progress' AND ref=NEW.ref AND id<>NEW.id;
  DELETE FROM desk_task_events WHERE NEW.kind='note' AND link=NEW.link AND id IN (
    SELECT id FROM desk_task_events WHERE link=NEW.link AND kind='note' ORDER BY id DESC LIMIT -1 OFFSET 48);
 END`,
 "CREATE INDEX IF NOT EXISTS desk_task_deadline ON desk_task_links(deadline)"
];
async function collect(db:any,now:number){
 // An indexed bounded sweep on activity, not a background service.
 const sweep=()=>db.prepare(`DELETE FROM desk_task_links WHERE id IN
  (SELECT id FROM desk_task_links INDEXED BY desk_task_deadline WHERE deadline<=? LIMIT 16)`).bind(now).run();
 try{await sweep()}
 catch(e){
  if(!/no such (?:table|index):\s*(?:main\.)?desk_task_(?:links|deadline)/i.test(String(e)+" "+String((e as any)?.cause)))throw e;
  // In-memory SQLite adapters may compile every batch statement eagerly.
  await db.batch(tables.map(q=>db.prepare(q)));
  await db.batch(schema.map(q=>db.prepare(q)));
  await sweep()
 }
}
async function payload(req:Request,max:number){
 if(req.method!=="POST")fail("请使用 POST",405);
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))fail("请使用 JSON",415);
 if(!req.body)fail("内容为空");
 if(Number(req.headers.get("Content-Length"))>max)fail("内容过大",413);
 const reader=req.body.getReader(),decode=new TextDecoder();
 let raw="",bytes=0;
 for(;;){
  const {value,done}=await reader.read();
  if(done)break;
  if((bytes+=value.byteLength)>max){await reader.cancel();fail("内容过大",413)}
  raw+=decode.decode(value,{stream:true})
 }
 let d;
 try{d=JSON.parse(raw+decode.decode())}catch{fail("无法读取协作数据")}
 if(!d||typeof d!=="object"||Array.isArray(d))fail("协作数据无效");
 return d
}
function state(row:any,side:string,host:boolean,now:number){
 const peer=host?row.guestSeen:row.hostSeen;
 return {phase:row.phase,side,expires:row.deadline,peerOnline:!!peer&&peer>now-30000,
  ...(row.phase==="waiting"?{code:row.code}:{}),...(row.phase==="active"?{endsAt:row.endsAt}:{})}
}
export async function desk(req:Request,env:any,op:string){
 if(!['start','claim','approve','poll','post','stop'].includes(op))fail("协作操作不存在",404);
 const db=env.DB,now=Date.now(),sec=Math.floor(now/1000);
 const d=await payload(req,op==="post"?40000:2048);
 if(op!=="stop"){
  const ip=await sha(req.headers.get("CF-Connecting-IP")||"local");
  await limit(db,"desk:"+op+":"+ip,({start:32,claim:24,approve:40,poll:600,post:240} as Record<string,number>)[op])
 }
 await collect(db,now);
 if(op==="start"){
  const uid=await auth(req,env),sid=await token(req),side=d.side;
  if(!sides.includes(side))fail("请选择协作角色");
  await limit(db,"desk:start-user:"+uid,8);
  const pass=random(),invite=random();
  const row=await db.prepare(`INSERT INTO desk_task_links(owner,session,side,host,invite,phase,hostSeen,deadline)
   SELECT uid,token,?,?,?,'inviting',?,MIN(expires*1000,?) FROM sessions WHERE uid=? AND token=? AND expires>?
    AND (SELECT COUNT(*) FROM desk_task_links WHERE owner=? AND deadline>?)<6 RETURNING deadline`)
   .bind(side,await sha(pass),await sha(invite),now,now+inviteTime,uid,sid,sec,uid,now).first();
  if(!row)fail("请先结束不再使用的协作，或重新登录。",429);
  return json({pass,invite,side,expires:row.deadline})
 }
 if(op==="claim"){
  if(!hex(d.invite)||!sides.includes(d.side))fail("邀请或协作角色无效");
  const pass=random(),code=String(randomInt(100000,1000000));
  const row=await db.prepare(`UPDATE desk_task_links AS b SET phase='waiting',invite=NULL,guest=?,guestSeen=?,code=?,
   deadline=MIN(?,(SELECT expires*1000 FROM sessions WHERE token=b.session))
   WHERE b.phase='inviting' AND b.invite=? AND b.side=? AND ${live} RETURNING deadline`)
   .bind(await sha(pass),now,code,now+inviteTime,await sha(d.invite),flip(d.side),now,sec).first();
  if(!row)fail("邀请已失效、已使用或角色不符。",410);
  return json({pass,side:d.side,code,expires:row.deadline})
 }
 if(!hex(d.pass))fail("协作凭据无效");
 const hash=await sha(d.pass);
 if(op==="stop"){
  await db.prepare("DELETE FROM desk_task_links WHERE host=? OR guest=?").bind(hash,hash).run();
  return ok()
 }
 const link=await db.prepare(`SELECT b.id,b.owner,b.session,b.side,b.phase,b.host=? AS isHost
  FROM desk_task_links b WHERE (b.host=? OR b.guest=?) AND ${live}`).bind(hash,hash,hash,now,sec).first();
 if(!link)return op==="poll"?ended():gone();
 const host=!!link.isHost,id=link.id,side=host?link.side:flip(link.side);
 if(host&&(await auth(req,env)!==link.owner||await token(req)!==link.session))fail("请使用发起协作的登录会话。",403);
 if(d.side!==undefined&&d.side!==side)fail("不能更改协作角色",403);
 if(op==="approve"){
  if(!host)fail("仅邀请方可以确认协作",403);
  await limit(db,'desk:verify:'+link.owner,12);
  if(typeof d.code!=="string"||!/^\d{6}$/.test(d.code))fail("请核对六位数字");
  const row=await db.prepare(`UPDATE desk_task_links AS b SET phase='active',hostSeen=?,began=?,code=NULL,
    endsAt=MIN(?,(SELECT expires*1000 FROM sessions WHERE token=b.session)),
    deadline=MIN(?,(SELECT expires*1000 FROM sessions WHERE token=b.session))
    WHERE b.id=? AND b.phase='waiting' AND b.code=? AND ${live} RETURNING phase,deadline,endsAt,guestSeen`)
   .bind(now,now,now+maxAge,now+idle,id,d.code,now,sec).first();
  if(!row)fail("请核对六位数字和申请状态。",409);
  return json({ok:true,...state(row,side,true,now)})
 }
 // Only a current member of this exact live link may extend their own
 // presence. A passive or disconnected peer times out independently.
 const seen=host?"hostSeen":"guestSeen",other=host?"guestSeen":"hostSeen";
 const touch=()=>db.prepare(`UPDATE desk_task_links AS b SET ${seen}=MAX(${seen},?),
   deadline=CASE WHEN phase='active' THEN MIN(endsAt,MAX(began,${other})+?,MAX(${seen},?)+?) ELSE deadline END
   WHERE b.id=? AND ${live} RETURNING phase,deadline,endsAt,hostSeen,guestSeen,code`)
  .bind(now,idle,now,idle,id,now,sec);
 if(op==="poll"){
  const after=d.after===undefined?0:d.after;
  if(!Number.isSafeInteger(after)||after<0)fail("协作消息位置无效");
  const events=db.prepare(`SELECT e.id,e.kind,e.side,e.box,e.nonce,e.ref FROM desk_task_events e
    JOIN desk_task_links b ON b.id=e.link WHERE b.id=? AND b.phase='active' AND e.id>? AND ${live}
    ORDER BY e.id LIMIT 25`).bind(id,after,now,sec);
  const [current,page]=await db.batch([touch(),events]);
  const row=current.results[0];
  if(!row)return ended();
  const items=[];
  let size=0;
  for(const {ref,...event} of page.results){
   if(items.length>=24||(size+=event.box.length)>300000)break;
   items.push(ref?{...event,ref}:event)
  }
  return json({...state(row,side,host,now),events:items,more:page.results.length>items.length})
 }
 if(link.phase!=="active")fail("双方确认后才可以协作。",409);
 const {kind,nonce,box}=d;
 if(!["task","progress","finish","cancel","detail","note"].includes(kind))fail("任务事件类型无效");
 if(kind!=="note"&&(["task","cancel"].includes(kind)!==(side==="helper")))fail("当前角色不能提交此内容。",403);
 const anchored=kind!=="task"&&kind!=="note";
 if(anchored?!hex(d.ref):d.ref!=null)fail("请检查任务编号。");
 const ref=anchored?d.ref:null;
 if(!hex(nonce))fail("协作消息编号无效");
 if(typeof box!=="string"||box.length<22||box.length>(kind==="detail"?36000:18000)||
    box.length%4===1||!/^[A-Za-z0-9_-]+$/.test(box))fail("加密内容格式或大小不正确");
 await limit(db,"desk:send:"+id+":"+side,120);
 // The relay has no plaintext commands, device capabilities or execution
 // endpoint. A reference is always the random nonce of a task on this link.
 const tag=await sha(JSON.stringify([side,kind,ref,box]));
 // Allow the terminal and optional user-authorized detail even when a long
 // sequence of ordinary notes and progress updates has hit its safety cap.
 const transition=kind==="task"?"b.currentTask IS NULL AND b.tasks<30":
  kind==="note"?"b.n<2048":
  kind==="detail"?`EXISTS(SELECT 1 FROM desk_task_events WHERE link=b.id AND ref=? AND kind='finish')
    AND NOT EXISTS(SELECT 1 FROM desk_task_events WHERE link=b.id AND ref=? AND kind='detail')`:
  kind==="progress"?"b.currentTask=? AND b.n<2048":"b.currentTask=?";
 const refs=kind==="detail"?[ref,ref]:anchored?[ref]:[];
 // Each link has its own ID sequence so gaps never reveal activity elsewhere.
 const insert=db.prepare(`INSERT INTO desk_task_events(link,id,side,kind,nonce,ref,box,tag)
  SELECT b.id,b.n+1,?,?,?,?,?,? FROM desk_task_links b WHERE b.id=? AND b.phase='active' AND ${live}
    AND ${transition}
    AND NOT EXISTS(SELECT 1 FROM desk_task_receipts WHERE link=b.id AND nonce=?)
  RETURNING id`).bind(side,kind,nonce,ref,box,tag,id,now,sec,...refs,nonce);
 const [current,stored]=await db.batch([touch(),insert]);
 if(!current.results.length)return gone();
 const event=stored.results[0];
 if(event)return json({ok:true,id:event.id});
 // A lost response may be retried even after an old progress update has
 // been replaced. A replay cannot restore prior content or reopen a task.
 const prior=await db.prepare(`SELECT r.id FROM desk_task_receipts r JOIN desk_task_links b ON b.id=r.link
  WHERE r.link=? AND r.nonce=? AND r.tag=? AND ${live}`)
  .bind(id,nonce,tag,now,sec).first();
 if(prior)return json({ok:true,id:prior.id});
 fail("任务状态已变化、编号重复或本次协作已达上限，请刷新。",409)
}
