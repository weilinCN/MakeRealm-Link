import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const id='a'.repeat(64),el={},events={},timers=new Map();
let now=100000,clock,checks=0,frozen=true,release,late,hang=false;
const after=()=>new Promise(resolve=>setImmediate(resolve));
const addEventListener=(k,f)=>events[k]=f;
const app={
 document:{addEventListener,getElementById:k=>el[k]??={value:'',classList:{toggle(){}}}},
 addEventListener,location:{hash:'#resume='+id},navigator:{onLine:true},
 setTimeout(f,ms){timers.set(f,ms);return f},clearTimeout(f){timers.delete(f)},
 setInterval(f){clock=f},clearInterval(){},scrollTo(){},AbortController,
 Date:{now:()=>now},LinkProtocol:{version:'1.1'},
 LinkStore:{
  get:async k=>k==='peer'?{persistent:true,pass:id,secret:id,version:'1.1',replyMode:'mention'}:null,
  keys:async k=>k==='peer-stop'?[]:frozen?new Promise(resolve=>release=resolve):[id]
 },
 fetch:async url=>{
  assert.equal(url,'/api/pair/check');checks++;
  if(hang)return new Promise(resolve=>late=resolve);
  return {ok:true,json:async()=>({phase:'ready',version:'1.1',persistent:true,replyMode:'mention',expires:now+3600000})}
 }
};
app.window=app;
vm.runInNewContext(readFileSync(new URL('../web/connect.js',import.meta.url),'utf8'),app);
await after();
assert.equal(checks,0);
frozen=false;now+=60000;clock();await after();
assert.equal(checks,1);
assert.equal(el.title.textContent,'已连接');
release([]);await after();
assert.equal(el.title.textContent,'已连接');
hang=true;events.resume();await after();
assert.equal(checks,2);
now+=60000;hang=false;events.resume();
assert.equal(el.title.textContent,'正在重新连接');
await after();
assert.equal(checks,3);
late({ok:true,json:async()=>({phase:'ended'})});await after();
assert.equal(el.title.textContent,'已连接');
app.navigator.onLine=false;events.offline();
assert.equal(el.title.textContent,'等待网络恢复');
app.navigator.onLine=true;events.online();await after();
assert.equal(checks,4);assert.equal(el.title.textContent,'已连接');
assert.deepEqual([...timers.values()],[1200]);
events.pagehide();events.resume();clock();await after();
assert.equal(checks,4);assert.equal(timers.size,0);
console.log('PASS: storage stall, suspended heartbeat, late responses, reconnect, shutdown');
