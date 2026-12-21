// MRL1 · browser only. Never send the invitation secret or backup to the API.
// Text = MRL1.base64url(iv || AES-GCM(JSON)); attachment = iv || AES-GCM(bytes).
// Attachment AAD includes the SHA-256 of this exact encrypted text envelope.
(() => {
 'use strict';
 const prefix='MRL1.',ivSize=12,overhead=ivSize+16,maxText=52000;
 const maxFileBytes=20*1024*1024-overhead,binary='application/octet-stream';
 const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
 const stale='登录状态已更改，请重新打开会话。',bad='无法验证加密消息。';
 const need='请先输入该群的完整邀请链接或密钥备份。';
 const storage='无法使用此设备的加密密钥库，请检查浏览器的站点存储权限。';
 const urls=new Map(),loaded=new Map();
 let files=new WeakMap(),dbPromise,generation=0;
 function check(test,message=bad){if(!test)throw Error(message)}
 function current(g){check(generation===g,stale)}
 function subtle(){
  check(globalThis.crypto?.subtle,'端到端加密需要支持 Web Crypto 的 HTTPS 或本机安全连接。');
  return crypto.subtle
 }
 function random(n){subtle();return crypto.getRandomValues(new Uint8Array(n))}
 function encode(bytes){
  let s='';
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
 }
 function parse(s){
  check(typeof s==='string'&&/^[A-Za-z0-9_-]+$/.test(s));
  const bytes=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  check(encode(bytes)===s);
  return bytes
 }
 async function hash(bytes){
  const digest=new Uint8Array(await subtle().digest('SHA-256',bytes));
  return Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')
 }
 function id(n){
  check((typeof n==='string'||typeof n==='number')&&/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(+n));
  return String(n)
 }
 function scope(user,room){
  check(typeof room?.keyId==='string'&&/^[0-9a-f]{64}$/.test(room.keyId),'缺少有效的群密钥指纹。');
  const uid=id(user),rid=id(room.id),kid=room.keyId;
  return {uid,rid,kid,slot:[uid,rid,kid].join(':'),g:generation}
 }
 function aad(s,kind,sender,binding){
  return utf8.encode(JSON.stringify(['MRL1',kind,s.rid,s.kid,id(sender),binding]))
 }
 async function encrypt(key,plain,additionalData){
  const iv=random(ivSize),packet=new Uint8Array(plain.byteLength+overhead);
  const sealed=await subtle().encrypt({name:'AES-GCM',iv,additionalData,tagLength:128},key,plain);
  packet.set(iv);packet.set(new Uint8Array(sealed),ivSize);
  return packet
 }
 async function decrypt(key,packet,additionalData){
  check(packet instanceof Uint8Array&&packet.length>overhead);
  const iv=packet.subarray(0,ivSize);
  const bytes=await subtle().decrypt({name:'AES-GCM',iv,additionalData,tagLength:128},key,packet.subarray(ivSize));
  return new Uint8Array(bytes)
 }

 // Both CryptoKeys are non-extractable. The second protects a separate recovery
 // copy bound to this account, room and fingerprint. Same-origin JS is trusted.
 function database(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
   const req=indexedDB.open('makerealm-link-vault',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('keys');
   req.onerror=req.onblocked=()=>reject(Error(storage));
   req.onsuccess=()=>{
    const db=req.result;
    db.onversionchange=()=>{db.close();dbPromise=null};
    resolve(db)
   }
  }).catch(()=>{dbPromise=null;throw Error(storage)});
  return dbPromise
 }
 async function record(s,value){
  const db=await database();current(s.g);
  return new Promise((resolve,reject)=>{
   const tx=db.transaction('keys',value?'readwrite':'readonly'),store=tx.objectStore('keys');
   const req=value?store.put(value,s.slot):store.get(s.slot);
   tx.oncomplete=()=>resolve(req.result);
   tx.onabort=tx.onerror=()=>reject(Error(storage))
  })
 }
 async function secret(s){
  if(loaded.has(s.slot))return loaded.get(s.slot);
  const row=await record(s);current(s.g);
  if(!row)return null;
  check(row.secret?.extractable===false,storage);
  loaded.set(s.slot,row.secret);
  return row.secret
 }
 async function create(){
  const bytes=random(32);
  try{return {keyId:await hash(bytes),key:encode(bytes)}}finally{bytes.fill(0)}
 }
 async function save(user,room,value){
  const s=scope(user,room),wrong='密钥不匹配，请使用此群的完整邀请链接或密钥备份。';
  let raw;
  try{check(typeof value==='string'&&value.length===43);raw=parse(value)}catch{throw Error(wrong)}
  try{
   check(raw.length===32&&await hash(raw)===s.kid,wrong);
   const usages=['encrypt','decrypt'];
   const key=await subtle().importKey('raw',raw,'AES-GCM',false,usages);
   const protector=await subtle().generateKey({name:'AES-GCM',length:256},false,usages);
   const recovery=await encrypt(protector,raw,aad(s,'backup',s.uid,true));
   current(s.g);
   await record(s,{secret:key,protector,recovery});current(s.g);
   loaded.set(s.slot,key);
   return true
  }finally{raw.fill(0)}
 }
 async function key(user,room){
  const s=scope(user,room),row=await record(s);current(s.g);
  if(!row)return null;
  const raw=await decrypt(row.protector,row.recovery,aad(s,'backup',s.uid,true));
  try{
   check(raw.length===32&&await hash(raw)===s.kid,storage);
   current(s.g);return encode(raw)
  }finally{raw.fill(0)}
 }
 async function has(user,room){return !!await secret(scope(user,room))}

 // Only allow known passive media types to be rendered inline. Arbitrary files
 // (including HTML and SVG) are exposed as downloads with an inert blob type.
 const media=/^(image\/(?:png|jpeg|gif|webp|avif|bmp)|video\/(?:mp4|webm|ogg|quicktime))$/;
 function metadata(name,mime,size){
  check(Number.isSafeInteger(size)&&size>0&&size<=maxFileBytes,'加密后附件须不超过 20 MiB，请选择稍小的文件。');
  check(typeof name==='string'&&typeof mime==='string');
  name=name.replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_').trim();
  if(!name||/^\.+$/.test(name))name='附件';
  check(name.length<=512,'附件名称太长，请缩短后重试。');
  mime=mime.toLowerCase();
  if(!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)||mime.length>128||(/^(image|video)\//.test(mime)&&!media.test(mime)))mime=binary;
  return {name,mime,size}
 }
 async function seal(user,room,text,file=null){
  const s=scope(user,room),k=await secret(s);check(k,need);
  check(typeof text==='string'&&(text.trim()||file),'消息不能为空。');
  const tooLong='加密后的消息过长，请拆分为多条发送。';
  check(text.length<=maxText,tooLong);
  const info=file?metadata(file.name,file.type,file.size):null;
  const body=utf8.encode(JSON.stringify({text,file:info}));
  check(prefix.length+Math.ceil((body.length+overhead)*4/3)<=maxText,tooLong);
  const sealed=prefix+encode(await encrypt(k,body,aad(s,'text',s.uid,!!info)));
  let attachment=null;
  if(file){
   const input=new Uint8Array(await file.arrayBuffer());
   try{
    check(input.length===info.size);
    const encrypted=await encrypt(k,input,aad(s,'file',s.uid,await hash(utf8.encode(sealed))));
    attachment=new File([encrypted],'sealed.bin',{type:binary})
   }finally{input.fill(0)}
  }
  current(s.g);return {text:sealed,file:attachment}
 }
 async function open(user,room,message){
  const locked=reason=>({...message,locked:true,lockReason:reason,file:null,
   text:reason==='key'?'此消息已加密，请先解锁群聊。':'无法验证这条加密消息。'});
  try{
   const s=scope(user,room),k=await secret(s);
   if(!k)return locked('key');
   const {text,file}=message,sender=id(message.user.id);
   check(message.roomId==null||id(message.roomId)===s.rid);
   check(typeof text==='string'&&text.startsWith(prefix)&&text.length<=maxText);
   const bytes=await decrypt(k,parse(text.slice(prefix.length)),aad(s,'text',sender,!!file));
   let data;
   try{data=JSON.parse(decode.decode(bytes))}finally{bytes.fill(0)}
   check(typeof data?.text==='string'&&!!file===!!data.file);
   let out=null;
   if(file){
    const {name,mime,size}=data.file;
    const info=metadata(name,mime,size);
    check(file.size==null||file.size===size+overhead);
    const path='/api/files/'+id(message.id);
    if(file.url!=null)check(file.url===path);
    out={...info,url:path};
    const digest=await hash(utf8.encode(text));
    files.set(out,{s,sender,digest,path,info})
   }
   current(s.g);
   return {...message,text:data.text,file:out,locked:false,lockReason:null}
  }catch{return locked('invalid')}
 }

 // Never prefetch a transcript's attachments. Verify size and authentication
 // before creating any object URL. The caller can release it on viewer close.
 async function download(meta,entry){
  const {s,sender,path,info,digest}=meta,k=await secret(s);current(s.g);check(k,need);
  const response=await fetch(path,{credentials:'same-origin',mode:'same-origin',redirect:'error',
   cache:'no-store',signal:entry.controller.signal});
  const expected=info.size+overhead,length=response.headers.get('content-length');
  check(response.status===200&&response.body&&(length===null||Number(length)===expected),'附件不可用或文件大小不符。');
  const packet=new Uint8Array(expected),reader=response.body.getReader();
  let offset=0;
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   check(offset+value.length<=expected);
   packet.set(value,offset);offset+=value.length
  }
  check(offset===expected);
  const plain=await decrypt(k,packet,aad(s,'file',sender,digest));
  try{
   current(s.g);check(plain.length===info.size);
   const blob=new Blob([plain],{type:media.test(info.mime)?info.mime:binary});
   entry.url=URL.createObjectURL(blob);
   return entry.url
  }finally{plain.fill(0)}
 }
 async function url(user,room,opened){
  const s=scope(user,room),meta=files.get(opened?.file||opened);
  check(meta&&meta.s.slot===s.slot&&meta.s.g===s.g,'请重新打开加密消息。');
  const index=[s.slot,meta.path,meta.digest].join(':');
  if(!urls.has(index)){
   const entry={controller:new AbortController()};
   entry.promise=download(meta,entry).catch(()=>{
    entry.controller.abort();
    if(urls.get(index)===entry)urls.delete(index);
    throw Error('无法读取或验证这份加密附件，请重新打开消息。')
   });
   urls.set(index,entry)
  }
  return urls.get(index).promise
 }
 function revoke(uri){
  if(!uri)return;
  for(const [index,entry] of urls)if(entry.url===uri){URL.revokeObjectURL(uri);urls.delete(index)}
 }
 function clear(){
  generation++;loaded.clear();files=new WeakMap();
  for(const entry of urls.values()){
   entry.controller.abort();
   if(entry.url)URL.revokeObjectURL(entry.url)
  }
  urls.clear()
 }
 window.Vault=Object.freeze({create,save,key,has,seal,open,url,revoke,clear,maxFileBytes})
})();
