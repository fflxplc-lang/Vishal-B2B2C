/* Reported 19-12-2026: SATISH Kumar was converted to RMS and had a review in RMS, yet the Pending CMS → RMS report
   listed him at "Client Created (from LMS)", Category Charlie, with a client ID that was not his converted
   record's. He had two client records (same person); the report counts an investor once and filled the merged
   entry's stage from the newer record. Synthetic data only (ZZ names).

     1. an investor with one converted record and one newer record still at Client Created is not pending;
     2. an investor whose records are all pending is listed once, with the stage, category and ID of one real
        record (the one its name opens), not a mixture. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const r = await t.eval(async ()=>{
    const F = RECORD_STATE_FIELD.CMS;
    const at = d => new Date(Date.now() - d * 86400000).toISOString();
    const mk = (name, pan, state, cat, ucc, days, extra) => Object.assign({id: uid('CMS'), cmsName: name, pan, branch: 'ZZ Mumbai', clientCategory: cat,
      [F]: state, uccNo: ucc, rmName: DB.team[0].id, createdAt: at(days)}, extra || {});
    // The converted one is the main record (more filled in); the newer copy came in again from LMS.
    const conv = mk('ZZ Satish Kumar', 'ZZZPK1234A', 'convertedToRMS', 'Dormant', '169912', 40,
      {mobile: '9800000001', email: 'zz.satish@example.com', dateOfOnboarding: at(40).slice(0, 10), kycStatus: 'Validated', city: 'Mumbai'});
    const copy = mk('ZZ Satish Kumar', 'ZZZPK1234A', 'clientCreated', 'Charlie', '120642000152397', 2);
    // Another investor, both records pending.
    const p1 = mk('ZZ Rekha Pending', 'ZZZPR5678B', 'kycStage', 'A', 'ZZ7001', 30, {mobile: '9800000002', email: 'zz.rekha@example.com', city: 'Mumbai'});
    const p2 = mk('ZZ Rekha Pending', 'ZZZPR5678B', 'clientCreated', 'B', 'ZZ7002', 1);
    DB.clients.push(conv, copy, p1, p2); await save('clients');
    DB.reviews = DB.reviews || [];
    DB.reviews.push({id: uid('REV'), clientId: conv.id, createdAt: at(30), type: 'Portfolio Review'}); await save('reviews');
    window._rcF = null;
    const rows = rcPendingAll().filter(x=>/^ZZ (Satish|Rekha)/.test(x.name));
    return {rows: rows.map(x=>({name: x.name, id: x.id, code: x.code, stage: x.stage, cat: x.cat})), conv: conv.id, p1: p1.id};
  });
  await t.step('1. converted on one of their records: not pending', async () => {
    const s = r.rows.filter(x=>/Satish/.test(x.name));
    if(s.length) throw new Error('still listed: ' + JSON.stringify(s));
  });
  await t.step('2. all records pending: listed once, as the record its name opens', async () => {
    const s = r.rows.filter(x=>/Rekha/.test(x.name));
    if(s.length !== 1) throw new Error('listed ' + s.length + ' times');
    const x = s[0];
    if(x.id !== r.p1 || x.code !== 'ZZ7001' || x.stage !== 'kycStage' || x.cat !== 'A') throw new Error('a mixture of records: ' + JSON.stringify(x));
  });
  await t.step('3. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
