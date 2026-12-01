/* PIPER SERICA — CLIENT-WISE FROM THE AIF STATEMENT OF ACCOUNT (24-11-2026).
   Client Summary + Investment Details + Transaction Summary + Unallocated Details. A folio is two
   lines: its investments (Amount Invested → Current Valuation) and its cash balance; summary cells
   left blank are worked out from the schemes. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();

  await t.step('the Client-Wise template for Piper Serica is the statement, and reads back', async () => {
    const r = await t.eval(async ()=>{
      const out = [];
      for(const pid of ['aif-piper-serica', 'stocks-piper-serica']){
        const p = maPlatforms().find(x=>x.id === pid);
        if(!p){ out.push(pid + ': no platform'); continue; }
        const b = maClientTemplateBook(p, 'aum', {asOn: '2026-11-24'});
        const x = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), 'aum', '', false);
        const s = b.sheets[0].rows[1];
        out.push([pid, b.sheets.map(z=>z.name).join('+'), b.layout, x.layout, x.rows.length, x.rows[0].invested === s[15] && x.rows[0].current_value === s[16], x.rows[1].current_value === s[19], x.rows[0].as_of].join(':'));
      }
      return out;
    });
    const bad = r.filter(x=>!/:Client Summary\+Investment Details\+Transaction Summary\+Unallocated Details\+How to fill:piper_soa:piper_soa:2:true:true:2026-11-24$/.test(x));
    if(bad.length) throw new Error(bad.join(' | '));
    return r.map(x=>x.split(':')[0]).join(', ') + ' — statement layout, read back';
  });

  await t.step('blank summary formulas are worked out from the schemes; cash is its own line; two folios kept apart', async () => {
    const r = await t.eval(async ()=>{
      const SH = ['Folio No', 'Investor Name', 'Fund', 'SEBI Reg. No.', 'Class of Units', 'Date of Agreement', 'Distributor Code', 'Distributor Name', 'Statement Date', 'Commitment (INR)',
        'Called-Up (INR)', 'Uncalled (INR)', 'Received (INR)', 'Not Received (INR)', 'Repaid (INR)', 'Amount Invested (INR)', 'Current Valuation (INR)', 'Unrealised Gain (INR)',
        'Change in Value (%)', 'Cash Balance incl. Liquid Fund (INR)', 'Total Value incl. Cash (INR)', 'No. of Schemes'];
      const sum = [SH, ['ZZAIF1', 'ZZ PS ALPHA', 'PIPER SERICA ANGEL FUND', 'X', 'Class A', '22-06-2023', 'D1', 'Dist', '24-11-2026', 300000, 300000, 0, 300000, 0, 0, '', '', '', '', 20000, '', ''],
                       ['ZZAIF2', 'ZZ PS BETA', 'PIPER SERICA ANGEL FUND', 'X', 'Class B', '01-01-2024', 'D1', 'Dist', '24-11-2026', 100000, 100000, 0, 100000, 0, 0, 90000, 99000, 9000, 0.1, 0, 99000, 1]];
      const DH = ['Folio No', 'Investor Name', 'Sr No', 'Scheme Name', 'Capital Commitment at Time of Investment (INR)', 'Allocation at Cost (%)', 'Amount Invested (INR)', 'Face Value (INR)', 'No. of Units', 'Current NAV (INR)', 'Current Valuation (INR)', 'Gain/Loss (INR)', 'Change in Value (%)'];
      const det = [DH, ['ZZAIF1', 'ZZ PS ALPHA', 1, 'PS ONE', 300000, 0.5, 100000, 1000, 100, 1500, 150000, '', 0.5], ['ZZAIF1', 'ZZ PS ALPHA', 2, 'PS TWO', 300000, 0.5, 150000, 1000, 150, 1000, '', '', 0],
        ['ZZAIF2', 'ZZ PS BETA', 1, 'PS THREE', 100000, 1, 90000, 1000, 90, 1100, 99000, 9000, 0.1], [], ['TOTAL']];
      const TH = ['Folio No', 'Investor Name', 'Sr No', 'Transaction Type', 'Amount (INR)'];
      const file = new File([xlsxWrite([{name: 'Client Summary', rows: sum}, {name: 'Investment Details', rows: det},
        {name: 'Transaction Summary', rows: [TH, ['ZZAIF1', 'ZZ PS ALPHA', 1, 'Funds Received', 300000], ['ZZAIF1', 'ZZ PS ALPHA', 2, 'Cash Balance (Incl. Liquid Fund)', 20000]]},
        {name: 'Unallocated Details', rows: [TH, ['ZZAIF1', 'ZZ PS ALPHA', 1, 'Funds Unutilized', 20000]]}])], 'ZZ_Piper_Serica_SOA.xlsx');
      const x = await maReadFile(file, 'aum', '', false);
      MA.picked = {'aif-piper-serica:aum': file}; MA.result = null; MA.uploadType = 'platform'; MA.createClients = true;
      await maUploadAll(); closeModal(); maInvalidate();
      const held = maState().holdings.filter(h=>/^ZZ PS /.test((h._c || {}).name || '') && h.platform === 'Piper Serica').map(h=>h._c.name + '|' + h.invested + '|' + h.current_value);
      return {layout: x.layout, rows: x.rows.map(h=>h.client_name + '|' + h.security_name + '|' + h.invested + '|' + h.current_value), held,
        err: (MA.result.results.find(y=>!y.job.auto) || {}).error || ''};
    });
    if(r.layout !== 'piper_soa') throw new Error('read as ' + r.layout);
    const want = ['ZZ PS ALPHA|PIPER SERICA ANGEL FUND — Class A|250000|300000', 'ZZ PS ALPHA|PIPER SERICA ANGEL FUND — Cash balance incl. liquid fund|20000|20000',
      'ZZ PS BETA|PIPER SERICA ANGEL FUND — Class B|90000|99000'];
    if(r.rows.join() !== want.join()) throw new Error(r.rows.join(' ; '));
    if(r.err || r.held.slice().sort().join() !== ['ZZ PS ALPHA|20000|20000', 'ZZ PS ALPHA|250000|300000', 'ZZ PS BETA|90000|99000'].join()) throw new Error('held: ' + r.held.join(', ') + ' ' + r.err);
    return r.rows.join(' · ');
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
