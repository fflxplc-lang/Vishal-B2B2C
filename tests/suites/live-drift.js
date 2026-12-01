/* A SCREEN SENDS ONLY WHAT ITS PERSON CHANGED (19-11-2026).

   Reported: people working on different clients met "Somebody else changed
   this" about a client they had not touched (another client's Documents
   Verification), changes went missing and steps went back. Cause: a live
   read recorded the server's copy as known before deciding whether to apply
   it; skipped (a save in between) or overtaken (an older read landing after
   a newer one), it left a colleague's change known but not on screen, and
   the next save sent the screen's older value back as if typed here.

   Here one screen meets both, then saves a different client: the
   colleague's checklist and the client's stage stay theirs, and nothing
   clashes. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;
  const srvClient = id => t.eval(async id=>JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(c=>c.id === id), id);
  /* as the RM's own page saves: what it changed, and the stage it saw */
  const colleague = (id, set) => t.eval(async ([id, set])=>{
    const now = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(c=>c.id === id);
    const r = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-rm-tab'}),
      body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id, set, unset: [],
        base: Object.assign({cmsStage: now.cmsStage}, Object.fromEntries(Object.keys(set).filter(k=>k in now).map(k=>[k, now[k]]))),
        baseHas: Array.from(new Set(['cmsStage'].concat(Object.keys(set).filter(k=>k in now))))}]}})});
    if(r.status !== 200) throw new Error('the colleague\'s save was not taken: ' + r.status);
    return r.status;
  }, [id, set]);

  await t.step('two clients: Rohan (another RM\'s, at Documents Verification) and Dipali (this person\'s)', async () => {
    ids = await t.eval(async ()=>{
      const mk = (n, stage)=>{ const c = {id: uid('CMS'), cmsName: n, rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString()}; initState('CMS', c); c.cmsStage = stage; DB.clients.push(c); return c.id; };
      const r = mk('ZZ ROHAN BAVISKAR', 'docsVerification'), d = mk('ZZ DIPALI KATHAWATE', 'cifStage');
      await save('clients');
      /* automatic live reads off: this test drives them, in the order it needs */
      window._zzLive = window.liveFlush; window.liveFlush = ()=>{};
      return {r, d};
    });
    return 'made';
  });

  await t.step('a colleague\'s checklist arrives while this screen is saving (the read is put off) — then this screen saves Dipali', async () => {
    t.expectConsole(/409/);
    await colleague(ids.r, {docsVerify: {answers: {A: {v: 'Yes'}}, status: 'Draft', updatedAt: '2026-11-18T10:13:07.000Z', updatedBy: 'USR-RM'}});
    await t.eval(async ()=>{ await liveRefresh(['clients']); });                    // this screen has the first version
    await colleague(ids.r, {docsVerify: {answers: {A: {v: 'Yes'}, B: {v: 'Yes'}, C: {v: 'Yes'}}, status: 'Draft', updatedAt: '2026-11-18T10:13:22.000Z', updatedBy: 'USR-RM'}, cmsStage: 'kycStage'});
    const r = await t.eval(async ids=>{
      /* the read of the newer version lands while this screen starts a save */
      const real = window.fetch;
      window.fetch = function(u, o){
        if(/\/api\/storage\/clients$/.test(String(u)) && (!o || !o.method || o.method === 'GET')){ liveWriteSeq++; }
        return real.apply(this, arguments);
      };
      try { await liveRefresh(['clients']); } finally { window.fetch = real; }
      live.queue.clear && live.queue.clear();
      const d = DB.clients.find(c=>c.id === ids.d); d.city = 'ZZ Pune Camp';
      await save('clients');
      await new Promise(z=>setTimeout(z, 300));
      return {asked: !!document.getElementById('syncAsk'), clashes: sync.conflicts.length};
    }, ids);
    const ro = await srvClient(ids.r), di = await srvClient(ids.d);
    const bad = [];
    if(r.asked || r.clashes) bad.push('a clash was raised: ' + JSON.stringify(r));
    if(!ro.docsVerify || ro.docsVerify.updatedAt !== '2026-11-18T10:13:22.000Z' || !ro.docsVerify.answers.C) bad.push('Rohan\'s checklist went back: ' + JSON.stringify(ro.docsVerify));
    if(ro.cmsStage !== 'kycStage') bad.push('Rohan went back to ' + ro.cmsStage);
    if(di.city !== 'ZZ Pune Camp') bad.push('Dipali\'s change was not saved');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Dipali saved; Rohan\'s newer checklist and KYC stage untouched; nothing clashed';
  });

  await t.step('two reads landing out of order: the older one changes nothing — then this screen saves Dipali again', async () => {
    await colleague(ids.r, {docsVerify: {answers: {A: {v: 'Yes'}, B: {v: 'Yes'}, C: {v: 'Yes'}, D: {v: 'Yes'}}, status: 'Submitted', updatedAt: '2026-11-18T10:20:00.000Z', updatedBy: 'USR-RM'}});
    const r = await t.eval(async ids=>{
      const real = window.fetch;
      let n = 0, releaseFirst;
      const held = new Promise(z=>{ releaseFirst = z; });
      window.fetch = function(u, o){
        if(/\/api\/storage\/clients$/.test(String(u)) && (!o || !o.method || o.method === 'GET') && n++ === 0){
          /* the first read: the server's answer as it was, delivered last */
          const p = real.apply(this, arguments);
          return Promise.all([p, held]).then(([res])=>res);
        }
        return real.apply(this, arguments);
      };
      try {
        const first = liveRefresh(['clients']);
        await new Promise(z=>setTimeout(z, 50));
        await liveRefresh(['clients']);
        releaseFirst(); await first;
      } finally { window.fetch = real; }
      const d = DB.clients.find(c=>c.id === ids.d); d.occupation = 'ZZ Teacher';
      await save('clients');
      await new Promise(z=>setTimeout(z, 300));
      return {clashes: sync.conflicts.length, screen: (DB.clients.find(c=>c.id === ids.r).docsVerify || {}).status};
    }, ids);
    const ro = await srvClient(ids.r);
    if(r.clashes || ro.docsVerify.status !== 'Submitted' || !ro.docsVerify.answers.D || r.screen !== 'Submitted') throw new Error(JSON.stringify({r, dv: ro.docsVerify}));
    return 'Rohan\'s submitted checklist stays, on the server and on this screen';
  });

  await t.step('a genuine clash (the same field of the same client) is saved as the latest change and said in the corner, not asked', async () => {
    t.expectConsole(/409/);
    const r = await t.eval(async ids=>{
      window._zzBase = JSON.stringify(DB.clients);
      await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-rm-tab'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.d, set: {annualIncome: '12 lakh'}, unset: []}]}})});
      storeBaseSet('clients', window._zzBase);
      DB.clients.find(c=>c.id === ids.d).annualIncome = '15 lakh';
      await save('clients');
      await new Promise(z=>setTimeout(z, 300));
      return {asked: !!document.getElementById('syncAsk'), pill: (document.getElementById('syncPill') || document.body).innerText.match(/clashed[^\n]*/) ? true : sync.conflicts.length > 0};
    }, ids);
    const di = await srvClient(ids.d);
    if(r.asked || !r.pill || di.annualIncome !== '15 lakh') throw new Error(JSON.stringify({r, income: di.annualIncome}));
    return 'no question; 15 lakh saved; kept on record (no notice is shown since 19-11-2026)';
  });

  await t.step('nothing went wrong on the page', async () => {
    await t.eval(()=>{ if(window._zzLive) window.liveFlush = window._zzLive; });
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
