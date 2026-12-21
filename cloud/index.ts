import {rooms,auth} from "./rooms";
import {media} from "./media";
import html from "./index.html?raw";
import css from "./style.css?raw";
import client from "./app.js?raw";

import logo from "./link.svg?raw";
import dawn from "./dawn.webp?inline";
import night from "./night.webp?inline";
async function route(req:Request,env:any) {
 const url=new URL(req.url), path=url.pathname;
 if(req.method==="GET"){
   if(path==="/link.svg")return new Response(logo,{headers:{"Content-Type":"image/svg+xml"}});
   if(path==="/dawn.webp"||path==="/night.webp"){
     const image=path==="/night.webp"?night:dawn;
     return new Response(Uint8Array.from(atob(image.split(",")[1]),v=>v.charCodeAt(0)),{headers:{"Content-Type":"image/webp","Cache-Control":"public,max-age=86400"}});
   }
   if(path==="/")return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8"}});
   if(path==="/style.css")return new Response(css,{headers:{"Content-Type":"text/css; charset=utf-8"}});
   if(path==="/app.js")return new Response("window.MRL_CLOUD=true;\n"+client,{headers:{"Content-Type":"application/javascript; charset=utf-8"}});
   if(path==="/api/health")return Response.json({service:"MakeRealm Link",version:"2.2"});
 }
 if(!path.startsWith("/api/"))return new Response(null,{status:404});
 const origin=req.headers.get("Origin");
 if((origin&&origin!==url.origin)||["same-site","cross-site"].includes(req.headers.get("Sec-Fetch-Site")||""))
   return Response.json({error:"请从本站打开"},{status:403});
 if(req.method==="POST"&&!path.endsWith("/messages")){
   if(!req.headers.get("Content-Type")?.includes("application/json")||Number(req.headers.get("Content-Length"))>16384)
      return Response.json({error:"请检查提交内容"},{status:400});
 }
 if(/^\/api\/(rooms\/\d+\/messages|files\/\d+)$/.test(path))
   return media(req,env,path,await auth(req,env));
 return await rooms(req,env,path) ?? Response.json({error:"未找到接口"},{status:404});
}
export default {
 async fetch(req:Request,env:any){
   let result:Response;
   try{result=await route(req,env)}
   catch(e){if(e instanceof Error)console.error(e.name,e.message.slice(0,160));result=e instanceof Response?e:Response.json({error:"服务暂时无法处理请求，请稍后重试"},{status:500})}
   const headers=new Headers(result.headers);
   if(!headers.has("Cache-Control"))headers.set("Cache-Control","private, no-store");
   headers.set("X-Content-Type-Options","nosniff");
   headers.set("Referrer-Policy","no-referrer");
   headers.set("Cross-Origin-Resource-Policy","same-origin");
   if(!headers.has("Content-Security-Policy")) headers.set("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
   return new Response(result.body,{status:result.status,headers})
 }
};


