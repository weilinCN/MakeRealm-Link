'use strict';
const $ = id => document.getElementById(id);
const sites = new Map([
  ['https://gemini.google.com', 'Gemini'],
  ['https://claude.ai', 'Claude'],
  ['https://chat.deepseek.com', 'DeepSeek']
]);
const send = data => chrome.runtime.sendMessage(data);
const permission = origin => ({origins:[origin + '/*']});
let chats = [], busy = false, timeout;
function inform(message) {
  clearTimeout(timeout);
  $('status').textContent = message;
  timeout = setTimeout(() => $('status').textContent = '', 6500);
}
function sync() {
  $('bind').disabled = busy || !$('consent').checked || !$('pair').value || !$('chat').value;
}
function reset() {
  $('consent').checked = false;
  sync();
}
function options(id, rows, empty) {
  const select = $(id);
  select.replaceChildren(new Option(rows.length ? '请选择页面' : empty, ''));
  for (const row of rows) select.add(new Option(row.label, row.id));
  select.disabled = !rows.length;
}
async function refresh() {
  reset();
  const data = await send({op:'list'});
  if (!data || data.error) throw Error();
  chats = data.chats.filter(c => sites.has(c.origin));
  options('pair', data.pairs, '未找到已配对的连接台');
  options('chat', chats, '未找到已授权网站的对话');
  $('active').hidden = !data.bindings.length;
  $('bindings').replaceChildren();
  for (const [index, row] of data.bindings.entries()) {
    const li = document.createElement('li'), label = document.createElement('div');
    label.textContent = row.label || (row.provider + ' · 连接 ' + (index + 1));
    const state = document.createElement('small');
    state.textContent = row.status;
    label.append(state);
    const remove = document.createElement('button');
    remove.textContent = '解绑';
    remove.onclick = () => run(async () => {
      const res = await send({op:'remove', id:row.id});
      inform(res.ok ? '已解除绑定' : res.error || '未能解绑');
    });
    li.append(label, remove);
    $('bindings').append(li);
  }
  for (const button of $('providers').children) {
    const origin = button.dataset.origin;
    const allowed = await chrome.permissions.contains(permission(origin));
    button.toggleAttribute('data-granted', allowed);
    button.disabled = allowed;
    button.textContent = sites.get(origin) + (allowed ? ' · 已允许' : '');
  }
}
async function run(action) {
  if (busy) return;
  busy = true;
  document.querySelector('main').inert = true;
  sync();
  try {
    if (action) await action();
    await refresh();
  } catch {
    options('pair', [], '等待刷新');
    options('chat', [], '等待刷新');
    inform('操作未确认，请刷新列表并检查扩展权限。');
  } finally {
    document.querySelector('main').inert = false;
    busy = false;
    reset();
  }
}
for (const [origin, name] of sites) {
  const button = document.createElement('button');
  button.textContent = name;
  button.dataset.origin = origin;
  button.onclick = () => run(async () => {
    const ok = await chrome.permissions.request(permission(origin));
    inform(ok ? name + ' 已允许访问，请选择具体对话' : '未授予网站权限');
  });
  $('providers').append(button);
}
$('pair').onchange = $('chat').onchange = reset;
$('consent').onchange = sync;
$('refresh').onclick = () => run();
document.querySelector('form').onsubmit = event => {
  event.preventDefault();
  const chat = chats.find(c => c.id === $('chat').value);
  const pair = $('pair').value;
  if (!chat || !pair || !$('consent').checked) return;
  run(async () => {
    if (!await chrome.permissions.request(permission(chat.origin))) return inform('未授予网站权限');
    const res = await send({op:'bind', pair, chat:chat.id, consent:true});
    inform(res.ok ? '已绑定，等待群内点名' : res.error || '未能绑定');
  });
};
run();
