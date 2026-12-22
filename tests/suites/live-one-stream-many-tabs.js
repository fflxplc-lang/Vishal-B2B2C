/* SEVERAL BOSS TABS OPEN: SAVES STILL GO OUT AT ONCE (11-12-2026).

   Reported: "Saving…" stayed in the corner for minutes — more than five — after every step, on a
   client's page. boss.finowise.com is served over HTTP/1.1, where a browser opens at most six
   connections to one site, shared by every tab of it. Each BOSS tab held one of them open for good
   (the live-update stream), so with a few tabs open nothing was left for the saves themselves: they
   waited in the browser's queue until a tab was closed, and the server, which answers a save in a
   tenth of a second, never even saw them.

   Now one tab in the browser holds the stream and passes what it hears to the others, so the number
   of tabs no longer eats into the connections. All in one browser profile here, as in the office;
   the test server is HTTP/1.1, as the live one is. Synthetic data only. */
const {suite} = require('../lib/harness');
const ready = require('../lib/ready');
const signIn = require('../lib/signin');

const TABS = 7;                 // this page plus six more: more than a browser's six connections
suite(async t => {
  /* one browser profile, as one person's Chrome is: its tabs share its six connections */
  const ctx = await t.page.context().browser().newContext({viewport: {width: 1300, height: 850}});
  const pages = [];
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('no answer in ' + ms / 1000 + ' s')), ms))]);
  const streamsOpen = () => Promise.all(pages.map(p => p.isClosed() ? false : within(p.evaluate(() => !!live.src), 5000).catch(() => false)))
    .then(a => a.filter(Boolean).length);

  await t.step(TABS + ' BOSS tabs open in one browser, each signed in and drawn', async () => {
    for(let i = 0; i < TABS; i++){
      const p = await ctx.newPage();
      p.on('dialog', d => d.accept().catch(() => {}));
      if(!i) await signIn(p, t.base);
      /* a tab that cannot load at all (no connection free) is the old fault itself */
      await p.goto(t.url('/'), {waitUntil: 'domcontentloaded', timeout: 20000}).catch(() => {});
      await ready(p, 20000);
      pages.push(p);
    }
    await t.wait(2500);
    const up = await Promise.all(pages.map(p => within(p.evaluate(() => typeof appBooted !== 'undefined' && appBooted), 5000).catch(() => false)));
    if(up.filter(Boolean).length !== TABS) throw new Error('only ' + up.filter(Boolean).length + ' of ' + TABS + ' tabs came up');
    return TABS + ' tabs up';
  });

  await t.step('one live stream for the whole browser, not one per tab', async () => {
    await t.wait(1500);
    const n = await streamsOpen();
    if(n !== 1) throw new Error(n + ' tabs each hold a live stream open (each takes one of the browser\'s six connections)');
    return '1 stream';
  });

  let id = null;
  await t.step('a save from a tab finishes in seconds, and "Saving…" clears', async () => {
    const r = await within(pages[1].evaluate(async () => {
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Many Tabs Client', mobile: '9876500311', rmName: currentUser, createdAt: now, createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c);
      const t0 = Date.now();
      const done = await Promise.race([save('clients').then(() => 'saved'), new Promise(r => setTimeout(() => r('stuck'), 15000))]);
      return {done, ms: Date.now() - t0, id: c.id, inFlight: sync.inFlight};
    }), 25000);
    id = r.id;
    if(r.done !== 'saved') throw new Error('the save was still waiting after 15 s (in flight: ' + r.inFlight + ')');
    if(r.ms > 8000) throw new Error('the save took ' + r.ms + ' ms');
    await pages[1].waitForTimeout(300);
    const badge = await pages[1].evaluate(() => { const el = document.getElementById('syncStatus'); return el ? el.getAttribute('data-state') : ''; });
    if(badge === 'saving') throw new Error('the corner still says Saving…');
    return 'saved in ' + r.ms + ' ms, corner: ' + (badge || 'clear');
  });

  await t.step('the other tabs hear about it through the shared stream', async () => {
    const other = pages[3];
    await other.waitForFunction((id) => DB.clients.some(c => c && c.id === id), id, {timeout: 8000, polling: 100}).catch(() => {});
    const has = await other.evaluate((id) => DB.clients.some(c => c && c.id === id), id);
    if(!has) throw new Error('another tab never received the new client');
    return 'tab 4 holds it';
  });

  await t.step('the tab holding the stream is closed: another takes it over', async () => {
    let holder = -1;
    for(let i = 0; i < pages.length; i++) if(await pages[i].evaluate(() => !!live.src)) { holder = i; break; }
    if(holder < 0) throw new Error('no tab holds the stream');
    const gone = pages.splice(holder, 1)[0];
    await gone.close();
    const actor = pages[0], watcher = pages[pages.length - 1];
    let n = 0;
    for(let k = 0; k < 40 && n !== 1; k++){ await actor.waitForTimeout(250); n = await streamsOpen(); }
    if(n !== 1) throw new Error(n + ' streams after the holder closed');
    const r = await actor.evaluate(async (id) => {
      await liveRefresh(['clients']);
      const c = DB.clients.find(x => x && x.id === id); c.city = 'Varanasi';
      const t0 = Date.now();
      const done = await Promise.race([save('clients').then(() => 'saved'), new Promise(r => setTimeout(() => r('stuck'), 15000))]);
      return {done, ms: Date.now() - t0};
    }, id);
    if(r.done !== 'saved') throw new Error('a save after the hand-over was stuck');
    await watcher.waitForFunction((id) => (DB.clients.find(c => c && c.id === id) || {}).city === 'Varanasi', id, {timeout: 8000, polling: 100}).catch(() => {});
    const city = await watcher.evaluate((id) => (DB.clients.find(c => c && c.id === id) || {}).city, id);
    if(city !== 'Varanasi') throw new Error('after the hand-over another tab did not hear the change');
    return 'taken over; save ' + r.ms + ' ms, heard in another tab';
  });

  await ctx.close().catch(() => {});
});
