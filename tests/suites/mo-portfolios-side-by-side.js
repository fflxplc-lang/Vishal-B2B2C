/* MOTILAL OSWAL — EACH MODEL PORTFOLIO KEPT, THE SAME ONE UPDATED (25-11-2026).
   Reported: a client's RS Alpha Bluechip statement went in, then their statement for another model
   portfolio replaced it. A model portfolio statement is the statement of one portfolio: another
   portfolio's statement goes in beside it, and the same portfolio's statement updates it. Through
   the client's Portfolio tab (Client-Wise Import) and the Platform-Wise upload alike. Synthetic. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const cid = await t.eval(async ()=>{
    const c = {id: 'CMS-ZZMOP', cmsName: 'ZZ MO PORTFOLIOS', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
    initState('CMS', c); DB.clients.push(c); await save('clients');
    const H = ['Client Code', 'Client Name', 'Branch/BA Name', 'Status', 'Model Portfolio', 'As On Date', 'Investment Type', 'Investment Start Date', 'Model', 'Benchmark',
      'Total Investment Value', 'Net Investment', 'Withdrawal', 'Dividend Paid', 'Current Portfolio Value', 'Cash Remaining'];
    window._moFile = (model, net, cur, date) => new File([xlsxWrite([{name: 'Client Summary', rows: [H, ['ZZMOP1', 'ZZ MO PORTFOLIOS', 'B1', 'Active', model, date, 'LUMPSUM', '14-01-2026', 'Sub', 'Nifty 200', net, net, 0, 0, cur, 0]]},
      {name: 'Holdings', rows: [['Client Code', 'Client Name', 'As On Date', 'Stock Name', 'Qty', 'Buy Price (₹)', 'Buy Value (₹)', 'Market Price (₹)', 'Market Value (₹)'], ['ZZMOP1', 'ZZ MO PORTFOLIOS', date, 'AAA', 1, net, net, cur, cur]]}])],
      'ZZMOP1_' + model.replace(/\W+/g, '_') + '.xlsx');
    window._moHeld = () => { maInvalidate(); return maState().holdings.filter(h=>h._c.clientId === 'CMS-ZZMOP' && h.platform === 'Motilal Oswal').map(h=>h.security_name + '|' + h.invested + '|' + h.current_value).sort(); };
    window._moCrm = () => (DB.platformHoldings || []).filter(h=>h.clientId === 'CMS-ZZMOP' && h.source === 'multiasset' && !h.deletedAt).map(h=>h.invested + '|' + h.current);
    window._moCwi = async (file) => {
      cwiOpen('CMS-ZZMOP'); cwi.platformId = 'stocks-motilal-oswal'; cwi.kind = 'aum'; cwi.file = file;
      const ps = document.getElementById('cwiPlatform'); if(ps) ps.value = 'stocks-motilal-oswal';
      const ks = document.getElementById('cwiKind'); if(ks) ks.value = 'aum';
      await cwiRead();
      const kept = (document.getElementById('cwiKeptBox') || {}).textContent || '';
      const repl = (cwi.replace || []).map(r=>r.security_name);
      const readErr = cwi.err || '';
      await cwiImport(); await new Promise(z=>setTimeout(z, 500));
      const err = readErr || (cwi && cwi.err) || '';
      cwiClose();
      return {kept: kept.replace(/\s+/g, ' ').trim(), repl, err};
    };
    return c.id;
  });

  await t.step('Client-Wise: RS Alpha Bluechip, then RS Value Midcap — both kept, the client total is both', async () => {
    const r = await t.eval(async ()=>{
      const a = await window._moCwi(window._moFile('RS Alpha Bluechip Model Portfolio', 100000, 110000, '24-11-2026'));
      const afterA = window._moHeld();
      const b = await window._moCwi(window._moFile('RS Value Midcap Model Portfolio', 200000, 190000, '24-11-2026'));
      return {a, b, afterA, held: window._moHeld(), crm: window._moCrm()};
    });
    if(r.a.err || r.b.err) throw new Error(r.a.err + ' ' + r.b.err);
    if(r.afterA.join() !== 'RS Alpha Bluechip Model Portfolio|100000|110000') throw new Error('after first: ' + r.afterA.join());
    if(r.b.repl.length) throw new Error('the second statement would replace: ' + r.b.repl.join(', '));
    if(!/RS Alpha Bluechip Model Portfolio/.test(r.b.kept)) throw new Error('no "kept" note: ' + r.b.kept);
    const want = ['RS Alpha Bluechip Model Portfolio|100000|110000', 'RS Value Midcap Model Portfolio|200000|190000'];
    if(r.held.join() !== want.join()) throw new Error('held: ' + r.held.join(', '));
    if(r.crm.join() !== '300000|300000') throw new Error('client portfolio line: ' + r.crm.join(', '));
    return r.held.join(' + ') + ' · client line ' + r.crm[0];
  });

  await t.step('Client-Wise: RS Alpha Bluechip again with new figures — updates that portfolio only', async () => {
    const r = await t.eval(async ()=>{
      const a = await window._moCwi(window._moFile('RS Alpha Bluechip Model Portfolio', 120000, 150000, '25-11-2026'));
      return {a, held: window._moHeld()};
    });
    const want = ['RS Alpha Bluechip Model Portfolio|120000|150000', 'RS Value Midcap Model Portfolio|200000|190000'];
    if(r.held.join() !== want.join()) throw new Error('held: ' + r.held.join(', ') + ' ' + JSON.stringify(r.a));
    return r.held.join(' + ');
  });

  await t.step('Platform-Wise: a third portfolio goes in beside the two', async () => {
    const r = await t.eval(async ()=>{
      MA.picked = {'stocks-motilal-oswal:aum': window._moFile('RS Smallcap Model Portfolio', 50000, 55000, '25-11-2026')}; MA.result = null; MA.uploadType = 'platform'; MA.createClients = false;
      await maUploadAll(); closeModal();
      return window._moHeld();
    });
    if(r.length !== 3 || !r.includes('RS Smallcap Model Portfolio|50000|55000') || !r.includes('RS Alpha Bluechip Model Portfolio|120000|150000')) throw new Error(r.join(', '));
    return r.length + ' portfolios';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
