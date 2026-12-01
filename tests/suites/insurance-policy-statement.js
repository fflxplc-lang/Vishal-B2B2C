/* INSURANCE · BAJAJ LIFE — THE POLICY STATEMENT (26-11-2026).
   Insurance is a category of its own (Bajaj Life its first platform). The policy statement's
   values come from the Fund Value sheet (each fund: Total Premium Paid → Fund Value) and the rest
   from Client Summary. A client's other policies stay when one policy's statement is uploaded;
   the same policy is updated. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('Insurance · Bajaj Life is on the upload matrix; both templates are the statement and read back', async () => {
    const r = await t.eval(async ()=>{
      const p = maPlatforms().find(x=>x.id === 'insurance-bajaj-life');
      if(!p) return 'no platform';
      const out = [];
      for(const b of [maTemplateBook(p, 'aum', {asOn: '2026-10-30'}), maClientTemplateBook(p, 'aum', {asOn: '2026-10-30'})]){
        const x = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), 'aum', '', false);
        out.push([b.sheets.map(s=>s.name).join('+'), b.layout, x.layout, b.samples, x.rows.length, x.rows.map(h=>h.security_name + '=' + h.invested + '>' + h.current_value).join(';'), (x.rows[0] || {}).as_of].join('|'));
      }
      return out;
    });
    if(!Array.isArray(r)) throw new Error(r);
    if(!/^Client Summary\+Fund Value\+How to fill\|ins_policy\|ins_policy\|3\|3\|/.test(r[0]) || !/\|2026-10-30$/.test(r[0])) throw new Error(r[0]);
    if(!/^Client Summary\+Fund Value\+How to fill\|ins_policy\|ins_policy\|1\|1\|SAMPLE EQUITY INDEX FUND=250000>270000\|2026-10-30$/.test(r[1])) throw new Error(r[1]);
    return 'platform-wise: 3 fund lines · client-wise: 1';
  });

  await t.step('two policies for one client: one statement each, both kept; the same policy again updates it; values from Fund Value, details from Client Summary', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZIN1', cmsName: 'ZZ INSURED ONE', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const SH = ['Policy No', 'Policy Holder / Life Assured', 'Joint Life Assured', 'Insurer', 'Plan Name', 'Policy Status', 'Policy Start Date', 'Policy End Date', 'Next Due Date',
        'Life Insurance Cover (₹)', 'Total Premium Paid (₹)', 'Fund Value As On', 'Total Fund Value (₹)', 'Nominee', 'Mobile', 'Email'];
      const FH = ['Policy No', 'Policy Holder', 'Fund Value As On', 'Fund Name', 'Asset Class', 'Total Premium Paid (₹)', 'Fund Value (₹)', 'Percentage'];
      const stmt = (pol, plan, funds, total) => new File([xlsxWrite([
        {name: 'Client Summary', rows: [SH, [pol, 'ZZ INSURED ONE', 'ZZ JOINT', 'Bajaj Life', plan, 'ISSUED', '30-03-2026', '27-03-2046', '28-03-2027', 2500000, total[0], '25-11-2026', total[1], 'ZZ Nominee', '9000000077', 'zz.ins@example.com']]},
        {name: 'Fund Value', rows: [FH].concat(funds.map(f=>[pol, 'ZZ INSURED ONE', '25-11-2026', f[0], f[1], f[2], f[3], 0.5]))}])], pol + '.xlsx');
      const imp = async (file) => {
        cwiOpen('CMS-ZZIN1'); cwi.platformId = 'insurance-bajaj-life'; cwi.kind = 'aum'; cwi.file = file;
        const ps = document.getElementById('cwiPlatform'); if(ps) ps.value = 'insurance-bajaj-life';
        const ks = document.getElementById('cwiKind'); if(ks) ks.value = 'aum';
        await cwiRead(); const err = cwi.err || ''; const repl = (cwi.replace || []).length; const kept = ((document.getElementById('cwiKeptBox') || {}).textContent || '').replace(/\s+/g, ' ');
        await cwiImport(); await new Promise(z=>setTimeout(z, 400)); cwiClose(); return {err, repl, kept};
      };
      const held = () => { maInvalidate(); return maState().holdings.filter(h=>h._c.clientId === 'CMS-ZZIN1').map(h=>h.product + '|' + h.identifier + '|' + h.security_name + '|' + h.invested + '|' + h.current_value).sort(); };
      const a = await imp(stmt('0000000111', 'ZZ ULIP ONE', [['ZZ EQUITY FUND', 'Equity', 100000, 120000], ['ZZ BOND FUND', 'Debt', 50000, 52000]], [150000, 172000]));
      const b = await imp(stmt('0000000222', 'ZZ ULIP TWO', [['ZZ INDEX FUND', 'Equity', 200000, 210000]], [200000, 210000]));
      const afterB = held();
      const c2 = await imp(stmt('0000000111', 'ZZ ULIP ONE', [['ZZ EQUITY FUND', 'Equity', 100000, 130000], ['ZZ BOND FUND', 'Debt', 50000, 53000]], [150000, 183000]));
      const line = (DB.platformHoldings || []).find(h=>h.clientId === 'CMS-ZZIN1' && h.source === 'multiasset');
      const client = DB.clients.find(x=>x.id === 'CMS-ZZIN1');
      const row = maState().holdings.find(h=>h._c.clientId === 'CMS-ZZIN1' && h.identifier === '0000000111');
      return {a, b, c2, afterB, after: held(), line: line && line.product + '|' + line.invested + '|' + line.current, email: client.email, mobile: client.mobile,
        pol: row && row.extra && row.extra.policy && [row.extra.policy.planName, row.extra.policy.jointLifeAssured, row.extra.policy.lifeCover, row.extra.policy.nominee].join('|')};
    });
    if(r.a.err || r.b.err || r.c2.err) throw new Error([r.a.err, r.b.err, r.c2.err].join(' '));
    const wantB = ['Insurance|0000000111|ZZ BOND FUND|50000|52000', 'Insurance|0000000111|ZZ EQUITY FUND|100000|120000', 'Insurance|0000000222|ZZ INDEX FUND|200000|210000'];
    if(r.afterB.join() !== wantB.join()) throw new Error('after the second policy: ' + r.afterB.join(', ') + ' ' + JSON.stringify(r.b));
    if(r.b.repl || !/policy 0000000111/.test(r.b.kept)) throw new Error('second policy would replace the first: ' + JSON.stringify(r.b));
    const want = ['Insurance|0000000111|ZZ BOND FUND|50000|53000', 'Insurance|0000000111|ZZ EQUITY FUND|100000|130000', 'Insurance|0000000222|ZZ INDEX FUND|200000|210000'];
    if(r.after.join() !== want.join()) throw new Error('after updating policy 111: ' + r.after.join(', '));
    if(r.line !== 'Insurance|350000|393000') throw new Error('client line: ' + r.line);
    if(r.email !== 'zz.ins@example.com' || r.mobile !== '9000000077') throw new Error('client details: ' + r.email + ' ' + r.mobile);
    if(r.pol !== 'ZZ ULIP ONE|ZZ JOINT|2500000|ZZ Nominee') throw new Error('policy details: ' + r.pol);
    return 'two policies kept, policy 111 updated · client Insurance line ' + r.line;
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
