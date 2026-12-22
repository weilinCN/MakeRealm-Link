// Offline MV3 contract test. No browser profile, URL request or credential.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../extension/' + path, import.meta.url));
const manifest = JSON.parse(read('manifest.json'));
const script = read(manifest.background.service_worker).toString();
const target = 'https://makerealm-link.pristinechant1.chatgpt.site/?window=chat';
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['storage']);
assert.deepEqual(manifest.commands, {_execute_action:{}});
assert.equal(manifest.incognito, 'not_allowed');
for (const key of ['content_scripts', 'host_permissions', 'optional_host_permissions',
  'optional_permissions', 'externally_connectable', 'web_accessible_resources']) {
  assert.equal(key in manifest, false);
}
assert.equal(manifest.action.default_popup, undefined);
const ico = read('../Link.ico');
for (const [size, file] of Object.entries({...manifest.icons, ...manifest.action.default_icon})) {
  const b = read(file);
  assert.equal(b.readUInt32BE(16), Number(size));
  assert.equal(b.readUInt32BE(20), Number(size));
  let original;
  for (let i=0; i<ico.readUInt16LE(4); i++) {
    const p = 6 + 16*i;
    if (ico[p] === Number(size)) {
      const offset = ico.readUInt32LE(p+12);
      original = ico.subarray(offset, offset + ico.readUInt32LE(p+8));
    }
  }
  assert.deepEqual(b, original);
}

function event() {
  let fn;
  return {addListener(cb) { fn = cb; }, fire(...args) { return fn(...args); }};
}
function browser() {
  return {store:{}, opened:[], focused:[], win:new Map(), next:10, badge:''};
}
function install(b) {
  const tabs = {onRemoved:event(), onUpdated:event(), onReplaced:event(), onDetached:event()};
  const windows = {
    onRemoved:event(),
    async create(opts) {
      if (b.block) throw Error('blocked');
      b.opened.push(structuredClone(opts));
      const id = ++b.next, tabId = id + 100;
      const tab = {id:tabId, windowId:id, active:true, status:'loading'};
      const win = {id, type:'popup', incognito:false, tabs:[tab]};
      b.win.set(id, win);
      tabs.onUpdated.fire(tabId, {status:'loading'});
      if (!b.slow) {
        tab.status='complete';
        tabs.onUpdated.fire(tabId, {status:'complete'});
      }
      return b.noTabs ? {id, type:'popup'} : win;
    },
    async get(id) {
      b.duringGet?.();
      if (!b.win.has(id)) throw Error('gone');
      return b.win.get(id);
    },
    async update(id, changes) {
      if (b.failFocus) throw Error('closed');
      b.focused.push([id, structuredClone(changes)]);
      return b.win.get(id);
    }
  };
  const action = {onClicked:event(), async setBadgeText(opts) { b.badge = opts.text; }};
  const session = {
    async get() { return structuredClone(b.store); },
    async set(data) { Object.assign(b.store, structuredClone(data)); },
    async remove(key) { delete b.store[key]; }
  };
  const ctx = vm.createContext({chrome:{windows, tabs, action, storage:{session}}});
  vm.runInContext(script, ctx, {filename:'worker.js'});
  const idle = () => vm.runInContext('queue',ctx);
  return {windows, tabs, idle, async click() { await action.onClicked.fire(); await idle(); }};
}

{
  const b = browser();
  let api = install(b);
  await Promise.all([api.click(), api.click(), api.click()]);
  assert.deepEqual(b.opened, [{url:target, type:'popup', width:432, height:688, focused:true}]);
  assert.deepEqual(b.store, {chatWindow:{windowId:11,tabId:111}});
  // Simulate a service worker restart. Other window events must have no effect.
  api = install(b);
  api.tabs.onUpdated.fire(999, {status:'loading'});
  api.windows.onRemoved.fire(21);
  await api.click();
  assert.deepEqual(b.focused, [[11,{focused:true}]]);
  b.win.get(11).state = 'minimized';
  await api.click();
  assert.deepEqual(b.focused[1], [11,{focused:true,state:'normal'}]);
  assert.equal(b.opened.length, 1);
  api.tabs.onUpdated.fire(111,{status:'loading'});
  api.tabs.onUpdated.fire(111,{status:'complete'});
  await api.idle();
  assert.deepEqual(b.store,{});
  await api.click();
  api.windows.onRemoved.fire(11); // late close of the old window
  await api.idle();
  assert.deepEqual(b.store, {chatWindow:{windowId:12,tabId:112}});
  assert.equal(b.opened.length,2);
  assert.equal(b.focused.length,2);
}
for (const invalidate of [
  (b,a) => a.windows.onRemoved.fire(11),
  (b,a) => a.tabs.onRemoved.fire(111),
  (b,a) => a.tabs.onDetached.fire(111),
  (b,a) => a.tabs.onReplaced.fire(456,111),
  (b,a) => a.tabs.onUpdated.fire(111,{discarded:true}),
  (b,a) => { b.duringGet = () => a.tabs.onUpdated.fire(111,{status:'loading'}); },
  b => { b.win.delete(11); },
  b => { b.win.get(11).incognito = true; },
  b => { b.win.get(11).type = 'normal'; },
  b => { b.win.get(11).tabs.push({id:112}); },
  b => { b.win.get(11).tabs[0].active = false; },
  b => { b.win.get(11).tabs[0].id = 800; },
  b => { b.win.get(11).tabs[0].windowId = 18; },
  b => { b.win.get(11).tabs[0].status = 'loading'; },
  b => { b.failFocus = true; },
]) {
  const b=browser(), a=install(b);
  await a.click();
  invalidate(b,a);
  await a.click();
  assert.equal(b.focused.length,0);
  assert.equal(b.opened.length,2);
  assert.equal(b.opened[1].url,target);
  assert.equal(b.store.chatWindow.windowId,12);
}
{
  const b=browser(), a=install(b);
  b.noTabs=true;
  b.slow=true;
  await a.click();
  await a.click();
  assert.equal(b.opened.length,1);
  assert.deepEqual(b.store,{});
  b.win.get(11).tabs[0].status='complete';
  a.tabs.onUpdated.fire(111,{status:'complete'});
  await a.click();
  assert.equal(b.focused.length,1);
}
{
  const b=browser(), a=install(b);
  b.block=true;
  await a.click();
  assert.equal(b.badge,'!');
  b.block=false;
  await a.click();
  assert.equal(b.badge,'');
  assert.equal(b.opened.length,1);
}
console.log('PASS · MV3 permissions, original icons, popup, repeat and restart, focus, navigation, stale IDs and recovery');
