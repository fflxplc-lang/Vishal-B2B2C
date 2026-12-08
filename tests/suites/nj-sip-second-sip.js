/* NJ SIP REPORT: A SECOND SIP IN THE SAME SCHEME IS READ (05-12-2026). Synthetic data only.
   Reported: "I uploaded this NJ SIP report, it only shows 55,000". The report held 19 SIPs, 75,000 a month;
   14 were read. NJ prints a later SIP on the same scheme and folio (a step-up) on the row under the first,
   with Sr No, Investor, Scheme and Folio blank — merged cells — and those rows were skipped. This file is
   that layout: 4 SIP lines, two of them continuation rows, and the report's own "Total No of SIP : 4".
   Every line comes in, the two in one folio stay two SIPs, and a count that differs from the report's
   is said on the read. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const cid = await t.eval(async ()=>{
    const c = {id: uid('CMS'), cmsName: MA_TPL_C1.name, pan: MA_TPL_C1.pan, mobile: MA_TPL_C1.mobile, email: MA_TPL_C1.email, rmName: currentUser, createdAt: new Date().toISOString()};
    initState('CMS', c); DB.clients.push(c); await save('clients'); return c.id;
  });
  const sheet = (name, total) => {
    const head = ['Sr No.', 'Investor', 'Scheme', 'Folio No', 'Start Date', 'End Date', 'Cease Date', 'Frequency', 'No Of Installments', 'SIP Installment Amount',
      'Total Invested Value', 'Bal.\n Units', 'Cur.\n NAV', 'Current Value', 'Div R.', 'Div P.', 'Total\n (Rs.)', 'Annualized\n Return (%)', 'Abs.\n Return (%)', 'Latest Installment Date'];
    const data = [
      [1, name, 'ZZ Flexi Cap Fund - Gr', '11112222', '10-05-2023', '10-12-2039', '-', 'Monthly', 31, 4000, 124000, 100, 1500, 150000, 0, 0, 150000, 12, 21, '10-11-2025'],
      ['', '', '', '', '10-11-2025', '10-06-2042', '-', 'Monthly', 1, 4000, 4000, 2.5, 1500, 3750, 0, 0, 3750, 0, -6, '10-11-2025'],
      [2, name, 'ZZ Mid Cap Fund - Gr', '33334444', '05-05-2023', '05-12-2039', '-', 'Monthly', 31, 1000, 31000, 40, 900, 36000, 0, 0, 36000, 10, 16, '05-11-2025'],
      ['', '', '', '', '06-11-2025', '05-06-2042', '-', 'Monthly', 1, 5000, 5000, 5.4, 900, 4860, 0, 0, 4860, 0, -2.8, '06-11-2025']];
    return [{name: 'Sheet0', rows: [[''], ['SIP Valuation Report'], head].concat(data)
      .concat([['Total No of SIP : ' + total, '', '', '', '', '', '', '', 'Total :', 14000, 164000, '', '', 194610, 0, 0, 194610, '', '', ''], ['Note:'], ['1) Folio No. with * symbol indicate Destatementized Folios.']])}];
  };

  await t.step('the reader takes all four lines, the continuation rows filled from the line above', async () => {
    const r = await t.eval(async (sh)=>{
      const p = await maNjSipReport(new File([xlsxWrite(sh)], 'SIP_VAL_RPT.xlsx'));
      return {n: p.rows.length, monthly: p.rows.reduce((n, x)=>n + (x.monthly_amount || 0), 0), schemes: p.rows.map(x=>x.security_name + '/' + x.identifier + '/' + x.start_date), notes: p.notes};
    }, sheet('ZZ Investor', 4));
    if(r.n !== 4 || r.monthly !== 14000) throw new Error(JSON.stringify(r));
    if(r.notes.some(n=>/Check this file/.test(n))) throw new Error('warned though the count matches: ' + r.notes.join(' | '));
    return '4 SIPs, ₹14,000 a month: ' + r.schemes.join(' · ');
  });

  const clientName = await t.eval(()=>MA_TPL_C1.name);
  await t.step('uploaded for the client: four live SIPs, ₹14,000 a month — two in each folio', async () => {
    const r = await t.eval(async ([cid, sh])=>{
      cwiOpen(cid); cwi.platformId = 'mf-nj'; cwi.kind = 'sip'; cwi.file = new File([xlsxWrite(sh)], 'SIP_VAL_RPT.xlsx');
      document.getElementById('cwiPlatform').value = 'mf-nj'; document.getElementById('cwiKind').value = 'sip';
      await cwiRead();
      if(cwi.needsChoice) cwi.confirm = true;
      const can = cwiCanImport(), layout = cwi.read && cwi.read.layout;
      if(can.ok){ await cwiImport(); await new Promise(z=>setTimeout(z, 500)); }
      cwiClose();
      maInvalidate();
      const sips = maState().sips.filter(r=>r._c.ck === 'c:' + cid && r.live !== false);
      const saved = (DB.platformSips || []).filter(x=>x.clientId === cid && !x.deletedAt);
      return {can, layout, live: sips.length, monthly: sips.reduce((n, r)=>n + (Number(r.monthly_amount) || 0), 0), saved: saved.length,
        keys: new Set(saved.map(x=>x.key)).size};
    }, [cid, sheet(clientName, 4)]);
    if(!r.can.ok) throw new Error('could not import: ' + JSON.stringify(r.can));
    if(r.live !== 4 || r.monthly !== 14000) throw new Error(JSON.stringify(r));
    if(r.saved !== 4 || r.keys !== 4) throw new Error('saved ' + r.saved + ' lines, ' + r.keys + ' distinct');
    return '4 live SIPs, ₹' + r.monthly.toLocaleString('en-IN') + ' a month, 4 saved lines';
  });

  await t.step('the same report uploaded again: every line already on file, none ceased, still four SIPs', async () => {
    const r = await t.eval(async ([cid, sh])=>{
      cwiOpen(cid); cwi.platformId = 'mf-nj'; cwi.kind = 'sip'; cwi.file = new File([xlsxWrite(sh)], 'SIP_VAL_RPT_again.xlsx');
      document.getElementById('cwiPlatform').value = 'mf-nj'; document.getElementById('cwiKind').value = 'sip';
      await cwiRead();
      const statuses = (cwi.rows || []).map(x=>x.status), cease = ((cwi.sipPlan || {}).cease || []).length;
      cwiClose();
      maInvalidate();
      const sips = maState().sips.filter(r=>r._c.ck === 'c:' + cid && r.live !== false);
      return {statuses, cease, live: sips.length};
    }, [cid, sheet(clientName, 4)]);
    if(r.statuses.join() !== 'same,same,same,same' || r.cease || r.live !== 4) throw new Error(JSON.stringify(r));
    return 'all four "already on file", none offered as inactive';
  });

  await t.step('a report whose own count differs from what was read says so', async () => {
    const notes = await t.eval(async (sh)=>(await maNjSipReport(new File([xlsxWrite(sh)], 'x.xlsx'))).notes, sheet('ZZ Someone', 5));
    if(!notes.some(n=>/says it holds 5 SIPs, and 4 could be read/.test(n))) throw new Error(notes.join(' | '));
    return notes[notes.length - 1];
  });
});
