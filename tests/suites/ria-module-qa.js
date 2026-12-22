/* RIA AI READS EACH MODULE'S OWN SUMMARY CARDS (QA report 05-12-2026).

   "RIA AI Chatbot Testing Report — 25 Questions" asked about the Dashboard
   and the operational modules. Five came back right; for the rest RIA said
   the FQ / ISEQ / CIF, DWT, DST, Execution Tracker and Transaction Tracker
   records were "missing", searched client names for "service", answered
   "portfolio value" with the Nifty 50, and "product category" with client
   categories (Alpha / Beta / …).

   Here the same questions are asked, word for word, of a small seeded book,
   and every figure in each answer is checked against the card the module's
   own page draws — the page is opened and its KPI cards read from the DOM —
   so the chat and the page cannot disagree. Then the routes that must not be
   taken over: "how do I send an FQ assessment" (the SOP), a model asset
   allocation, Q1–Q3 / Q17 / Q19 (answered right before, by their own routes).

   Synthetic data only (ZZ names). */
const {suite} = require('../lib/harness');

const SEED = async () => {
  const br = (DB.config.branches || ['Varanasi'])[0];
  const now = new Date().toISOString(), today = now.slice(0, 10);
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const mk = (name, extra) => { const c = Object.assign({id: uid('CMS'), cmsName: name, rmName: currentUser, branch: br, createdAt: now, createdBy: currentUser}, extra || {});
    initState('CMS', c); DB.clients.push(c); return c; };
  const a = mk('ZZ Mq Vishalson', {email: 'zz.mq@example.test', firstNomineeName: 'ZZ Nominee'}), b = mk('ZZ Mq Second'), c = mk('ZZ Mq Third', {email: 'zz.third@example.test'});
  /* forms: FQ one opened and not returned; ISEQ one returned (66, Moderately Aggressive); CIF four, three returned, one opened */
  DB.docLinks = DB.docLinks || []; DB.docSubmissions = DB.docSubmissions || [];
  const link = (cat, cl, opened, sub) => {
    const type = formsInCategory(cat)[0]; if(!type) throw new Error('no ' + cat + ' form type');
    const token = 'zzmq' + Math.random().toString(36).slice(2, 10);
    DB.docLinks.push({token, type, recordModule: 'CMS', recordId: cl.id, sharedBy: currentUser, sharedAt: now, createdAt: now, openedAt: opened || sub ? now : null});
    if(sub) DB.docSubmissions.push(Object.assign({token, type, submittedAt: now, submittedBy: 'Client', answers: {}}, sub));
  };
  link('FQ', a, true, null);
  link('ISEQ', a, true, {score: 66, maxScore: 100, category: 'Moderately Aggressive'});
  link('CIF', a, true, {}); link('CIF', b, true, {}); link('CIF', c, true, {}); link('CIF', b, true, null);
  /* DST: two open past their due date, one completed */
  const T = o => DB.tasks.push(Object.assign({id: uid('DST'), taskType: 'Other', assignTo: currentUser, assignedBy: currentUser, createdBy: currentUser, assignedDate: day(-5),
    urgencyLevel: 'Medium', createdAt: now}, o));
  T({description: 'ZZ mq overdue one', dueDate: day(-2), overallStatus: 'Not Started'});
  T({description: 'ZZ mq overdue two', dueDate: day(-1), overallStatus: 'Not Started'});
  T({description: 'ZZ mq done', dueDate: day(-1), overallStatus: 'Completed', completedBy: currentUser, completedAt: now});
  /* DWT: two slots this week */
  const dow = d => new Date(d + 'T00:00:00').getDay();
  DB.workActivities.push({id: uid('WA'), userId: currentUser, date: today, days: [dow(today)], repeatWeekly: false, title: 'ZZ mq slot one', activityType: 'Admin',
    plannedStart: '10:00', plannedEnd: '11:00', durationMin: 60, status: 'Planned', createdAt: now, sourceType: 'manual'},
    {id: uid('WA'), userId: currentUser, date: today, days: [dow(today)], repeatWeekly: false, title: 'ZZ mq slot two', activityType: 'Admin',
    plannedStart: '15:00', plannedEnd: '16:30', durationMin: 90, status: 'Planned', createdAt: now, sourceType: 'manual'});
  /* DBT: ₹1 cr completed, ₹1 cr open */
  const done = businessDoneStatus();
  DB.businessEntries.push({id: uid('DBT'), clientId: a.id, amount: 10000000, dbtType: 'Investment', status: 'Completed', transactionType: 'Lumpsum', productCategory: 'Mutual Fund',
      loggedDate: today, executionDate: today, createdAt: now, createdBy: currentUser},
    {id: uid('DBT'), clientId: b.id, amount: 10000000, dbtType: 'Investment', status: done === 'Completed' ? 'In Process' : 'In Process', transactionType: 'SIP', productCategory: 'Mutual Fund',
      loggedDate: today, executionDate: today, createdAt: now, createdBy: currentUser});
  /* Execution Tracker: one Draft, one Client Accepted */
  DB.recommendations.push({id: uid('ALLOC'), clientId: a.id, status: 'Draft', productCategory: 'Mutual Fund', createdBy: currentUser, createdAt: now},
    {id: uid('ALLOC'), clientId: b.id, status: 'Client Accepted', productCategory: 'Mutual Fund', createdBy: currentUser, createdAt: now});
  /* Transaction Tracker: one ₹1 cr purchase, placed, allotted and mapped to a retirement goal */
  const g = {id: uid('GOAL'), clientId: a.id, name: 'ZZ Retirement', createdAt: now};
  DB.clientGoals.push(g);
  DB.transactions.push({id: uid('TXN'), clientId: a.id, rmName: currentUser, createdBy: currentUser, amount: 10000000, schemeName: 'ZZ Bandhan Small Cap Fund',
    transactionType: 'Purchase', productCategory: 'Mutual Fund', status: 'Completed', placedAt: now, reference: 'ZZREF1', allottedAt: now, goalId: g.id, createdAt: now});
  for(const k of ['clients', 'docLinks', 'docSubmissions', 'tasks', 'workActivities', 'businessEntries', 'recommendations', 'clientGoals', 'transactions']) await save(k);
};

suite(async t => {
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, actions: (x.actions || []).map(a => a.label)}; }); };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
  /* a module page's own cards, read off the DOM: {label: value} */
  const page = (view, sel) => t.eval(async ([view, sel]) => {
    aiCloseP(); navigate(view); await new Promise(r => setTimeout(r, 150));
    const out = {};
    document.querySelectorAll(sel || '#content .mkpi').forEach(k => { const l = k.querySelector('.mkpi-lbl, .lbl'), n = k.querySelector('.mkpi-num, .num'); if(l && n) out[l.textContent.trim()] = n.textContent.trim(); });
    const s = document.getElementById('dwtSummary'); if(s) out._dwt = s.textContent.replace(/\s+/g, ' ').trim();
    aiTogglePanel(); return out;
  }, [view, sel]);
  const has = (a, s, what) => { if(a.content.indexOf(s) < 0) throw new Error((what || 'missing') + ': "' + s + '" not in\n' + a.content.slice(0, 1200)); };
  const dash = a => { if(a.engine !== 'dashboard') throw new Error('not answered from the module cards (engine ' + a.engine + '):\n' + a.content.slice(0, 700)); };
  const row = (a, label, value) => has(a, '| ' + label + ' | ' + value + ' |');

  await t.step('seed: three clients, FQ / ISEQ / CIF links, three DST tasks, two DWT slots, two DBT entries, two allocations, one goal-mapped transaction', async () => {
    await t.eval(SEED);
    await fresh();
    return 'seeded';
  });

  t.section('forms (Q4–Q7)');
  await t.step('Q4 / Q5 FQ assessments: sent, returned, opened — as the FQ Assessments page counts them', async () => {
    const p = await page('fqtests');
    for(const q of ['How many FQ assessments have been sent so far, and how many have been returned?', 'How many FQ assessments are there currently?']){
      const a = await ask(q); dash(a);
      row(a, 'Sent or filled', p['Sent or filled']); row(a, 'Returned', p['Returned']); row(a, 'Opened, not returned', p['Opened, not returned']);
      if(/not present|missing|tracking records/i.test(a.content)) throw new Error('"records missing" came back');
    }
    if(p['Sent or filled'] !== '1' || p['Returned'] !== '0' || p['Opened, not returned'] !== '1') throw new Error('page ' + JSON.stringify(p));
    return JSON.stringify(p);
  });
  await t.step('Q6 ISEQ forms: sent, submitted, average score, risk profile', async () => {
    const p = await page('iseqforms');
    const a = await ask('How many ISEQ forms have been sent, and how many have been submitted?'); dash(a);
    row(a, 'Sent or filled', p['Sent or filled']); row(a, 'Returned', p['Returned']); row(a, 'Average score', p['Average score']);
    has(a, 'Moderately Aggressive 1');
    if(/not profiled|needing ISEQ/i.test(a.content)) throw new Error('the client profile count came back');
    return JSON.stringify(p);
  });
  await t.step('Q7 CIF forms: sent, completed, opened, not opened', async () => {
    const p = await page('cifforms');
    const a = await ask('How many CIF forms have been sent, and how many have been completed?'); dash(a);
    row(a, 'Sent or filled', p['Sent or filled']); row(a, 'Returned', p['Returned']); row(a, 'Opened, not returned', p['Opened, not returned']); row(a, 'Not opened yet', p['Not opened yet']);
    if(p['Sent or filled'] !== '4' || p['Returned'] !== '3') throw new Error('page ' + JSON.stringify(p));
    return JSON.stringify(p);
  });

  t.section('trackers (Q8–Q16)');
  await t.step('Q8 DWT: planned, done, missed, planned and done time — the planner’s own summary line', async () => {
    const p = await page('dwt');
    const a = await ask('How many activities are planned, completed, and missed in the Daily Working Tracker?'); dash(a);
    let m = /(\d+) planned\s*(\d+) done\s*(?:(\d+) missed\s*)?([\d.]+ h) planned · ([\d.]+ h) done/.exec(p._dwt || '');
    if(!m && !p._dwt){
      /* FINOWISE_BOSS's DWT page draws no summary line (#dwtSummary is the TEST copy's): the planner's own blocks
         for the week and person it is set to are the figures the answer must give. */
      const k = await t.eval(() => { const st = dwtState(), b = dwtBlocks(st.userId, weekDates(st.weekStart));
        return {planned: b.length, done: b.filter(x => x.status === 'Completed').length}; });
      row(a, 'Planned', String(k.planned)); row(a, 'Done', String(k.done));
      ['Missed', 'Planned time', 'Done time'].forEach(l => { if(!new RegExp('\\|\\s*' + l + '\\s*\\|').test(a.content)) throw new Error('no ' + l + ' row: ' + a.content.slice(0, 300)); });
      return 'planned ' + k.planned + ', done ' + k.done + ' (the planner\'s own blocks; this copy has no summary line)';
    }
    if(!m) throw new Error('summary ' + p._dwt);
    row(a, 'Planned', m[1]); row(a, 'Done', m[2]); row(a, 'Missed', m[3] || '0'); row(a, 'Planned time', m[4]); row(a, 'Done time', m[5]);
    return p._dwt;
  });
  await t.step('Q9 DST: total, pending, in progress, completed, cancelled, overdue — not a client search for "service"', async () => {
    const p = await page('dst', '#dstKpis .mkpi');
    const a = await ask('How many tasks are currently there in the Daily Service Tracker?'); dash(a);
    ['Total', 'Pending', 'In Progress', 'Completed', 'Cancelled', 'Overdue'].forEach(l => row(a, l, p[l]));
    if(/JM Financial|CMS-/i.test(a.content)) throw new Error('a client search came back');
    return JSON.stringify(p);
  });
  await t.step('Q10 business in the pipeline: logged, completed, pipeline, projected, actual, achievement', async () => {
    const p = await page('business');
    const a = await ask('How much business do we currently have in the pipeline?'); dash(a);
    row(a, 'Total business logged', p['Total Business Logged']); row(a, 'Completed', p['Completed']); row(a, 'Pipeline (not yet completed)', p['Pipeline']);
    has(a, ': projected | ' + p['Projected'] + ' |'); has(a, ': actual | ' + p['Actual'] + ' |'); has(a, ': achievement | ' + p['Achievement'] + ' |');
    return JSON.stringify(p);
  });
  await t.step('Q11 the pipeline split by product: the DBT cards, then the Dashboard’s pipeline card by type', async () => {
    const k = await t.eval(() => dashCtx().pipeline.map(x => ({label: x.label, value: money(x.value), n: x.n})));
    const a = await ask('Can you show me the business pipeline split by product, such as Lump Sum, SIP, and Insurance?'); dash(a);
    has(a, '**DBT — Daily Business Tracker**');
    k.forEach(x => has(a, '| ' + x.label + ' | ' + x.value + ' | ' + x.n + ' |'));
    return k.map(x => x.label + ' ' + x.value).join(', ');
  });
  await t.step('Q12 / Q16 Execution Tracker: total, draft, awaiting internal, with client, accepted, client query', async () => {
    const p = await page('recommendations', '#recoKpis .mkpi');
    for(const q of ['How many asset allocations have been created in the Execution Tracker, and what is their current status?', 'How many asset allocations are still in Draft status?']){
      const a = await ask(q); dash(a);
      ['Total', 'Draft', 'Awaiting Internal', 'With Client', 'Accepted', 'Client Query'].forEach(l => row(a, l, p[l]));
      if(/model allocation|Finowise model/i.test(a.content)) throw new Error('the model allocation came back');
    }
    if(p['Draft'] !== '1' || p['Accepted'] !== '1') throw new Error('page ' + JSON.stringify(p));
    return JSON.stringify(p);
  });
  await t.step('Q13 / Q15 Transaction Tracker: total value, transactions, Goal Mapped', async () => {
    const p = await page('transactions', '#content .grid-kpi .kpi');
    for(const q of ['What is the total transaction value currently recorded in the Transaction Tracker?', 'How many transactions have reached Goal Mapped status?']){
      const a = await ask(q); dash(a);
      row(a, 'Total value', p['Total Value']); row(a, 'Goal Mapped', p['Goal Mapped']); row(a, 'Not Started', p['Not Started']);
    }
    return JSON.stringify(p);
  });
  await t.step('Q14 which client, scheme and amount: the transaction itself', async () => {
    const a = await ask('Which client has the transaction recorded in the Transaction Tracker, and what is the investment scheme and amount?'); dash(a);
    const want = await t.eval(() => { const x = DB.transactions.find(t => t.schemeName === 'ZZ Bandhan Small Cap Fund'); return [clientName(x.clientId), money(10000000)]; });
    has(a, '| ' + want[0] + ' | ZZ Bandhan Small Cap Fund | ' + want[1] + ' | Purchase | Mutual Fund | ZZ Retirement | Goal Mapped |');
    return want.join(' · ');
  });

  t.section('client data, book and revenue (Q18–Q25)');
  const rules = () => t.eval(() => Object.fromEntries((dashCtx().comp.rules || []).map(r => [r.label, r])));
  await t.step('Q18 / Q20 / Q21 nominee, email, risk rating: the Compliance card’s rules', async () => {
    const r = await rules();
    const cases = [['How many clients have registered a nominee, and how many are still pending nominee registration?', 'Nominee registered'],
      ['How many clients have their email address recorded in BOSS, and how many are still missing an email address?', 'Email on record'],
      ['How many clients currently have a risk rating recorded in BOSS?', 'Risk rating on record']];
    for(const [q, l] of cases){
      const a = await ask(q); dash(a);
      if(!r[l]) throw new Error('no rule ' + l + ' in ' + Object.keys(r));
      has(a, '| ' + l + ' | ' + r[l].ok.toLocaleString('en-IN') + ' | ' + (r[l].of - r[l].ok).toLocaleString('en-IN') + ' | ' + r[l].pct + '% |');
      if(/CAMS|Nomination Form SOP|five sample/i.test(a.content)) throw new Error(l + ': the SOP / sample list came back');
    }
    return Object.values(r).map(x => x.label + ' ' + x.pct + '%').join(', ');
  });
  await t.step('Q22 clients in each product category: Equity / Debt / Hybrid / Others, not client categories', async () => {
    const k = await t.eval(() => dashCtx().clientCuts.product.map(x => [x.label, x.value]));
    const a = await ask('How many clients are currently in each product category: Equity, Debt, Hybrid, and Others?'); dash(a);
    k.forEach(([l, v]) => has(a, '| ' + l + ' | ' + v.toLocaleString('en-IN') + ' |'));
    if(/Charlie|Dormant|Alpha/.test(a.content)) throw new Error('client categories came back');
    return k.map(x => x.join(' ')).join(', ');
  });
  await t.step('Q23 total clients, and "active" said plainly', async () => {
    const n = await t.eval(() => dashCtx().clients.length.toLocaleString('en-IN'));
    const a = await ask('How many clients do we have in total across BOSS, and how many are currently active?'); dash(a);
    has(a, '**Number of Clients: ' + n + '**'); has(a, 'no active / inactive flag');
    return n + ' clients';
  });
  await t.step('Q24 portfolio value, invested, gain — the book, not the Nifty 50', async () => {
    const k = await t.eval(() => { const cl = analyticsRecords('clients'); const pos = [].concat(...cl.map(riaPositions));
      const v = pos.reduce((s, p) => s + p.current, 0), i = pos.reduce((s, p) => s + p.invested, 0); return {v: money(v), i: money(i), g: money(v - i)}; });
    const a = await ask('What is the total portfolio value, total invested amount, and overall gain or loss percentage?'); dash(a);
    row(a, 'Portfolio value', k.v); row(a, 'Invested amount', k.i); row(a, 'Gain / loss', k.g); has(a, '| Gain / loss % |');
    if(/NIFTY|Nifty 50|bullish/i.test(a.content)) throw new Error('the market answer came back');
    return JSON.stringify(k);
  });
  await t.step('Q25 revenue from transactions: the Revenue card, with the reason', async () => {
    const k = await t.eval(() => ({total: money(dashCtx().rev.total), list: dashCtx().rev.list.length, unrated: dashCtx().rev.unrated}));
    const a = await ask('How much revenue has the company generated from transactions recorded in BOSS?'); dash(a);
    has(a, ': ' + k.total + '**');
    if(!k.list) has(a, 'no rate card entries');
    if(/AMAN TRADING|Action Matrix/i.test(a.content)) throw new Error('a client / matrix answer came back');
    return JSON.stringify(k);
  });

  t.section('routes that stay where they were');
  await t.step('process questions keep the SOP route; a model allocation is not the Execution Tracker; Q1–Q3, Q17, Q19 unchanged', async () => {
    const bad = [];
    for(const q of ['How do I send an FQ assessment to a lead?', 'What is the suggested asset allocation for an aggressive client?', 'How to register a nominee in CAMS?']){
      const a = await ask(q); if(a.engine === 'dashboard') bad.push(q + ' → dashboard');
    }
    const one = await ask('What is our current total Live AUM?'); if(!/Live AUM/.test(one.content) || /Portfolio value/.test(one.content)) bad.push('Q1: ' + one.content.slice(0, 200));
    const sip = await ask('What is our current total Live SIP amount?'); if(!/Live SIP/.test(sip.content)) bad.push('Q2: ' + sip.content.slice(0, 200));
    const kyc = await ask('How many clients currently have completed KYC verification?'); if(kyc.engine === 'dashboard') bad.push('Q17 taken over');
    const man = await ask('How many clients have an approved bank mandate, and how many are still pending approval?'); if(man.engine === 'dashboard') bad.push('Q19 taken over');
    const named = await ask('ZZ Mq Vishalson ka portfolio value kitna hai'); if(named.engine === 'dashboard') bad.push('a named client’s portfolio went to the book');
    if(bad.length) throw new Error(bad.join('\n'));
    return 'SOP, model allocation, Q1/Q2/Q17/Q19 and a named client keep their routes';
  });
});
