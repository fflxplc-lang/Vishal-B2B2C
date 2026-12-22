/* THE INCENTIVE SHEET FILLS ITSELF FROM BOSS.

   The firm said where each column of the workbook lives:
     Product Category ← DBT entry, Sub Category ← Asset Allocation line,
     Lead / Client Source ← the client in CMS, Type of Meeting ← RMS,
     Amount ← Transaction Tracker; insurance from the policy and its
     premium; meetings from RMS, new clients from LMS. (The Dec 2026
     grid has no Call Logs stream, so calls are not read.)

   One month of records for one person is written below, the sheet is
   opened, and every line has to land with the workbook's own words,
   and price the way the workbook prices it. */
const {suite} = require('../lib/harness');

suite(async t => {
  const U = 'USR-INCFEED';
  await t.step('a month of business for one person', async () => {
    const r = await t.eval(async (U) => {
      const month = incMonthKey(), d = month + '-10', now = new Date().toISOString();
      DB.team = DB.team.filter(x => x.id !== U).concat([{id: U, name: 'ZZ Feed', email: 'feed@example.com', role: defaultRole(),
        status: 'Active', branch: 'Varanasi', incentiveCtc: 360000, incentiveCategory: 'sales', documents: [], notes: [], perms: {}, adminFlags: {}}]);
      const clean = (k, p) => { DB[k] = (DB[k] || []).filter(x => !String(x.id).startsWith(p)); };
      ['clients','reviews','businessEntries','recommendations','transactions','insPolicies','callEntries'].forEach(k => clean(k, 'ZZF'));
      DB.clients.push(
        {id: 'ZZF-C1', cmsName: 'ZZ Feed Client', rmName: U, lmsSource: 'Self Acquired', convertedFromLeadAt: d + 'T10:00:00Z', lmsOwner: U, createdAt: now},
        {id: 'ZZF-C2', cmsName: 'ZZ Walk In', rmName: U, lmsSource: 'Website', convertedFromLeadAt: d + 'T11:00:00Z', lmsOwner: U, createdAt: now},
        {id: 'ZZF-C3', cmsName: 'ZZ Direct', rmName: U, createdAt: now});
      DB.reviews.push({id: 'ZZF-R1', clientId: 'ZZF-C1', assignTo: U, meetingDate: month + '-05', meetingMode: 'Meeting along with Senior', status: 'Completed'},
                      {id: 'ZZF-R2', clientId: 'ZZF-C3', assignTo: U, meetingDate: month + '-06', meetingMode: 'Individual Meeting', status: 'Completed'});
      DB.businessEntries.push({id: 'ZZF-D1', clientId: 'ZZF-C1', productCategory: 'Mutual Fund', amount: '500000', createdAt: now});
      DB.recommendations.push({id: 'ZZF-A1', clientId: 'ZZF-C1', dbtEntryId: 'ZZF-D1', createdBy: U, productCategory: 'Mutual Fund',
        schemes: [{id: 'ZZF-L1', fundCategory: 'Large Cap', amount: '400000'}, {id: 'ZZF-L2', fundCategory: 'Balanced Advantage', amount: '10000', mode: 'SIP'}]});
      const done = txnDoneStatus();
      DB.transactions.push(
        {id: 'ZZF-T1', clientId: 'ZZF-C1', recommendationId: 'ZZF-A1', allocLineId: 'ZZF-L1', businessEntryId: 'ZZF-D1', transactionType: 'Purchase', amount: '400000', status: done, completedDate: d},
        {id: 'ZZF-T2', clientId: 'ZZF-C1', recommendationId: 'ZZF-A1', allocLineId: 'ZZF-L2', transactionType: 'SIP', amount: '10000', status: done, completedDate: d},
        {id: 'ZZF-T3', clientId: 'ZZF-C3', productCategory: 'Stocks', transactionType: 'Purchase', amount: '100000', status: done, completedDate: d, createdBy: U},
        {id: 'ZZF-T4', clientId: 'ZZF-C1', productCategory: 'Mutual Fund', transactionType: 'Purchase', amount: '999999', status: txnStartStatus(), initiatedDate: d});
      DB.insPolicies.push({id: 'ZZF-P1', clientId: 'ZZF-C1', insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
        insPremium: '3000', insPremiumFrequency: 'Monthly', insCommencementDate: d, createdAt: now});
      DB.callEntries.push({id: 'ZZF-K1', loggedBy: U, callType: 'Inbound', status: 'Completed', callDate: d},
        {id: 'ZZF-K2', loggedBy: U, callType: 'Outbound', status: 'Completed', callDate: d},
        {id: 'ZZF-K3', loggedBy: U, callType: 'Outbound', status: 'Scheduled', callDate: d});
      DB.hrIncentives = (DB.hrIncentives || []).filter(x => x.userId !== U);
      await incOpenSheet(U, month);
      return month;
    }, U);
    return 'records written and the sheet opened for ' + r;
  });

  const sheet = () => t.eval((U) => JSON.parse(JSON.stringify(incSheetFor(U, incMonthKey()))), U);

  await t.step('Net Sales: one line per completed transaction, every column from its own module', async () => {
    const s = await sheet();
    const rows = s.netSalesRows.map(r => [r.ref, r.cat, r.sub, r.source, r.meeting, r.amount].join('|'));
    const want = ['ZZF-T1|Mutual Fund|Equity|Self|Joint Meeting alongwith Senior|400000',
                  'ZZF-T3|Direct Equity|Stocks Advisory||Independent meeting|100000'];
    if(rows.join(' ; ') !== want.join(' ; ')) throw new Error(rows.join(' ; ') + '\n want ' + want.join(' ; '));
    return 'DBT → Mutual Fund · allocation Large Cap → Equity · CMS Self Acquired → Self · RMS with senior → joint; the unfinished transaction left out';
  });

  await t.step('a client with no lead source is left for HR, and said so', async () => {
    const s = await sheet();
    const r = s.netSalesRows.find(x => x.ref === 'ZZF-T3');
    if(r.source !== '' || !/no lead source/.test((r.notes || []).join(' '))) throw new Error(JSON.stringify(r));
    return r.notes.join('; ');
  });

  await t.step('New SIP: the SIP transaction, Balanced Advantage read as Hybrid', async () => {
    const s = await sheet();
    const rows = s.sipRows.map(r => [r.ref, r.cat, r.sub, r.source, r.meeting, r.amount].join('|'));
    if(rows.join(' ; ') !== 'ZZF-T2|Mutual Fund|Hybrid|Self|Joint Meeting alongwith Senior|10000') throw new Error(rows.join(' ; '));
    return rows[0];
  });

  await t.step('Insurance: the policy, at its annual premium', async () => {
    const s = await sheet();
    const rows = s.insuranceRows.map(r => [r.ref, r.cat, r.sub, r.source, r.amount].join('|'));
    if(rows.join(' ; ') !== 'ZZF-P1|Life|Term Plan|Self|36000') throw new Error(rows.join(' ; '));
    return 'Term Insurance → Life / Term Plan, ₹3,000 a month → ₹36,000 a year';
  });

  await t.step('Meetings from RMS, new clients from LMS, and no call logs', async () => {
    const s = await sheet();
    const say = rows => rows.map(r => r.label + '=' + r.n).join(', ');
    const got = {m: say(s.meetingRows), c: say(s.clientRows), k: s.callRows === undefined ? 'none' : say(s.callRows)};
    if(got.m !== 'Individual=1, Joint Meeting alongwith Senior=1' || got.c !== 'Website=1, Self Acquired=1'
       && got.c !== 'Self Acquired=1, Website=1' || got.k !== 'none') throw new Error(JSON.stringify(got));
    return got.m + ' · ' + got.c + ' · calls not read (no Call Logs stream in Dec 2026)';
  });

  await t.step('the sheet prices what it read', async () => {
    const r = await t.eval((U) => { const o = incCalculate(incSheetFor(U, incMonthKey()));
      return {inv: o.totals.investment.credit, invEp: o.totals.investment.ep, ins: o.credits.insurance,
              insEp: o.totals.insurance.ep, dropped: o.totals.investment.dropped}; }, U);
    /* 400000 × Equity 1 × Self 1 × joint 0.25 = 1,00,000, at 0.7% = 700 points.
       The T3 line has no source yet, so it waits. Term plan 36,000 × 0.25 = 9,000, at 3% = 270. */
    if(r.inv !== 100000 || Math.round(r.invEp * 100) !== 70000 || r.dropped !== 1
       || r.ins !== 9000 || Math.round(r.insEp * 100) !== 27000) throw new Error(JSON.stringify(r));
    return 'Net credit ₹1,00,000 → 700 EP (one line waiting for a source) · term plan ₹9,000 → 270 EP';
  });

  await t.step('a hand correction survives filling again, and is not added twice', async () => {
    const r = await t.eval(async (U) => {
      const s = incSheetFor(U, incMonthKey());
      const i = s.netSalesRows.findIndex(x => x.ref === 'ZZF-T3');
      await incSetCell(s.id, 'netSalesRows', i, 'source', 'Company');
      await incAddRow(s.id, 'netSalesRows');
      await incRefillCounts(s.id);
      const t3 = s.netSalesRows.filter(x => x.ref === 'ZZF-T3');
      return {n: t3.length, src: t3[0] && t3[0].source, lines: s.netSalesRows.length};
    }, U);
    if(r.n !== 1 || r.src !== 'Company' || r.lines !== 3) throw new Error(JSON.stringify(r));
    return 'the corrected source kept, one T3 line, the hand-added line still there';
  });

  await t.step('the page draws the sheet and the Setup tables', async () => {
    const r = await t.eval(async (U) => {
      window._incWho = U; window._incPerson = true; window._incMonth = incMonthKey();
      navigate('hrincentive'); await new Promise(r => setTimeout(r, 200));
      const txt = document.getElementById('root').innerText;
      let setup = ''; try { setup = renderSettingsIncentiveGrid(); } catch(e){ setup = 'ERR ' + e.message; }
      return {filled: /Filled from BOSS/i.test(txt), client: /ZZ Feed Client/.test(txt),
        setup: /Where each column comes from/.test(setup) && /Fund Category/.test(setup), err: /^ERR/.test(setup) ? setup : ''};
    }, U);
    if(!r.filled || !r.client || !r.setup) throw new Error(JSON.stringify(r));
    return 'sheet shows where each line came from; Setup lists the translation tables';
  });

  await t.step('the dashboard lists everybody, and a click opens the result cards and the calculation', async () => {
    const r = await t.eval(async (U) => {
      incBackToList(); navigate('hrincentive'); await new Promise(r => setTimeout(r, 200));
      const root = document.getElementById('root');
      const head = [...root.querySelectorAll('.inc-people th')].map(th => th.childNodes[0].textContent.trim());
      const row = [...root.querySelectorAll('.inc-people tbody tr')].find(tr => /ZZ Feed/.test(tr.textContent));
      const banner = /does not settle/.test(root.innerText);
      row.click(); await new Promise(r => setTimeout(r, 200));
      return {head, banner, cards: root.querySelectorAll('.inc-stream').length, total: !!root.querySelector('.inc-total'),
        matrix: root.querySelectorAll('.inc-hero-split').length === 3 && !root.querySelector('.inc-matrix'), back: /All employees/.test(root.innerText),
        nets: /Net Sales/.test(root.innerText)};
    }, U);
    const want = ['Person','Method','Designation','Department','Incentive Amount','Total Incentive'];
    if(r.head.join('|') !== want.join('|')) throw new Error('columns: ' + r.head.join('|'));
    if(r.banner) throw new Error('the open questions are still on the dashboard');
    if(r.cards !== 6 || !r.total || !r.matrix || !r.back || !r.nets) throw new Error(JSON.stringify(r));
    return want.join(' · ') + '; a click → 5 stream cards and the Total EP card, the total, the Monthly / Quarterly / Annual split in the header and the business tables';
  });

  /* (10-12-2026) The method is set per department, or for somebody in no department in the incentive setup's
     People table; Users & Access no longer carries an Incentive column. */
  await t.step('sales or not: no Incentive column in Users & Access; set in the incentive setup', async () => {
    const r = await t.eval(async (U) => {
      openSetupScreen('usermanagement'); await new Promise(r => setTimeout(r, 200));
      const heads = [...document.querySelectorAll('#content thead th, .modal thead th, thead th')].map(th => th.innerText.trim());
      const picks = document.querySelectorAll('.inc-method-pick').length;
      await incSetPersonCategory(U, 'nonSales');
      const after = DB.team.find(x => x.id === U).incentiveCategory;
      await incSetPersonCategory(U, 'sales');
      return {incHead: heads.some(h => /^incentive$/i.test(h)), twoFactor: heads.some(h => /two-factor/i.test(h)), picks, after};
    }, U);
    if(r.incHead || r.picks || !r.twoFactor || r.after !== 'nonSales') throw new Error(JSON.stringify(r));
    return 'Users & Access has no Incentive column; ZZ Feed set to Non-sales and back from the incentive setup';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'no page errors'; });
});
