/** A temporary, one-room draft relay. No agent may read a timeline, call a
 * model, join a room or post a message through this channel. */
import {randomBytes, randomInt} from "node:crypto";
import {auth,token} from "./rooms.ts";
import {fail,limit,sha} from "./guard.ts";
import {withAgentSchema,deviceProof} from "./agents.ts";

// Keep this in sync with the public, account-independent web/protocol.js.
const protocol="1.0";
const schema = `CREATE TABLE IF NOT EXISTS link_pairings (
 id TEXT PRIMARY KEY, owner INTEGER NOT NULL, session TEXT NOT NULL,
 rid INTEGER NOT NULL, agent INTEGER, invite TEXT UNIQUE, peer TEXT UNIQUE,
 code TEXT, expires INTEGER NOT NULL, task TEXT, question TEXT,
 answer TEXT, deadline INTEGER, seen INTEGER, protocol TEXT
)`;
const random=()=>randomBytes(32).toString('hex');
const key=(v:unknown)=>{if(typeof v!=="string"||!/^[a-f0-9]{64}$/.test(v))fail("连接已失效，请重新配对");return v};
const pack=(v:any)=>{if(typeof v!=="string"||v.length<40||v.length>44000||!/^[a-zA-Z0-9+/=]+$/.test(v))fail("内容为空或过长");return v};
const ok=()=>Response.json({ok:true});
const end=()=>Response.json({phase:"ended",expires:0});
const dbError=(e:unknown)=>String(e)+' '+String((e as any)?.cause);
const init=async(db:any)=>{
 try{await db.prepare("SELECT protocol FROM link_pairings LIMIT 1").first()}
 catch(e){
  if(dbError(e).includes('no such table')){
   await db.prepare(schema).run();
   try{await db.prepare("SELECT protocol FROM link_pairings LIMIT 1").first();return}
   catch(err){if(!dbError(err).includes('no such column'))throw err}
  }else if(!dbError(e).includes('no such column'))throw e;
  // A 2.9 pair (including one created by the policy handler) starts
  // unacknowledged. Two simultaneous first requests may race to upgrade it.
  try{await db.prepare("ALTER TABLE link_pairings ADD COLUMN protocol TEXT").run()}
  catch(err){if(!dbError(err).includes("duplicate column name"))throw err}
 }
};
// Each operation re-checks the owner's session, active membership, policy and
// (after approval) device identity. The visitor receives neither cookie.
const valid="EXISTS(SELECT 1 FROM sessions WHERE token=p.session AND uid=p.owner AND expires>?) "+
 "AND EXISTS(SELECT 1 FROM members WHERE rid=p.rid AND uid=p.owner) "+
 "AND NOT EXISTS(SELECT 1 FROM agent_policy WHERE rid=p.rid AND policy='off') "+
 "AND (p.agent IS NULL OR EXISTS(SELECT 1 FROM room_agents WHERE id=p.agent AND owner=p.owner AND rid=p.rid AND provider='paired'))";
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
 await init(db);
 if(op==='start'){
  const rid=d.room;
  if(!Number.isSafeInteger(rid)||rid<1)fail("请先选择群聊");
  await limit(db,'pair-start:'+uid,10);
  const invite=random(),id=random(),expires=now+300000;
  const created=await withAgentSchema<any>(db,async()=>{
   const [, ,result]=await db.batch([
    db.prepare("DELETE FROM link_pairings WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM link_pairings WHERE session=? AND rid=? AND agent IS NULL").bind(sid,rid),
    db.prepare("INSERT INTO link_pairings(id,owner,session,rid,invite,expires) SELECT ?,?,?,?,?,? "+
    "WHERE EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?) AND NOT EXISTS(SELECT 1 FROM agent_policy WHERE rid=? AND policy='off')")
    .bind(id,uid,sid,rid,await sha(invite),expires,rid,uid,rid)]);
   return result.meta.changes
  });
  if(!created)fail("请确认群成员身份与助理权限",403);
  return Response.json({invite,id,expires})
 }
 if(op==='claim'){
  const pass=random(),code=String(randomInt(100000,1000000));
  const row=await db.prepare("UPDATE link_pairings AS p SET invite=NULL,peer=?,code=?,seen=? WHERE invite=? AND peer IS NULL AND expires>? AND "+valid+" RETURNING expires")
   .bind(await sha(pass),code,now,await sha(key(d.invite)),now,sec).first();
  if(!row)fail("链接已使用或过期，请让发起人重新配对",410);
  return Response.json({pass,code,expires:row.expires})
 }
 const clause=peer?'peer=?':'owner=? AND session=? AND id=?';
 const args=peer?[await sha(key(d.pass))]:[uid,sid,key(d.id)];
 const row=await db.prepare("SELECT p.* FROM link_pairings p WHERE "+clause+" AND expires>? AND "+valid).bind(...args,now,sec).first();
 if(!row)return end();
 const id=row.id;
 if(op==='stop'||op==='cancel'){
  await db.prepare("DELETE FROM link_pairings WHERE id=?").bind(id).run();return ok()
 }
 if(op==='approve'){
  const proof=deviceProof(req,uid,row.rid);
  if(!Number.isSafeInteger(d.agent)||!row.peer||!row.code||d.code!==row.code||!proof)fail("请核对来访端和本机的配对数字",403);
  const expires=now+1800000;
  const result=await db.prepare("UPDATE link_pairings SET agent=?,expires=? WHERE id=? AND agent IS NULL "+
   "AND EXISTS(SELECT 1 FROM room_agents WHERE id=? AND owner=? AND rid=? AND device=? AND provider='paired') RETURNING agent")
   .bind(d.agent,expires,id,d.agent,uid,row.rid,proof).first();
  if(!result)fail("确认失败，请用当前设备重新连接",403);
  await db.prepare("DELETE FROM link_pairings WHERE agent=? AND id<>?").bind(d.agent,id).run();
  return Response.json({ok:true,expires,phase:"protocol",version:protocol})
 }
 if(op==='accept'){
  if(!row.agent||d.version!==protocol)fail("请先阅读并接受当前版本的协作规范",409);
  // Invalidate tasks outstanding under an older version. A duplicate
  // acknowledgement must never clear an active task of this version.
  if(row.protocol!==protocol){
   const accepted=await db.prepare("UPDATE link_pairings SET protocol=?,seen=?,task=NULL,deadline=NULL,question=NULL,answer=NULL "+
    "WHERE id=? AND agent IS NOT NULL AND expires>? AND (protocol IS NULL OR protocol<>?) RETURNING id")
    .bind(protocol,now,id,now,protocol).first();
   if(!accepted)fail("此连接已变化，请重新核对",409)
  }
  return Response.json({ok:true,version:protocol,expires:row.expires})
 }
 if(!peer&&row.agent){
  const bound=await db.prepare("SELECT 1 FROM room_agents WHERE id=? AND device=?").bind(row.agent,deviceProof(req,uid,row.rid)).first();
  if(!bound)return end()
 }
 if((op==='ask'||op==='answer')&&row.protocol!==protocol)fail("请等待配对端接受协作规范",409);
 if(op==='ask'){
  if(!row.agent||row.agent!==d.agent||row.seen<now-30000)fail("配对端已离开，请让对方重新打开连接台",409);
  const task=random();
  const result=await db.prepare("UPDATE link_pairings SET task=?,question=?,deadline=?,answer=NULL WHERE id=? AND protocol=? AND (deadline IS NULL OR deadline<=?) RETURNING id")
   .bind(task,pack(d.box),now+90000,id,protocol,now).first();
  if(!result)fail("请等待上一个请求结束",409);
  return Response.json({task})
 }
 if(op==='answer'){
  const result=await db.prepare("UPDATE link_pairings SET answer=?,question=NULL WHERE id=? AND protocol=? AND task=? AND deadline>? AND question IS NOT NULL AND answer IS NULL RETURNING id")
   .bind(pack(d.box),id,protocol,key(d.task),now).first();
  if(!result)fail("请求已经结束，请等待下一次提问",409);
  return ok()
 }
 if(op==='finish'){
  await db.prepare("UPDATE link_pairings SET task=NULL,question=NULL,answer=NULL,deadline=NULL WHERE id=? AND task=?").bind(id,key(d.task)).run();
  return ok()
 }
 if(op!=='status'&&op!=='check')fail("此配对操作不可用",404);
 if(peer&&now-row.seen>7000)await db.prepare("UPDATE link_pairings SET seen=? WHERE id=?").bind(now,id).run();
 const phase=!row.peer?'unused':!row.agent?'waiting':row.protocol!==protocol?'protocol':row.deadline>now?(row.answer?'answered':'question'):'ready';
 const out:any={phase,code:row.code,expires:row.expires};
 if(row.agent)out.version=protocol;
 if(!peer)out.online=!!row.seen&&row.seen>now-30000;
 if(phase==='question'&&peer){out.task=row.task;out.box=row.question}
 if(phase==='answered'&&!peer&&row.task===d.task)out.box=row.answer;
 return Response.json(out)
}
