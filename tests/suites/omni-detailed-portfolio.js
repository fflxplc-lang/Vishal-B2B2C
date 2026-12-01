/* OMNISCIENCE — EVERY PRODUCT FROM THE DETAILED PORTFOLIO REPORT (24-11-2026).

   The firm's Omniscience statement is the client's Detailed Portfolio Report (one client a sheet:
   title block, strategy with OFIN Code, holdings by asset class, Investment Summary). For every
   Omniscience product — Stocks and PMS — a client's line is read from it with Invested = "Total
   Cost of Investment" and Current value = "Current Value of Investment", as the report's summary
   states them — not the holdings' cost added up. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const book = await t.eval(async ()=>{
    const a = {name: 'ZZ OMNI ALPHA', email: 'zz.alpha@example.com', mobile: '9000000011'};
    const b = {name: 'ZZ OMNI BETA', email: 'zz.beta@example.com', mobile: '9000000012'};
    const rows = (c, n) => maOmniTplRows(c, '2026-11-23', n);
    const grab = r => { const f = l => { const x = r.find(x=>x[6] === l); return x ? x[9] : null; }; const g = r.find(x=>x[6] === 'Grand Total :'); return {inv: f('Total Cost of Investment'), cur: f('Current Value of Investment'), held: g[15]}; };
    const ra = rows(a, 1), rb = rows(b, 2);
    window._omniBook = xlsxWrite([{name: a.name, rows: ra}, {name: b.name, rows: rb}, {name: 'Notes', rows: [['Detailed Portfolio Report — OFIN Code — Current Value of Investment']]}]);
    return {a: grab(ra), b: grab(rb)};
  });

  await t.step('the report reads as one line per client, at the summary\'s invested and current value', async () => {
    const r = await t.eval(async ()=>{
      const x = await maReadFile(new File([window._omniBook], 'DetailedPortfolio.xlsx'), 'aum', '', false);
      return {layout: x.layout, rows: x.rows.map(h=>({n: h.client_name, inv: h.invested, cur: h.current_value, sec: h.security_name, id: h.identifier, as: h.as_of,
        start: h.start_date, em: (h.cd || {}).email, hold: h.extra.holdings.length, cls: Object.keys(h.extra.assetClasses)}))};
    });
    if(r.layout !== 'omni_detailed') throw new Error('read as ' + r.layout);
    if(r.rows.length !== 2) throw new Error(r.rows.length + ' rows: ' + JSON.stringify(r.rows));
    const [a, b] = r.rows;
    if(a.n !== 'ZZ OMNI ALPHA' || a.inv !== book.a.inv || a.cur !== book.a.cur || a.inv === book.a.held) throw new Error('alpha: ' + JSON.stringify(a) + ' want ' + JSON.stringify(book.a));
    if(b.n !== 'ZZ OMNI BETA' || b.inv !== book.b.inv || b.cur !== book.b.cur) throw new Error('beta: ' + JSON.stringify(b));
    if(a.sec !== 'Omni Supreme Fundamental' || a.id !== '00000001' || a.as !== '2026-11-23' || a.start !== '2019-01-15' || a.em !== 'zz.alpha@example.com') throw new Error('details: ' + JSON.stringify(a));
    if(a.hold !== 5 || a.cls.join() !== 'Equity,Bank Balance,Accruals') throw new Error('holdings: ' + JSON.stringify(a));
    return a.n + ' ' + a.inv + ' → ' + a.cur + ' (holdings cost ' + book.a.held + ' not used) · ' + b.n + ' ' + b.inv + ' → ' + b.cur;
  });

  await t.step('uploaded under Stocks and under PMS · Omni Science alike, it lands on the clients with those figures, and no SIPs', async () => {
    const r = await t.eval(async ()=>{
      const out = {};
      for(const pid of ['stocks-omni-science', 'pms-omni-science']){
        MA.picked = {}; MA.picked[pid + ':aum'] = new File([window._omniBook], pid + '_Detailed.xlsx');
        MA.result = null; MA.uploadType = 'platform'; MA.createClients = true;
        await maUploadAll();
        closeModal();
        maInvalidate();
        const plat = maPlatforms().find(p=>p.id === pid);
        out[pid] = {held: maState().holdings.filter(h=>/^ZZ OMNI/.test((h._c || {}).name || '') && h.platform === plat.name && h.product === plat.product)
          .map(h=>h._c.name + '|' + h.invested + '|' + h.current_value),
          sips: (maState().sips || []).filter(s=>/^ZZ OMNI/.test((s._c || {}).name || '')).length,
          err: (MA.result.results.find(x=>!x.job.auto) || {}).error || ''};
      }
      out.clients = DB.clients.filter(c=>/^ZZ OMNI/.test(c.cmsName)).map(c=>c.cmsName + '|' + (c.email || '') + '|' + (c.mobile || ''));
      return out;
    });
    for(const pid of ['stocks-omni-science', 'pms-omni-science']){
      const x = r[pid];
      if(x.err) throw new Error(pid + ': ' + x.err);
      const want = ['ZZ OMNI ALPHA|' + book.a.inv + '|' + book.a.cur, 'ZZ OMNI BETA|' + book.b.inv + '|' + book.b.cur];
      if(x.held.slice().sort().join() !== want.join()) throw new Error(pid + ': ' + x.held.join(', ') + ' — want ' + want.join(', '));
      if(x.sips) throw new Error(pid + ': ' + x.sips + ' SIPs');
    }
    if(r.clients.length !== 2 || !r.clients.some(c=>/zz\.alpha@example\.com\|9000000011/.test(c))) throw new Error('clients: ' + r.clients.join(', '));
    return 'Stocks: ' + r['stocks-omni-science'].held.join(', ') + ' · PMS: ' + r['pms-omni-science'].held.join(', ');
  });

  await t.step('the Client-Wise template for an Omniscience product is the Detailed Portfolio Report, and reads back', async () => {
    const r = await t.eval(async ()=>{
      const out = [];
      for(const pid of ['stocks-omni-science', 'pms-omni-science']){
        const b = maClientTemplateBook(maPlatforms().find(p=>p.id === pid), 'aum', {asOn: '2026-11-23'});
        const x = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), 'aum', '', false);
        out.push(pid + ':' + b.layout + ':' + x.layout + ':' + x.rows.length + ':' + (x.rows[0] || {}).current_value);
      }
      return out;
    });
    if(r.some(x=>!/:omni_detailed:omni_detailed:1:\d+$/.test(x))) throw new Error(r.join(' | '));
    return r.join(' · ');
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
