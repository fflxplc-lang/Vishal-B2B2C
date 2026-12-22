/* 12-12-2026: the profile's Certifications card asks for the EUIN renewal date and the certification's
   number, start, end and validity dates. They are saved on the person's own record, an end before the
   start is refused, and the team member form shows the same fields. */
const {suite} = require('../lib/harness');

suite(async t => {
  const card = name => t.page.locator('.card', {has: t.page.locator('.section-title', {hasText: name})});
  const open = async () => { await t.eval(()=>{ closeModal(); navigate('profile'); }); await t.wait(300); };
  const DATES = {euinRenewalDate: '2027-03-31', certStartDate: '2024-04-01', certEndDate: '2027-03-31', certValidityDate: '2027-03-31'};

  await t.step('the Certifications card asks for the renewal date, the number and the three dates', async () => {
    await open();
    const r = await t.eval(()=>{
      const box = id => document.getElementById('f_' + id);
      const label = id => { const el = box(id); const f = el && el.closest('.field'); const l = f && f.querySelector('label'); return l ? l.textContent.trim() : ''; };
      const ids = ['arnNo', 'euinNo', 'euinRenewalDate', 'nismCert', 'nismCertNo', 'certStartDate', 'certEndDate', 'certValidityDate'];
      return ids.map(id=>({id, here: !!box(id), type: box(id) ? box(id).type : '', label: label(id)}));
    });
    const want = {euinRenewalDate: 'EUIN Renewal Date', nismCertNo: 'Certification Number', certStartDate: 'Start Date',
      certEndDate: 'End Date', certValidityDate: 'Validity Date'};
    const bad = [];
    r.forEach(x=>{
      if(!x.here) bad.push(x.id + ' is not on the card');
      if(want[x.id] && x.label.indexOf(want[x.id]) !== 0) bad.push(x.id + ' is labelled "' + x.label + '"');
      if(/Date$/.test(x.id) && x.type !== 'date') bad.push(x.id + ' is a ' + x.type + ' box, not a date');
    });
    if(r.find(x=>x.id === 'nismCertNo' && /optional/i.test(x.label))) bad.push('Certification Number still says optional');
    if(bad.length) throw new Error(bad.join(' | '));
    return r.map(x=>x.label).join(' · ');
  });

  await t.step('saved on the person\'s own record', async () => {
    await open();
    await t.page.fill('#f_arnNo', 'ARN-123456');
    await t.page.fill('#f_euinNo', 'E123456');
    await t.page.fill('#f_nismCert', 'NISM-Series-V-A');
    await t.page.fill('#f_nismCertNo', 'NISM-201900012345');
    for(const [k, v] of Object.entries(DATES)) await t.page.fill('#f_' + k, v);
    await card('Certifications').getByRole('button', {name: 'Save Certifications'}).click();
    await t.wait(500);
    const r = await t.eval(async ()=>{
      const u = me();
      const s = ((await sget('team')) || []).find(x=>x.id === u.id) || {};
      return {no: s.nismCertNo, euinRenewalDate: s.euinRenewalDate, certStartDate: s.certStartDate, certEndDate: s.certEndDate, certValidityDate: s.certValidityDate,
        audit: DB.auditLog.filter(a=>a.recordId === u.id && /Certifications/.test(a.action)).length};
    });
    const bad = [];
    if(r.no !== 'NISM-201900012345') bad.push('number stored as ' + r.no);
    Object.keys(DATES).forEach(k=>{ if(r[k] !== DATES[k]) bad.push(k + ' stored as ' + r[k]); });
    if(!r.audit) bad.push('no audit line');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'number and four dates on the server, with an audit line';
  });

  await t.step('an End Date before the Start Date is refused, and nothing is saved', async () => {
    await open();
    await t.page.fill('#f_certEndDate', '2023-01-01');
    t.dialogs.length = 0;
    await card('Certifications').getByRole('button', {name: 'Save Certifications'}).click();
    await t.wait(500);
    const r = await t.eval(async ()=>{
      const u = me();
      const s = ((await sget('team')) || []).find(x=>x.id === u.id) || {};
      return {end: s.certEndDate};
    });
    if(!t.dialogs.some(d=>/End Date .* before the Start Date/.test(d))) throw new Error('no message: ' + JSON.stringify(t.dialogs));
    if(r.end !== DATES.certEndDate) throw new Error('the End Date was saved as ' + r.end);
    return 'refused: ' + t.dialogs.find(d=>/End Date/.test(d));
  });

  await t.step('the team member form shows the same fields with what was saved', async () => {
    const r = await t.eval(async ()=>{
      closeModal();
      const u = me();
      openMemberForm(u.id);
      await new Promise(z=>setTimeout(z, 400));
      const v = id => (document.querySelector('#modalBody #f_' + id) || {}).value;
      return {local: me().certEndDate, no: v('nismCertNo'), renew: v('euinRenewalDate'), start: v('certStartDate'), end: v('certEndDate'), valid: v('certValidityDate')};
    });
    if(r.no !== 'NISM-201900012345' || r.renew !== DATES.euinRenewalDate || r.start !== DATES.certStartDate
      || r.end !== DATES.certEndDate || r.valid !== DATES.certValidityDate) throw new Error(JSON.stringify(r));
    return 'all five shown';
  });

  await t.step('Team Members exports every member\'s EUIN details as an Excel sheet', async () => {
    await t.eval(async ()=>{
      closeModal();
      const now = new Date().toISOString();
      const mk = (o)=>{ const m = Object.assign({id: uid('TM'), role: 'Relationship Manager', status: 'Active', createdAt: now}, o); DB.team.push(m); return m; };
      const soon = new Date(); soon.setDate(soon.getDate() + 10);
      mk({name: 'ZZ Euin Due', email: 'zz.due@finowise.test', branch: 'Pune', arnNo: 'ARN-222222', euinNo: 'E222222', euinRenewalDate: localDateKey(soon)});
      mk({name: 'ZZ Euin Lapsed', email: 'zz.lapsed@finowise.test', branch: 'Pune', status: 'Inactive', arnNo: 'ARN-333333', euinNo: 'E333333', euinRenewalDate: '2025-01-31'});
      mk({name: 'ZZ No Euin', email: 'zz.none@finowise.test', branch: 'Pune'});
      await save('team');
      navigate('teammembers');
    });
    await t.wait(400);
    const [dl] = await Promise.all([t.page.waitForEvent('download', {timeout: 10000}), t.page.click('#tmEuinExport')]);
    const file = await dl.path();
    const bytes = Array.from(require('fs').readFileSync(file));
    const r = await t.eval(async ({bytes, name})=>{
      const book = await impReadAllSheets(new File([new Uint8Array(bytes)], name));
      const tb = book.tables[0];
      const at = h => tb.headers.indexOf(h);
      const row = n => { const x = tb.rows.find(rw=>rw[at('Name')] === n); return x ? Object.fromEntries(tb.headers.map((h, i)=>[h, x[i]])) : null; };
      return {sheet: tb.name, headers: tb.headers, n: tb.rows.length, team: peopleOpenToMe(DB.team).filter(x=>!x.deletedAt).length,
        me: row(me().name), due: row('ZZ Euin Due'), lapsed: row('ZZ Euin Lapsed'), none: row('ZZ No Euin'),
        audit: DB.auditLog.some(a=>a.action === 'EUIN Details Exported')};
    }, {bytes, name: dl.suggestedFilename()});
    const bad = [];
    ['Employee ID', 'Name', 'Branch', 'Status', 'AMFI ARN', 'EUIN', 'EUIN Renewal Date', 'EUIN Renewal Status', 'NISM Certification',
     'Certification Number', 'Start Date', 'End Date', 'Validity Date'].forEach(h=>{ if(r.headers.indexOf(h) < 0) bad.push('no ' + h + ' column'); });
    if(r.n !== r.team) bad.push(r.n + ' rows for ' + r.team + ' team members');
    if(!r.me || r.me['Certification Number'] !== 'NISM-201900012345' || !/2027/.test(String(r.me['Validity Date'])) || r.me['EUIN'] !== 'E123456')
      bad.push('my row: ' + JSON.stringify(r.me));
    if(!r.due || r.due['EUIN Renewal Status'] !== 'Due within 30 days') bad.push('due: ' + JSON.stringify(r.due && r.due['EUIN Renewal Status']));
    if(!r.lapsed || r.lapsed['EUIN Renewal Status'] !== 'Renewal overdue' || r.lapsed['Status'] !== 'Inactive') bad.push('lapsed: ' + JSON.stringify(r.lapsed));
    if(!r.none || r.none['EUIN Renewal Status'] !== 'No EUIN') bad.push('none: ' + JSON.stringify(r.none && r.none['EUIN Renewal Status']));
    if(!/^EUIN_details_\d{4}-\d{2}-\d{2}\.xlsx$/.test(dl.suggestedFilename())) bad.push('file named ' + dl.suggestedFilename());
    if(!r.audit) bad.push('the export is not in the audit trail');
    if(bad.length) throw new Error(bad.join(' | '));
    return dl.suggestedFilename() + ': ' + r.n + ' members, ' + r.headers.length + ' columns; renewal due / overdue / no EUIN marked';
  });
});
