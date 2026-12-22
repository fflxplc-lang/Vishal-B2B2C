/* THE FIRST SCREEN DOES NOT WAIT FOR THE HISTORY (20-12-2026). Synthetic data only (ZZ names).

   Communications, notifications and the client-merge log (with the audit trail) are read just after the
   first screen, in the background. The server's answer for them is held back here for a few seconds, and
   meanwhile:
     1. the first open does not ask for them, and the page is drawn and usable;
     2. the bell and the top bar say they are loading; nothing already there is announced as new;
     3. Duplicate clients waits for the merge log rather than offering pairs marked "not duplicates";
     4. a notification and a communication written meanwhile are saved, and nothing already on the server
        is lost — once the history is in, the page holds exactly the server's lists;
     5. nothing went wrong on the page. */
const {suite} = require('../lib/harness');
const ready = require('../lib/ready');

suite(async t => {
  const page = t.page;
  await t.home();
  /* what is already on the server: notifications, communications and a "not duplicates" mark */
  const seed = await t.eval(async ()=>{
    await deferredReady();
    const now = new Date().toISOString();
    for(let i = 0; i < 3; i++) DB.notifications.push({id: uid('NTF'), at: now, userId: currentUser, title: 'ZZ old notice ' + i, body: '', kind: 'general'});
    await save('notifications');
    for(let i = 0; i < 3; i++) DB.communications.push({id: uid('COM'), at: now, channel: 'Call', subject: 'ZZ old comm ' + i, by: currentUser});
    await save('communications');
    const a = {id: uid('CMS'), cmsName: 'ZZ Twin Person', pan: 'ZZZPT1111Z', mobile: '9811111111', rmName: currentUser, createdAt: now};
    const b = {id: uid('CMS'), cmsName: 'ZZ Twin Person', pan: 'ZZZPT1111Z', mobile: '9811111111', rmName: currentUser, createdAt: now};
    initState('CMS', a); initState('CMS', b); DB.clients.push(a, b); await save('clients');
    DB.clientMerges.push({id: uid('MRG'), kind: 'notDuplicate', ids: [a.id, b.id].sort(), at: now, by: currentUser});
    await save('clientMerges');
    return {notes: DB.notifications.length, comms: DB.communications.length, pair: [a.id, b.id]};
  });
  /* the background read of the history is held back for 4 s */
  let held = 0, firstKeys = null;
  await page.route('**/api/storage-batch', async route => {
    let keys = []; try { keys = JSON.parse(route.request().postData() || '{}').keys || []; } catch(e){}
    if(!firstKeys) firstKeys = keys;
    if(keys.includes('communications') || keys.includes('notifications')){ held++; await new Promise(r=>setTimeout(r, 4000)); }
    await route.continue();
  });
  const t0 = Date.now();
  await page.goto(t.url('/'), {waitUntil: 'domcontentloaded'});
  await ready(page);
  const drawnMs = Date.now() - t0;

  await t.step('1. the first open does not ask for the history, and the page is drawn and usable', async () => {
    if(!firstKeys || ['communications', 'notifications', 'clientMerges', 'auditLog'].some(k=>firstKeys.includes(k))) throw new Error('first read asked for: ' + JSON.stringify((firstKeys || []).filter(k=>/communications|notifications|clientMerges|auditLog/.test(k))));
    const r = await t.eval(()=>({booted: appBooted, pending: ['communications', 'notifications', 'clientMerges'].filter(k=>deferredPending(k)), leads: Array.isArray(DB.leads), view: currentView}));
    if(!r.booted || r.pending.length !== 3) throw new Error(JSON.stringify(r));
    await t.eval(()=>navigate('cms'));
    return 'drawn in ' + drawnMs + ' ms with ' + r.pending.join(', ') + ' still coming';
  });
  await t.step('2. the bell and the top bar say they are loading; nothing is announced', async () => {
    const r = await t.eval(()=>{
      const pill = !!document.getElementById('deferPill');
      window._notifOpen = true; render();
      const note = !!document.querySelector('.notif-panel .defer-note');
      window._notifOpen = false; render();
      return {pill, note, primed: desktopSeen.primed};
    });
    if(!r.pill || !r.note || r.primed) throw new Error(JSON.stringify(r));
    return 'loading shown in the top bar and the bell; desktop notices not primed yet';
  });
  await t.step('3. Duplicate clients waits for the merge log', async () => {
    const r = await t.eval(()=>{ openClientDuplicates('dups'); return {waiting: !!document.getElementById('cmDupWait')}; });
    if(!r.waiting) throw new Error('it did not wait: ' + JSON.stringify(r));
    await t.wait(5000);
    const after = await t.eval(pair=>{
      const body = (document.getElementById('modalBody') || document.body).innerText;
      const offered = cmDupGroups().groups.some(g=>pair.every(id=>g.ids ? g.ids.includes(id) : (g.members || []).some(m=>m.id === id)));
      closeModal();
      return {open: /Possible duplicates/.test(body), offered};
    }, seed.pair);
    if(!after.open || after.offered) throw new Error(JSON.stringify(after));
    return 'waited, then opened; the pair marked "not duplicates" is not offered';
  });
  await t.step('4. written meanwhile: kept; nothing on the server lost; the page holds the server\'s lists', async () => {
    await page.goto(t.url('/'), {waitUntil: 'domcontentloaded'});
    await ready(page);
    const r = await t.eval(async ()=>{
      const pend = deferredPending('notifications') && deferredPending('communications');
      const p1 = notifyUser(currentUser, {title: 'ZZ written while loading'});
      logCommunication && DB.communications.push({id: uid('COM'), at: new Date().toISOString(), channel: 'Call', subject: 'ZZ comm while loading', by: currentUser});
      const p2 = save('communications');
      await Promise.all([p1, p2]);
      await deferredReady();
      const srvN = await sgetPeek('notifications', []), srvC = await sgetPeek('communications', []);
      const ids = l=>JSON.stringify(l.map(x=>x.id).sort());
      return {pend, notes: DB.notifications.length, srvNotes: srvN.length, comms: DB.communications.length, srvComms: srvC.length,
        sameN: ids(DB.notifications) === ids(srvN), sameC: ids(DB.communications) === ids(srvC),
        newN: srvN.some(n=>n.title === 'ZZ written while loading'), newC: srvC.some(c=>c.subject === 'ZZ comm while loading'),
        pill: !!document.getElementById('deferPill')};
    });
    if(!r.pend) throw new Error('the history had already loaded: ' + JSON.stringify(r));
    if(r.srvNotes !== seed.notes + 1 || r.srvComms !== seed.comms + 1 || !r.newN || !r.newC || !r.sameN || !r.sameC || r.pill) throw new Error(JSON.stringify(Object.assign(r, {seed})));
    return r.srvNotes + ' notifications and ' + r.srvComms + ' communications on the server, the page holds the same; the new ones kept';
  });
  await page.unroute('**/api/storage-batch');
  await t.step('5. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return held + ' held reads'; });
});
