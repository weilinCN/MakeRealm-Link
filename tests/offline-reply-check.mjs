import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('../web/reply.js',import.meta.url),'utf8');
async function scenario(offline,options={}){
 const start=1700000000000,asks=[],posts=[],progress=[];
 let now=start,job=null,consumed=0,first=true;
 const link={replyMode:'mention',persistent:true,id:'pair',room:2,session:1,uid:1};
 const links=new Map([[3,link]]);
 const ctx={window:{},navigator:{},agentSession:1,me:{id:1},rooms:[{id:2}],active:{id:2},
  Date:{now:()=>now},setTimeout:(callback,ms)=>{now+=ms;callback()},
  LinkProtocol:{hasInvitation:()=>false,version:'v'},toast(){},catchUp(){},
  LinkWindow:{doc:()=>({getElementById:()=>({querySelector:()=>({querySelector:()=>({
   set textContent(value){progress.push(value)}
  })})})})},
  PairWire:{encrypt:async(_,body)=>body,decrypt:async(_,box)=>box,create:()=>1},
  api:async(_,post)=>{posts.push(post.replyId);job=null;return {roomId:2,autoReply:true,id:9}}
 };
 runInNewContext(source,ctx);
 const reply=ctx.window.LinkReply;
 async function relay(op,data){
  if(op==='status'){
   if(options.revoke&&now-start>=10000)links.clear();
   return {version:'v',persistent:true,replyMode:'mention',floor:0,consumed,online:now-start>=offline,
    phase:'ready',...job}
  }
  if(op==='ask'){
   assert.ok(now-start>=offline);
   if(first&&options.race){first=false;throw Object.assign(Error('冲突'),{status:409})}
   asks.push(data.sourceId);
   consumed=data.sourceId;
   job={sourceId:consumed,task:'task'+consumed,deadline:now+90000,phase:options.timeout?'question':'answered',box:'答复'};
   reply.resume(links,3,link,relay,job);
   if(first&&options.lost){first=false;throw Error('无法连接服务器')}
   return job
  }
  assert.equal(op,'finish');
 }
 const rows=(options.rows||[5]).map(id=>({id,time:start,mentionId:3,roomId:2,user:{id:1},text:'提问'}));
 reply.incoming(links,rows,relay);
 reply.incoming(links,rows,relay);
 await link.queue;
 assert.equal(link.pending.size,0);
 return {asks,posts,progress}
}
for(const options of [{},{race:true},{lost:true}]){
 const r=await scenario(125000,{...options,rows:[6,5,5]});
 assert.deepEqual(r.asks,[5,6]);
 assert.deepEqual(r.posts,[5,6]);
 assert.ok(r.progress.some(t=>t.includes('离线')));
}
const expired=await scenario(610000);
assert.deepEqual(expired.asks,[]);
assert.match(expired.progress.at(-1),/排队已过期/);
assert.deepEqual((await scenario(120000,{revoke:true})).asks,[]);
assert.match((await scenario(0,{timeout:true})).progress.at(-1),/回复超时/);
assert.equal((await scenario(0,{rows:Array.from({length:22},(_,i)=>i+1)})).posts.length,20);
console.log('Offline recovery, ordered deduplication, conflict, lost acknowledgement, expiry, revocation, timeout and cap passed');
