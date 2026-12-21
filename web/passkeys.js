// Uses native WebAuthn JSON methods. Load as a same-origin classic script with app.js.
(() => {
 'use strict';
 const available = () => !!(window.isSecureContext && window.PublicKeyCredential?.parseCreationOptionsFromJSON &&
  window.PublicKeyCredential?.parseRequestOptionsFromJSON && window.PublicKeyCredential?.prototype?.toJSON &&
  navigator.credentials?.create && navigator.credentials?.get);
 const unavailable = '此环境暂不支持通行密钥。请在新版 Edge、Chrome 或 Safari 中打开同一网站，或使用密码。';
 async function ceremony(register,options){
  if(!available())throw Error(unavailable);
  try {
   const credential=register?
    await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)}):
    await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options)});
   if(!credential)throw Error();
   return credential.toJSON()
  } catch(e){
   if(e.name==='InvalidStateError')throw Error('该设备已保存此账号的通行密钥。');
   if(e.name==='NotAllowedError'||e.name==='AbortError')throw Error('验证已取消或超时。可重试，或使用密码登录。');
   throw Error(unavailable)
  }
 }
 async function login(){
  if(!available())throw Error(unavailable);
  const remember=document.querySelector('#remember')?.checked===true;
  const options=await api('passkeys/login',{});
  const credential=await ceremony(false,options);
  if(me)throw Error('账号状态已变化，请刷新后重试。');
  return api('passkeys/verify',{challenge:options.challenge,credential,remember})
 }
 async function manage(){
  const before=me?.id;
  const {keys,totp}=await api('passkeys/list');
  if(!dlg.open||before!==me?.id)return;
  function confirm(key){
   const fields=[secretField('当前密码','currentPassword')];
   if(totp){
    const otp=secretField('验证器动态码','passkeyOtp','one-time-code','输入 6 位动态码');
    otp.lastChild.inputMode='numeric';fields.push(otp)
   }
   secureForm(key?'移除通行密钥':'添加通行密钥',
    key?'移除后，这枚密钥将不能再登录本账号。设备中保留的副本需自行删除。':
    '验证身份后，按设备提示使用 Windows Hello、指纹、面容或屏幕锁定。',fields,
    key?'确认移除':'继续验证',async(v,visible)=>{
     const proof={password:v.currentPassword,totp:v.passkeyOtp?.trim()};
     if(key)await api('passkeys/delete',{...proof,id:key.id});
     else{
      const options=await api('passkeys/register',proof);
      if(!visible())return;
      const credential=await ceremony(true,options);
      if(!visible())return;
      await api('passkeys/bind',{challenge:options.challenge,credential})
     }
     if(visible()){await manage();toast(key?'通行密钥已移除':'通行密钥已添加')}
    })
  }
  const fmt=n=>new Date(n*1000).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'});
  const nodes=[el('p',available()?'通过设备解锁验证身份。生物识别信息不会传到本站。':unavailable)];
  for(const key of keys){
   const item=el('div','','grow');item.append(el('strong','通行密钥 · '+key.id.slice(-6)),
    el('p','添加于 '+fmt(key.created)),el('p',key.last_used?'最近使用 '+fmt(key.last_used):'尚未使用'));
   nodes.push(row(item,button('移除',()=>confirm(key),'','danger')))
  }
  if(!keys.length)nodes.push(el('p','此账号还没有绑定通行密钥。'));
  if(available()&&keys.length<8)nodes.push(button('添加通行密钥',()=>confirm(null),'addPasskey','primary'));
  modal('通行密钥',...nodes)
 }
 window.MRLPasskeys=Object.freeze({login,manage,available})
})();
