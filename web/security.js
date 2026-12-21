'use strict';
// Authenticator codes, passkeys and hosted identity use the same account.
const Identity=(()=>{
 let features={},linkAfter=false;
 const secret=(label='动态验证码',id='totp')=>{
  const l=field(label,id,'6 位数字'),i=l.lastChild;
  i.inputMode='numeric';i.maxLength=6;i.pattern='[0-9]{6}';i.autocomplete='one-time-code';i.required=true;
  return l
 };
 const factor=data=>data.totpEnabled?[secret()]:[];
 const subject=()=>secretField('当前密码','currentPassword');
 function finish(data){
  if(!data?.user)throw Error('本次登录未完成');
  dlg.close();start(data);authEvents?.postMessage('changed')
 }
 async function login(data,form,path='login'){
  if(data.needsLink){
   linkAfter=true;$('#socialHint').hidden=false;$('#access h1').textContent='关联你的账号';
   $('#intro').textContent='登录已有账号，或选择注册。确认后即可用 ChatGPT 登录。';return
  }
  const done=async(data,totp)=>{
   if(linkAfter&&form.password){
    if(totp){
     finish(data);linkAfter=false;$('#socialHint').hidden=true;
     toast('已登录。请从账号与安全中使用下一组动态码关联 ChatGPT。');return
    }
    try{await api('chatgpt/bind',{password:form.password});toast('ChatGPT 已关联')}
    catch(e){toast('已登录，关联未完成。'+e.message)}
    linkAfter=false;$('#socialHint').hidden=true
   }
   finish(data)
  };
  if(!data.requiresTotp)return done(data);
  secureForm('两步验证','请输入验证器应用中的 6 位动态码。',[secret()],'验证并登录',async v=>{
   await done(await api(path,{...form,totp:v.totp}),true)
  })
 }
 function prepareLink(a,mode){
  a.href='/signin-with-chatgpt?return_to='+encodeURIComponent('/?identity='+mode);a.target='_top';
  a.setAttribute('data-oai-siwc-button','');
  a.addEventListener('click',e=>{
   try{
    sessionStorage.setItem('mrl-once',JSON.stringify({until:Date.now()+600000,mode,invite:joining,remember:$('#remember').checked}))
   }catch{e.preventDefault();toast('请允许使用当前标签页的临时存储')}
  })
 }
 async function init(){
  if(!cloud)return;
  const pass=$('#passLogin'),chat=$('#socialLogin');
  pass.hidden=!window.MRLPasskeys?.available();chat.hidden=!window.MRL_SIWC;
  pass.onclick=guarded(pass,async()=>finish(await MRLPasskeys.login()));
  if(window.MRL_SIWC)prepareLink(chat,'login');
  $('#socialHint button').onclick=()=>{linkAfter=false;$('#socialHint').hidden=true;auth(false)};
  try{features=await api('features')}catch{}
 }
 async function returned(){
  const mode=new URL(location.href).searchParams.get('identity');
  if(!window.MRL_SIWC||!mode)return;
  history.replaceState(null,'','/');
  let intent;
  try{intent=JSON.parse(sessionStorage.getItem('mrl-once'));sessionStorage.removeItem('mrl-once')}catch{}
  if(!intent||intent.mode!==mode||Date.now()>intent.until)return toast('此登录请求已过期，请重新操作。');
  joining=intent.invite||'';
  if(me){
   if(mode==='bind'){ $('#prefs').click();await accountSecurity();if(dlg.open)$('#linkChatGPT')?.click() }
   return
  }
  if(mode!=='login')return toast('请先登录 MakeRealm，再关联 ChatGPT。');
  const form={remember:!!intent.remember};
  await login(await api('chatgpt/login',form),form,'chatgpt/login')
 }
 function totp(data){
  if(data.totpEnabled){
   secureForm('关闭两步验证','关闭后，密码和 ChatGPT 登录都不再需要动态码。',[subject(),secret()],'确认关闭',async v=>{
    await api('account/totp/disable',{password:v.currentPassword,totp:v.totp});await accountSecurity()
   });return
  }
  secureForm('开启两步验证','先保存恢复码。开启后密码和 ChatGPT 登录需动态码，通行密钥使用设备验证。其他设备将退出。',[subject()],'继续',async(v,visible)=>{
   const password=v.currentPassword;
   const setup=await api('account/totp/start',{password});if(!visible())return;
   const canvas=el('canvas','','otpCanvas'),side=Math.sqrt(setup.pixels.length);
   canvas.width=canvas.height=(side+8)*5;const g=canvas.getContext('2d');
   g.fillStyle='white';g.fillRect(0,0,canvas.width,canvas.height);g.fillStyle='#121214';
   for(let i=0;i<setup.pixels.length;i++)if(setup.pixels[i]==='1')g.fillRect((4+i%side)*5,(4+Math.floor(i/side))*5,5,5);
   const alt=el('details');alt.append(el('summary','无法扫码？手动输入密钥'),el('code',setup.secret,'recoveryValue'));
   secureForm('连接验证器','用验证器应用扫描二维码。密钥仅供你本人使用。',[canvas,alt,secret()],'验证并开启',async n=>{
    await api('account/totp/enable',{password,totp:n.totp});await accountSecurity();toast('两步验证已开启')
   })
  })
 }
 function email(data){
  const l=field('邮箱地址','email','输入你的邮箱');l.lastChild.type='email';l.lastChild.required=true;
  secureForm('绑定邮箱','验证通过后可用于找回账号。',[l,subject(),...factor(data)],'发送验证码',async(v,visible)=>{
   await api('account/email/start',{email:v.email,password:v.currentPassword,totp:v.totp});if(!visible())return;
   secureForm('验证邮箱','请输入邮件中的验证码。',[secret('邮箱验证码','code')],'确认绑定',async d=>{
    await api('account/email/verify',{code:d.code});await accountSecurity()
   })
  })
 }
 function forgot(original){
  if(!features.emailAvailable)return original();
  modal('找回账号',button('使用恢复码',original),button('使用已验证的邮箱',()=>{
   const f=field('邮箱地址','email','绑定的邮箱');f.lastChild.type='email';f.lastChild.required=true;
   secureForm('找回账号','请输入已验证的邮箱地址。',[f],'发送验证码',async(v,visible)=>{
    await api('email/start',{email:v.email});if(!visible())return;
    const t=secret('动态码（启用两步验证时必填）');t.lastChild.required=false;
    secureForm('重置密码','若邮箱已绑定，将收到一封有效期 10 分钟的验证码邮件。重置将退出所有设备并解除通行密钥和 ChatGPT 关联。',[secret('邮箱验证码','code'),t,...replacements()],'确认重置',async d=>{
     await api('email/reset',{email:v.email,code:d.code,totp:d.totp,newPassword:d.newPassword});
     signedOut('密码已重置，请重新登录。')
    })
   })
  }))
 }
 function devices(data){
  const rows=data.devices.map(d=>{
   const desc=el('div','','grow');desc.append(el('strong',d.device),el('small',(d.created?new Date(d.created*1000).toLocaleDateString()+' 登录':'既有会话')+' · '+new Date(d.expires*1000).toLocaleDateString()+' 到期'));
   return row(desc,d.current?el('small','当前设备'):button('退出',()=>confirmAction('退出这台设备？',d.device,async()=>{
    await api('account/device',{id:d.id});await accountSecurity()
   }),'','danger'))
  });
  modal('登录设备',...rows,button('返回账号与安全',accountSecurity))
 }
 async function link(data){
  const info=await api('chatgpt/status');
  const disconnect=info.linked;
  if(!disconnect&&!info.connected){
   const a=el('a','使用 ChatGPT 继续','identityLink');prepareLink(a,'bind');
   return modal('关联 ChatGPT',el('p','前往官方页面验证 ChatGPT 身份，再返回这里确认。'),a)
  }
  secureForm(disconnect?'解除 ChatGPT 关联':'关联 ChatGPT',disconnect?'解除后仍可使用密码或通行密钥。':'将当前浏览器已验证的 ChatGPT 身份关联至 '+data.username+'。只用于登录，不会导入对话。',[subject(),...factor(data)],disconnect?'确认解除':'确认关联',async v=>{
   await api('chatgpt/'+(disconnect?'unlink':'bind'),{password:v.currentPassword,totp:v.totp});await accountSecurity();toast(disconnect?'已解除关联':'ChatGPT 已关联')
  })
 }
 function extras(data){
  if(!cloud)return [];
  const controls=[];
  const item=(name,status,id,fn)=>{
   const b=button(name,guardedProxy,id,'settingRow');b.append(el('small',status));
   function guardedProxy(){return guarded(b,fn)()}
   controls.push(b)
  };
  if(data.totpAvailable||data.totpEnabled)item('两步验证',data.totpEnabled?'已开启':'验证器应用','twoFactor',()=>totp(data));
  if(window.MRLPasskeys)item('通行密钥','面容或指纹','passkeys',()=>MRLPasskeys.manage());
  if(window.MRL_SIWC)item('ChatGPT','管理关联','linkChatGPT',()=>link(data));
  if(data.emailAvailable)item('找回邮箱',data.email||'去绑定','verifyEmail',()=>email(data));
  if(data.devices)item('登录设备',data.sessions+' 个会话','showDevices',()=>devices(data));
  return controls
 }
 return {init,returned,login,forgot,extras,factor}
})();
