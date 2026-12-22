/** Applications are independent of bearer invites. Only listed rooms can be
 * resolved by ID; unlisted rooms require the separate opaque application code. */
import {randomBytes} from "node:crypto";
import {fail,limit} from "./guard.ts";
import {checkPublic,payload} from "./hub.ts";

const schema = `
CREATE TABLE IF NOT EXISTS room_access (
 rid INTEGER PRIMARY KEY, owner INTEGER NOT NULL, code TEXT NOT NULL UNIQUE,
 description TEXT NOT NULL, listed INTEGER NOT NULL CHECK(listed IN (0,1))
);
CREATE INDEX IF NOT EXISTS room_access_list ON room_access(listed,rid);
CREATE TABLE IF NOT EXISTS join_requests (
 rid INTEGER NOT NULL, uid INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
 updated INTEGER NOT NULL, unread INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(rid,uid)
);
CREATE INDEX IF NOT EXISTS request_inbox ON join_requests(rid,status,updated);
CREATE INDEX IF NOT EXISTS request_outbox ON join_requests(uid,unread,updated);
CREATE TRIGGER IF NOT EXISTS access_owner_changed AFTER UPDATE OF owner ON rooms
WHEN NEW.owner <> OLD.owner BEGIN
 DELETE FROM room_access WHERE rid=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS access_closed AFTER DELETE ON room_access BEGIN
 UPDATE join_requests SET status='closed',updated=unixepoch(),unread=1
 WHERE rid=OLD.rid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_added AFTER INSERT ON members BEGIN
 UPDATE join_requests SET status='approved',updated=unixepoch(),unread=1
 WHERE rid=NEW.rid AND uid=NEW.uid AND status='pending';
END;
CREATE TRIGGER IF NOT EXISTS access_member_left AFTER DELETE ON members BEGIN
 UPDATE join_requests SET status='left',updated=unixepoch(),unread=0
 WHERE rid=OLD.rid AND uid=OLD.uid AND status='approved';
END;
`;

const open = "FROM room_access a JOIN rooms r ON r.id=a.rid AND r.owner=a.owner";
const card = `SELECT r.id,r.name,a.description,
 (SELECT count(*) FROM members WHERE rid=r.id) members,
 CASE WHEN EXISTS(SELECT 1 FROM members WHERE rid=r.id AND uid=?) THEN 'joined'
 ELSE coalesce((SELECT status FROM join_requests WHERE rid=r.id AND uid=?),'') END status
 ${open} WHERE r.key_id IS NULL`;
const inbox = `FROM join_requests j JOIN room_access a ON j.rid=a.rid
 JOIN rooms r ON r.id=a.rid AND r.owner=a.owner
 WHERE r.key_id IS NULL AND r.owner=? AND j.status='pending'`;
const results = `SELECT j.token,j.rid,j.name,j.status,j.updated,j.note,j.unread
 FROM join_requests j WHERE j.uid=? ORDER BY j.unread DESC,j.updated DESC LIMIT 128`;
const ok = () => Response.json({ok:true});
const unavailable = '未找到开放的群，请检查申请码或联系群主。';
function id(value:any){
 if(!Number.isSafeInteger(value)||value<1)fail('群聊编号无效');
 return value;
}
function text(value:unknown,n:number){
 if(typeof value!=='string'||/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)
   ||[...value.trim()].length>n)fail('请使用不超过 '+n+' 个字的单行文字');
 return value.trim();
}
async function read(db:any,uid:number,full:boolean) {
 const [groups,counters,owned,incoming,submitted] = await db.batch([
  db.prepare(card+' AND a.listed=1 ORDER BY r.id DESC LIMIT 128').bind(uid,uid),
  db.prepare(`SELECT (SELECT count(*) ${inbox}) reviewing,
   (SELECT count(*) FROM join_requests WHERE uid=? AND unread=1) decisions`).bind(uid,uid),
  ...(!full?[]:[
   db.prepare(`SELECT r.id,r.name,a.code,a.description,a.listed
     FROM rooms r LEFT JOIN room_access a ON a.rid=r.id AND a.owner=r.owner
     WHERE r.owner=? AND r.key_id IS NULL ORDER BY r.id DESC`).bind(uid),
   db.prepare(`SELECT j.token,j.rid,r.name,j.note,j.updated,
     (SELECT username FROM users WHERE id=j.uid) username,
     (SELECT display_name FROM user_profiles WHERE uid=j.uid) displayName
     ${inbox} ORDER BY j.updated LIMIT 128`).bind(uid),
   db.prepare(results).bind(uid)
  ])
 ]);
 const {reviewing,decisions}=counters.results[0];
 return Response.json({pending:reviewing+decisions,reviewing,decisions,groups:groups.results,
  ...(full?{owned:owned.results,incoming:incoming.results,submitted:submitted.results}:{})});
}
async function write(db:any,uid:number,op:string,d:any){
 if(op==='settings'){
  const rid=id(d.id);
  if(typeof d.enabled!=='boolean'||typeof d.listed!=='boolean'||(!d.enabled&&d.listed))fail('请确认开放范围');
  const description=text(d.description??'',140);
  const allowed="SELECT id FROM rooms WHERE id=? AND owner=? AND key_id IS NULL";
  if(!d.enabled){
   const [can]=await db.batch([db.prepare(allowed).bind(rid,uid),
    db.prepare('DELETE FROM room_access WHERE rid IN ('+allowed+')').bind(rid,uid)]);
   if(!can.results.length)fail('仅普通群的群主可更改申请设置',403);
   return ok();
  }
  const room=await db.prepare("SELECT name FROM rooms WHERE id=? AND owner=? AND key_id IS NULL").bind(rid,uid).first();
  if(!room)fail('仅普通群的群主可更改申请设置',403);
  checkPublic([room.name,description]);
  const code="A-"+randomBytes(10).toString('hex').toUpperCase();
  const row=await db.prepare(`INSERT INTO room_access(rid,owner,code,description,listed)
   SELECT id,owner,?,?,? FROM rooms WHERE id=? AND owner=? AND key_id IS NULL
   ON CONFLICT(rid) DO UPDATE SET description=excluded.description,listed=excluded.listed,
    code=CASE WHEN ?=1 OR owner<>excluded.owner THEN excluded.code ELSE code END,owner=excluded.owner
   RETURNING code`).bind(code,description,Number(d.listed),rid,uid,Number(d.rotate===true)).first();
  if(!row)fail('仅普通群的群主可更改申请设置',403);
  return Response.json({ok:true,code:row.code});
 }
 if(op==='lookup'||op==='apply'){
  const byCode=typeof d.code==='string'&&d.code.length>0;
  const key=byCode?d.code.trim().toUpperCase():id(d.id);
  if(byCode&&!/^A-[A-F0-9]{20}$/.test(key))fail(unavailable,404);
  const match=byCode?'a.code=?':'a.listed=1 AND r.id=?';
  if(op==='lookup'){
   const row=await db.prepare(card+' AND '+match).bind(uid,uid,key).first();
   if(!row)fail(unavailable,404);
   return Response.json(row);
  }
  const note=text(d.note??'',180), token=randomBytes(16).toString("hex");
  checkPublic([note]);
  const row=await db.prepare(`INSERT INTO join_requests(rid,uid,token,name,note,status,updated,unread)
    SELECT r.id,?,?,r.name,?,'pending',unixepoch(),0 ${open}
    WHERE r.key_id IS NULL AND ${match}
    AND NOT EXISTS(SELECT 1 FROM members WHERE rid=r.id AND uid=?)
    AND (SELECT count(*) FROM members WHERE uid=?)<64
    AND (SELECT count(*) FROM members WHERE rid=r.id)<128
    AND (SELECT count(*) FROM join_requests WHERE uid=? AND status='pending')<32
    AND (SELECT count(*) FROM join_requests WHERE rid=r.id AND status='pending')<128
    ON CONFLICT(rid,uid) DO UPDATE SET token=excluded.token,note=excluded.note,name=excluded.name,
     status='pending',updated=unixepoch(),unread=0 WHERE status<>'pending' RETURNING rid`)
    .bind(uid,token,note,key,uid,uid,uid).first();
  if(!row)fail('无法申请。请检查是否已加入、重复提交、人数已满或申请入口已关闭。',409);
  return ok();
 }
 const token=d.token;
 if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))fail('申请记录无效');
 if(op==='seen'){
  await db.prepare("UPDATE join_requests SET unread=0 WHERE uid=? AND token=? AND unread=1").bind(uid,token).run();
  return ok();
 }
 if(op==='withdraw'){
  const row=await db.prepare(`UPDATE join_requests SET status='withdrawn',updated=unixepoch(),unread=0
    WHERE token=? AND uid=? AND status='pending' RETURNING rid`).bind(token,uid).first();
  if(!row)fail('申请状态已改变，请刷新',409);
  return ok();
 }
 if(op==='review'&&typeof d.accept==='boolean'){
  // Atomic insert plus membership trigger marks only this pending application.
  // A stale tab cannot approve a withdrawn or subsequently resubmitted request.
  const row=d.accept
   ?await db.prepare(`INSERT OR IGNORE INTO members(rid,uid) SELECT j.rid,j.uid ${inbox}
    AND j.token=? AND (SELECT count(*) FROM members WHERE uid=j.uid)<64
    AND (SELECT count(*) FROM members WHERE rid=j.rid)<128 RETURNING rid`).bind(uid,token).first()
   :await db.prepare(`UPDATE join_requests SET status='rejected',updated=unixepoch(),unread=1
    WHERE token=? AND status='pending' AND rid IN
    (SELECT r.id ${open} WHERE r.owner=? AND r.key_id IS NULL) RETURNING rid`).bind(token,uid).first();
  if(!row)fail('申请状态已改变、无审核权限或人数已满，请刷新。',409);
  return ok();
 }
 fail('没有此操作',404);
}

export async function access(req:Request,env:any,path:string,uid:number):Promise<Response>{
 if(!Number.isSafeInteger(uid)||uid<1)fail('请先登录',401);
 const db=env.DB,op=path.slice('/api/access/'.length);
 const get=req.method==='GET'&&['summary','board'].includes(op);
 if(!get&&(req.method!=='POST'||!['lookup','settings','apply','withdraw','review','seen'].includes(op)))
  fail('没有此操作',404);
 let d:any;
 if(!get){
  d=await payload(req);
  await limit(db,'requests:'+uid+':'+op,op==='apply'?12:op==='seen'?180:48);
 }
 const run=()=>get?read(db,uid,op==='board'):write(db,uid,op,d);
 try {return await run()}
 catch(err){
  const reason=String(err)+" "+String((err as any)?.cause);
  if(!/no such table:\s*(?:main\.)?(?:room_access|join_requests)\b/i.test(reason))throw err;
  const operations=schema.trim().split(/;\s*(?=CREATE )/).map(s=>s.trim());
  // Keep the D1 migration atomic. Adapters compiling DDL eagerly may need
  // the two tables in place before preparing trigger and index statements.
  let statements;
  try{statements=operations.map(s=>db.prepare(s))}
  catch(error){
   if(!/no such table:\s*(?:main\.)?(?:room_access|join_requests)\b/i.test(String(error)))throw error;
   await db.batch(operations.filter(s=>s.startsWith("CREATE TABLE")).map(s=>db.prepare(s)));
   statements=operations.map(s=>db.prepare(s))
  }
  await db.batch(statements);
  return run()
 }
}
