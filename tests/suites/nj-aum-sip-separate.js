/* NJ'S AUM AND SIP REPORTS EACH GO TO THEIR OWN SECTION (19-11-2026).

   Reported: uploading NJ's AUM (Scheme Wise Valuation) report put the same
   amounts into the client's SIPs too — read a second time as a SIP file,
   each holding became a SIP of its invested amount, and the client's real
   SIPs were offered up as inactive. Now:
     · the AUM report updates AUM only, and touches no SIP;
     · the SIP report (its own map) updates SIPs only, and touches no AUM;
       a ceased SIP comes in ceased and is not counted;
     · each report chosen under the other kind is refused, and says which it is;
     · a holdings sheet from any platform is not read as SIPs because it has
       an "Amount" column.
   Synthetic files in NJ's exact layouts (the sample templates). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let cid;

  /* What the client's book says: AUM, live SIP a month, and how many SIP rows. */
  const book = () => t.eval(cid=>{
    maInvalidate();
    const c = DB.clients.find(x=>x.id === cid), st = maState();
    const sips = st.sips.filter(r=>r._c.ck === 'c:' + cid);
    const live = sips.filter(r=>r.live !== false && !/ceased|inactive|stopped|closed/i.test(r.status || ''));
    return {aum: Math.round(clientBookAum(c)), sip: live.reduce((n, r)=>n + (Number(r.monthly_amount) || Number(r.sip_amount) || 0), 0),
      sipRows: sips.length, live: live.map(r=>r.security_name).sort(), holdings: st.holdings.filter(r=>r._c.ck === 'c:' + cid).length};
  }, cid);
  const run = (kind, which) => t.eval(async ([cid, kind, which])=>{
    const p = maPlatforms().find(x=>x.id === 'mf-nj');
    const b = maClientTemplateBook(p, which, {asOn: '2026-11-18'});
    cwiOpen(cid); cwi.platformId = 'mf-nj'; cwi.kind = kind; cwi.file = new File([xlsxWrite(b.sheets)], 'NJ_' + which + '_' + kind + '.xlsx');
    document.getElementById('cwiPlatform').value = 'mf-nj'; document.getElementById('cwiKind').value = kind;
    await cwiRead();
    if(cwi.needsChoice){ cwi.confirm = true; }
    const seen = {step: cwi.step, err: cwi.err, layout: cwi.read && cwi.read.layout, rows: (cwi.rows || []).length, sipBox: !!document.getElementById('cwiSipBox'),
      sipPlan: cwi.sipPlan ? {active: (cwi.sipPlan.active || []).length, cease: (cwi.sipPlan.cease || []).length, source: cwi.sipPlan.source} : null, can: cwiCanImport()};
    if(seen.can.ok){ await cwiImport(); await new Promise(z=>setTimeout(z, 500)); }
    cwiClose();
    return seen;
  }, [cid, kind, which]);

  await t.step('a client with a real NJ SIP already on file', async () => {
    cid = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: MA_TPL_C1.name, pan: MA_TPL_C1.pan, mobile: MA_TPL_C1.mobile, email: MA_TPL_C1.email, rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      await maSaveManual(c.id, 'NJ', 'MF', 'sip', [{security_name: 'ZZ Existing Bluechip Fund - Gr', identifier: '55501', sip_amount: 3000, monthly_amount: 3000, frequency: 'Monthly', status: 'Active', live: true, start_date: '2023-01-05'}], 'test');
      return c.id;
    });
    const b = await book();
    if(b.sip !== 3000) throw new Error(JSON.stringify(b));
    return 'SIP ₹3,000 a month on file';
  });

  await t.step('the AUM report: AUM goes up by the report\'s current value; the SIPs do not change, and none is offered as inactive', async () => {
    const before = await book();
    const r = await run('aum', 'aum');
    const after = await book();
    if(r.layout !== 'nj_valuation' || !r.can.ok) throw new Error('read: ' + JSON.stringify(r));
    if(r.sipBox || (r.sipPlan && (r.sipPlan.active || r.sipPlan.cease))) throw new Error('the AUM report offered SIP changes: ' + JSON.stringify(r.sipPlan));
    if(after.aum - before.aum !== 249309) throw new Error('AUM went from ' + before.aum + ' to ' + after.aum + ', the report says 2,49,309');
    if(after.sip !== before.sip || after.sipRows !== before.sipRows) throw new Error('SIPs changed: ' + JSON.stringify({before, after}));
    return 'AUM +₹2,49,309; SIP still ₹' + after.sip + ' a month, ' + after.sipRows + ' SIP row(s)';
  });

  await t.step('the SIP report: SIPs come in (the ceased one not counted); AUM does not change', async () => {
    const before = await book();
    const r = await run('sip', 'sip');
    const after = await book();
    if(r.layout !== 'nj_sip' || !r.can.ok) throw new Error('read: ' + JSON.stringify(r));
    if(after.aum !== before.aum || after.holdings !== before.holdings) throw new Error('AUM changed: ' + JSON.stringify({before, after}));
    if(!after.live.includes('HDFC Flexi Cap Fund - Gr') || after.live.includes('SBI Small Cap Fund - Gr')) throw new Error('live SIPs: ' + after.live.join(', '));
    return 'live SIPs now: ' + after.live.join(', ') + ' (₹' + after.sip + ' a month); SBI Small Cap ceased, not counted; AUM unchanged at ₹' + after.aum;
  });

  await t.step('each report chosen under the other kind is refused, says which it is, and imports nothing', async () => {
    const before = await book();
    const a = await run('sip', 'aum');          // the AUM report, chosen as SIP
    const b = await run('aum', 'sip');          // the SIP report, chosen as holdings
    const after = await book();
    if(!/Scheme Wise Valuation \(AUM\) report/.test(a.err) || !/SIP Valuation Report/.test(b.err)) throw new Error(JSON.stringify({a: a.err, b: b.err}));
    if(JSON.stringify(before) !== JSON.stringify(after)) throw new Error('something was imported: ' + JSON.stringify({before, after}));
    return '"' + a.err.slice(0, 70) + '…" / "' + b.err.slice(0, 60) + '…"';
  });

  await t.step('the platform upload\'s automatic SIP pass finds no SIPs in the AUM report', async () => {
    const r = await t.eval(async ()=>{
      const p = maPlatforms().find(x=>x.id === 'mf-nj');
      const f = () => new File([xlsxWrite(maClientTemplateBook(p, 'aum', {asOn: '2026-11-18'}).sheets)], 'NJ_aum.xlsx');
      const strict = await maReadFile(f(), 'sip', '', true), loose = await maReadFile(f(), 'sip', '', false);
      return {strict: strict.rows.length, loose: loose.rows.length};
    });
    if(r.strict || r.loose) throw new Error(JSON.stringify(r));
    return 'none, read either way';
  });

  await t.step('a holdings sheet from another platform is not read as SIPs because it has an "Amount" column', async () => {
    const r = await t.eval(async ()=>{
      const rows = [['Client Name', 'Scheme Name', 'Folio No', 'Amount', 'Units', 'NAV', 'Current Value'],
        ['ZZ Other Client', 'ZZ Growth Fund - Gr', 'F-1', 100000, 1000, 130, 130000]];
      const f = () => new File([xlsxWrite([{name: 'Holdings', rows}])], 'other_holdings.xlsx');
      const asSip = await maReadFile(f(), 'sip', '', false), asAum = await maReadFile(f(), 'aum', '', false);
      return {sip: asSip.rows.length, aum: asAum.rows.length, value: (asAum.rows[0] || {}).current_value};
    });
    if(r.sip !== 0 || r.aum !== 1 || r.value !== 130000) throw new Error(JSON.stringify(r));
    return 'no SIPs from it; one holding of ₹1,30,000 when read as holdings';
  });

  await t.step('a plain SIP sheet with an "Amount" column and a frequency is still read as SIPs', async () => {
    const r = await t.eval(async ()=>{
      const rows = [['Client Name', 'Scheme Name', 'Folio No', 'Amount', 'Frequency', 'Start Date'], ['ZZ Other Client', 'ZZ Growth Fund - Gr', 'F-1', 2500, 'Monthly', '05-01-2024']];
      const res = await maReadFile(new File([xlsxWrite([{name: 'SIP', rows}])], 'other_sips.xlsx'), 'sip', '', false);
      return {n: res.rows.length, amt: (res.rows[0] || {}).sip_amount};
    });
    if(r.n !== 1 || r.amt !== 2500) throw new Error(JSON.stringify(r));
    return 'one SIP of ₹2,500';
  });

  await t.step('NJ\'s transaction-wise Scheme Wise Valuation Report: one holding per scheme from its heading and Sub Total, never the folio as the scheme', async () => {
    /* the layout of the report a user uploaded (07-12-2026): no Scheme column — each scheme a heading line, then one line per
       purchase with the folio ("*" = dematerialised), then the scheme's Sub Total; synthetic names and figures */
    const r = await t.eval(async ()=>{
      const H = ['Sr. No.', 'Investor', 'UCC', 'ISIN', 'Folio No', 'Date', 'Sub Type', 'Amount (₹)', 'Div.Reinv. (₹)', 'NAV (₹)', 'No Of Unit', 'NAV Date', 'Trn Days',
        'Current NAV (₹)', 'Current Value (₹)', 'Div R (₹)', 'Div P (₹)', 'Total (₹)', 'Annualized Return (%)', 'Abs. Return(%)'];
      const line = (n, isin, folio, amt, units, val) => [String(n), 'ZZ Txn Investor', '900001', isin, folio, '05-01-2024', 'SIP', String(amt), '-', '10.0000', String(units), '05-12-2026', '700', '12.00', String(val), '-', '-', String(val), '12.10', '20.00'];
      const rows = [['Scheme Wise - Valuation Report As on Date : 05-12-2026'], [''], ['ZZ Txn Investor', '', 'Your Relationship Handler'],
        ['Address', 'ZZ Street', 'Name'], ['City', 'ZZ City', 'Mobile'], [''], H,
        ['ZZ Alpha Large Cap Fund - Gr'], line(1, 'INF000ZZ0101', '*90000001', 1000, 100, 1200), line(2, 'INF000ZZ0101', '*90000001', 1000, 90, 1080),
        ['Sub Total', '', '', '', '', '', '', '2000', '0', '10.5', '190', '', '', '', '2280', '0', '0', '2280', '12.10', '14.00'], ['Return : 12.10% | Weighted Avg. Abs. Return : 14.00'],
        ['ZZ Beta Mid Cap Fund - Regular Gr'], line(3, 'INF000ZZ0202', '90000002/11', 5000, 400, 6500),
        ['Sub Total', '', '', '', '', '', '', '5000', '0', '12.5', '400', '', '', '', '6500', '0', '0', '6500', '18.00', '30.00'], ['Return : 18.00% | Weighted Avg. Abs. Return : 30.00'],
        ['Grand Total', '', '', '', '', '', '', '7000', '0', '', '590', '', '', '', '8780', '0', '0', '8780', '16.00', '25.43'], ['Return : 16.00%'],
        ['Current Value of your Total Investment is ₹ 8,780'], [''], ['Note :'], ['1) Folio No. with * symbol indicate Destatementized folio']];
      const f = () => new File([xlsxWrite([{name: 'Sheet0', rows}])], 'MF_VAL_RPT_ZZ.xlsx');
      const aum = await maReadFile(f(), 'aum', '', false), sip = await maReadFile(f(), 'sip', '', false);
      return {layout: aum.layout, sip: {rows: sip.rows.length, wrongKind: sip.wrongKind || null},
        rows: aum.rows.map(h=>({n: h.security_name, isin: h.isin, folio: h.identifier, inv: h.invested, units: h.quantity, cur: h.current_value, xirr: h.xirr, who: h.client_name}))};
    });
    const want = [{n: 'ZZ Alpha Large Cap Fund - Gr', isin: 'INF000ZZ0101', folio: '90000001', inv: 2000, units: 190, cur: 2280, xirr: 12.1, who: 'ZZ Txn Investor'},
      {n: 'ZZ Beta Mid Cap Fund - Regular Gr', isin: 'INF000ZZ0202', folio: '90000002/11', inv: 5000, units: 400, cur: 6500, xirr: 18, who: 'ZZ Txn Investor'}];
    if(r.layout !== 'nj_valuation' || JSON.stringify(r.rows) !== JSON.stringify(want)) throw new Error(JSON.stringify(r));
    if(r.sip.rows || r.sip.wrongKind !== 'aum') throw new Error('as SIP: ' + JSON.stringify(r.sip));
    return '2 schemes (₹2,280 + ₹6,500 = the Grand Total ₹8,780), ISIN and folio from the lines, "*" dropped; refused as a SIP file';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
