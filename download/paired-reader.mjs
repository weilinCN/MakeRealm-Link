// Attach to ONE visitor tab already controlled by the original Agent.
// The host supplies an isolated text-only reply function. No model switching,
// chat history, pairing credentials, external relay or background daemon.
import { randomUUID } from 'node:crypto';

const origin = 'https://makerealm-link.pristinechant1.chatgpt.site';
const active = new WeakSet();

export async function watchPairedAssistant(page, answer, { drafts = false } = {}) {
  const address = page.url();
  if (!address.startsWith(origin + '/connect#resume=') ||
      !/^#resume=[a-f0-9]{64}$/.test(new URL(address).hash) ||
      typeof answer !== 'function' || active.has(page)) {
    throw Error('Use a single approved, persistent Link visitor tab and a text responder.');
  }
  const name = 'linkReader_' + randomUUID().replaceAll('-', '');
  const api = drafts ? 'onRequest' : 'onMention';
  const current = () => active.has(page) && !stopped && !page.isClosed() && page.url() === address;
  let stopped = false, pending, version = 0;
  const abort = () => { pending?.controller.abort(); pending = null; };
  const navigation = frame => {
    if (frame !== page.mainFrame()) return;
    version++; abort();
    if (!current()) void stop();
  };
  async function install() {
    if (!current()) return;
    const generation = version;
    await page.evaluate(({name,api,generation}) => {
      if (!window.MakeRealmLink || window[name+'Stop']) return;
      window[name+'Stop'] = window.MakeRealmLink[api](async ({text,deadline,signal,delivery}) => {
        if (signal.aborted) return null;
        const id = crypto.randomUUID();
        const cancel = () => window[name]({id,generation,cancel:true}).catch(()=>{});
        signal.addEventListener('abort', cancel, {once:true});
        try {
          return await window[name]({id,generation,text,deadline,delivery});
        } finally { signal.removeEventListener('abort',cancel); }
      });
    }, {name,api,generation});
  }
  const loaded = () => { if (current()) install().catch(()=>stop()); };
  async function stop() {
    if (stopped) return;
    stopped = true; abort(); active.delete(page);
    page.off('framenavigated', navigation);
    page.off('domcontentloaded', loaded);
    page.off('close', stop);
    if (!page.isClosed() && page.url() === address) {
      await page.evaluate(n=>{window[n+'Stop']?.();delete window[n+'Stop'];}, name).catch(()=>{});
    }
  }
  active.add(page);
  try {
    await page.exposeBinding(name, async ({frame}, data) => {
      if (!current() || frame !== page.mainFrame() || frame.url() !== address ||
          !data || data.generation !== version || typeof data.id !== 'string') return null;
      if (data.cancel) {
        if (pending?.id === data.id) abort();
        return null;
      }
      const {text,deadline,delivery,id} = data;
      if (pending || typeof text !== 'string' || !text.trim() || text.length>9000 ||
          !Number.isSafeInteger(deadline) || (delivery!=='reply' && !(drafts && delivery==='draft'))) return null;
      const remaining = Math.min(89000,deadline-Date.now()-500);
      if (remaining < 1) return null;
      const controller = new AbortController();
      const job = pending = {controller,id};
      const timer = setTimeout(()=>controller.abort(),remaining);
      try {
        const result = await Promise.race([
          Promise.resolve().then(()=>answer(text,{signal:controller.signal,deadline,delivery})),
          new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}))
        ]);
        return current() && job===pending && !controller.signal.aborted &&
          typeof result==='string' && result.trim().length<=4000 ? result.trim() : null;
      } catch { return null; }
      finally { clearTimeout(timer); if (pending===job) pending=null; }
    });
    page.on('framenavigated',navigation);
    page.on('domcontentloaded',loaded);
    page.on('close',stop);
    await page.waitForFunction(()=>!!window.MakeRealmLink,{},{timeout:10000});
    if (!current()) throw Error('The connection changed.');
    await install();
    return stop;
  } catch {
    await stop();
    throw Error('Could not attach to the authorized Link tab.');
  }
}
