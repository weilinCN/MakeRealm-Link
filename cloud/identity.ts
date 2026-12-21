import {auth,token,matchesPassword,successSession} from './rooms';
import {sha,limit,fail,verifyTotp,factorVersion} from './guard';

// Only enable behind Sites dispatch. Never accept identity from a JSON request or email.
export const hosted = (req:Request,env:any) => new URL(req.url).origin===env.MRL_SIWC_ORIGIN;
export async function identity(req:Request, env:any, path:string){
  if(!hosted(req,env))fail("此站点未开启 ChatGPT 登录",404);
  const db=env.DB;
  const subject=req.headers.get("oai-authenticated-user-id");
  const email=req.headers.get("oai-authenticated-user-email");
  const who=subject&&email?await sha(env.MRL_SIWC_ORIGIN+"|"+subject):null;
  if(req.method==="GET"&&path==="/api/chatgpt/status"){
    const uid=await auth(req,env);
    const link=await db.prepare("SELECT subject FROM chatgpt_links WHERE uid=?").bind(uid).first();
    return Response.json({linked:!!link,connected:!!who,same:!!link&&who===link.subject});
  }
  if(req.method!=="POST"||req.headers.get("Origin")!==new URL(req.url).origin)fail("请从本站操作",403);
  const d:any=await req.json().catch(()=>null);
  if(!d||typeof d!=="object")fail("请重试");
  if(path==="/api/chatgpt/login"){
    if(!who)fail("未收到 ChatGPT 身份，请重新登录。",403);
    await limit(db,"sign-in:"+who,20,300);
    const u=await db.prepare("SELECT u.id,u.digest,u.salt FROM chatgpt_links l JOIN users u ON l.uid=u.id WHERE subject=?").bind(who).first();
    if(!u)return Response.json({needsLink:true});
    const factor=await verifyTotp(env,u.id,d.totp,true);
    if(factor===null)return Response.json({requiresTotp:true});
    return successSession(req,db,{...u,factor,subject:who},d.remember===true)
  }
  const uid=await auth(req,env);
  await limit(db,"link:"+uid,10,300);
  const user=await db.prepare("SELECT id,salt,digest FROM users WHERE id=?").bind(uid).first();
  if(!user||!await matchesPassword(d.password,user))fail("当前密码不正确",403);
  const factor=await verifyTotp(env,uid,d.totp);
  const live="SELECT 1 FROM users u JOIN sessions s ON u.id=s.uid WHERE u.id=? AND s.token=? AND s.expires>unixepoch() AND u.digest=? AND "+factorVersion;
  const proof=[uid,await token(req),user.digest,uid,factor];
  if(path==="/api/chatgpt/unlink"){
    const r=await db.prepare("DELETE FROM chatgpt_links WHERE uid=? AND EXISTS ("+live+") RETURNING uid").bind(uid,...proof).first();
    if(!r)fail("关联状态已改变，请刷新",409)
  }else if(path==="/api/chatgpt/bind"){
    if(!who)fail("请先完成 ChatGPT 验证",403);
    const linked=await db.prepare("INSERT OR IGNORE INTO chatgpt_links(subject,uid,created) SELECT ?,?,unixepoch() WHERE EXISTS ("+live+") RETURNING uid").bind(who,uid,...proof).first();
    if(!linked)fail("该身份已有绑定，或登录状态已改变。请检查账号。",409)
  }else fail("操作不存在",404);
  return Response.json({ok:true})
}
