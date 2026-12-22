'use strict';

// No host, tabs, scripting or activeTab permission. Never enumerate windows,
// read page data or change the address of an existing tab.
const TARGET = 'https://makerealm-link.pristinechant1.chatgpt.site/?window=chat';
const KEY = 'chatWindow';
const validId = id => Number.isSafeInteger(id) && id > 0;
let known; // undefined before the first storage read, null when untracked
let pending;
let activation;
let queue = Promise.resolve();

// A close or navigation can arrive while windows.create() is still resolving.
// Serialize those events so they cannot accidentally clear a newer window.
function serial(task) {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
}

async function current() {
  if (known === undefined) {
    known = null;
    try {
      const pair = (await chrome.storage.session.get(KEY))[KEY];
      if (validId(pair?.windowId) && validId(pair.tabId)) known = pair;
    } catch { /* Storage unavailable: only reuse this worker's live window. */ }
  }
  return known;
}

async function remember(pair) {
  known = pair;
  try {
    if (pair) await chrome.storage.session.set({[KEY]: pair});
    else await chrome.storage.session.remove(KEY);
  } catch { /* A toolbar action can still open a fresh window. */ }
}

function observe(field, id, status) {
  if (status !== 'complete' && known?.[field] === id) known.stale = true;
  serial(async () => {
    if (pending?.[field] === id) {
      if (status === 'loading' && !pending.loading) {
        pending.loading = true;
        return;
      }
      const {windowId, tabId} = pending;
      pending = null;
      if (status === 'complete') await remember({windowId, tabId});
      return;
    }
    if (status !== 'complete' && (await current())?.[field] === id) await remember(null);
  });
}

chrome.windows.onRemoved.addListener(id => observe('windowId', id));
chrome.tabs.onRemoved.addListener(id => observe('tabId', id));
chrome.tabs.onDetached.addListener(id => observe('tabId', id));
chrome.tabs.onReplaced.addListener((added, removed) => observe('tabId', removed));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.discarded) observe('tabId', id);
  else if (change.status === 'loading' || change.status === 'complete') {
    observe('tabId', id, change.status);
  }
});

function onlyTab(win, id) {
  if (win?.id !== id || win.incognito || win.type !== 'popup' || win.tabs?.length !== 1) return;
  const tab = win.tabs[0];
  if (validId(tab?.id) && tab.windowId === id && tab.active && !tab.discarded) return tab;
}

async function openChat() {
  const old = await current();
  if (old) {
    try {
      const win = await chrome.windows.get(old.windowId, {populate: true});
      const tab = onlyTab(win, old.windowId);
      if (!old.stale && tab?.id === old.tabId && tab.status === 'complete') {
        const changes = {focused: true};
        if (win.state === 'minimized') changes.state = 'normal';
        await chrome.windows.update(old.windowId, changes);
        return;
      }
    } catch { /* The window can disappear between get and update. */ }
    await remember(null);
  }

  // Coalesce quick repeat clicks while the first page is still starting.
  if (pending && Date.now() - pending.opened < 1500) return;
  pending = null;
  const created = await chrome.windows.create({
    url: TARGET, type: 'popup', width: 432, height: 688, focused: true
  });
  if (!validId(created?.id)) throw new Error('No window');
  const win = created.tabs ? created : await chrome.windows.get(created.id, {populate: true});
  const tab = onlyTab(win, created.id);
  // Until the initial load completes we don't trust this window for reuse.
  if (tab) pending = {windowId: created.id, tabId: tab.id, opened: Date.now()};
}

function activate() {
  if (activation) return activation;
  activation = serial(openChat).then(
    () => chrome.action.setBadgeText({text: ''}),
    () => chrome.action.setBadgeText({text: '!'})
  ).catch(() => {}).finally(() => { activation = null; });
  return activation;
}

// The optional _execute_action keyboard command follows this same path.
chrome.action.onClicked.addListener(activate);
