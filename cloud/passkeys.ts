/** Install @simplewebauthn/server@14.2.1 with the Worker project. Requires nodejs_compat. */
import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { Buffer } from 'node:buffer';
import { auth, token, matchesPassword, snapshot, cookie } from './rooms';
import { verifyTotp, sessionDevice, sha, limit } from './guard';

const rand = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
const ttl = 120;
const challengeCookie = (v: string) =>
  '__Host-mrl_pk='+v+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+(v?ttl:0);
function fail(error:string,status=400):never { throw Response.json({error},{status}); }
const invalid = () => fail('验证未通过或请求已过期，请重新尝试。',403);
const reply=(data:unknown) => Response.json(data,{headers:{'Cache-Control':'no-store'}});
const factorMatches = "COALESCE((SELECT secret FROM account_totp WHERE uid=? AND enabled=1),'')=?";
const sessionMatches = "EXISTS(SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>unixepoch())";

export async function passkeys(req:Request,env:any,path:string):Promise<Response> {
  const db=env.DB;
  const url=new URL(req.url);
  if(url.protocol!=='https:' && url.hostname!=='localhost') fail('需要安全的 HTTPS 连接。',403);
  const rpID=url.hostname;
  const op=path.slice('/api/passkeys/'.length);
  if(op==='list'&&req.method==='GET'){
    const uid=await auth(req,env);
    const rows=await db.prepare("SELECT id,created,last_used FROM passkeys WHERE uid=? ORDER BY created DESC").bind(uid).all();
    const state=await db.prepare("SELECT 1 FROM account_totp WHERE uid=? AND enabled=1").bind(uid).first();
    return reply({keys:rows.results,totp:!!state});
  }
  if(req.method!=='POST'||req.headers.get('Origin')!==url.origin||
     !req.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) fail('请从本站发起验证。',403);
  if(!['register','bind','delete','login','verify'].includes(op))fail('操作不存在。',404);
  const ip=await sha(req.headers.get('CF-Connecting-IP')||'unknown');
  await limit(db,'passkey-ip:'+ip,50);
  const size=Number(req.headers.get('Content-Length'));
  if(size>65536)fail('验证数据过大。',413);
  const body=await req.json().catch(()=>null) as any;
  if(!body||typeof body!=='object'||Array.isArray(body))fail('无效请求。');
  const entering=op==='login'||op==='verify';
  const uid=entering?null:await auth(req,env);
  const sid=entering?'':await token(req);
  if(uid!==null)await limit(db,'passkey-owner:'+uid,16);
  if(op==='login'||op==='register'||op==='delete'){
    const nonce=rand();
    let options,handle=null,factor=null;
    if(op==='login'){
      options=await generateAuthenticationOptions({rpID,userVerification:'required',timeout:90000});
    } else {
      if(uid===null) return invalid();
      const user=await db.prepare('SELECT username,salt,digest FROM users WHERE id=?').bind(uid).first();
      if(!user||!await matchesPassword(body.password,user))fail('当前密码不正确。',403);
      const secret=await verifyTotp(env,uid,body.totp);
      if(op==='delete'){
        if(typeof body.id!=='string')return invalid();
        const res=await db.prepare("DELETE FROM passkeys WHERE id=? AND uid=? AND "+sessionMatches+" AND "+factorMatches)
          .bind(body.id,uid,sid,uid,uid,secret).run();
        if(!res.meta.changes)fail('凭证不存在或安全设置已更新，请重试。',403);
        return reply({ok:true});
      }
      factor=await sha(secret);
      const rows=(await db.prepare("SELECT id,handle FROM passkeys WHERE uid=?").bind(uid).all()).results;
      if(rows.length>=8)fail('最多保留 8 枚通行密钥。');
      options=await generateRegistrationOptions({
        rpName:'MakeRealm Link',rpID,userName:user.username,userDisplayName:user.username,
        userID:rows.length?new Uint8Array(Buffer.from(rows[0].handle,'base64url')):undefined,
        timeout:90000,attestationType:'none',supportedAlgorithmIDs:[-7,-257],
        authenticatorSelection:{residentKey:'required',userVerification:'required'},
        excludeCredentials:rows.map((r:any)=>({id:r.id}))
      });
      handle=options.user.id;
    }
    const binding=entering?await sha(nonce):sid;
    await db.batch([
      db.prepare("DELETE FROM passkey_challenges WHERE expires<=unixepoch()"),
      db.prepare("INSERT INTO passkey_challenges(challenge,kind,binding,uid,handle,factor,expires) VALUES(?,?,?,?,?,?,unixepoch()+?)")
        .bind(options.challenge,op,binding,uid,handle,factor,ttl)
    ]);
    const out=reply(options);
    if(entering)out.headers.set('Set-Cookie',challengeCookie(nonce));
    return out;
  }
  const response=body.credential;
  if(typeof body.challenge!=='string'||typeof response?.id!=='string'||response.id.length>2048)return invalid();
  const raw=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-mrl_pk=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(entering&&!raw)return invalid();
  const binding=entering?await sha(raw!):sid;
  const row=await db.prepare("DELETE FROM passkey_challenges WHERE challenge=? AND binding=? AND uid IS ? AND kind=? AND expires>unixepoch() RETURNING *")
    .bind(body.challenge,binding,uid,entering?'login':'register').first();
  if(!row)return invalid();
  const verification={response,expectedOrigin:url.origin,expectedRPID:rpID,expectedChallenge:row.challenge,requireUserVerification:true};
  if(op==='bind'){
    const checked=await verifyRegistrationResponse({...verification,supportedAlgorithmIDs:[-7,-257]}).catch(()=>null);
    if(!checked?.verified||!checked.registrationInfo.userVerified)return invalid();
    const key=checked.registrationInfo.credential;
    const current=await db.prepare("SELECT secret FROM account_totp WHERE uid=? AND enabled=1").bind(uid).first();
    const secret=current?.secret||'';
    if(await sha(secret)!==row.factor)return invalid();
    const inserted=await db.prepare("INSERT OR IGNORE INTO passkeys(id,uid,handle,pub,counter,created) SELECT ?,?,?,?,?,unixepoch() WHERE "+sessionMatches+" AND "+factorMatches+" AND (SELECT COUNT(*) FROM passkeys WHERE uid=?)<8")
      .bind(key.id,uid,row.handle,Buffer.from(key.publicKey).toString('base64url'),key.counter,sid,uid,uid,secret,uid).run();
    if(!inserted.meta.changes)fail('凭证已经绑定或账号安全设置已更改，请重试。',409);
    return reply({ok:true});
  }
  const key=await db.prepare('SELECT * FROM passkeys WHERE id=?').bind(response.id).first();
  if(!key||response.response?.userHandle!==key.handle)return invalid();
  const checked=await verifyAuthenticationResponse({...verification,credential:{
    id:key.id,publicKey:new Uint8Array(Buffer.from(key.pub,'base64url')),counter:key.counter
  }}).catch(()=>null);
  if(!checked?.verified||!checked.authenticationInfo.userVerified)return invalid();
  const remember=body.remember===true;
  const fresh=rand(), hashed=await sha(fresh);
  // The new session is conditional on the credential still being registered at its observed counter.
  const [issued]=await db.batch([
    db.prepare("INSERT INTO sessions(token,uid,expires) SELECT ?,uid,unixepoch()+? FROM passkeys WHERE id=? AND uid=? AND pub=? AND counter=? RETURNING uid")
      .bind(hashed,remember?1209600:43200,key.id,key.uid,key.pub,key.counter),
    db.prepare("UPDATE passkeys SET counter=?,last_used=unixepoch() WHERE id=? AND EXISTS(SELECT 1 FROM sessions WHERE token=?)")
      .bind(checked.authenticationInfo.newCounter,key.id,hashed),
    sessionDevice(req,db,hashed),
    db.prepare("DELETE FROM sessions WHERE expires<=unixepoch()"),
    db.prepare("DELETE FROM limits WHERE expires<=unixepoch()")
  ]);
  if(!issued.results.length)return invalid();
  const result=await snapshot(db,key.uid);
  result.headers.append('Set-Cookie',cookie(fresh,remember));
  result.headers.append('Set-Cookie',challengeCookie(''));
  return result;
}
