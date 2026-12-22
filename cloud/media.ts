/** Cloud message history and authenticated media. All identifiers are scoped to a group. */
import {actorId,agentFields,denied,deviceProof,enabled,sendTagged,withAgentSchema} from "./agents.ts";
import {token} from "./rooms.ts";
const MiB = 1024 * 1024;
const MAX = 20 * MiB;
const SELECT = `SELECT m.*,u.username,g.agentId,g.agentName,g.agentProvider,g.mentionId,g.mentionName,r.sourceId autoSource
  FROM messages m JOIN users u ON m.uid=u.id
  LEFT JOIN message_agents g ON g.rid=m.rid AND g.uid=m.uid AND g.nonce=m.nonce
  LEFT JOIN agent_auto_replies r ON r.rid=g.rid AND r.uid=g.uid AND r.nonce=g.nonce AND r.agentId=g.agentId `;
const MEMBER = "EXISTS(SELECT 1 FROM members WHERE rid=? AND uid=?)";

function fail(error:string, status=400): never {
  throw Response.json({error},{status,headers:{"Cache-Control":"private, no-store"}});
}
function id(value:unknown) {
  const n=Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(n) || n<1) fail("编号无效");
  return n;
}
function message(m:any) {
  return {id:m.id, roomId:m.rid, user:{id:m.uid,username:m.username}, ai:!!m.ai, text:m.text,...agentFields(m),
    nonce:m.nonce, replyId:m.reply, time:m.ts, file:m.path ? {
      name:m.name,size:m.size,mime:m.mime,url:"/api/files/"+m.id
    }:null};
}
async function mime(file:File) {
  const sig=String.fromCharCode(...new Uint8Array(await file.slice(0,16).arrayBuffer()));
  if(sig.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if(sig.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if(/^GIF8[79]a/.test(sig)) return "image/gif";
  if(sig.startsWith("RIFF")&&sig.slice(8,12)==="WEBP") return "image/webp";
  if(sig.startsWith("\x1aE\xdf\xa3")) return "video/webm";
  if(sig.slice(4,8)==="ftyp") return sig.slice(8,12)==="qt  "?"video/quicktime":"video/mp4";
  return "application/octet-stream";
}
async function download(req:Request,env:any,mid:number,uid:number) {
  const row=await env.DB.prepare("SELECT m.path,m.size,m.mime,m.name FROM messages m JOIN members s ON s.rid=m.rid WHERE m.id=? AND s.uid=? AND m.path IS NOT NULL").bind(mid,uid).first();
  if (!row) fail("附件不存在或无权访问",403);
  const mode=row.mime==="application/octet-stream"?"attachment":"inline";
  const safe=encodeURIComponent(row.name).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16));
  const headers=new Headers({
    "Content-Disposition":mode+"; filename*=UTF-8''"+safe,
    "Content-Security-Policy":"default-src 'none'; sandbox",
    "Content-Type":row.mime,"Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff","Accept-Ranges":"bytes"
  });
  const size=Number(row.size);
  let start=0,end=size-1;
  const range=req.headers.get("range");
  if(range) {
    const parts=/^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if(parts) {
      if(parts[1]) {
        start=Number(parts[1]);
        if(parts[2]) end=Math.min(end,Number(parts[2]));
      } else start=Math.max(0,size-Number(parts[2]));
    }
    if(!parts || start>end) {
      headers.set("Content-Range","bytes */"+size);
      return new Response(null,{status:416,headers});
    }
    headers.set("Content-Range","bytes "+start+"-"+end+"/"+size);
  }
  const length=end-start+1;
  headers.set("Content-Length",String(length));
  const status=range?206:200;
  if(req.method==="HEAD") return new Response(null,{status,headers});
  const object=await env.BUCKET.get(row.path,range?{range:{offset:start,length}}:{});
  if(!object) fail("附件已不可用",404);
  return new Response(object.body,{status,headers});
}

async function parse(req:Request,secure:boolean) {
  const type=req.headers.get("content-type")||"";
  const multipart=type.startsWith("multipart/form-data");
  if(!multipart&&!type.startsWith("application/json")) fail("不支持的消息类型",415);
  const limit=(multipart?MAX:0)+65536;
  if(Number(req.headers.get("content-length"))>limit) fail("附件或文字过大，单个附件最多 20 MiB",413);
  let used=0;
  if(!req.body) fail("消息不能为空");
  const reader=req.body.getReader();
  const bounded=new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      const {done,value}=await reader.read();
      if(done) {ctrl.close();return}
      used+=value.byteLength;
      if(used>limit) {
        ctrl.error(new Error("limit"));
        await reader.cancel();
        return;
      }
      ctrl.enqueue(value);
    },
    cancel(reason) {return reader.cancel(reason)}
  });
  const body=new Response(bounded,{headers:{"Content-Type":type}});
  let file:File|null=null;
  let data:any;
  try {
    if(multipart) {
      const form=await body.formData();
      if(form.has("autoPair")||form.has("autoTask"))fail("自动回复仅支持文字");
      const item=form.get("file");
      if(!item||typeof item==="string"||form.getAll("file").length!==1) fail("请选择一个附件");
      file=item;
      data={text:form.get("text")??"",nonce:form.get("nonce"),replyId:form.get("replyId"),ai:form.get("ai"),
        agentId:form.get("agentId"),mentionId:form.get("mentionId")};
    } else data=await body.json();
  } catch(e) {
    if(e instanceof Response) throw e;
    if(used>limit) fail("超过上传限制",413);
    fail("无法解析消息");
  }
  if(file && (!file.size||file.size>MAX)) fail("附件不能为空，且不能超过 20 MiB",413);
  if(!data||typeof data!=="object"||typeof(data.text??"")!=="string") fail("无效消息");
  const text=(data.text??"").trim();
  if((!text&&!file)||text.length>(secure?52000:8000)) fail("请输入消息或选择附件，文字最多 8000 字");
  // Match the two secrets in a private invitation, not public help links.
  // Encrypted room contents can only be checked on the sender's device.
  if(!secure&&/\/(?:desk|connect)#[a-f0-9]{64}\.[a-f0-9]{64}/i.test(text))
    fail("请移除含有密钥的私有邀请，只把它交给受信任的接收方。");
  if(secure&&(!/^MRL1\.[A-Za-z0-9_-]{40,51995}$/.test(text)||(file&&file.name!=="sealed.bin")))fail("此群仅接受端到端加密消息，请更新客户端");
  if(!secure&&file&&/\.(?:exe|com|scr|msi|cmd|cpl|hta|apk|bat|pif|ps1|vbs|vbe|js|jse|lnk|url|reg|wsf|iso|dmg|jar|appx|dll|sh|docm|xlsm|pptm)[.\s]*$/i.test(file.name))fail("不支持发送可执行附件");
  const nonce=data.nonce||crypto.randomUUID();
  if(typeof nonce!=="string"||!/^[-\w.]{1,100}$/.test(nonce)) fail("消息编号无效");
  const reply=data.replyId?id(data.replyId):null;
  const agentId=actorId(data.agentId),mentionId=actorId(data.mentionId);
  if(agentId&&(mentionId||file))fail("AI 身份只能单独发送文字消息");
  const ai=agentId||[true,"true","1"].includes(data.ai)?1:0;
  let auto;
  if(data.autoPair!==undefined||data.autoTask!==undefined){
    const valid=(v:any)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
    if(!valid(data.autoPair)||!valid(data.autoTask)||!agentId||!reply||data.ai!==true||!data.nonce)
      fail("自动回复需要有效的连接、任务、助理和原始提问");
    auto={pair:data.autoPair,task:data.autoTask,source:reply,session:await token(req)}
  }
  return {text,nonce,reply,ai,file,agentId,mentionId,auto};
}

async function send(req:Request,env:any,rid:number,uid:number,secure:boolean,off:boolean) {
  const db=env.DB;
  const {text,nonce,reply,ai,file,agentId,mentionId,auto}=await parse(req,secure);
  const tagged=!!(agentId||mentionId);
  if(off&&(ai||tagged))fail("群主已关闭 AI 参与",403);
  if(tagged){
    const proof=agentId?deviceProof(req,uid,rid):"";
    const actor=await db.prepare("SELECT 1 FROM room_agents WHERE rid=? AND id=?"+
      (agentId?" AND owner=? AND device=?":"")).bind(rid,agentId??mentionId,...(agentId?[uid,proof]:[])).first();
    if(!actor)fail(denied,403);
  }
  const size=file?.size??null;
  const name=file?(Array.from(file.name.split(/[\\/]/).pop()!.replace(/[\p{Cc}\p{Cf}]/gu,"").trim()).slice(0,180).join("")||"附件"):null;
  const type=file?(secure?'application/octet-stream':await mime(file)):null;
  if(reply&&!await db.prepare("SELECT 1 FROM messages WHERE rid=? AND id=?").bind(rid,reply).first()) fail("引用消息不存在");
  const prior=async()=>{
    const m=await withAgentSchema<any>(db,()=>db.prepare(SELECT+"WHERE m.rid=? AND m.uid=? AND m.nonce=? AND "+MEMBER).bind(rid,uid,nonce,rid,uid).first());
    if(m&&(m.name!==name||m.size!==size||m.ai!==ai||m.reply!==reply||m.text!==text||
        m.agentId!==agentId||m.mentionId!==mentionId||!!m.autoSource!==!!auto)) fail("消息编号冲突",409);
    return m;
  };
  const previous=await prior();
  if(previous) return Response.json(message(previous));
  const now=Date.now();
  const key=file?"files/"+crypto.randomUUID():null;
  if(file&&key) await env.BUCKET.put(key,await file.arrayBuffer());
  // Recheck membership, quotas, and send rate in the same statement as the write.
  const condition=file?" AND (SELECT COALESCE(SUM(size),0) FROM messages)<=? AND (SELECT COALESCE(SUM(size),0) FROM messages WHERE uid=?)<=?":"";
  const quota=size?[1024*MiB-size,uid,128*MiB-size]:[];
  const guard=tagged?" AND EXISTS(SELECT 1 FROM message_agents WHERE rid=? AND uid=? AND nonce=?)":
    ai?" AND "+enabled:"";
  const stmt=db.prepare("INSERT OR IGNORE INTO messages (rid,uid,text,ai,nonce,ts,reply,path,name,size,mime) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE "+MEMBER+" AND (SELECT COUNT(*) FROM messages WHERE uid=? AND ts>?)<120"+condition+guard)
    .bind(rid,uid,text,ai,nonce,now,reply,key,name,size,type,rid,uid,uid,now-60000,...quota,...(tagged?[rid,uid,nonce]:ai?[rid]:[]));
  const {tag,stored:insert}=tagged?await sendTagged(db,req,rid,uid,nonce,agentId,mentionId,stmt,auto):
    {tag:null,stored:await stmt.run()};
  // Only discard a blob when D1 confirms the insert did not happen.
  if(!insert.meta.changes&&key) await env.BUCKET.delete(key);
  const result=await prior();
  if(!result) {
    if(tag&&!tag.meta.changes)fail(denied,403);
    if(!await db.prepare("SELECT 1 FROM members WHERE rid=? AND uid=?").bind(rid,uid).first()) fail("无权访问",403);
    fail(file?"发送过快或存储已满，每人 128 MiB，服务共 1 GiB":"发送过快，稍后再试",429);
  }
  return Response.json(message(result));
}

export async function media(req:Request,env:any,path:string,uid:number):Promise<Response> {
  const target=/^\/api\/files\/(\d+)$/.exec(path);
  if(target&&(req.method==="GET"||req.method==="HEAD")) return download(req,env,id(target[1]),uid);
  const room=/^\/api\/rooms\/(\d+)\/messages$/.exec(path);
  if(!room) fail("未知接口",404);
  const rid=id(room[1]);
  const rights=await withAgentSchema<any>(env.DB,()=>env.DB.prepare(
    "SELECT r.key_id,p.policy FROM members s JOIN rooms r ON r.id=s.rid LEFT JOIN agent_policy p ON p.rid=s.rid WHERE s.rid=? AND s.uid=?").bind(rid,uid).first());
  if(!rights) fail("无权访问",403);
  if(req.method==="POST") return send(req,env,rid,uid,!!rights.key_id,rights.policy==="off");
  if(req.method!=="GET") fail("方法不支持",405);
  const query=new URL(req.url).searchParams;
  const after=query.has("after");
  const cursor=query.get(after?"after":"before");
  const pivot=cursor&&cursor!=="0"?id(cursor):(after?0:Number.MAX_SAFE_INTEGER);
  const sort=after?">? ORDER BY m.id ASC":"<? ORDER BY m.id DESC";
  const {results}=await withAgentSchema<any>(env.DB,()=>env.DB.prepare(SELECT+"WHERE m.rid=? AND m.id "+sort+" LIMIT 81").bind(rid,pivot).all());
  const page=results.slice(0,80);
  return Response.json({messages:(after?page:page.reverse()).map(message),more:results.length>80});
}
