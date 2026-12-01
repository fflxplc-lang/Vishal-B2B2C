/* MOTILAL OSWAL — CLIENT-WISE FROM THE MODEL PORTFOLIO STATEMENT (24-11-2026).

   The firm's Motilal Oswal client statement: a Client Summary sheet (a row per client) and a
   Holdings sheet (a row per stock). Each client is one line at Invested = Net Investment and
   Current value = Current Portfolio Value, the stocks kept with it. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();

  await t.step('the Client-Wise template for Motilal Oswal is that statement, and reads back', async () => {
    const r = await t.eval(async ()=>{
      const b = maClientTemplateBook(maPlatforms().find(p=>p.id === 'stocks-motilal-oswal'), 'aum', {asOn: '2026-11-24'});
      const x = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), 'aum', '', false);
      const h = x.rows[0] || {};
      const sum = b.sheets[0].rows;
      return {sheets: b.sheets.map(s=>s.name), layout: b.layout, read: x.layout, n: x.rows.length, name: h.client_name, inv: h.invested, cur: h.current_value,
        net: sum[1][11], curWant: sum[1][14], asOf: h.as_of, start: h.start_date, hold: h.extra && h.extra.holdings.length, sec: h.security_name};
    });
    if(r.sheets.join() !== 'Client Summary,Holdings,How to fill') throw new Error('sheets: ' + r.sheets.join());
    if(r.layout !== 'mo_model_portfolio' || r.read !== 'mo_model_portfolio' || r.n !== 1) throw new Error(JSON.stringify(r));
    if(r.inv !== r.net || r.cur !== r.curWant || r.asOf !== '2026-11-24' || r.start !== '2026-01-14' || r.hold !== 3) throw new Error(JSON.stringify(r));
    return r.name + ' · ' + r.sec + ' · ' + r.inv + ' → ' + r.cur + ' · 3 stocks';
  });

  await t.step('two clients in one statement: each its own line at Net Investment → Current Portfolio Value, stocks by client code, no SIPs', async () => {
    const r = await t.eval(async ()=>{
      const H = ['Client Code', 'Client Name', 'Branch/BA Name', 'Status', 'Model Portfolio', 'As On Date', 'Investment Type', 'Investment Start Date', 'Model', 'Benchmark',
        'Total Investment Value', 'Net Investment', 'Withdrawal', 'Dividend Paid', 'Current Portfolio Value', 'Cash Remaining', 'Total Equity Buy Value', 'Total Equity Market Value',
        'Unrealised P&L', 'Realised P&L', 'Absolute Gain/Loss', 'Absolute Return %', 'No. of Holdings'];
      const sum = [H, ['ZZMO1', 'ZZ MO ALPHA', 'B1', 'Active', 'RS Alpha Bluechip Model Portfolio', '24-11-2026', 'LUMPSUM', '14-01-2026', 'Sub', 'Nifty 200', 500000, 499900, 100, 0, 520000, 1000, 480000, 519000, 39000, '#REF!', 20100, 0.04, 2],
                         ['ZZMO2', 'ZZ MO BETA', 'B1', 'Active', 'RS Alpha Bluechip Model Portfolio', '24-11-2026', 'SIP', '01-03-2026', 'Sub', 'Nifty 200', 300000, '', 50000, 0, 240000, 500, 245000, 239500, -5500, 0, -10000, -0.04, 1]];
      const hold = [['Client Code', 'Client Name', 'As On Date', 'Stock Name', 'Qty', 'Buy Price (₹)', 'Buy Value (₹)', 'Market Price (₹)', 'Market Value (₹)', 'Unrealised P&L (₹)', 'P&L %', 'Weight %'],
        ['ZZMO1', 'ZZ MO ALPHA', '24-11-2026', 'AAA', 10, 100, 1000, 110, 1100, 100, 0.1, 0.5], ['ZZMO1', 'ZZ MO ALPHA', '24-11-2026', 'BBB', 5, 200, 1000, 180, 900, -100, -0.1, 0.5],
        ['ZZMO2', 'ZZ MO BETA', '24-11-2026', 'CCC', 1, 10, 10, 12, 12, 2, 0.2, 1], [], ['TOTAL', '', '', '', '', '', 2010, '', 2012, 2]];
      const file = new File([xlsxWrite([{name: 'Client Summary', rows: sum}, {name: 'Holdings', rows: hold}])], 'ZZMO_RS_Alpha_Bluechip.xlsx');
      const x = await maReadFile(file, 'aum', '', false);
      const s = await maReadFile(file, 'sip', '', true);
      MA.picked = {'stocks-motilal-oswal:aum': file}; MA.result = null; MA.uploadType = 'platform'; MA.createClients = true;
      await maUploadAll(); closeModal(); maInvalidate();
      const held = maState().holdings.filter(h=>/^ZZ MO /.test((h._c || {}).name || '') && h.platform === 'Motilal Oswal').map(h=>h._c.name + '|' + h.invested + '|' + h.current_value);
      return {layout: x.layout, rows: x.rows.map(h=>h.client_name + '|' + h.invested + '|' + h.current_value + '|' + h.extra.holdings.map(y=>y.stock).join('+') + '|' + h.extra.realisedPL),
        sip: s.rows.length, held, err: (MA.result.results.find(y=>!y.job.auto) || {}).error || ''};
    });
    if(r.layout !== 'mo_model_portfolio') throw new Error('read as ' + r.layout);
    if(r.rows.join() !== 'ZZ MO ALPHA|499900|520000|AAA+BBB|null,ZZ MO BETA|250000|240000|CCC|0') throw new Error(r.rows.join(' ; '));
    if(r.sip) throw new Error(r.sip + ' SIPs');
    if(r.err || r.held.slice().sort().join() !== 'ZZ MO ALPHA|499900|520000,ZZ MO BETA|250000|240000') throw new Error('held: ' + r.held.join(', ') + ' ' + r.err);
    return r.rows.join(' · ') + ' (Beta: Total − Withdrawal, Net blank)';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
