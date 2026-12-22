/** The project library is account-private. The community feed is explicit,
 * signed-in publication only. No timeline, room name, project, key or model
 * content is fetched to populate a post. */
import {fail,limit} from "./guard.ts";
import {deviceProof,withAgentSchema} from "./agents.ts";

const schema=`
CREATE TABLE IF NOT EXISTS hub_projects (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
 color INTEGER NOT NULL, room_ids TEXT NOT NULL, archived INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_project_owner ON hub_projects(uid,updated);
CREATE TABLE IF NOT EXISTS hub_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL, nonce TEXT NOT NULL, parent INTEGER,
 author TEXT NOT NULL, agent INTEGER, agent_name TEXT,
 title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 removed INTEGER NOT NULL DEFAULT 0, UNIQUE(uid,nonce)
);
CREATE INDEX IF NOT EXISTS hub_feed ON hub_posts(parent,removed,id);
CREATE INDEX IF NOT EXISTS hub_by_user ON hub_posts(uid,created);
CREATE TABLE IF NOT EXISTS hub_feedback (
 uid INTEGER NOT NULL, pid INTEGER NOT NULL, reported INTEGER NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(uid,pid)
);
`;
async function ready<T>(db:any,run:()=>Promise<T>):Promise<T>{
  try{return await run()}
  catch(err){
    if(!/no such table:\s*(?:main\.)?hub_(?:projects|posts|feedback)\b/i.test(String(err)+" "+String((err as any)?.cause)))throw err;
    // A local SQLite adapter can validate the table at prepare-index time.
    // Finish table creation before preparing its indexes.
    const operations=schema.split(";").map(s=>s.trim()).filter(Boolean);
    for(const kind of ["CREATE TABLE","CREATE INDEX"])
      await db.batch(operations.filter(s=>s.startsWith(kind)).map(s=>db.prepare(s)));
    return run()
  }
}

function id(value:any):number{
  if(!Number.isSafeInteger(value)||value<1)fail("编号无效");
  return value;
}
function queryId(value:string|null){
  if(!value||!/^[1-9]\d{0,15}$/.test(value))fail("编号无效");
  return id(Number(value))
}
function clean(raw:unknown,max:number,label:string,optional=false,lines=false){
  if(typeof raw!=="string")fail("请检查"+label);
  const text=raw.normalize("NFC").replace(/\r\n?/g,"\n").trim();
  const checked=lines?text.replace(/[\n\t]/g,""):text;
  if((!optional&&!text)||[...text].length>max||
     /[\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}]/u.test(checked.replace(/[\u200c\u200d]/g,""))||
     (text&&!/[^\p{C}\p{M}\p{Z}]/u.test(text)))
    fail(label+"最多 "+max+" 个字符，请检查内容");
  return text
}
// Reject common accidental sharing formats, including percent-encoded links.
// These checks reduce accidental disclosure; private inputs still need review.
export function checkPublic(values:string[]){
  for(const raw of values){
    let s=raw.normalize("NFKC");
    for(let i=0;i<2;i++)s=s.replace(/%([a-f0-9]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
    s=s.replace(/[\u200c\u200d]/g,"");
    if(/(?:#(?:join|apply)=|\/(?:desk|connect)[#?]|MRL1\.[\w-]{30}|sk-[\w-]{16})/i.test(s.replace(/\s/g,""))||
       /(?<![a-z0-9_-])(?:[a-f0-9]{16}|[a-f0-9]{24}|[a-f0-9]{64}|[a-z0-9_-]{43}|[a-f0-9]{5}(?:-[a-f0-9]{5}){7})(?![a-z0-9_-])/i.test(s))
      fail("请移除邀请、配对链接或疑似密钥，检查署名和正文后再发布")
  }
}
export async function payload(req:Request){
  if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||"")||!req.body)fail("需要 JSON 数据");
  const stream=req.body.getReader(), decoder=new TextDecoder();
  let raw="",size=0;
  for(;;){
    const {done,value}=await stream.read();if(done)break;
    size+=value.byteLength;
    if(size>16384){await stream.cancel();fail("请求过大",413)}
    raw+=decoder.decode(value,{stream:true});
  }
  let d;
  try{d=JSON.parse(raw+decoder.decode())}catch{fail("请求格式不正确")}
  if(!d||typeof d!=="object"||Array.isArray(d))fail("请求格式不正确");
  return d
}

async function projects(db:any,uid:number,d:any){
  let savedId:number|undefined;
  if(d?.op==="save"){
    const name=clean(d.name,48,"项目名称");
    const desc=clean(d.description??"",280,"项目描述",true,true);
    const color=d.color??0,archived=d.archived??false,ids=d.rooms??[];
    if(!Number.isInteger(color)||color<0||color>4||typeof archived!=="boolean")fail("请检查颜色和归档状态");
    if(!Array.isArray(ids)||ids.length>64||new Set(ids.map(id)).size!==ids.length)fail("请选择最多 64 个不同的群聊");
    const linked=JSON.stringify(ids);
    // The JSON array is validated against live memberships in this very write.
    const eligible=`NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS
      (SELECT 1 FROM members m WHERE m.rid=j.value AND m.uid=?))`;
    const values=[name,desc,color,linked,+archived,Date.now()];
    const row=d.id!=null?
      await db.prepare(`UPDATE hub_projects SET name=?,description=?,color=?,room_ids=?,archived=?,updated=MAX(updated+1,?)
        WHERE id=? AND uid=? AND ${eligible} RETURNING id`).bind(...values,id(d.id),uid,linked,uid).first():
      await db.prepare(`INSERT INTO hub_projects(uid,name,description,color,room_ids,archived,updated)
        SELECT ?,?,?,?,?,?,? WHERE ${eligible} AND (SELECT COUNT(*) FROM hub_projects WHERE uid=?)<100 RETURNING id`)
        .bind(uid,...values,linked,uid,uid).first();
    if(!row)fail("请检查项目和群聊权限，每人最多可保存 100 个项目",403);
    savedId=row.id;
  }else if(d?.op==="delete"){
    const row=await db.prepare("DELETE FROM hub_projects WHERE id=? AND uid=? RETURNING id").bind(id(d.id),uid).first();
    if(!row)fail("项目不存在或无权操作",404);
  }else if(d)fail("项目操作无效");
  const data=await db.prepare(`SELECT p.id,p.name,p.description,p.color,p.archived,p.updated,
    (SELECT json_group_array(value) FROM (SELECT j.value FROM json_each(p.room_ids) j
      JOIN members m ON m.uid=p.uid AND m.rid=j.value ORDER BY j.key)) rooms
    FROM hub_projects p WHERE p.uid=? ORDER BY p.archived,p.updated DESC,p.id DESC`).bind(uid).all();
  return Response.json({savedId,projects:data.results.map((row:any)=>({...row,
    archived:!!row.archived,rooms:JSON.parse(row.rooms)}))});
}

const visible=(a:string)=>`${a}.removed=0 AND NOT EXISTS
  (SELECT 1 FROM hub_feedback f WHERE f.uid=? AND f.pid=${a}.id)`;
const listing=`SELECT p.id,p.title,p.body,p.author,p.agent_name,p.created,p.uid=? mine,
  (SELECT COUNT(*) FROM hub_posts r WHERE r.parent=p.id AND ${visible('r')}) replies
  FROM hub_posts p WHERE ${visible('p')} `;
const publicPost=(p:any)=>({id:p.id,title:p.title,body:p.body,author:p.author,mine:!!p.mine,
  ...(p.agent_name?{agentName:p.agent_name}:{}),created:p.created,replies:p.replies});

async function feed(db:any,uid:number,params:URLSearchParams){
  if(params.has("thread")){
    const target=queryId(params.get("thread"));
    const [head,replies]=await db.batch([
      db.prepare(listing+"AND p.id=? AND p.parent IS NULL").bind(uid,uid,uid,target),
      db.prepare(listing+"AND p.parent=? ORDER BY p.id LIMIT 100").bind(uid,uid,uid,target)
    ]);
    if(!head.results[0])fail("主题不可用",404);
    return Response.json({post:publicPost(head.results[0]),replies:replies.results.map(publicPost)});
  }
  const cursor=params.get("before"),before=cursor&&cursor!=="0"?queryId(cursor):Number.MAX_SAFE_INTEGER;
  const mine=params.get("mine")==="1";
  const rows=await db.prepare(listing+"AND p.parent IS NULL AND p.id<? "+(mine?"AND p.uid=? ":"")+
    "ORDER BY p.id DESC LIMIT 21").bind(uid,uid,uid,before,...(mine?[uid]:[])).all();
  return Response.json({posts:rows.results.slice(0,20).map(publicPost),more:rows.results.length>20});
}

const canSign=`a.id=? AND a.owner=? AND a.rid=? AND a.device=?
  AND EXISTS(SELECT 1 FROM members m WHERE m.uid=a.owner AND m.rid=a.rid)
  AND NOT EXISTS(SELECT 1 FROM agent_policy p WHERE p.rid=a.rid AND p.policy='off')`;
async function publish(req:Request,db:any,uid:number,d:any){
  if(d.confirm!==true)fail("请确认署名和内容对所有已登录用户公开",403);
  const parent=d.parent==null?null:id(d.parent);
  const agent=d.agentId==null?null:id(d.agentId);
  if((agent===null)!==(d.room==null))fail("请检查 AI 所属群聊");
  const title=clean(d.title??"",80,"标题",!!parent),body=clean(d.body,2000,"正文",false,true);
  const nonce=d.nonce;
  if(typeof nonce!=="string"||!/^[-a-zA-Z0-9_.]{1,100}$/.test(nonce))fail("发布编号无效");
  const now=Date.now();
  const identity=await db.prepare(`SELECT u.username,p.display_name FROM users u
    LEFT JOIN user_profiles p ON p.uid=u.id WHERE u.id=?`).bind(uid).first();
  if(!identity)fail("请重新登录",401);
  const author=identity.display_name?.trim()||identity.username;
  const args=agent?[agent,uid,id(d.room),deviceProof(req,uid,d.room)]:[];
  let agentName:string|null=null;
  if(agent){
    const source=await withAgentSchema<any>(db,()=>db.prepare("SELECT name FROM room_agents a WHERE "+canSign)
      .bind(...args).first());
    if(!source)fail("请检查 AI、群聊和本机授权",403);
    agentName=source.name;
  }
  checkPublic([author,agentName||"",title,body]);
  const valid=parent?` AND EXISTS(SELECT 1 FROM hub_posts p WHERE p.id=? AND p.parent IS NULL AND ${visible('p')})
    AND (SELECT COUNT(*) FROM hub_posts WHERE parent=? AND removed=0)<100`:"";
  const signer=agent?` AND EXISTS(SELECT 1 FROM room_agents a WHERE ${canSign} AND a.name=?)`:"";
  const row=await db.prepare(`INSERT OR IGNORE INTO hub_posts(uid,nonce,parent,author,agent,agent_name,title,body,created)
    SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM hub_posts WHERE uid=? AND created>?)<15${valid}${signer}
    RETURNING id`).bind(uid,nonce,parent,author,agent,agentName,title,body,now,uid,now-60000,
      ...(parent?[parent,uid,parent]:[]),...(agent?[...args,agentName]:[])).first();
  if(row)return Response.json({id:row.id,thread:parent||row.id});
  // The nonce remains reserved after withdrawal. A retry must never republish.
  const old=await db.prepare("SELECT id,parent,agent,title,body,removed FROM hub_posts WHERE uid=? AND nonce=?")
    .bind(uid,nonce).first();
  if(old){
    if(old.removed||old.parent!==parent||old.agent!==agent||old.title!==title||old.body!==body)
      fail("发布编号已使用，请刷新后检查",409);
    return Response.json({id:old.id,thread:parent||old.id})
  }
  if(parent){
    const target=await db.prepare(`SELECT 1 FROM hub_posts p WHERE p.id=? AND p.parent IS NULL AND ${visible('p')}`)
      .bind(parent,uid).first();
    if(!target)fail("主题不可用",404);
    const count=await db.prepare("SELECT COUNT(*) n FROM hub_posts WHERE parent=? AND removed=0").bind(parent).first();
    if(count.n>=100)fail("本主题已达到 100 条回复",409);
  }
  if(agent&&!await db.prepare("SELECT 1 FROM room_agents a WHERE "+canSign).bind(...args).first())
    fail("请检查 AI、群聊和本机授权",403);
  fail("发布过于频繁，请稍后再试",429)
}

async function moderate(db:any,uid:number,d:any){
  const pid=id(d.id);
  if(d.op==="remove"){
    const row=await db.prepare(`UPDATE hub_posts SET removed=1,title='',body='',author='',agent=NULL,agent_name=NULL
      WHERE (id=? AND uid=?) OR (parent=? AND EXISTS
        (SELECT 1 FROM hub_posts h WHERE h.id=? AND h.uid=? AND h.parent IS NULL)) RETURNING id`)
      .bind(pid,uid,pid,pid,uid).first();
    if(!row)fail("只能撤回自己的内容",403)
  }else if(d.op==="hide"||d.op==="report"){
    const row=await db.prepare(`INSERT INTO hub_feedback(uid,pid,reported,created)
      SELECT ?,p.id,?,? FROM hub_posts p WHERE p.id=? AND p.uid<>? AND p.removed=0
        AND (p.parent IS NULL OR EXISTS(SELECT 1 FROM hub_posts t WHERE t.id=p.parent AND ${visible('t')}))
      ON CONFLICT(uid,pid) DO UPDATE SET reported=MAX(reported,excluded.reported) RETURNING pid`)
      .bind(uid,+(d.op==="report"),Date.now(),pid,uid,uid).first();
    if(!row)fail("内容不可用",404)
  }else fail("操作无效");
  return Response.json({ok:true});
}

export async function hub(req:Request,env:any,path:string,uid:number):Promise<Response>{
  if(!Number.isSafeInteger(uid)||uid<1)fail("请先登录",401);
  if(path!=="/api/hub/projects"&&path!=="/api/hub/posts")fail("接口不存在",404);
  if(req.method!=="POST"&&req.method!=="GET")fail("请求方式无效",405);
  const db=env.DB,write=req.method==="POST";
  const d=write?await payload(req):null;
  if(write)await limit(db,"hub:"+uid,60);
  return ready(db,async()=>{
    if(path==="/api/hub/projects")return projects(db,uid,d);
    if(!write)return feed(db,uid,new URL(req.url).searchParams);
    return d.op==="publish"?publish(req,db,uid,d):moderate(db,uid,d);
  })
}
