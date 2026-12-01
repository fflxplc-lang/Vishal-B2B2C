/* CHANGES 26-11-2026 — RESTORE MANY AT ONCE, AND NOTHING DELETED WITHOUT BEING ASKED.
   1. Setup › Version History & Recovery: removed records chosen and restored together; a worked-out
      line already written again is not restored a second time.
   2. The audit's fixes: review edits are records of their own (a save for one client cannot wipe
      another's); a lead leaves LMS only once its client is saved; the Recycle Bin purge uses the
      server's clock; a lead source the firm uses again is not renamed on load. Synthetic data. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(()=>{ window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m)); });

  await t.step('Version History: removed records are selected all at once and restored together', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const ids = ['CMS-ZZR1', 'CMS-ZZR2', 'CMS-ZZR3'];
      ids.forEach((id, i)=>{ const c = {id, cmsName: 'ZZ RESTORE ' + (i + 1), rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.clients = DB.clients.filter(c=>ids.indexOf(c.id) < 0);
      await save('clients');
      window._vh = {tab: 'deleted', key: 'clients'}; window._vhSel = new Set();
      navigate('settings', 'versionhistory'); await new Promise(z=>setTimeout(z, 200));
      if(!document.getElementById('vhList')){ document.getElementById('content').innerHTML = viewVersionHistory(); }
      await vhLoad(); await new Promise(z=>setTimeout(z, 200));
      const ours = (window._vhEntries || []).filter(e=>ids.indexOf(String(e.id)) >= 0).map(e=>e.hid);
      const boxes = document.querySelectorAll('#vhList .vh-pick').length;
      window._vhShown = ours;                          // as if the list showed just these three
      vhPickAll(true);
      const label = (document.getElementById('vhRestoreSel') || {}).textContent || '';
      await vhRestoreSelected();
      await new Promise(z=>setTimeout(z, 300));
      const back = (await sget('clients', [])).filter(c=>ids.indexOf(c.id) >= 0).map(c=>c.cmsName).sort();
      return {found: ours.length, boxes, label, back, alert: window._alerts.slice(-1)[0] || ''};
    });
    if(r.found !== 3 || r.boxes < 3) throw new Error(JSON.stringify(r));
    if(!/Restore selected \(3\)/.test(r.label)) throw new Error('label: ' + r.label);
    if(r.back.join() !== 'ZZ RESTORE 1,ZZ RESTORE 2,ZZ RESTORE 3' || !/3 records restored/.test(r.alert)) throw new Error(JSON.stringify(r));
    return '3 selected with "Select all", restored in one go';
  });

  await t.step('a worked-out line written again since is not restored a second time (it would count twice)', async () => {
    const r = await t.eval(async ()=>{
      const line = {id: 'PHD-ZZOLD', key: 'ma|zz|MF|CMS-ZZR1', clientId: 'CMS-ZZR1', platform: 'ZZ', product: 'MF', source: 'multiasset', current: 1000};
      DB.platformHoldings = (DB.platformHoldings || []).concat([line]); await save('platformHoldings');
      DB.platformHoldings = DB.platformHoldings.filter(h=>h.id !== 'PHD-ZZOLD'); await save('platformHoldings');
      DB.platformHoldings = DB.platformHoldings.concat([Object.assign({}, line, {id: 'PHD-ZZNEW'})]); await save('platformHoldings');
      const d = await vhApi('/api/history/deleted?key=platformHoldings');
      const e = (d.entries || []).find(x=>String(x.id) === 'PHD-ZZOLD');
      const res = await vhApi('/api/history/restore', {method: 'POST', body: JSON.stringify({hids: [e.hid]})});
      const lines = (await sget('platformHoldings', [])).filter(h=>h.key === 'ma|zz|MF|CMS-ZZR1').map(h=>h.id);
      return {restored: res.restored.length, already: res.already.length, lines};
    });
    if(r.restored !== 0 || r.already !== 1 || r.lines.join() !== 'PHD-ZZNEW') throw new Error(JSON.stringify(r));
    return 'left as "already back" — one line, not two';
  });

  await t.step('review edits: each client is a record of its own; a row saved before gets its id; the store saves as a patch', async () => {
    const r = await t.eval(async ()=>{
      DB.reviewEdits = (DB.reviewEdits || []).concat([{clientId: 'ZZ-LEGACY', edits: {a: 1}, savedAt: '2026-11-01'}]);   // a row from before
      await ReviewReport._saveEdits('ZZ-A', {x: 1});
      await ReviewReport._saveEdits('ZZ-B', {y: 2});
      const rows = (await sget('reviewEdits', [])).filter(x=>/^ZZ-/.test(x.clientId)).map(x=>x.clientId + ':' + x.id).sort();
      const plan = storePlan('reviewEdits', DB.reviewEdits);
      await ReviewReport._resetEdits('ZZ-A');
      const after = (await sget('reviewEdits', [])).filter(x=>/^ZZ-/.test(x.clientId)).map(x=>x.clientId).sort();
      return {rows, patch: !!(plan && plan.kind === 'rows'), after};
    });
    if(r.rows.join() !== 'ZZ-A:RE-ZZ-A,ZZ-B:RE-ZZ-B,ZZ-LEGACY:RE-ZZ-LEGACY') throw new Error('rows: ' + r.rows.join(', '));
    if(!r.patch) throw new Error('reviewEdits still saves as a whole list');
    if(r.after.join() !== 'ZZ-B,ZZ-LEGACY') throw new Error('after reset: ' + r.after.join(', '));
    return r.rows.join(' · ') + ' · patch save · reset removes only its own';
  });

  await t.step('converting a lead: if the client cannot be saved, the lead stays in LMS', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const l = {id: 'LMS-ZZCV1', firstName: 'ZZ', lastName: 'Convert', mobile: '9000000123', assignedTo: currentUser, createdAt: now};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      const realSave = window.save;
      window.save = async (k, ...a) => k === 'clients' ? false : realSave(k, ...a);
      let client;
      try { client = await convertLeadIntoClientNow(l); } finally { window.save = realSave; }
      const inMemory = DB.leads.some(x=>x.id === 'LMS-ZZCV1');
      const onServer = (await sget('leads', [])).some(x=>x.id === 'LMS-ZZCV1');
      return {client: client === null, inMemory, onServer, alert: window._alerts.slice(-1)[0] || ''};
    });
    if(!r.client || !r.inMemory || !r.onServer || !/lead stays in LMS/.test(r.alert)) throw new Error(JSON.stringify(r));
    return 'client refused → lead kept, in this tab and on the server';
  });

  await t.step('the Recycle Bin purge uses the server\'s clock: a PC a year ahead purges nothing recent', async () => {
    const r = await t.eval(async ()=>{
      const day = 86400000;
      const recent = new Date(Date.now() - 5 * day).toISOString(), old = new Date(Date.now() - 45 * day).toISOString();
      const mk = (id, at) => { const c = {id, cmsName: id, rmName: currentUser, createdAt: at, deletedAt: at, deletedBy: currentUser}; initState('CMS', c); DB.clients.push(c); };
      mk('CMS-ZZBIN1', recent); mk('CMS-ZZBIN2', old);
      await save('clients');
      const realNow = Date.now;
      Date.now = () => realNow() + 365 * day;          // this PC's clock, a year ahead
      try { await autoPurgeExpiredRecords(); } finally { Date.now = realNow; }
      const left = (await sget('clients', [])).filter(c=>/^CMS-ZZBIN/.test(c.id)).map(c=>c.id).sort();
      return {left, on: automationOn('purgeBin')};
    });
    if(r.on && r.left.join() !== 'CMS-ZZBIN1') throw new Error('left: ' + r.left.join(', '));
    if(!r.on && r.left.length !== 2) throw new Error('purge is off but records went: ' + r.left.join(', '));
    return r.on ? 'deleted 5 days ago: kept · 45 days ago: purged' : 'purge switched off: both kept';
  });

  await t.step('a lead source the firm uses again is not renamed on load; the clean-up is recorded once', async () => {
    const r = await t.eval(async ()=>{
      const list = cfgAll('lms.sources');
      if(!list.some(x=>x.label === 'Advertisement')) await setCfg('lms.sources', list.concat([listItem('Advertisement')]), 'test');
      const now = new Date().toISOString();
      const a = {id: 'LMS-ZZSRC1', firstName: 'ZZ', lastName: 'Ad', source: 'Advertisement', assignedTo: currentUser, createdAt: now};
      const b = {id: 'LMS-ZZSRC2', firstName: 'ZZ', lastName: 'Bni', source: 'BNI', assignedTo: currentUser, createdAt: now};
      initState('LMS', a); initState('LMS', b); DB.leads.push(a, b); await save('leads');
      if(DB.config.migrations) delete DB.config.migrations.levelsAndIncentives;
      await migrateAwayFromLevelsAndIncentives();
      const flagged = !!(DB.config.migrations && DB.config.migrations.levelsAndIncentives);
      const src = id => (DB.leads.find(x=>x.id === id) || {}).source;
      const before2 = src('LMS-ZZSRC1');
      DB.leads.find(x=>x.id === 'LMS-ZZSRC2').source = 'BNI';
      await migrateAwayFromLevelsAndIncentives();          // recorded: does not run again
      return {ad: before2, bni1: 'Partner', bniAfterSecond: src('LMS-ZZSRC2'), flagged};
    });
    if(r.ad !== 'Advertisement') throw new Error('Advertisement renamed to ' + r.ad);
    if(!r.flagged) throw new Error('not recorded as done');
    if(r.bniAfterSecond !== 'BNI') throw new Error('ran again: ' + r.bniAfterSecond);
    return 'Advertisement kept · recorded done · not run again';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
