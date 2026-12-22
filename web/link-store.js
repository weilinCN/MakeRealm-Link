'use strict';
// Persistent device grants only. Record addresses are random local references,
// never invitation tokens. The platform keeps CryptoKeys non-exportable.
window.LinkStore=(()=>{
 const table='records',encoder=new TextEncoder();
 let conn;
 function database(){
  if(conn)return conn;
  conn=new Promise((resolve,reject)=>{
   const req=indexedDB.open('mrl-pair-device-v1',1);
   req.onupgradeneeded=()=>req.result.createObjectStore(table);
   req.onerror=()=>reject(req.error);
   req.onblocked=()=>reject(Error('请关闭旧版连接页面后重试'));
   req.onsuccess=()=>{
    const db=req.result;
    db.onversionchange=()=>{db.close();conn=null};
    db.onclose=()=>{conn=null};resolve(db)
   }
  }).catch(e=>{conn=null;throw e});
  return conn
 }
 async function io(write,operation){
  const db=await database();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(table,write?'readwrite':'readonly');
   const req=operation(tx.objectStore(table));
   tx.oncomplete=()=>resolve(req.result);
   tx.onabort=()=>reject(tx.error||Error('设备存储不可用'))
  })
 }
 const address=(role,key)=>role+':'+key;
 async function put(role,key,value){
  const ref=address(role,key),iv=crypto.getRandomValues(new Uint8Array(12));
  const wrapping=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(ref)},wrapping,encoder.encode(JSON.stringify(value)));
  await io(true,store=>store.put({iv,ciphertext,wrapping},ref))
 }
 async function get(role,key){
  const ref=address(role,key);
  const row=await io(false,store=>store.get(ref));if(!row)return null;
  const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:encoder.encode(ref)},row.wrapping,row.ciphertext);
  return JSON.parse(new TextDecoder().decode(body))
 }
 function remove(role,key){return io(true,store=>store.delete(address(role,key)))}
 async function keys(role){
  const prefix=address(role,'');
  const rows=await io(false,store=>store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff')));
  return rows.map(s=>s.slice(prefix.length))
 }
 async function available(){
  try{
   if(!window.indexedDB||!crypto.subtle)return false;
   const ref=crypto.randomUUID();
   await put('probe',ref,true);
   try{return await get('probe',ref)===true}finally{await remove('probe',ref)}
  }catch{return false}
 }
 return Object.freeze({available,put,get,keys,remove})
})();
