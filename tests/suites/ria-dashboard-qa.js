/* RIA AI READS THE DASHBOARD'S OWN CARDS.

   The QA report "Ask RIA AI — QA Test Execution Report" (3-12-2026) asked ten
   questions about the Admin Dashboard and got one partial answer and nine
   wrong ones: the SIP-status widget for "Live SIP", a client-name search for
   "Finowise and Anand Rathi", a 20-year projection for "Growth %", a
   valuation-report SOP for "Revenue", and "not in the SOPs" for "What is DST?".

   Here the same ten questions are asked, word for word, of a small seeded
   book, and every figure in each answer is checked against the card it came
   from — dashCtx(), the very object the Dashboard draws — so the chat and the
   card cannot disagree. Then the routes that must not be taken over: a named
   client, a report, opening the Dashboard, a process question. */
const {suite} = require('../lib/harness');

const SEED = async () => {
  const br = (DB.config.branches || ['Varanasi'])[0];
  const done = businessDoneStatus();
  const iso = d => d.toISOString().slice(0, 10);
  const mk = (name) => {
    const c = {id: uid('CMS'), cmsName: name, rmName: currentUser, branch: br,
      createdAt: new Date().toISOString(), createdBy: currentUser};
    initState('CMS', c); DB.clients.push(c); return c;
  };
  const a = mk('ZZ Qa Equity'), b = mk('ZZ Qa Debt'), c = mk('ZZ Qa Hybrid'), d = mk('ZZ Qa Other');
  /* A client whose name shares a word with a platform, as "Anand Wath" did with Anand Rathi. */
  const e = mk('Anand Zzwath');
  /* Real books hold names made of everyday words; one word of a name in the sentence is not the client being asked about. */
  mk('Share Zzkumar'); mk('Highest Zzlal'); mk('Amount Zzdevi');
  const tx = (cl, amount, productCategory, transactionType) => DB.transactions.push({id: uid('TXN'), clientId: cl.id, amount, status: 'Completed',
    transactionType: transactionType || 'Purchase', productCategory, platform: 'BSE StAR MF', createdAt: new Date().toISOString(), createdBy: currentUser});
  tx(a, 300000, 'Equity'); tx(b, 100000, 'Debt'); tx(c, 50000, 'Hybrid'); tx(d, 25000, 'PMS'); tx(e, 40000, 'Equity');
  const sip = (cl, platform, monthlyAmount) => DB.platformSips.push({id: uid('PSP'), key: platform + '|' + cl.id + '|' + monthlyAmount, clientId: cl.id,
    platform, report: 'SIP', schemeName: 'ZZ Flexi Cap Fund', monthlyAmount, current: monthlyAmount, asOf: new Date().toISOString()});
  sip(a, 'finowise', 7000); sip(b, 'nj', 12000); sip(c, 'ar', 3000);
  DB.businessEntries.push(
    {id: uid('DBT'), clientId: a.id, amount: 100000, dbtType: 'Investment', status: 'In Process', transactionType: 'Purchase',
     productCategory: 'Equity', executionDate: iso(new Date()), createdAt: new Date().toISOString(), createdBy: currentUser},
    {id: uid('DBT'), clientId: b.id, amount: 100000, dbtType: 'Investment', status: done, transactionType: 'Purchase',
     productCategory: 'Debt', executionDate: iso(new Date()), createdAt: new Date().toISOString(), createdBy: currentUser});
  await save('clients'); await save('transactions'); await save('platformSips'); await save('businessEntries');
};

suite(async t => {
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, actions: (x.actions || []).map(a => a.label), opened: !!x.opened}; }); };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
  /* The card's own figures, read the way the Dashboard reads them. */
  const card = () => t.eval(() => {
    const c = dashCtx(), m = x => money(x);
    const aum = mdBookCuts(c.aumRows, r=>r.aum), sip = mdBookCuts(c.sipRows, r=>r.sip);
    const val = (cut, l) => (cut.find(x=>x.label === l) || {value: 0}).value;
    return {
      aum: m(c.aumRows.reduce((s,r)=>s + r.aum, 0)), equityAum: m(val(aum.product, 'Equity')),
      sip: m(c.sipRows.reduce((s,r)=>s + r.sip, 0)), topPlatform: sip.platform[0] && sip.platform[0].label, topSip: sip.platform[0] && m(sip.platform[0].value),
      finowise: m(val(sip.platform, 'Finowise')), ar: m(val(sip.platform, 'Anand Rathi')),
      clients: c.clients.length.toLocaleString(numberLocale()),
      byProduct: Object.fromEntries(c.clientCuts.product.map(x=>[x.label, x.value])),
      pipeline: c.pipeline.map(p=>({label: p.label, value: m(p.value), n: p.n})),
      growth: c.growth.map(g=>({label: g.label, cur: m(g.cur), prev: m(g.prev), pct: g.pct})),
      rev: {total: m(c.rev.total), list: c.rev.list.length, unrated: c.rev.unrated},
      comp: {pct: c.comp.pct, clients: c.comp.clients},
    };
  });
  const has = (a, s, what) => { if(a.content.indexOf(s) < 0) throw new Error((what || 'missing') + ': "' + s + '" not in\n' + a.content.slice(0, 900)); };
  const dash = a => { if(a.engine !== 'dashboard') throw new Error('not answered from the Dashboard (engine ' + a.engine + '):\n' + a.content.slice(0, 600)); };
  let k;

  await t.step('seed a small book: eight clients (three named with everyday words), three platform SIPs, one open and one completed DBT entry', async () => {
    await t.eval(SEED);
    await fresh();
    k = await card();
    if(k.topPlatform !== 'NJ') throw new Error('seed: top SIP platform is ' + k.topPlatform);
    return 'Live AUM ' + k.aum + ' (Equity ' + k.equityAum + '); Live SIP ' + k.sip + '; ' + k.clients + ' clients';
  });

  t.section('the ten questions of the QA report, word for word');

  await t.step('Q1 Live AUM, and how much of it is Equity', async () => {
    const a = await ask('What is the current total Live AUM, and how much of it is in Equity?');
    dash(a); has(a, '**Live AUM: ' + k.aum + '**'); has(a, '- Equity: ' + k.equityAum);
    return a.content.split('\n').slice(0, 2).join(' · ');
  });
  await t.step('Q2 Live SIP, and the platform with the highest share', async () => {
    const a = await ask('What is the total Live SIP amount, and which platform contributes the highest share?');
    dash(a); has(a, '**Live SIP: ' + k.sip + ' a month**'); has(a, 'Highest platform: **NJ** — ' + k.topSip);
    if(/Sharpe|Standard deviation|by SIP status/i.test(a.content)) throw new Error('the risk-measures / SIP-status answer came back');
    return a.content.split('\n').slice(0, 2).join(' · ');
  });
  await t.step('Q3 Live SIP from Finowise and Anand Rathi — platforms, not a client search', async () => {
    const a = await ask('How much Live SIP comes from Finowise and Anand Rathi?');
    dash(a); has(a, '- Finowise: ' + k.finowise); has(a, '- Anand Rathi: ' + k.ar);
    if(/clients matching/i.test(a.content)) throw new Error('a client-name search answered');
    return 'Finowise ' + k.finowise + ', Anand Rathi ' + k.ar + ' (the client "Anand Zzwath" did not hijack it)';
  });
  await t.step('Q4 Number of Clients on the dashboard; Equity and Debt clients', async () => {
    const a = await ask('What is the total Number of Clients on the dashboard, and how many clients hold Equity and Debt products?');
    dash(a); has(a, '**Number of Clients: ' + k.clients + '**');
    has(a, '- Equity clients: ' + (k.byProduct.Equity || 0)); has(a, '- Debt clients: ' + (k.byProduct.Debt || 0));
    return k.clients + ' clients; Equity ' + k.byProduct.Equity + ', Debt ' + k.byProduct.Debt;
  });
  await t.step('Q5 Others and Hybrid clients under Number of Clients', async () => {
    const a = await ask('How many clients hold Others and Hybrid products under Number of Clients?');
    dash(a); has(a, '- Hybrid clients: ' + (k.byProduct.Hybrid || 0)); has(a, '- Others clients: ' + (k.byProduct.Others || 0));
    return 'Others ' + (k.byProduct.Others || 0) + ', Hybrid ' + (k.byProduct.Hybrid || 0);
  });
  await t.step('Q6 Business in Pipeline (DBT): value and entries for Lumpsum, SIP and Insurance', async () => {
    const a = await ask('What is the Business in Pipeline (DBT) value for Lumpsum, SIP, and Insurance, and how many entries are logged for each?');
    dash(a);
    k.pipeline.forEach(p=>has(a, '| ' + p.label + ' | ' + p.value + ' | ' + p.n + ' |'));
    if(/by SIP status|Start a SIP/i.test(a.content)) throw new Error('the SIP-status answer came back');
    return k.pipeline.map(p=>p.label + ' ' + p.value + ' (' + p.n + ')').join(', ');
  });
  await t.step('Q7 Growth %: NOW and BEFORE, and why there is no percentage', async () => {
    const a = await ask('Under Growth %, what are the NOW and BEFORE figures for Month on month, Quarter on quarter, and Year on year, and why is no growth percentage calculated?');
    dash(a);
    k.growth.forEach(g=>{ has(a, '| ' + g.label + ' ('); has(a, ' | ' + g.cur + ' | ' + g.prev + ' | ' + (g.pct === null ? 'no base period' : '')); });
    if(k.growth.some(g=>g.pct === null)) has(a, 'Why no percentage');
    if(/Future Projection|20Y|compound/i.test(a.content)) throw new Error('the projection answer came back');
    return k.growth.map(g=>g.label + ' ' + g.cur + ' / ' + g.prev + ' → ' + (g.pct === null ? 'no base' : g.pct + '%')).join('; ');
  });
  await t.step('Q8 Revenue on the Admin dashboard, and why it shows that amount', async () => {
    const a = await ask('What is the current Revenue shown on the Admin dashboard, and why is it showing that amount?');
    dash(a); has(a, '**Revenue: ' + k.rev.total + '**');
    if(!k.rev.list) has(a, 'Setup → Business → Commission Rates');
    if(k.rev.unrated) has(a, k.rev.unrated + ' transaction');
    if(/Investor Search|rpt-valuation/i.test(a.content)) throw new Error('the valuation-report SOP came back');
    return 'Revenue ' + k.rev.total + '; ' + k.rev.unrated + ' transactions with no rate';
  });
  await t.step('Q9 What is DST? — BOSS’s own module, not "not in the SOPs"', async () => {
    const a = await ask('What is DST?');
    if(a.engine !== 'glossary') throw new Error('engine ' + a.engine + ': ' + a.content.slice(0, 300));
    has(a, '**DST — Daily Service Tracker**'); has(a, 'SLA');
    if(!a.actions.some(l=>/Open DST/.test(l))) throw new Error('no Open DST button: ' + a.actions.join(', '));
    const b = await ask('DWT kya hai');
    if(b.engine !== 'glossary' || b.content.indexOf('**DWT — Daily Working Tracker**') < 0) throw new Error('DWT: ' + b.content.slice(0, 200));
    return a.content.split('\n').join(' · ');
  });
  await t.step('Q9b "What is CMS usess of CMS?" with a client on screen: the module and its uses, not that client', async () => {
    await fresh();
    await t.eval(() => { const c = (DB.clients || []).find(x => !x.deletedAt); if(c) riaSetActiveClient(c); ai.forceClient = c || null; });
    const out = [];
    for(const [q, code, full] of [['What is CMS usess of CMS?', 'CMS', 'Client Management System'], ['What is RMS and Whats the usess of RMS?', 'RMS', 'Review Management System'],
      ['CMS kya hai aur iska use kya hai', 'CMS', 'Client Management System'], ['uses of LMS', 'LMS', 'Lead Management System']]){
      const a = await ask(q);
      if(a.engine !== 'glossary' || a.content.indexOf('**' + code + ' — ' + full + '**') < 0 || a.content.indexOf('**Uses:**') < 0 || /KYC — do a fresh eKYC|blocker/.test(a.content))
        throw new Error('"' + q + '" → ' + a.engine + ':\n' + a.content.slice(0, 400));
      out.push(q + ' → ' + code);
    }
    const loose = await t.eval(() => ['how many clients in CMS', 'CMS mein pending KYC kitne hain', 'open CMS', 'what is the AUM of clients in CMS'].map(x => x + '=' + !!riaGlossaryIntent(x)).join(', '));
    if(/=true/.test(loose)) throw new Error(loose);
    return out.join('; ') + ' | not glossary: ' + loose;
  });
  await t.step('Q10 overall Compliance %, and across how many clients', async () => {
    const a = await ask('What is the overall Compliance percentage on the dashboard, and across how many clients is it measured?');
    dash(a);
    if(k.comp.pct === null) has(a, 'No percentage yet');
    else has(a, '**Compliance: ' + k.comp.pct + '%**, measured across ' + k.comp.clients.toLocaleString('en-IN'));
    if(/Suggested Next Actions|ISEQ risk profiling/i.test(a.content)) throw new Error('the next-actions answer came back');
    return k.comp.pct === null ? 'no rules configured: said so' : k.comp.pct + '% across ' + k.comp.clients;
  });

  t.section('what must still go where it went before');

  await t.step('a named client, a report, opening the Dashboard and a process question are not taken over', async () => {
    const out = [];
    for(const q of ['Anand Zzwath ka live AUM kitna hai', 'Share Zzkumar ka live SIP kitna hai', 'Highest ka live AUM', 'Live AUM branch-wise report in excel', 'dashboard kholo', 'nominee update kaise kare', 'what is the total firm AUM?']){
      await fresh();
      const a = await ask(q);
      if(a.engine === 'dashboard' || a.engine === 'glossary') throw new Error('"' + q + '" was answered from the ' + a.engine + ':\n' + a.content.slice(0, 300));
      out.push(q + ' → ' + (a.engine || (a.opened ? 'opened a page' : 'usual route')));
    }
    return out.join('; ');
  });
});
