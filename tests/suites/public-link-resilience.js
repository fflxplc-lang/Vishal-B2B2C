/* A CLIENT'S LINK STAYS THE CLIENT'S PAGE, AND ITS SUBMIT SURVIVES A DROPPED CONNECTION (04-12-2026).
   Synthetic data only. Two reports, both seen before:
   1. A staff member opened a form link (?doc=) in their own browser and got the CRM's Dashboard, under
      the RM's name, "Nothing on the dashboard is open to you". A pushed reminder clicked meanwhile made
      the service worker hand "open this screen" to that tab, and the page drew the CRM from the one
      record it held. sw.js now passes such tabs over, and render/navigate/Ctrl+K do nothing there.
   2. "Failed to fetch — at publicSave" in red over a filled-in form. A request that gets no answer is
      now tried again for about half a minute; if it never gets one the client is told in words, the
      page forgets what it had not sent, and pressing Submit again stores one submission, not two. */
const {suite} = require('../lib/harness');
const fs = require('fs'), path = require('path'), vm = require('vm');

suite(async t => {
  await t.home();

  await t.step('sw.js: a reminder click never goes to a ?doc= or ?support= tab', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');
    const run = async (urls) => {
      const handlers = {}, posted = [], opened = [];
      const tabs = urls.map(u => ({url: u, focus: async () => {}, postMessage: (m) => posted.push(u)}));
      const self = {location: {origin: 'https://boss.test'}, addEventListener: (n, f) => { handlers[n] = f; },
        clients: {matchAll: async () => tabs, openWindow: async (u) => { opened.push(u); }, claim: async () => {}},
        registration: {showNotification: async () => {}, getNotifications: async () => []}, skipWaiting: () => {}};
      vm.runInNewContext(src, {self, URL, setTimeout, Promise, console});
      let wait;
      handlers.notificationclick({notification: {close() {}, data: {url: '/?view=dwt'}}, waitUntil: (p) => { wait = p; }});
      await wait;
      return {posted, opened};
    };
    const a = await run(['https://boss.test/?doc=DOC-ZZ1', 'https://boss.test/?view=lms']);
    if(a.posted.join() !== 'https://boss.test/?view=lms') throw new Error('went to ' + JSON.stringify(a));
    const b = await run(['https://boss.test/?doc=DOC-ZZ1', 'https://boss.test/?support=SUP-ZZ']);
    if(b.posted.length || b.opened.join() !== '/?view=dwt') throw new Error('with only client tabs: ' + JSON.stringify(b));
    return 'skips the form tab for the CRM tab · with only client tabs open, opens a new one';
  });

  const tok = await t.eval(async () => {
    const c = {id: uid('CMS'), cmsName: 'ZZ Resilient Client', rmName: currentUser, createdAt: new Date().toISOString()};
    initState('CMS', c); DB.clients.push(c); await save('clients');
    return createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
  });

  await t.step('signed in, on a ?doc= link: navigate, render and Ctrl+K leave the form where it is', async () => {
    await t.page.goto(t.url('/?doc=' + tok), {waitUntil: 'domcontentloaded'});
    await t.wait(2500);
    const r = await t.eval(() => {
      const before = document.body.innerText.slice(0, 60);
      navigate('dashboard'); render(); openCommandPalette('');
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'k', ctrlKey: true}));
      return {before, after: document.body.innerText.slice(0, 60), side: !!document.querySelector('.sidebar, .topnav-user-name'),
        palette: !!document.querySelector('#cmdPalette, .cmd-palette')};
    });
    if(!/Client Information Form/.test(r.after) || r.side || r.palette) throw new Error(JSON.stringify(r));
    await t.home();
    return 'still "' + r.after.replace(/\s+/g, ' ').slice(0, 40) + '…", no CRM drawn';
  });

  /* The client's own browser: not signed in. */
  const ctx = await t.page.context().browser().newContext();
  const p = await ctx.newPage();
  const dialogs = [], errs = [];
  p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(t.url('/?doc=' + tok), {waitUntil: 'domcontentloaded'});
  await p.waitForTimeout(2500);
  const serverSubs = () => t.eval(async (tok) => {
    const j = await (await fetch('/api/storage/docSubmissions', {headers: apiHeaders()})).json();
    return JSON.parse(j.value).filter(s => s.token === tok).map(s => s.id);
  }, tok);
  const send = (id) => p.evaluate(async ({tok, id}) => {
    DB.docSubmissions.push({id, token: tok, type: 'CIF', submittedAt: new Date().toISOString(), answers: {zz: 'yes'}});
    try { await save('docSubmissions'); return 'saved'; } catch(e){ return (e.network ? 'network: ' : 'other: ') + e.message; }
  }, {tok, id});

  await t.step('two dropped requests: the save goes through on its own, once, with "Sending…" shown meanwhile', async () => {
    let drops = 0, sawNotice = false;
    await p.route('**/api/public/patch**', r => { if(drops < 2){ drops++; return r.abort('failed'); } return r.continue(); });
    const watch = setInterval(async () => { try { if(await p.$('#publicSending')) sawNotice = true; } catch(e){} }, 200);
    const got = await send('DSUB-ZZRETRY1');
    clearInterval(watch);
    await p.unroute('**/api/public/patch**');
    const ids = await serverSubs();
    if(got !== 'saved') throw new Error(got);
    if(ids.filter(x => x === 'DSUB-ZZRETRY1').length !== 1) throw new Error('stored ' + JSON.stringify(ids));
    if(!sawNotice) throw new Error('no "Sending…" notice while retrying');
    if(await p.$('#publicSending')) throw new Error('the notice stayed after the save');
    return drops + ' drops, then saved · stored once · notice shown and gone';
  });

  await t.step('no connection at all: told in words (no red crash), nothing doubled on the next Submit', async () => {
    await p.evaluate(() => { PUBLIC_RETRY_WAITS.length = 2; PUBLIC_RETRY_WAITS[0] = 100; PUBLIC_RETRY_WAITS[1] = 100; });
    await p.route('**/api/public/patch**', r => r.abort('failed'));
    const got = await send('DSUB-ZZLOST1');
    const held = await p.evaluate(() => DB.docSubmissions.some(s => s.id === 'DSUB-ZZLOST1'));
    /* and when nothing catches it, as the real submit does not */
    await p.evaluate((tok) => { DB.docSubmissions.push({id: 'DSUB-ZZLOST2', token: tok, type: 'CIF', answers: {}}); save('docSubmissions'); }, tok);
    await p.waitForTimeout(1500);
    const banner = await p.evaluate(() => !!document.getElementById('bossErr'));
    await p.unroute('**/api/public/patch**');
    const again = await send('DSUB-ZZRETRY2');
    const ids = await serverSubs();
    await ctx.close();
    if(!/^network: .*Nothing is lost/.test(got)) throw new Error('said: ' + got);
    if(held) throw new Error('the unsent row was kept in the page');
    if(banner) throw new Error('the red "Something went wrong" banner came up');
    if(!dialogs.some(d => /could not be sent just now/.test(d))) throw new Error('no message: ' + JSON.stringify(dialogs));
    if(again !== 'saved') throw new Error('the next Submit: ' + again);
    if(ids.some(x => /ZZLOST/.test(x)) || !ids.includes('DSUB-ZZRETRY2')) throw new Error('stored ' + JSON.stringify(ids));
    if(errs.length) throw new Error('page errors: ' + errs.join(' | '));
    return 'plain message · no banner · unsent rows dropped · the next Submit stored exactly one';
  });
});
