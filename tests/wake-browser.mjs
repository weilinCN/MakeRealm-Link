// Offline MV3 end-to-end test. No real browser profile or external request.
import {mkdtemp,cp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.MRL_PLAYWRIGHT?pathToFileURL(process.env.MRL_PLAYWRIGHT).href:'playwright');
const root=await mkdtemp(join(tmpdir(),'mrl-test-'));
const ext=join(root,'wake');
await cp(new URL('../extension/',import.meta.url),ext,{recursive:true});
const m=JSON.parse(await readFile(join(ext,'wake-manifest.json'),'utf8'));
// Only the isolated test manifest pre-grants one fake site. No permission dialog.
m.host_permissions.push(m.optional_host_permissions.shift());
await writeFile(join(ext,'manifest.json'),JSON.stringify(m));
const ctx=await chromium.launchPersistentContext(join(root,'profile'),{channel:'chromium',executablePath:process.env.MRL_CHROMIUM,headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]});
try{
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:8000});
 const id=new URL(sw.url()).host;
 await ctx.route('https://**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:r.request().url().startsWith('https://gemini.')?
 '<rich-textarea><div contenteditable="true"></div></rich-textarea><button class="send-button">Send</button>':
 '<span id="scopeLine">群成员 @ 时自动回群 · 654321</span><div id="delivery">自动回群</div><div id="material">17+25=?</div><script>window.MakeRealmLink={onMention(fn){window.fn=fn;return ()=>delete window.fn}}</script>'}));
 const p=await ctx.newPage(),c=await ctx.newPage(),ui=await ctx.newPage();
 await p.goto('https://makerealm-link.pristinechant1.chatgpt.site/connect#resume='+'a'.repeat(64));
 await c.goto('https://gemini.google.com/app/aabbccdd');
 await c.evaluate(()=>{
  window.sent=0;document.querySelector('button').onclick=()=>{
   const el=document.querySelector('[contenteditable]'), text=el.innerText;
   const n=text.match(/MRL_([a-f0-9]{32})/)[1];el.textContent='';sent++;
   document.body.insertAdjacentHTML('beforeend','<model-response><message-content>MRL_'+n+' 42 END_'+n+'</message-content></model-response>');
  }
 });
 await ui.goto('chrome-extension://'+id+'/wake.html');
 ui.setDefaultTimeout(5000);
 await ui.waitForSelector('#chat:enabled');
 await ui.selectOption('#chat',{index:1});await ui.selectOption('#pair',{index:1});
 assert.equal(await ui.isDisabled('#bind'),true);
 await ui.check('#consent');await ui.click('#bind');
 await ui.waitForTimeout(600);
 console.log(await ui.innerText('#status'));
 await p.waitForFunction(()=>typeof window.fn==='function',null,{timeout:4000});
 const result=await p.evaluate(()=>window.fn({text:'17+25=?',deadline:Date.now()+17000,delivery:'reply',signal:new AbortController().signal}));
 assert.equal(result,'42');assert.equal(await c.evaluate(()=>sent),1);
 assert.equal(await p.evaluate(()=>window.fn({text:'other',deadline:Date.now()+10000,delivery:'draft',signal:new AbortController().signal})),null);
 await p.reload();await p.waitForFunction(()=>!!window.fn,null,{timeout:5000});
 await ui.click('#bindings button');await p.waitForFunction(()=>!window.fn,null,{timeout:5000});
 assert.equal(await c.evaluate(()=>sent),1);
 console.log('PASS isolated Chromium extension: consent, original tab delivery, draft rejection, reload, disconnect');
}finally{await ctx.close();await rm(root,{recursive:true,force:true})}
