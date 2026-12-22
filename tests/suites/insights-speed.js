// Asked 21-12-2026: "check the insights it is very slow". Analytics read every client's holdings by scanning the
// whole holdings list once per client, and the Servicing Worklist and Investment Activity reports did the same
// with communications, meetings, calls, reviews and transactions. Now each list is read once per draw. These
// steps check the answers are what the old per-client scans gave, that a change made after a draw is seen at
// once, and that a draw reads each list once, not once per client.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('seed ZZ clients with holdings, communications, meetings, calls, reviews and transactions', async () => {
    await t.eval(async () => {
      const now = new Date().toISOString(), cl = [];
      for(let i = 0; i < 40; i++) cl.push({id: 'CMS-ZZSPD' + i, cmsName: 'ZZ Speed ' + i, rmName: currentUser, branch: (me() || {}).branch || '', createdAt: now,
        lastMeetingDate: i % 5 === 0 ? '2026-03-0' + (1 + i % 9) : ''});
      DB.clients = DB.clients.filter(c => !/^CMS-ZZSPD/.test(c.id)).concat(cl);
      const d = i => '2026-' + String(1 + i % 12).padStart(2, '0') + '-' + String(1 + i % 27).padStart(2, '0');
      DB.platformHoldings = (DB.platformHoldings || []).filter(h => !/^PH-ZZ/.test(h.id)).concat(Array.from({length: 200}, (_, i) => ({id: 'PH-ZZ' + i, clientId: cl[i % 40].id,
        schemeName: 'ZZ Scheme ' + (i % 7), invested: 1000 * i, current: 1100 * i, platform: 'NJ', product: 'Mutual Fund', deletedAt: i % 17 === 0 ? now : undefined})));
      DB.communications = (DB.communications || []).concat(Array.from({length: 120}, (_, i) => ({id: 'COM-ZZ' + i, clientId: cl[i % 37].id, at: d(i * 3) + 'T10:00:00.000Z', deletedAt: i % 11 === 0 ? now : undefined})));
      DB.meetings = (DB.meetings || []).concat(Array.from({length: 80}, (_, i) => ({id: 'MTG-ZZ' + i, clientId: cl[i % 31].id, scheduledDate: d(i * 5), status: i % 3 ? 'Completed' : 'Scheduled'})));
      DB.callEntries = (DB.callEntries || []).concat(Array.from({length: 80}, (_, i) => ({id: 'CALL-ZZ' + i, clientId: cl[i % 29].id, callDate: d(i * 7)})));
      DB.reviews = (DB.reviews || []).concat(Array.from({length: 60}, (_, i) => ({id: 'RMS-ZZ' + i, clientId: cl[i % 23].id, meetingDate: i % 4 ? d(i * 2) : ''})));
      DB.transactions = (DB.transactions || []).concat(Array.from({length: 150}, (_, i) => ({id: 'TXN-ZZ' + i, clientId: cl[i % 33].id, status: i % 4 ? 'Completed' : 'Pending',
        transactionType: i % 5 ? 'Purchase' : 'Redemption', createdAt: d(i * 11) + 'T09:00:00.000Z', amount: 1000})));
    });
  });
  await t.step('the answers are what the old per-client scans gave', async () => {
    const bad = await t.eval(() => {
      const oldHold = id => (DB.platformHoldings || []).filter(h => h && h.clientId === id && !h.deletedAt);
      const oldTouch = c => { const ds = [];
        (DB.communications||[]).forEach(m=>{ if(m.clientId===c.id && !m.deletedAt && m.at) ds.push(m.at); });
        (DB.meetings||[]).forEach(m=>{ if(m.clientId===c.id && !m.deletedAt && m.status==='Completed' && m.scheduledDate) ds.push(m.scheduledDate); });
        (DB.callEntries||[]).forEach(x=>{ if(x.clientId===c.id && !x.deletedAt && x.callDate) ds.push(x.callDate); });
        if(c.lastMeetingDate) ds.push(c.lastMeetingDate); return ds.sort().slice(-1)[0] || ''; };
      const oldInv = c => txnBusinessOnly(DB.transactions.filter(t=>t.clientId===c.id && !t.deletedAt && t.status==='Completed' && !/redemption/i.test(t.transactionType||'')))
        .map(t=>String(t.createdAt||'').slice(0,10)).sort().slice(-1)[0] || '';
      const out = [];
      DB.clients.filter(c => /^CMS-ZZSPD/.test(c.id)).forEach(c => {
        const a = riaSchemeHoldingsOf(c.id).map(h => h.id).join(','), b = oldHold(c.id).map(h => h.id).join(',');
        if(a !== b) out.push('holdings ' + c.id);
        if(repLastTouch(c) !== oldTouch(c)) out.push('touch ' + c.id + ' ' + repLastTouch(c) + ' vs ' + oldTouch(c));
        if(repLastInvestment(c) !== oldInv(c)) out.push('invest ' + c.id);
      });
      return out;
    });
    if(bad.length) throw new Error(bad.slice(0, 5).join('; '));
    return '40 clients: holdings, last touch and last investment match';
  });
  await t.step('a change made after a draw is seen at once', async () => {
    const r = await t.eval(async () => {
      const c = DB.clients.find(x => x.id === 'CMS-ZZSPD1');
      const before = repLastTouch(c), hb = riaSchemeHoldingsOf(c.id).length;
      await Promise.resolve(); await new Promise(res => setTimeout(res, 0));
      DB.communications.push({id: 'COM-ZZNEW', clientId: c.id, at: '2026-12-20T10:00:00.000Z'});
      DB.platformHoldings.push({id: 'PH-ZZNEW', clientId: c.id, schemeName: 'ZZ New', invested: 5, current: 6});
      return {before, after: repLastTouch(c), hb, ha: riaSchemeHoldingsOf(c.id).length};
    });
    if(r.after !== '2026-12-20T10:00:00.000Z' || r.ha !== r.hb + 1) throw new Error(JSON.stringify(r));
    return 'last touch ' + r.before.slice(0, 10) + ' → 2026-12-20';
  });
  await t.step('a draw reads each list once, not once per client', async () => {
    const r = await t.eval(async () => {
      await new Promise(res => setTimeout(res, 0));
      const count = {};
      const watch = key => { const a = DB[key]; ['filter', 'forEach'].forEach(fn => { const orig = Array.prototype[fn];
        Object.defineProperty(a, fn, {configurable: true, value: function(){ count[key] = (count[key] || 0) + 1; return orig.apply(this, arguments); }}); }); };
      ['platformHoldings', 'communications', 'meetings', 'callEntries', 'reviews', 'transactions'].forEach(watch);
      const clients = DB.clients.filter(c => /^CMS-ZZSPD/.test(c.id));
      clients.forEach(c => { riaSchemeHoldingsOf(c.id); repLastTouch(c); repLastInvestment(c); });
      navigate('reports', 'servicingWorklist');
      const out = Object.assign({}, count);
      ['platformHoldings', 'communications', 'meetings', 'callEntries', 'reviews', 'transactions'].forEach(k => { delete DB[k].filter; delete DB[k].forEach; });
      return {count: out, clients: clients.length};
    });
    const many = Object.entries(r.count).filter(([k, n]) => n > 3);
    if(many.length) throw new Error('read per client: ' + JSON.stringify(r.count));
    return JSON.stringify(r.count);
  });
  await t.step('Analytics and the two reports still draw', async () => {
    for(const [v, a] of [['analytics'], ['reports', 'servicingWorklist'], ['reports', 'investmentActivity']]){
      await t.eval(([v, a]) => navigate(v, a), [v, a]);
      await t.wait(200);
      const txt = await t.eval(() => document.getElementById('content').innerText);
      if(txt.length < 200) throw new Error(v + ' ' + (a || '') + ' drew nothing');
    }
  });
});
