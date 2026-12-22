/* START-UP STEPS THAT HAVE NOTHING TO DO COST NOTHING (20-12-2026). Synthetic data only (ZZ names).

     1. the Recycle Bin purge does not ask the server's clock when nothing in any bin is near its limit;
     2. a record past its limit is still purged (the server's clock decides, as before);
     3. consents' transactions: a line with a live transaction is not raised again, a line without one is
        — the same answer as before, found with one lookup instead of one search per line;
     4. nothing went wrong on the page. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('1. nothing near its limit: the server\'s clock is not asked', async () => {
    const r = await t.eval(async ()=>{
      const asked = []; const f = window.fetch;
      window.fetch = function(u, o){ if(/\/api\/health/.test(String(u))) asked.push(u); return f.apply(this, arguments); };
      const c = {id: uid('CMS'), cmsName: 'ZZ Bin Recent', rmName: currentUser, createdAt: new Date().toISOString(), deletedAt: new Date(Date.now() - 3 * 86400000).toISOString(), deletedBy: currentUser};
      DB.clients.push(c); await save('clients');
      const n = await autoPurgeExpiredRecords();
      window.fetch = f;
      return {asked: asked.length, n, still: DB.clients.some(x=>x.id === c.id)};
    });
    if(r.asked || r.n || !r.still) throw new Error(JSON.stringify(r));
    return 'no clock request; the 3-day-old deleted record stays in the bin';
  });
  await t.step('2. a record past its limit is still purged', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Bin Expired', rmName: currentUser, createdAt: new Date().toISOString(), deletedAt: new Date(Date.now() - (RECYCLE_BIN_DAYS + 2) * 86400000).toISOString(), deletedBy: currentUser};
      DB.clients.push(c); await save('clients');
      const n = await autoPurgeExpiredRecords();
      const srv = await sgetPeek('clients', []);
      return {n, gone: !srv.some(x=>x.id === c.id), recentKept: srv.some(x=>x.cmsName === 'ZZ Bin Recent')};
    });
    if(!(r.n >= 1) || !r.gone || !r.recentKept) throw new Error(JSON.stringify(r));
    return r.n + ' purged; the recent one kept';
  });
  await t.step('3. consents: a placed line is not raised again, a missing one is', async () => {
    const r = await t.eval(async ()=>{
      window.confirm = () => true; window.alert = () => {};
      const c = {id: uid('CMS'), cmsName: 'ZZ Consent Client', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      const l1 = Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Placed Fund', amount: '10000', transactionType: 'Purchase'});
      const l2 = Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Missing Fund', amount: '20000', transactionType: 'Purchase'});
      const rec = {id: uid('REC'), clientId: c.id, status: 'Client Accepted', clientDecision: 'Approved', productCategory: 'Mutual Fund', allocType: 'Purchase', schemes: [l1, l2], createdAt: new Date().toISOString(), createdBy: currentUser};
      DB.recommendations.push(rec); await save('recommendations');
      DB.transactions = DB.transactions || [];
      DB.transactions.push({id: uid('TXN'), clientId: c.id, recommendationId: rec.id, allocLineId: l1.id, amount: '10000', status: 'Initiated', createdAt: new Date().toISOString()});
      await save('transactions');
      await migrateConsentTransactions();
      const mine = DB.transactions.filter(x=>x.clientId === c.id && !x.deletedAt);
      return {byLine: [l1.id, l2.id].map(id=>mine.filter(x=>x.allocLineId === id).length)};
    });
    if(r.byLine[0] !== 1 || r.byLine[1] !== 1) throw new Error(JSON.stringify(r));
    return 'placed line: 1 transaction (not raised again); missing line: raised once';
  });
  await t.step('4. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
