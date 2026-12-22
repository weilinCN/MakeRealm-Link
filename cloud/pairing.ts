/** A one-room, revocable relay. No visitor may read a timeline, call a
 * model, join a room or post a message through this channel. */
import {randomBytes, randomInt} from "node:crypto";
import {auth,token} from "./rooms.ts";
import {fail,limit,sha} from "./guard.ts";
import {withAgentSchema,deviceProof,ensurePairings,ensurePersistentRevocation,protocol} from "./agents.ts";

const random=()=>randomBytes(32).toString('hex');
const key=(v:unknown)=>{if(typeof v!=="string"||!/^[a-f0-9]{64}$/.test(v))fail("连接已失效，请重新配对");return v};
const pack=(v:any)=>{if(typeof v!=="string"||v.length<40||v.length>44000||!/^[a-zA-Z0-9+/=]+$/.test(v))fail("内容为空或过长");return v};
const ok=()=>Response.json({ok:true});
const end=()=>Response.json({phase:"ended",expires:0});
// Compatibility sentinel for clients expecting an absolute time. It applies
// only to the pairing. The separate account session still expires normally.
const persistentExpiry=253402300799000;
function persist(data:any){
 if(data.persistent!==undefined&&typeof data.persistent!=="boolean")fail("请选择有效的连接时长");
 return data.persistent===true
}
// Legacy clients can approve manual links only. The visitor cannot choose
// the permissions, and both ends must acknowledge the same selection.
function mode(data:any){
 const value=data.replyMode===undefined?'manual':data.replyMode;
 if(!['manual','mention','self'].includes(value))fail("请选择有效的回复方式");
 return value
}
// A topic follows actual reply references. Count this agent's previous
// automatic posts across reconnects. No message text is read by this query.
async function checkThread(db:any,rid:number,agent:number,source:number){
 const result=await withAgentSchema<any>(db,()=>db.prepare(`
   WITH RECURSIVE chain(uid,nonce,reply,depth) AS (
     SELECT uid,nonce,reply,1 FROM messages WHERE rid=? AND id=?
     UNION ALL
     SELECT m.uid,m.nonce,m.reply,c.depth+1 FROM chain c JOIN messages m ON m.id=c.reply
     WHERE m.rid=? AND c.depth<128
   )
   SELECT COUNT(a.sourceId) rounds,MAX(c.depth=128 AND c.reply IS NOT NULL) truncated
   FROM chain c LEFT JOIN agent_auto_replies a
     ON a.rid=? AND a.uid=c.uid AND a.nonce=c.nonce AND a.agentId=?`)
   .bind(rid,source,rid,rid,agent).first());
 if(result.rounds>=5)fail("本助理在这条讨论中已自动回复 5 次，请由群成员接手。",409);
 if(result.truncated)fail("这条讨论的引用过长，请手动回复。",409)
}
// Each operation re-checks the owner's session, active membership, policy and
// (after approval) device identity. The visitor receives neither cookie.
const authorized="EXISTS(SELECT 1 FROM members WHERE rid=p.rid AND uid=p.owner) "+
 "AND NOT EXISTS(SELECT 1 FROM agent_policy WHERE rid=p.rid AND policy='off') "+
 "AND (p.agent IS NULL OR EXISTS(SELECT 1 FROM room_agents WHERE id=p.agent AND owner=p.owner AND rid=p.rid AND provider='paired'))";
const live="EXISTS(SELECT 1 FROM sessions WHERE token=p.session AND uid=p.owner AND expires>?)";
const valid=live+" AND "+authorized;
// An expired token may still be present until the next sign-in. The deletion
// trigger leaves an empty session only on natural expiry. A missing unknown
// token must fail closed, as must an invitation that never completed consent.
const renewable="p.persistent=1 AND p.protocol=? AND p.agent IS NOT NULL AND "+
 "(p.session='' OR EXISTS(SELECT 1 FROM sessions WHERE token=p.session AND uid=p.owner))";
export async function relay(req:Request,env:any,op:string){
 if(req.method!=="POST")fail("只接受提交请求",405);
 const db=env.DB,now=Date.now(),sec=Math.floor(now/1000);
 const peer=['claim','check','accept','answer','stop'].includes(op);
 const uid=peer?0:await auth(req,env), sid=peer?'':await token(req);
 const d:any=await req.json().catch(()=>null);
 if(!d||typeof d!=='object'||Array.isArray(d))fail("配对信息无效");
 if(peer){
  const addr=await sha(req.headers.get('CF-Connecting-IP')||'local');
  await limit(db,'peer:'+op+':'+addr,op==='claim'?20:300)
 }else await limit(db,'pair:'+uid,160);
 await ensurePairings(db);
 if(op==='start'){
  const rid=d.room,replyMode=mode(d),persistent=persist(d);
  if(!Number.isSafeInteger(rid)||rid<1)fail("请先选择群聊");
  await limit(db,'pair-start:'+uid,10);
  if(persistent)await ensurePersistentRevocation(db);
  const invite=random(),id=random(),expires=now+300000;
  const created=await withAgentSchema<any>(db,async()=>{
   const [,,,result]=await db.batch([
    db.prepare("DELETE FROM link_pairings WHERE expires<=?").bind(now),
    db.prepare("UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,sourceId=NULL,deadline=NULL WHERE deadline<=?").bind(now),
    db.prepare("DELETE FROM link_pairings WHERE session=? AND rid=? AND agent IS NULL").bind(sid,rid),
    db.prepare("INSERT INTO link_pairings(id,owner,session,rid,invite,expires,replyMode,persistent,ownerSeen,originSession) SELECT ?,?,?,?,?,?,?,?,?,? "+
    "WHERE EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?) AND NOT EXISTS(SELECT 1 FROM agent_policy WHERE rid=? AND policy='off') "+
    "AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>?)")
    .bind(id,uid,sid,rid,await sha(invite),expires,replyMode,+persistent,now,persistent?sid:null,rid,uid,rid,sid,uid,sec)]);
   return result.meta.changes
  });
  if(!created)fail("请确认群成员身份与助理权限",403);
  return Response.json({invite,id,expires,replyMode,persistent})
 }
 if(op==='claim'){
  const pass=random(),code=String(randomInt(100000,1000000));
  const row=await db.prepare("UPDATE link_pairings AS p SET invite=NULL,peer=?,code=?,seen=? WHERE invite=? AND peer IS NULL AND expires>? AND "+valid+" RETURNING expires,replyMode,persistent")
   .bind(await sha(pass),code,now,await sha(key(d.invite)),now,sec).first();
  if(!row)fail("链接已使用或过期，请让发起人重新配对",410);
  return Response.json({pass,code,expires:row.expires,replyMode:row.replyMode,persistent:!!row.persistent})
 }
 // Resume, or revoke before resuming, only with the same account and device
 // proof. A peer may inspect a paused status or stop but cannot read a task.
 const resume=op==='resume',cancel=op==='cancel';
 if(resume&&(!Number.isSafeInteger(d.agent)||d.agent<1))fail("请指定需要恢复的助理");
 const allowPaused=op==='check'||op==='stop'||op==='answer';
 const clause=peer?'peer=?':resume||cancel?'owner=? AND id=?':'owner=? AND session=? AND id=?';
 const args=peer?[await sha(key(d.pass))]:resume||cancel?[uid,key(d.id)]:[uid,sid,key(d.id)];
 const approved="p.persistent=1 AND p.protocol IS NULL AND p.agent=? AND p.session=? AND "+live;
 const gate=resume?'(('+renewable+') OR ('+approved+'))':(allowPaused||cancel)?'('+live+' OR ('+renewable+'))':live;
 const gateArgs=resume?[protocol,d.agent,sid,sec]:(allowPaused||cancel)?[sec,protocol]:[sec];
 const row=await db.prepare("SELECT p.*,"+live+" AS ownerLive FROM link_pairings p WHERE "+clause+
  " AND expires>? AND "+authorized+" AND "+gate).bind(sec,...args,now,...gateArgs).first();
 if(!row)return end();
 const {id,replyMode}=row;
 const persistent=!!row.persistent;
 // A pending approval may reload in its original authenticated session, but
 // does not permit a new login to take over before the visitor consents.
 if(resume&&row.agent!==d.agent)return end();
 if((resume||cancel)&&row.session!==sid){
  if(!persistent||!row.agent||row.protocol!==protocol)return end();
  const proof=deviceProof(req,uid,row.rid);
  if(!proof)return end();
  // Two tabs can restore the same account together. The second transaction
  // must also succeed if the first already attached this very same session.
  const where=" WHERE id=? AND owner=? AND agent=? AND session IN (?,?) AND expires>? AND "+renewable+" AND "+authorized+
   " AND EXISTS(SELECT 1 FROM room_agents WHERE id=p.agent AND device=?)"+
   " AND EXISTS(SELECT 1 FROM sessions WHERE uid=p.owner AND token=? AND expires>?)";
  const bindings=[id,uid,row.agent,row.session,sid,now,protocol,proof,sid,sec];
  if(cancel){
   const removed=await db.prepare("DELETE FROM link_pairings AS p"+where+" RETURNING id").bind(...bindings).first();
   return removed?ok():end()
  }
  const restored=await db.prepare("UPDATE link_pairings AS p SET session=?,ownerSeen=?"+where+" RETURNING *")
   .bind(sid,now,...bindings).first();
  if(!restored)return end();
  Object.assign(row,restored,{ownerLive:1})
 }
 if(op==='stop'||cancel){
  await db.prepare("DELETE FROM link_pairings WHERE id=?").bind(id).run();return ok()
 }
 // Retaining consent does not extend task lifetime. Clear abandoned
 // ciphertext on first subsequent access, preserving the deduplication cursor.
 if(row.deadline!=null&&row.deadline<=now){
  await db.prepare("UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,sourceId=NULL,deadline=NULL WHERE id=? AND deadline<=?")
   .bind(id,now).run()
 }
 if(peer&&!row.ownerLive){
  if(op!=='check')fail("请等待邀请方重新登录。",409);
  return Response.json({phase:"paused",persistent,replyMode,expires:row.expires,version:protocol,ownerOnline:false,floor:row.floor})
 }
 if(op==='approve'){
  if(mode(d)!==replyMode||persist(d)!==persistent)fail("连接时长与回复方式已锁定。请重新连接后更改。",409);
  const proof=deviceProof(req,uid,row.rid);
  if(!Number.isSafeInteger(d.agent)||!row.peer||!row.code||d.code!==row.code||!proof)fail("请核对来访端和本机的配对数字",403);
  const expires=now+(persistent?300000:1800000);
  // Approval and revocation are one transaction. No previous visitor can
  // finish a pending automatic reply after the new approval commits.
  const [result]=await db.batch([
   db.prepare("UPDATE link_pairings AS p SET agent=?,expires=?,ownerSeen=? WHERE id=? AND agent IS NULL AND expires>? AND "+valid+
    " AND EXISTS(SELECT 1 FROM room_agents WHERE id=? AND owner=? AND rid=? AND device=? AND provider='paired')")
    .bind(d.agent,expires,now,id,now,sec,d.agent,uid,row.rid,proof),
   db.prepare("DELETE FROM link_pairings WHERE agent=? AND id<>? AND EXISTS(SELECT 1 FROM link_pairings WHERE id=? AND agent=?)")
    .bind(d.agent,id,id,d.agent)
  ]);
  if(!result.meta.changes)fail("确认失败，请用当前设备重新连接",403);
  return Response.json({ok:true,expires,phase:"protocol",version:protocol,replyMode,persistent})
 }
 if(op==='accept'){
  if(!row.agent||d.version!==protocol)fail("请先阅读并接受当前版本的协作规范",409);
  if(mode(d)!==replyMode||persist(d)!==persistent)fail("请核对本次连接指定的时长与回复方式。",409);
  // Invalidate tasks outstanding under an older version. A duplicate
  // acknowledgement must never clear an active task of this version.
  if(row.protocol!==protocol){
   const accepted=await db.prepare("UPDATE link_pairings AS p SET protocol=?,seen=?,expires=?,task=NULL,deadline=NULL,question=NULL,answer=NULL,sourceId=NULL,"+
    "floor=COALESCE((SELECT MAX(m.id) FROM messages m WHERE m.rid=p.rid),0) "+
    "WHERE id=? AND agent IS NOT NULL AND expires>? AND (protocol IS NULL OR protocol<>?) AND "+valid+" RETURNING floor,expires")
    .bind(protocol,now,persistent?persistentExpiry:row.expires,id,now,protocol,sec).first();
   if(!accepted)fail("此连接已变化，请重新核对",409);
   row.floor=accepted.floor;row.expires=accepted.expires
  }
  return Response.json({ok:true,version:protocol,expires:row.expires,replyMode,persistent,floor:row.floor})
 }
 if(!peer&&row.agent){
  const bound=await db.prepare("SELECT 1 FROM room_agents WHERE id=? AND device=?").bind(row.agent,deviceProof(req,uid,row.rid)).first();
  if(!bound)return end()
 }
 if((op==='ask'||op==='answer')&&row.protocol!==protocol)fail("请等待配对端接受协作规范",409);
 if(op==='ask'){
  if(!row.agent||row.agent!==d.agent||row.seen<now-30000)fail("配对端已离开，请让对方重新打开连接台",409);
  const task=random(),box=pack(d.box),auto=d.sourceId!==undefined,source=auto?d.sourceId:null;
  if(auto){
   if(!Number.isSafeInteger(source)||source<1)fail("提问编号无效");
   if(replyMode==='manual')fail("本次连接仅允许手动提问。",403);
   await checkThread(db,row.rid,d.agent,source)
  }
  // Consume in timeline order at dispatch, including tasks that subsequently
  // time out. A retry cannot disclose the same question to the visitor twice.
  const eligible=auto?` AND p.replyMode IN ('mention','self') AND ?>p.floor AND ?>p.consumed
   AND EXISTS(SELECT 1 FROM messages m
    JOIN message_agents g ON g.rid=m.rid AND g.uid=m.uid AND g.nonce=m.nonce
    JOIN members u ON u.rid=m.rid AND u.uid=m.uid
    WHERE m.id=? AND m.rid=p.rid AND m.ai=0 AND m.path IS NULL AND length(trim(m.text))>0
    AND m.ts BETWEEN ? AND ? AND g.mentionId=p.agent AND g.agentId IS NULL
    AND (p.replyMode='mention' OR m.uid=p.owner))`:"";
  const result=await db.prepare("UPDATE link_pairings AS p SET task=?,question=?,deadline=?,answer=NULL,sourceId=?,consumed=COALESCE(?,consumed),ownerSeen=? "+
   "WHERE id=? AND session=? AND expires>? AND protocol=? AND (deadline IS NULL OR deadline<=?) AND "+valid+eligible+" RETURNING id")
   .bind(task,box,now+90000,source,source,now,id,sid,now,protocol,now,sec,...(auto?[source,source,source,now-90000,now]:[])).first();
  if(!result)fail(auto?"提问已过期、重复、超出授权范围，或上一次提问尚未结束。":"请等待上一个请求结束",409);
  return Response.json({task})
 }
 if(op==='answer'){
  const result=await db.prepare("UPDATE link_pairings AS p SET answer=?,question=NULL WHERE id=? AND protocol=? AND task=? AND deadline>? AND question IS NOT NULL AND answer IS NULL AND "+valid+" RETURNING id")
   .bind(pack(d.box),id,protocol,key(d.task),now,sec).first();
  if(!result)fail("请求已经结束，请等待下一次提问",409);
  return ok()
 }
 if(op==='finish'){
  await db.prepare("UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,deadline=NULL,sourceId=NULL WHERE id=? AND task=? AND session=?").bind(id,key(d.task),sid).run();
  return ok()
 }
 if(op!=='status'&&op!=='check'&&!resume)fail("此配对操作不可用",404);
 if(peer&&now-row.seen>7000)await db.prepare("UPDATE link_pairings SET seen=? WHERE id=?").bind(now,id).run();
 if(!peer&&now-row.ownerSeen>15000)await db.prepare("UPDATE link_pairings SET ownerSeen=? WHERE id=? AND session=?").bind(now,id,sid).run();
 const phase=!row.peer?'unused':!row.agent?'waiting':row.protocol!==protocol?'protocol':row.deadline>now?(row.answer?'answered':'question'):'ready';
 const out:any={phase,code:row.code,expires:row.expires,replyMode,persistent,floor:row.floor};
 if(row.sourceId&&(phase==='question'||phase==='answered')){
  out.sourceId=row.sourceId;
  if(!peer){out.task=row.task;out.deadline=row.deadline}
 }
 if(row.agent)out.version=protocol;
 if(!peer){out.online=!!row.seen&&row.seen>now-30000;out.consumed=row.consumed}
 else out.ownerOnline=!!row.ownerSeen&&row.ownerSeen>now-60000;
 if(phase==='question'&&peer){out.task=row.task;out.box=row.question;out.deadline=row.deadline}
 if(phase==='answered'&&!peer&&row.task===d.task)out.box=row.answer;
 return Response.json(out)
}
