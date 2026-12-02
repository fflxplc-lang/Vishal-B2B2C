/* RIA AI — A SAMPLE DOCUMENT AS THE FORMAT.

   "Read this report and I want the exact report of client K Zavitha", with
   a family financial plan (PDF) attached in the chat:

     1. the attached PDF is read for its structure — headings in order, the
        columns of each table — past page 10, without its page headers and
        footers
     2. the report is prepared for the client asked for, from their own and
        their family's records: family, income, expenses, loans, assets, net
        worth, insurance against cover needed, goals (the plan's too),
        portfolio, allocation against the risk profile, recommendations
     3. the sample's own column headings are kept; the sample's client's name
        and its written paragraphs never reach somebody else's report
     4. "k zavitha" is K Zavitha — never D S Zavitha as well
     5. the format is saved as a template: the next time, a name is enough
     6. the same file read back from the server (after a reload) gives the same headings
     7. questions about the file itself, and analysis of an attached data
        file, are not taken as a format request

   Synthetic family and figures only. */
const {suite} = require('../lib/harness');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

/* A plain PDF, written by hand: 12 pages, headings larger than the text, tables as rows of cells. */
function makePlan(){
  const py = String.raw`
import sys
pages = []
def page(lines):
    pages.append(lines)
H = 'Zzpradhan Family Financial Plan'
def p(*rows):
    out = [(H, 9, 40, 810, False)]
    y = 760
    for r in rows:
        kind = r[0]
        if kind == 'h':
            out.append((r[1], 16, 50, y, True)); y -= 30
        elif kind == 't':
            out.append((r[1], 10, 50, y, False)); y -= 16
        elif kind == 'row':
            xs = [50, 210, 340, 460]
            for i, c in enumerate(r[1]):
                out.append((c, 10, xs[i], y, False))
            y -= 16
    out.append(('Page %d of 12' % (len(pages) + 1), 9, 270, 30, False))
    page(out)
p(('h', 'Comprehensive Financial Plan'), ('t', 'Prepared for Mr. Anil Zzpradhan and family'), ('t', 'Prepared on 01 November 2026'))
p(('h', '1. Executive Summary'), ('t', 'This plan reviews where the Zzpradhan family stands today and what it should do next.'), ('t', 'Net worth is healthy but protection is short of what the family needs.'))
p(('h', '2. Family Details'), ('row', ['Member Name', 'Relation', 'Date of Birth', 'Occupation']), ('row', ['Anil Zzpradhan', 'Self', '01-01-1980', 'Engineer']), ('row', ['Meena Zzpradhan', 'Spouse', '02-02-1982', 'Teacher']))
p(('h', '3. Our Understanding of Your Situation'), ('t', 'Anil works in a large engineering firm and Meena teaches at a local school. They plan to send'), ('t', 'their daughter abroad for studies and want to retire by sixty with the same lifestyle.'), ('t', 'They prefer safety but accept some volatility for long term goals.'))
p(('h', '4. Income'), ('row', ['Source', 'Monthly', 'Annual']), ('row', ['Salary', '1,50,000', '18,00,000']))
p(('h', '5. Expenses'), ('row', ['Particulars', 'Frequency', 'Annual']), ('row', ['Household', 'Monthly', '4,80,000']))
p(('h', '6. Assets'), ('row', ['Asset', 'Category', 'Present Value']), ('row', ['Mutual funds', 'Investments', '20,00,000']))
p(('h', '7. Liabilities'), ('row', ['Loan', 'Outstanding', 'EMI', 'Rate']), ('row', ['Home loan', '30,00,000', '28,000', '8.6%']))
p(('h', '8. Net Worth'), ('t', 'Total assets less liabilities.'))
p(('h', '9. Insurance Review'), ('row', ['Insurer', 'Plan', 'Sum Assured', 'Premium']), ('row', ['LIC', 'Term', '50,00,000', '12,000']))
p(('h', '10. Goals'), ('row', ['Goal', 'Target Year', 'Goal Amount']), ('row', ['Education', '2034', '30,00,000']))
p(('h', '11. Asset Allocation'), ('row', ['Asset Class', 'Current %', 'Recommended %']), ('row', ['Equity', '70', '55']), ('h', '12. Recommendations'), ('t', 'Increase term cover and rebalance towards debt.'), ('h', '13. Disclaimer'), ('t', 'Investments are subject to market risks.'))
def esc(s): return s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
objs = []
def add(b): objs.append(b); return len(objs)
cat = add(None); pgs = add(None)
f1 = add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
f2 = add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>')
kids = []
for lines in pages:
    s = ''.join('BT /%s %d Tf %d %d Td (%s) Tj ET\n' % ('F2' if b else 'F1', size, x, y, esc(t)) for t, size, x, y, b in lines).encode('latin-1')
    c = add(b'<< /Length %d >>\nstream\n' % len(s) + s + b'\nendstream')
    kids.append(add(b'<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>' % (pgs, f1, f2, c)))
objs[cat - 1] = b'<< /Type /Catalog /Pages %d 0 R >>' % pgs
objs[pgs - 1] = b'<< /Type /Pages /Kids [%s] /Count %d >>' % (' '.join('%d 0 R' % k for k in kids).encode(), len(kids))
out = b'%PDF-1.4\n'; offs = []
for i, o in enumerate(objs, 1):
    offs.append(len(out)); out += b'%d 0 obj\n' % i + o + b'\nendobj\n'
x = len(out)
out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
open(sys.argv[1], 'wb').write(out)
`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfs-'));
  const file = path.join(dir, 'Zzpradhan_Family_Financial_Plan.pdf');
  const r = spawnSync('python3', ['-c', py, file]);
  if(r.status !== 0) throw new Error('could not make the sample: ' + r.stderr);
  return fs.readFileSync(file).toString('base64');
}

suite(async t => {
  await t.home();
  const pdf = makePlan();

  const ask = (q) => t.eval(async (q) => {
    if(!ai.open) aiTogglePanel();
    const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q;
    await aiSend();
    const rpt = ai.turns.slice().reverse().find(x => x.kind === 'rpt');
    const last = ai.turns[ai.turns.length - 1] || {};
    return {kind: last.kind || '', content: last.content || '', report: last.kind === 'rpt' ? last.report : null, said: ai.turns.slice(-3).map(x => x.content || '').join(' | '),
      options: (last.options || []).map(o => o.label), any: rpt ? rpt.report.title : ''};
  }, q);
  const sec = (rep, re) => rep.sections.find(s => re.test(s.title || ''));
  const kv = (s) => Object.fromEntries((s && s.rows) || []);

  await t.step('setup: K Zavitha with a family, a financial plan, holdings and insurance; D S Zavitha too', async () => {
    return t.eval(async () => {
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(x => x.name || x).find(x => x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push({id: 'TM-RFS-RM', name: 'ZZ Ritu Rfsrm', email: 'zz.ritu.rfs@finowise.test', role, status: 'Active', scope: 'own', branch: 'Pune', perms: fullPerms(true), adminFlags: {}, parentUserId: DB.team[0].id, createdAt: now});
      await save('team');
      const plan = {
        'income.0.desc': 'Salary', 'income.0.gross': '1800000',
        'expenses.0.desc': 'Household', 'expenses.0.mode': 'Monthly', 'expenses.0.amt': '40000',
        'expenses.1.desc': 'School fees', 'expenses.1.mode': 'Yearly', 'expenses.1.amt': '120000',
        'loans.0.type': 'Home loan', 'loans.0.out': '2500000', 'loans.0.emi': '25000', 'loans.0.rate': '8.5', 'loans.0.months': '180',
        'family.0.name': 'K Zavitha', 'family.0.relation': 'Self', 'family.1.name': 'Diya Zavitha', 'family.1.relation': 'Daughter', 'family.1.dob': '2014-06-01',
        'aspGoals.0.desc': 'Daughter education', 'aspGoals.0.year': '2032', 'aspGoals.0.pv': '2500000',
        'finAssets.bank.0.desc': 'Savings account', 'finAssets.bank.0.value': '300000',
        'nonFin.inv.0.desc': 'House', 'nonFin.inv.0.value': '9000000'};
      const cl = (id, name, extra) => Object.assign({id, cmsName: name, mobile: '97000' + id.slice(-5).replace(/\D/g, '0').padStart(5, '0'), branch: 'Pune', rmName: 'TM-RFS-RM',
        pan: 'ZZRFS1234' + id.slice(-1), riskProfile: 'Conservative', kycStatus: 'Validated', createdAt: now, mailingCity: 'Pune'}, extra || {});
      const cs = [cl('CMS-RFS-1', 'K Zavitha', {formData: {fp: plan}, annualIncome: 1800000, dob: '1979-03-10'}),
        cl('CMS-RFS-2', 'Ramesh Zavitha', {familyHeadLookup: 'CMS-RFS-1', relationshipWithFamilyHead: 'Spouse'}),
        cl('CMS-RFS-3', 'D S Zavitha', {riskProfile: 'Aggressive'})];
      cs.forEach(c => { initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.platformHoldings = (DB.platformHoldings || []).concat([
        {id: 'PFH-RFS-1', clientId: 'CMS-RFS-1', schemeName: 'ZZ Flexi Cap Fund', invested: 800000, current: 1200000, xirr: 13},
        {id: 'PFH-RFS-2', clientId: 'CMS-RFS-1', schemeName: 'ZZ Liquid Fund', invested: 290000, current: 300000},
        {id: 'PFH-RFS-3', clientId: 'CMS-RFS-2', schemeName: 'ZZ Large Cap Fund', invested: 150000, current: 200000},
        {id: 'PFH-RFS-4', clientId: 'CMS-RFS-3', schemeName: 'ZZ Small Cap Fund', invested: 90000, current: 100000}]);
      await save('platformHoldings');
      DB.insPolicies = (DB.insPolicies || []).concat([
        {id: 'INS-RFS-1', clientId: 'CMS-RFS-1', insCategory: 'Life Insurance', insLifeType: 'Term', insCompany: 'ZZ Life', insPlanName: 'ZZ Term', insSumAssured: 5000000, insPremium: 12000, status: 'Active'},
        {id: 'INS-RFS-2', clientId: 'CMS-RFS-2', insCategory: 'Health Insurance', insCompany: 'ZZ Health', insPlanName: 'ZZ Floater', insSumAssured: 500000, insPremium: 18000, status: 'Active'}]);
      await save('insPolicies');
      return DB.clients.filter(c => /^CMS-RFS/.test(c.id)).length + ' clients';
    });
  });

  await t.step('"k zavitha" is K Zavitha alone — D S Zavitha is not offered', async () => {
    const r = await t.eval(async () => ({find: (await riaFind('name', 'k zavitha')).hits.map(c => c.cmsName), hits: (riaNameHits('report of client k zavitha') || {list: []}).list.map(c => c.cmsName),
      both: (await riaFind('name', 'zavitha')).hits.length}));
    if(r.find.join() !== 'K Zavitha' || r.hits.join() !== 'K Zavitha' || r.both < 3) throw new Error(JSON.stringify(r));
    return 'K Zavitha only; "zavitha" alone still finds ' + r.both;
  });

  let rep;
  await t.step('the PDF attached in the chat, then "the exact report of client k zavitha": prepared in the sample’s format', async () => {
    const up = await t.eval(async (b64) => {
      if(!ai.open) aiTogglePanel();
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const file = new File([bytes], 'Zzpradhan_Family_Financial_Plan.pdf', {type: 'application/pdf'});
      riaChatUpload(file);
      const turn = ai.turns[ai.turns.length - 1];
      for(let i = 0; i < 300 && !turn.result && !turn.error; i++) await new Promise(r => setTimeout(r, 100));
      return {ok: !!turn.result, error: turn.error || '', sel: riaState().sel.length};
    }, pdf);
    if(!up.ok) throw new Error('upload: ' + up.error);
    const r = await ask('read this report and i want the exact report of client k zavitha');
    if(r.kind !== 'rpt' || !r.report) throw new Error(JSON.stringify(r).slice(0, 500));
    rep = r.report;
    if(!/K Zavitha/.test(rep.title) || /D S/.test(rep.title)) throw new Error('title ' + rep.title);
    return rep.title + ' — ' + rep.sections.length + ' sections';
  });
  await t.step('the sections follow the sample, past page 10, without its page header or footers', async () => {
    const titles = rep.sections.map(s => s.title);
    const want = [/Prepared for/, /Executive Summary/, /Family Details/, /Our Understanding/, /^Income/, /^Expenses/, /^Assets/, /^Liabilities/, /Net Worth/, /Insurance Review/, /^Goals/, /Asset Allocation/, /Recommendations/, /Disclaimer/];
    let at = -1;
    for(const re of want){ const i = titles.findIndex(x => re.test(x)); if(i < 0 || i < at) throw new Error('missing or out of order: ' + re + ' in ' + titles.join(' | ')); at = i; }
    if(titles.some(x => /Page \d|Zzpradhan/i.test(x))) throw new Error('header/footer or the sample’s name kept: ' + titles.join(' | '));
    return titles.length + ' in the sample’s order';
  });
  await t.step('the family, income, expenses and loans are K Zavitha’s, with the sample’s own column headings', async () => {
    const fam = sec(rep, /Family Details/), inc = sec(rep, /^Income/), exp = sec(rep, /^Expenses/), loan = sec(rep, /^Liabilities/);
    if(fam.cols[0] !== 'Member Name' || !fam.cols.includes('Relation')) throw new Error('family cols ' + fam.cols);
    const names = fam.rows.map(r => r[0]);
    if(!names.includes('K Zavitha') || !names.includes('Ramesh Zavitha') || !names.includes('Diya Zavitha') || names.includes('D S Zavitha')) throw new Error('family ' + names);
    if(!/18,00,000/.test(JSON.stringify(inc.rows))) throw new Error('income ' + JSON.stringify(inc.rows));
    if(!/1,20,000/.test(JSON.stringify(exp.rows)) || !/4,80,000/.test(JSON.stringify(exp.rows))) throw new Error('expenses ' + JSON.stringify(exp.rows));
    if(!/Home loan/.test(JSON.stringify(loan.rows)) || !/25,00,000/.test(JSON.stringify(loan.rows))) throw new Error('loans ' + JSON.stringify(loan.rows));
    return 'family ' + names.join(', ') + '; income, expenses, loan from the plan';
  });
  await t.step('net worth, cover and allocation are calculated from the family’s records', async () => {
    const nw = kv(sec(rep, /Net Worth/)), cover = kv(rep.sections.find(s => /Cover/.test(s.title))), alloc = sec(rep, /Asset Allocation/);
    if(!/1,10,00,000/.test(nw['Total Assets']) || !/25,00,000/.test(nw['Total Liabilities']) || !/85,00,000/.test(nw['Net Worth'])) throw new Error(JSON.stringify(nw));
    if(!/50,00,000/.test(cover['Life Cover Held']) || !/2,05,00,000/.test(cover['Life Cover Needed']) || !/1,55,00,000/.test(cover['Life Cover Gap'])) throw new Error(JSON.stringify(cover));
    const debt = alloc.rows.find(r => r[0] === 'Debt');
    if(!alloc.cols.includes('Recommended %') || !alloc.rows.some(r => r[0] === 'Equity') || !debt || debt[1] !== '17.6%' || alloc.rows.some(r => /liquid/i.test(r[0]))) throw new Error(JSON.stringify(alloc));
    if(rep.sections.some(s => /Comprehensive Financial Plan/.test(s.title))) throw new Error('the cover page became a section');
    const goals = JSON.stringify(sec(rep, /^Goals/).rows);
    if(!/Daughter education/.test(goals)) throw new Error('plan goal missing ' + goals);
    return 'net worth ' + nw['Net Worth'] + '; life gap ' + cover['Life Cover Gap'];
  });
  await t.step('recommendations come from the rules; the sample’s own paragraphs and name are not copied', async () => {
    const recs = JSON.stringify(sec(rep, /Recommendations/).rows);
    if(!/Life cover/.test(recs) || !/Asset allocation/.test(recs)) throw new Error(recs);
    const und = sec(rep, /Our Understanding/);
    if(und.type !== 'note') throw new Error('narrative copied: ' + JSON.stringify(und));
    const all = JSON.stringify(rep);
    if(/Zzpradhan|Anil|Meena|engineering firm|abroad/i.test(all)) throw new Error('the sample’s client reached the report');
    return 'recommendations from rules; narrative left out';
  });
  await t.step('the format is saved: a name alone prepares it for D S Zavitha', async () => {
    const tpl = await t.eval(() => RptTemplates.templates().find(x => x.origin && x.origin.type === 'document'));
    if(!tpl || tpl.name !== 'Family Financial Plan') throw new Error(JSON.stringify(tpl && tpl.name));
    const r = await ask('Family Financial Plan for D S Zavitha');
    if(r.kind !== 'rpt' || !/D S Zavitha/.test(r.report.title)) throw new Error(JSON.stringify(r).slice(0, 300));
    const nw = kv(sec(r.report, /Net Worth/));
    if(!/1,00,000/.test(nw['Total Assets'])) throw new Error(JSON.stringify(nw));
    return tpl.name + ' → ' + r.report.title;
  });
  await t.step('read back from the server (as after a reload), the same headings are found', async () => {
    const r = await t.eval(async () => {
      const S = riaState(), id = S.sel[S.sel.length - 1];
      const made = await RptTemplates.templateFromDoc({id, name: 'Zzpradhan_Family_Financial_Plan.pdf'});
      return {headings: made.headings, kind: made.kind, n: made.sections.length};
    });
    const need = ['Family Details', 'Insurance Review', 'Asset Allocation', 'Disclaimer'];
    if(r.kind !== 'client' || need.some(h => !r.headings.some(x => x.indexOf(h) >= 0))) throw new Error(JSON.stringify(r));
    return r.headings.length + ' headings from the kept text';
  });
  await t.step('a question about the file, or analysing an attached data file, is not a format request', async () => {
    const r = await t.eval(() => [RptTemplates.docIntent('Summarise this document and its sentiment'), RptTemplates.docIntent('generate a report of this data'),
      RptTemplates.docIntent('Analyse this file and generate a report'), !!RptTemplates.docIntent('prepare this report for Ramesh Zavitha'), !!RptTemplates.docIntent('same format for D S Zavitha')]);
    if(r[0] || r[1] || r[2] || !r[3] || !r[4]) throw new Error(JSON.stringify(r));
    return 'only format requests taken';
  });
});
