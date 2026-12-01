/* SKIP MOVES ONE STEP PER PRESS, SAVES, AND STAYS (19-11-2026).

   Reported on a bulk-upload client: Skip needed several presses, sat on
   "Saving…", showed "1 change clashed with someone else's", and the stage
   went back; the Skipped list filled with repeats. Here, on the real page:
     · one press moves one step, saves, and the status says Saved;
     · presses made while a skip is saving do not stack up or clash;
     · a colleague's screen still showing the old stage saves the client —
       the stage stays where the skip put it. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let cid;
  const state = () => t.eval(async cid=>{
    const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(c=>c.id === cid);
    const loc = DB.clients.find(c=>c.id === cid);
    return {server: srv.cmsStage, page: loc.cmsStage, skipped: (srv.cmsSkipped || []).map(x=>x.what), inFlight: sync.inFlight, clashes: sync.conflicts.length,
      pill: (document.querySelector('.sync-pill, #syncPill, [data-sync]') || {}).innerText || ''};
  }, cid);

  await t.step('a bulk-upload client at Place Order, on its page', async () => {
    cid = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Skip Client', rmName: currentUser, branch: 'Varanasi', bulkUpload: true, createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'initiateTransaction'; DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300));
      return c.id;
    });
    const btn = await t.page.$('button:has-text("Skip ⏭")');
    if(!btn) throw new Error('no Skip button');
    return 'Skip offered';
  });

  await t.step('one press: one step, saved, nothing clashing', async () => {
    await t.page.click('button:has-text("Skip ⏭")');
    await t.wait(1200);
    const s = await state();
    if(s.server !== 'transactionPlaced' || s.page !== 'transactionPlaced' || s.inFlight || s.clashes || s.skipped.length !== 1) throw new Error(JSON.stringify(s));
    return 'Place Order → Transaction Placed, saved';
  });

  await t.step('three quick presses: each moves a step, none stacks up or clashes', async () => {
    for(let i = 0; i < 3; i++){ await t.page.click('button:has-text("Skip ⏭")').catch(()=>{}); await t.wait(120); }
    await t.wait(2500);
    const s = await state();
    const dup = s.skipped.length !== new Set(s.skipped).size;
    if(s.inFlight || s.clashes || dup || s.server !== s.page) throw new Error(JSON.stringify(s));
    return 'now ' + s.server + '; skipped: ' + s.skipped.join(', ') + '; saved, no clash';
  });

  await t.step('a colleague\'s screen still showing the old stage saves the client: the stage stays', async () => {
    const before = (await state()).server;
    const r = await t.eval(async cid=>{
      /* exactly what an older screen sends: its own old stage as the base, a change to another field */
      const res = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: cid, set: {city: 'ZZ Colleague', cmsStage: 'initiateTransaction'},
          unset: [], base: {city: null, cmsStage: 'initiateTransaction'}, baseHas: ['cmsStage']}]}})});
      return res.status;
    }, cid);
    await t.wait(1500);
    const s = await state();
    if(s.server !== before || s.page !== before) throw new Error(JSON.stringify({r, before, s}));
    return 'still ' + before + ' on the server and on screen';
  });

  await t.step('"Save mine" from that older screen, and an old copy of BOSS saving the whole list, cannot send it back either', async () => {
    const before = (await state()).server;
    await t.eval(async cid=>{
      const h = Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-colleague'});
      await fetch('/api/storage/clients', {method: 'PUT', headers: h, body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], force: true,
        changes: [{id: cid, set: {cmsStage: 'initiateTransaction'}, unset: [], base: {cmsStage: 'initiateTransaction'}, baseHas: ['cmsStage']}]}})});
      const list = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      const old = list.map(c=>c.id === cid ? Object.assign({}, c, {cmsStage: 'initiateTransaction', blueprintHistory: (c.blueprintHistory || []).slice(0, 1)}) : c);
      await fetch('/api/storage/clients', {method: 'PUT', headers: h, body: JSON.stringify({value: JSON.stringify(old)})});
    }, cid);
    await t.wait(1500);
    const s = await state();
    if(s.server !== before || s.page !== before) throw new Error(JSON.stringify({before, s}));
    return 'still ' + before;
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
