'use strict';
// The invite is removed from the address bar. Only approved durable links persist their secrets.
window.PairWire=(()=>{
 const random=n=>crypto.getRandomValues(new Uint8Array(n));
 function create(){return Array.from(random(32),v=>v.toString(16).padStart(2,'0')).join('')}
 function open(){
  const m=/^#([a-f0-9]{64})\.([a-f0-9]{64})(?:\.(manual|mention|self)(\.keep)?)?$/.exec(location.hash);
  if(location.hash)history.replaceState(null,'',location.pathname);
  return m?{invite:m[1],secret:m[2],replyMode:m[3]||'manual',persistent:!!m[4]}:null
 }
 async function key(secret,usage){
  if(!/^[a-f0-9]{64}$/.test(secret))throw Error('配对信息已过期');
  const bytes=Uint8Array.from(secret.match(/../g),v=>parseInt(v,16));
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,[usage])
 }
 async function encrypt(secret,text){
  const iv=random(12),data=new TextEncoder().encode(text);
  if(!data.length||data.length>32970)throw Error('请缩短本次文字');
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(secret,'encrypt'),data);
  const box=new Uint8Array(12+bytes.byteLength);
  box.set(iv);box.set(new Uint8Array(bytes),12);
  return btoa(String.fromCharCode(...box))
 }
 async function decrypt(secret,box){
  if(typeof box!=='string'||box.length>44000)throw Error('无效的配对内容');
  const bytes=Uint8Array.from(atob(box),c=>c.charCodeAt(0));
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await key(secret,'decrypt'),bytes.slice(12));
  return new TextDecoder('utf-8',{fatal:true}).decode(data)
 }
 return Object.freeze({create,open,encrypt,decrypt})
})();
