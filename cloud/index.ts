import popout from "./popout.js?raw";
import popoutCSS from "./popout.css?raw";
import {hub} from "./hub";
import {access} from "./access";
import protocol from "./protocol.js?raw";
import sheets from "./sheets.js?raw";
import sheetsCSS from "./sheets.css?raw";
import square from "./square.js?raw";
import hubUI from "./hub.js?raw";
import hubCSS from "./hub.css?raw";
import accessUI from "./access.js?raw";
import accessCSS from "./access.css?raw";
import recap from "./recap.js?raw";
import {desk} from "./desk";
import deskHTML from "./desk.html?raw";
import deskCSS from "./desk.css?raw";
import deskUI from "./desk.js?raw";
import deskLocal from "./desk-tools.js?raw";
import deskJobs from "./desk-jobs.js?raw";
import deskWorker from "./desk-worker.js?raw";
import deskQR from "./desk-qr.js?raw";
import deskManifest from "./desk.webmanifest?raw";
import polish from "./polish.css?raw";
import polishUI from "./polish.js?raw";
import {relay} from "./pairing";
import connectHTML from "./connect.html?raw";
import connectStyle from "./connect.css?raw";
import connectJS from "./connect.js?raw";
import wire from "./pair-wire.js?raw";
import {rooms,auth} from "./rooms";
import {media} from "./media";
import html from "./index.html?raw";
import thread from "./thread.js?raw";
import float from "./float.js?raw";
import continuity from "./continuity.css?raw";
import interaction from "./interaction.css?raw";
import reading from "./reading.js?raw";
import linkStore from "./link-store.js?raw";
import linkKeep from "./link-keep.js?raw";
import replyUI from "./reply.js?raw";
import agentUI from "./agents.js?raw";
import agentSkin from "./agents.css?raw";
import liquid from "./liquid.css?raw";
import threadStyle from "./thread.css?raw";
import floatStyle from "./float.css?raw";
import css from "./style.css?raw";
import chat from "./chat.css?raw";
import profiles from "./profile.js?raw";
import assistant from "./assist.js?raw";
import profileStyle from "./profile.css?raw";
import assistStyle from "./assist.css?raw";
import prism from "./prism.js?raw";
import glass from "./prism.webp?inline";
import scene from "./shore.webp?inline";
import entry from "./entry.css?raw";
import client from "./app.js?raw";
import motion from "./motion.js?raw";

import QRCode from 'qrcode/lib/core/qrcode.js';
import {identity,hosted} from "./identity";
import {passkeys} from "./passkeys";
import vault from "./vault.js?raw";
import keys from "./passkeys.js?raw";
import security from "./security.js?raw";
import design from "./design.js?raw";
import logo from "./link.svg?raw";
async function route(req:Request,env:any) {
 const url=new URL(req.url), path=url.pathname;
 if(req.method==="GET"){
   if(path==="/shore.webp"||path==="/prism.webp"){
     const asset=path==="/shore.webp"?scene:glass;
     return new Response(Uint8Array.from(atob(asset.slice(asset.indexOf(",")+1)),c=>c.charCodeAt(0)),{headers:{"Content-Type":"image/webp","Cache-Control":"public, max-age=86400"}});
   }
   if(path==="/interaction.css"||path==="/continuity.css")return new Response(path==="/interaction.css"?interaction:continuity,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/liquid.css"||path==="/thread.css"||path==="/float.css")return new Response(path==="/liquid.css"?liquid:path==="/thread.css"?threadStyle:floatStyle,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/profile.css"||path==="/assist.css")return new Response(path==="/profile.css"?profileStyle:assistStyle,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/link.svg")return new Response(logo,{headers:{"Content-Type":"image/svg+xml"}});
   if(path==="/")return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8"}});
   if(path==="/style.css"||path==="/entry.css"||path==="/chat.css")return new Response(path==="/style.css"?css:path==="/chat.css"?chat:entry,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/desk")return new Response(deskHTML,{headers:{
     "Content-Type":"text/html; charset=utf-8","Cross-Origin-Opener-Policy":"same-origin",
     "Permissions-Policy":"camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
     "Content-Security-Policy":"default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'"
   }});
   if(path==="/desk.webmanifest")return new Response(deskManifest,{headers:{"Content-Type":"application/manifest+json"}});
   if(path==="/desk.css"||path==="/polish.css")return new Response(path==="/desk.css"?deskCSS:polish,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   const scripts:Record<string,string>={"/desk.js":deskUI,"/desk-tools.js":deskLocal,"/desk-jobs.js":deskJobs,"/desk-worker.js":deskWorker,"/desk-qr.js":deskQR,"/polish.js":polishUI,"/link-store.js":linkStore,"/link-keep.js":linkKeep,"/reply.js":replyUI,"/popout.js":popout,"/sheets.js":sheets,"/square.js":square,"/protocol.js":protocol,"/recap.js":recap,"/hub.js":hubUI,"/access.js":accessUI,"/reading.js":reading,"/prism.js":prism,"/thread.js":thread,"/float.js":float,"/profile.js":profiles,"/assist.js":assistant,"/vault.js":vault,"/passkeys.js":keys,"/security.js":security,"/design.js":design};
   if(Object.hasOwn(scripts,path))return new Response(scripts[path],{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/app.js")return new Response("window.MRL_CLOUD=true;window.MRL_SIWC="+hosted(req,env)+";\n"+client,{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/motion.js")return new Response(motion,{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/connect")return new Response(connectHTML,{headers:{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}});
   if(path==="/connect.css")return new Response(connectStyle,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/connect.js"||path==="/pair-wire.js")return new Response(path==="/connect.js"?connectJS:wire,{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/agents.js")return new Response(agentUI,{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/popout.css")return new Response(popoutCSS,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/sheets.css")return new Response(sheetsCSS,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/hub.css"||path==="/access.css")return new Response(path==="/hub.css"?hubCSS:accessCSS,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/agents.css")return new Response(agentSkin,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/api/health")return Response.json({service:"MakeRealm Link",version:"2.16.0"});
 }
 if(!path.startsWith("/api/"))return new Response(null,{status:404});
 const origin=req.headers.get("Origin");
 if((origin&&origin!==url.origin)||["same-site","cross-site"].includes(req.headers.get("Sec-Fetch-Site")||""))
   return Response.json({error:"请从本站打开"},{status:403});
 if(req.method==="POST"&&!path.endsWith("/messages")){
   if(!req.headers.get("Content-Type")?.includes("application/json")||Number(req.headers.get("Content-Length"))>(path==="/api/desk/post"?38000:path.startsWith("/api/passkeys/")?65536:path==="/api/profile"?49152:["/api/pair/ask","/api/pair/answer"].includes(path)?46000:16384))
      return Response.json({error:"请检查提交内容"},{status:400});
 }
 if(/^\/api\/(rooms\/\d+\/messages|files\/\d+)$/.test(path))
   return media(req,env,path,await auth(req,env));
 if(/^\/api\/pair\/[a-z]+$/.test(path))return relay(req,env,path.slice(10));
 if(path==="/api/desk/session"&&req.method==="GET")return Response.json({uid:await auth(req,env)});
 if(/^\/api\/desk\/[a-z]+$/.test(path))return desk(req,env,path.slice(10));
 if(path.startsWith("/api/hub/"))return hub(req,env,path,await auth(req,env));
 if(path.startsWith("/api/access/"))return access(req,env,path,await auth(req,env));
 if(path.startsWith("/api/chatgpt/"))return identity(req,env,path);
 if(path.startsWith("/api/passkeys/"))return passkeys(req,env,path);
 if(path==="/api/account/totp/start"){
   const response=await rooms(req,env,path);
   if(response?.ok){
    const data:any=await response.json();
    const matrix=QRCode.create(data.uri,{errorCorrectionLevel:"M"}).modules;
    return Response.json({...data,pixels:Array.from(matrix.data).join("")});
   }
   return response??new Response(null,{status:404});
 }
 return await rooms(req,env,path) ?? Response.json({error:"未找到接口"},{status:404});
}
export default {
 async fetch(req:Request,env:any,ctx:any){
   let result:Response;
   try{result=await route(req,{...env,MRL_WAIT_UNTIL:(p:Promise<unknown>)=>ctx.waitUntil(p)})}
   catch(e){if(e instanceof Error)console.error(e.name);result=e instanceof Response?e:Response.json({error:"服务暂时无法处理请求，请稍后重试"},{status:500})}
   const headers=new Headers(result.headers);
   if(!headers.has("Cache-Control"))headers.set("Cache-Control","private, no-store");
   headers.set("X-Content-Type-Options","nosniff");
   headers.set("Referrer-Policy","no-referrer");
   headers.set("Cross-Origin-Resource-Policy","same-origin");
   if(!headers.has("Content-Security-Policy")) headers.set("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
   return new Response(result.body,{status:result.status,headers})
 }
};
