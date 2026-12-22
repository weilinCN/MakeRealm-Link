'use strict';
// All controls below are the original, live nodes from modal(). No HTML
// snapshots, serialized field values or copies of invitation material.
window.LinkSheets=(()=>{
 const paths={
  pin:'m14 3 7 7-2 1-4 4-.5 4-10-10L9 9l4-4 1-2ZM9.5 14.5 3 21',
  group:'M12 11a4 4 0 1 0-8 0a4 4 0 1 0 8 0M2 21v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1M18 4v8m-4-4h8',
  invite:'M3 5h18v5a2 2 0 1 0 0 4v5H3v-5a2 2 0 1 0 0-4V5ZM14 5v2m0 4v2m0 4v2',
  join:'M4 13a8 8 0 1 1 4 6l-5 2 1.2-5M9 11.5l2 2 4-4',
  folder:'M2 7a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM3 10h18',
  people:'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 4a4 4 0 0 1 0 8m2 3a5 5 0 0 1 3 5',
  agent:'M3 18 9 6l3 6 3-6 6 12m-12 0 3-6',
  lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm1 0V8a5 5 0 0 1 10 0v2m-5 4v3',
  layer:'M3 5h12v4H3ZM3 13h18v6H3Z',
  focus:'M4 9V4h5M4 15v5h5M20 9V4h-5m5 11v5h-5',
  window:'M5 18H3V4h18v6M10 13h11v7H10Z',
  settings:'M4 7h4m5 0h7M4 17h8m5 0h3M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  bell:'M18 9a6 6 0 1 0-12 0c0 5-3 5-3 8h18c0-3-3-3-3-8Zm-8 11a3 3 0 0 0 4 0',
  profile:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 20a8 6 0 0 1 16 0',
  home:'M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z',
  copy:'M9 8h10v13H9ZM5 16H4V3h10v1',
  link:'M10 14a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 4a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2'
 };
 const node=(tag,cls,text)=>{
  const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n
 };
 const box=(cls,...children)=>{
  const n=node('div',cls);n.append(...children.filter(Boolean));return n
 };
 function mark(key){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','ls-icon');path.setAttribute('d',paths[key]);svg.append(path);return svg
 }
 function choice(b,key,note){
  const caption=node('span','ls-caption');
  b.setAttribute('aria-label',b.textContent);
  caption.append(node('strong','',b.textContent),node('small','',note));
  b.replaceChildren(mark(key),caption);
  return b
 }
 function start(panel){
  const at=id=>panel.querySelector('#'+id);
  const lead=choice(at('make'),'group','邀请朋友和助理一起讨论');
  const others=box('ls-choices',
   choice(at('usecode'),'invite','通过代码或链接加入'),
   at('newRequest')&&choice(at('newRequest'),'join','由群主审核申请'),
   at('newProject')&&choice(at('newProject'),'folder','私下整理自己的群聊'));
  return box('ls-sheet ls-start',lead,others)
 }
 function form(panel,join){
  const field=panel.querySelector(join?'#invite':'#roomname');
  const label=field.closest('label'),note=panel.querySelector(':scope>p');
  const option=panel.querySelector('.secureOption'),button=panel.querySelector('#confirm');
  const line=box('ls-field',label);
  field.setAttribute('autocomplete','off');
  if(join){
   field.setAttribute('autocapitalize','none');field.setAttribute('spellcheck','false')
  }else{
   const count=node('span','ls-meter');
   const read=()=>{
    const n=Array.from(field.value.trim()).length;
    count.textContent=n+' / 64';count.classList.toggle('ls-over',n>64);
   };
   field.addEventListener('input',read);read();line.append(count)
  }
  if(option)option.prepend(mark('lock'));
  const info=box('ls-info',option,note);
  if(!option)info.prepend(mark(join?'invite':'people'));
  return box('ls-sheet ls-form',line,info,button)
 }
 // The quiet control changes its own text on click, so the icon is a separate
 // sibling and the original button retains the complete, accessible hit area.
 function menu(items){
  const top=box('ls-tools'),group=box('ls-list'),view=box('ls-list'),personal=box('ls-list');
  const groups=['群成员与邀请','群聊文件'];
  for(const b of items){
   const t=b.textContent;
   if(b.id==='groupAgents'||groups.includes(t)){
    b.prepend(mark(b.id==='groupAgents'?'agent':t===groups[0]?'people':'folder'));
    top.append(b);continue
   }
   const home=b.id==='backToHub',account=/个人资料|外观与设置/.test(t);
   const key=home?'home':b.id==='accessSettings'?'join':b.id==='quietRoom'?'bell':b.id==='pinRoom'?'pin':
    /个人资料/.test(t)?'profile':/设置/.test(t)?'settings':
    /悬浮窗/.test(t)?'window':/展开侧栏|专注/.test(t)?'focus':'layer';
   const target=home||account?personal:b.id==='accessSettings'?group:view;
   target.append(box('ls-action',mark(key),b))
  }
  return box('ls-sheet ls-menu',top,group.childElementCount&&group,view,personal)
 }
 function members(items){
  const desk=box('ls-sheet ls-members');
  const intro=box('ls-room');
  const controls=box('ls-invite'),security=box('ls-security'),roster=box('ls-roster');
  const add=items.find(n=>n.id==='groupAdmission');
  const summary=items.find(n=>n.matches('details.recap'));
  if(typeof active!=='undefined'&&active?.name){
   if(typeof avatar==='function')intro.append(avatar(active));
   intro.append(node('strong','ls-roomname',active.name))
  }
  if(add)intro.append(add);
  if(intro.childElementCount)desk.append(intro);
  if(summary)desk.append(summary);
  const rows=[];
  let exit;
  for(const n of items){
   if(n===add||n===summary)continue;
   if(n.matches('.row')&&n.querySelector('.avatar')){
    n.classList.add('ls-person');
    const label=n.querySelector('strong'),sep=label?.textContent.lastIndexOf(' · @')??-1;
    if(sep>0){
     const line=label.textContent;label.textContent=line.slice(0,sep);
     label.append(node('span','ls-id',line.slice(sep)))
    }
    rows.push(n);continue
   }
   if(n.matches('button.danger')){exit=n;continue}
   if(n.querySelector('#code')||controls.childElementCount){
    if(n.matches('.row'))Array.from(n.children).forEach((b,i)=>b.prepend(mark(i?'link':'copy')));
    if(n.matches('button'))n.classList.add('ls-reset');
    controls.append(n)
   }else security.append(n)
  }
  if(controls.childElementCount)desk.append(controls);
  if(security.childElementCount)desk.append(security);
  if(rows.length>8){
   const filter=node('input','ls-filter'),empty=node('p','ls-empty','没有找到匹配的成员');
   filter.type='search';filter.placeholder='搜索群成员';filter.setAttribute('aria-label',filter.placeholder);
   filter.autocomplete='off';empty.hidden=true;
   filter.oninput=()=>{
    const q=filter.value.trim().toLocaleLowerCase();
    for(const row of rows)row.hidden=!row.querySelector('strong').textContent.toLocaleLowerCase().includes(q);
    empty.hidden=rows.some(row=>!row.hidden)
   };
   roster.append(filter,empty)
  }
  roster.append(...rows);desk.append(roster);
  if(exit)desk.append(exit);
  return desk
 }
 function decorate(title,panel){
  const items=Array.from(panel.children);
  let sheet;
  if(panel.querySelector(':scope>#groupAgents'))sheet=menu(items);
  else if(title==='新对话'&&panel.querySelector('#make')&&panel.querySelector('#usecode'))sheet=start(panel);
  else if(((title==='创建群聊'&&panel.querySelector('#roomname'))||
           (title==='加入群聊'&&panel.querySelector('#invite')))&&panel.querySelector('#confirm'))
   sheet=form(panel,title==='加入群聊');
  else if(title.startsWith('群成员 · ')&&panel.querySelector('.row>.avatar'))sheet=members(items);
  if(!sheet)return;
  // Keep unknown future controls accessible without inspecting their values.
  for(const extra of items)if(extra.parentElement===panel)sheet.append(extra);
  panel.append(sheet);const dialog=panel.closest('dialog');if(dialog)dialog.scrollTop=0
 }
 return {decorate};
})();
