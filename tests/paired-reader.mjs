// The fixture intercepts all traffic. No live URL, credential or third-party model is used.
import assert from 'node:assert/strict';
import {watchPairedAssistant} from '../download/paired-reader.mjs';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.MRL_PLAYWRIGHT ? pathToFileURL(process.env.MRL_PLAYWRIGHT).href : 'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const p=await browser.newPage();
 await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<!DOCTYPE html><script>
 window.MakeRealmLink={onMention:fn=>{window.fn=fn;return ()=>window.fn=null}}
 window.ask=(text)=>{window.c=new AbortController();return window.fn({text,delivery:'reply',deadline:Date.now()+60000,signal:c.signal})}
 </script>`}));
 const base='https://makerealm-link.pristinechant1.chatgpt.site/connect#resume=';
 await p.goto(base+'b'.repeat(64));
 const calls=[];
 let cancelled=false;
 const stop=await watchPairedAssistant(p,async(text,{signal})=>{
  calls.push(text);
  if(text!=='cancel')return 'echo '+text;
  await new Promise(resolve=>signal.addEventListener('abort',()=>{cancelled=true;resolve()},{once:true}));
  return 'late';
 });
 assert.equal(await p.evaluate(()=>ask('first')),'echo first');
 await p.reload();
 await p.waitForFunction(()=>!!window.fn);
 assert.equal(await p.evaluate(()=>ask('second')),'echo second');
 assert.equal(await p.evaluate(async()=>{const answer=ask('cancel');setTimeout(()=>c.abort(),150);return answer}),null);
 assert(cancelled);
 await p.goto(base+'a'.repeat(64));
 await stop();
 assert.deepEqual(calls,['first','second','cancel']);
 await p.goto('https://example.invalid/connect#resume='+'b'.repeat(64));
 await assert.rejects(watchPairedAssistant(p,async()=>'wrong origin'));
 console.log('PASS original assistant callback, reload, cancellation, connection scope, unrelated origin blocked');
}finally{await browser.close()}
