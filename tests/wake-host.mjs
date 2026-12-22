import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.MRL_PLAYWRIGHT ? pathToFileURL(process.env.MRL_PLAYWRIGHT).href : 'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true});
const path=fileURLToPath(new URL('../extension/wake-host.js',import.meta.url));
const hosts=[
 ['https://gemini.google.com/app/12345678','<rich-textarea><div contenteditable="true"></div></rich-textarea>','<button class="send-button">Send</button>','<model-response><message-content>TEXT</message-content></model-response>'],
 ['https://claude.ai/chat/abcd-1234','<div class="ProseMirror" contenteditable="true"></div>','<button data-testid="send-button">Send</button>','<div data-testid="assistant-message">TEXT</div>'],
 ['https://chat.deepseek.com/a/chat/s/12345678','<textarea id="chat-input"></textarea>','','<div class="ds-message"><div class="ds-markdown">TEXT</div></div>']
];
try{
 await Promise.all(hosts.map(async ([url,input,send,answer])=>{
  const p=await browser.newPage();
  await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:input+send+answer}));
  await p.goto(url);
  await p.addScriptTag({path});
  assert.equal(await p.evaluate(()=>mrlHostProbe().ok),true);
  await p.evaluate(template=>{
   window.sent=0;
   const input=document.querySelector('textarea,[contenteditable]');
   const send=()=>{
    sent++;
    const text=input.value||input.innerText;
    if(input.tagName==='TEXTAREA')input.value='';else input.textContent='';
    const nonce=text.match(/MRL_([a-f0-9]{32})/)[1];
    const line='MRL_'+nonce+' 42 END_'+nonce;
    document.body.insertAdjacentHTML('beforeend',template.replace('TEXT',line));
   };
   const b=document.querySelector('button');
   if(b)b.onclick=send;else input.onkeydown=e=>{if(e.key==='Enter')send()};
  },answer);
  const field=p.locator('textarea,[contenteditable]');
  await field.fill('draft');
  assert.equal(await p.evaluate(()=>mrlHostProbe().ok),false);
  await field.fill('');
  await p.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<dialog open>permission</dialog>'));
  assert.equal(await p.evaluate(()=>mrlHostProbe().ok),false);
  await p.evaluate(()=>document.querySelector('dialog').remove());
  assert.equal(await p.evaluate(()=>mrlHostAnswer('17+25',Date.now()+8000)), '42');
  assert.equal(await p.evaluate(()=>sent),1);
  await p.evaluate(()=>history.pushState(null,'','/'));
  assert.equal(await p.evaluate(()=>mrlHostProbe().ok),false);
  await p.close();
 }));
 console.log('PASS Gemini, Claude and DeepSeek offline fixtures, matched fresh reply, draft/dialog/URL guard');
}finally{await browser.close()}
