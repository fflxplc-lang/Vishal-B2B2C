/* RIA AI — A FAMILY'S 14-SECTION FINANCIAL PLAN, FROM THE PYTHON ENGINE (30-11-2026).

   The engine (ria_engine/financial_plan.py, POST /financial-plan) works out
   the plan; BOSS relays it (/api/ria/engine/financial-plan, only the
   person's own clients) and draws it: the summary in chat, the 14 sections
   as a PDF.

   Steps:
     1. engine started; a synthetic family — a head with two children on
        record and a spouse filed under the same Family Head — with
        holdings, SIPs (one with missing instalments, one stopped) and a
        CRM goal; nothing about the spouse's risk profile or income.
     2. "ZZ Ravi Plan ka financial plan, expenses 80k": the engine's plan
        for both members — goals table with step-up and flat SIPs, Plan A,
        the missing-instalment and stopped-SIP findings, "Assumed — please
        confirm" and "Information still needed"; DRAFT status; no Buy /
        Sell; no PAN or mobile.
     3. the PDF: all 14 sections, no Buy / Sell, no PAN.
     4. a family given in full (riaPlanRun with goals and children):
        the goals named are the goals planned.
     5. the route: 401 without a session; a client outside the records →
        404; the engine saved the plans (kind financial_plan).

   Synthetic clients only (ZZ …). */
const path = require('path');
const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const PORT = Number(process.env.BOSS_PORT || 3000);
const ROOT = path.join(__dirname, '..', '..');
const ENGINE_PORT = PORT + 400;
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-plan-suite-' + PORT + '.sqlite');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;
const PAN1 = 'ZZZPF1111F', PAN2 = 'ZZZPF2222F', MOBILE = '9811122233';
const getJson = (port, p) => new Promise((res) => { http.get({host: '127.0.0.1', port, path: p}, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch(e){} res({status: r.statusCode, body: j}); }); }).on('error', () => res({status: 0})); });

suite(async t => {
  await t.home();
  let engine = null;
  const stopEngine = async () => { if(engine){ engine.kill('SIGTERM'); engine = null; for(let i = 0; i < 25; i++){ if((await getJson(ENGINE_PORT, '/health')).status === 0) return; await t.wait(200); } } };
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, plan: x.plan ? {members: x.plan.members.map(m => m.name), goals: x.plan.goals.map(g => g.name), sections: x.plan.sections.map(s => s.n), json: JSON.stringify(x.plan)} : null, actions: (x.actions || []).map(a => a.label)}; }); };
  try {
    await t.step('1. engine started; a synthetic family with holdings, SIPs and a goal', async () => {
      try { fs.mkdirSync(path.dirname(DBFILE), {recursive: true}); fs.unlinkSync(DBFILE); } catch(e){}
      engine = spawn('python3', ['-m', 'ria_engine.server'], {cwd: ROOT, env: Object.assign({}, process.env, {RIA_ENGINE_PORT: String(ENGINE_PORT), RIA_ENGINE_DB: DBFILE, RIA_ENGINE_TOKEN: ''}), stdio: ['ignore', 'ignore', 'pipe']});
      let err = ''; engine.stderr.on('data', d => { err += d; });
      let h = null;
      for(let i = 0; i < 50 && !h; i++){ const r = await getJson(ENGINE_PORT, '/health'); if(r.status === 200) h = r.body; else await t.wait(200); }
      if(!h) throw new Error('the engine did not start: ' + err.slice(-400));
      const ids = await t.eval(async ([pan1, pan2, mobile]) => {
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        const mk = (o) => { const c = Object.assign({id: uid('CMS'), rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}, o); initState('CMS', c); DB.clients.push(c); return c; };
        const head = mk({cmsName: 'ZZ Ravi Plan', pan: pan1, mobile, dob: '1985-04-10', riskProfile: 'Moderate', clientCode: 'ZZP001', annualIncome: 2400000,
          family: [{name: 'ZZ Aarav Plan', relation: 'Son', dob: '2015-06-01'}, {name: 'ZZ Anya Plan', relation: 'Daughter', dob: '2019-02-01'}]});
        const sp = mk({cmsName: 'ZZ Meera Plan', pan: pan2, dob: '1988-09-20', clientCode: 'ZZP002', familyHeadLookup: head.id});
        const h = (id, c, s, inv, cur, d) => ({id, clientId: c, platform: 'Finowise', schemeName: s, invested: inv, current: cur, purchaseDate: d});
        DB.platformHoldings = (DB.platformHoldings || []).concat([h('PFH-ZZP-1', head.id, 'Quant Flexi Cap Gr Reg Plan', 300000, 420000, '2021-01-05'),
          h('PFH-ZZP-2', head.id, 'Tata Flexi Cap Reg Gr', 150000, 160000, '2022-03-05'), h('PFH-ZZP-3', head.id, 'ICICI Pru Corp Bond Gr', 100000, 112000, '2023-01-05'),
          h('PFH-ZZP-4', sp.id, 'Parag Parikh Flexi Cap Fund Regular Growth', 7500, 8100, '2025-04-05'), h('PFH-ZZP-5', sp.id, 'HDFC Balanced Advantage Fund Regular Growth', 60000, 66000, '2024-06-05')]);
        DB.platformSips = (DB.platformSips || []).concat([
          {id: 'PFS-ZZP-1', clientId: head.id, schemeName: 'Quant Flexi Cap Gr Reg Plan', monthlyAmount: 5000, startDate: '2021-01-05', sipDate: 5, status: 'Active', invested: 300000},
          {id: 'PFS-ZZP-2', clientId: sp.id, schemeName: 'Parag Parikh Flexi Cap Fund Regular Growth', monthlyAmount: 4500, startDate: '2025-04-05', sipDate: 5, status: 'Active', invested: 7500},
          {id: 'PFS-ZZP-3', clientId: head.id, schemeName: 'Tata Flexi Cap Reg Gr', monthlyAmount: 5000, startDate: '2022-03-05', sipDate: 5, status: 'Cancelled'}]);
        DB.clientGoals = (DB.clientGoals || []).concat([{id: 'GOL-ZZP-1', clientId: head.id, name: 'Aarav Higher Education', target: 2500000, targetDate: '2033-06-01', priority: 'High'}]);
        await save('clients'); await save('platformHoldings'); await save('platformSips'); await save('clientGoals');
        riaEng.up = null; const up = await riaEngStatus(true);
        return {head: head.id, sp: sp.id, up};
      }, [PAN1, PAN2, MOBILE]);
      if(!ids.up) throw new Error('the page does not see the engine on ' + ENGINE_PORT);
      t.ids = ids;
      return 'engine ' + h.version + ' on ' + ENGINE_PORT + '; family: head + spouse (Family Head link), 2 children on record, 5 holdings, 3 SIPs, 1 CRM goal';
    });

    await t.step('2. "<client> ka financial plan": the engine\'s family plan in chat', async () => {
      const a = await ask('ZZ Ravi Plan ka financial plan, expenses 80k');
      const c = a.content;
      if(a.engine !== 'plan' || !a.plan || a.plan.members.join() !== 'ZZ Ravi Plan,ZZ Meera Plan' || a.plan.goals.join() !== 'Aarav Higher Education,Retirement'
        || a.plan.sections.join() !== '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14') throw new Error(JSON.stringify({engine: a.engine, plan: a.plan && {m: a.plan.members, g: a.plan.goals, s: a.plan.sections}, c: c.slice(0, 600)}));
      const want = [/^\*\*📘 Financial Plan — ZZ Ravi Plan & ZZ Meera Plan\*\* \(DRAFT for advisor review\)/, /\| Goal \| Year \| Future cost \/ corpus \| Starting SIP \(10% step-up\) \| Flat SIP \|/,
        /\| Aarav Higher Education \| 2033 \| ₹[\d,]+ \|/, /\| Retirement \| 2045 \|/, /\*\*Plan A:\*\* ₹[\d,]+ a month/, /Missing \/ bounced instalments — ZZ Meera Plan, Parag Parikh Flexi Cap Fund Regular Growth/,
        /Stopped SIP — ZZ Ravi Plan, Tata Flexi Cap Reg Gr/, /\*\*Assumed — please confirm:\*\* ZZ Meera Plan: risk profile Moderate/, /\*\*Information still needed:\*\*.*Annual income of ZZ Meera Plan/, /Status: DRAFT for advisor review/,
        /\n1\. The present ₹9,500 a month is about \d+% of what the goals need .*On the current course \(flat SIPs\): .*lifts these to /, /Retirement must be planned for ZZ Meera Plan’s lifespan/,
        /₹1\.25 lakh yearly equity LTCG exemption \(₹2,50,000 across 2 PANs\)/, /\*\*Priority actions before the next SIP date \(\d{4}-\d\d-\d\d\):\*\*\n1\. Confirm /, /\n5\. /,
        /\| \*\*Total\*\* \|/, /roughly double the starting amount/, /Contributions about \d+% equity, \d+% hybrid, \d+% debt, \d+% gold/, /\*\*14 · Risks & Disclosures\*\*/];
      const miss = want.filter(r => !r.test(c));
      if(miss.length) throw new Error('missing ' + miss.join(' ') + '\n' + c.slice(0, 2500));
      if(/Monthly household expenses ₹50,000/.test(a.plan.json)) throw new Error('the 80k expenses were not used');
      if(BAD.test(c) || BAD.test(a.plan.json)) throw new Error('Buy / Sell: ' + ((c + a.plan.json).match(new RegExp('.{50}' + BAD.source + '.{50}')) || [])[0]);
      if([PAN1, PAN2, MOBILE].some(v => (c + a.plan.json).includes(v))) throw new Error('PII came back');
      if(!a.actions.includes('📄 Download Financial Plan (PDF)')) throw new Error('no PDF button: ' + a.actions);
      return (c.split('\n').find(l => /\*\*Plan A:\*\*/.test(l)) || '').replace(/^\*\*12 · [^*]+\*\* — /, '') + ' · ' + (c.match(/\n\d\. /g) || []).length + ' numbered findings / actions';
    });

    await t.step('3. the PDF: the 14 sections, no Buy / Sell, no PAN', async () => {
      const dl = t.page.waitForEvent('download', {timeout: 30000});
      await t.eval(() => { const b = [...document.querySelectorAll('#aiTurns .ria-act')].reverse().find(x => x.textContent.trim().indexOf('📄 Download Financial Plan') === 0); b.click(); });
      const d = await dl, buf = fs.readFileSync(await d.path()), raw = buf.toString('latin1').replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\([()\\])/g, '$1');
      const words = ['INVESTMENT ANALYSIS & FINANCIAL PLAN', 'DRAFT for advisor review', '1 · Executive Summary', '2 · Family Profile & Planning Assumptions', '3 · Household Snapshot', '4 · SIP & Cash-Flow Review',
        '5 · Performance Review', '6 · Portfolio Analysis', '7 · Advisory Action Playbook', '8 · Tax Planning', '9 · Financial Foundation', '10 · Child / Milestone Goals Plan', '11 · Retirement Plan',
        '12 · Funding Scenarios', '13 · Action Plan', '14 · Risks & Disclosures', 'Information still needed', 'Assumed',
        'Main findings', 'Priority actions before the next SIP date', 'Seed split', 'Reading the numbers', 'LARGEST HOUSEHOLD POSITIONS', 'Basket additions', 'Combined family capacity',
        'Clubbing, dividends and the CAS', 'Life insurance (indicative', 'Health insurance (indicative)', 'Estate basics', 'If cash flow is tight', 'Glide path and 3-bucket SWP',
        'recommended SIPs', 'subtotal', 'Household total', 'emergency fund'];
      const miss = words.filter(w => raw.indexOf(w) < 0);
      if(raw.slice(0, 4) !== '%PDF' || miss.length || !/^Financial_Plan_ZZ_Ravi_Plan_ZZ_Meera_Plan_.*\.pdf$/.test(d.suggestedFilename())) throw new Error('PDF: ' + d.suggestedFilename() + ' missing ' + miss.join(', '));
      const text = raw.replace(/\/[A-Za-z]+/g, ' ');
      if(BAD.test(text) || [PAN1, PAN2, MOBILE].some(v => raw.includes(v))) throw new Error('Buy / Sell or PII in the PDF: ' + (text.match(new RegExp('.{40}' + BAD.source + '.{40}')) || [])[0]);
      return d.suggestedFilename() + ' (' + buf.length + ' B): all 14 sections, no Buy / Sell, no PAN';
    });

    await t.step('4. a family given in full: the goals named are the goals planned', async () => {
      const r = await t.eval(async (ids) => { const turn = await riaPlanRun({client_ids: [ids.head, ids.sp], monthly_expenses: 90000,
          goals: [{name: 'Aarav UG', kind: 'education', year: 2033, cost_today: 2500000}, {name: 'Anya UG', kind: 'education', year: 2037, cost_today: 2500000}],
          children: [{name: 'ZZ Aarav Plan', dob: '2015-06-01'}, {name: 'ZZ Anya Plan', dob: '2019-02-01'}], assumptions: {post_return: 8, edu_inflation: 8}});
        return {goals: turn.plan.goals.map(g => g.name + ' ' + g.year), kids: turn.plan.children.map(c => c.name), exp: turn.plan.assumptions.monthly_expenses, content: turn.content}; }, t.ids);
      if(r.goals.join() !== 'Aarav UG 2033,Anya UG 2037,Retirement 2045' || r.kids.length !== 2 || r.exp !== 90000 || BAD.test(r.content)) throw new Error(JSON.stringify(r).slice(0, 600));
      return r.goals.join(' · ') + '; expenses ₹90,000 used';
    });

    await t.step('4b. one investor filed twice ("ZZ VISHAL KUMAR" with nothing, "ZZ Vishal Kumar" with the holdings, no PAN in common): one member, never "A & a"', async () => {
      const r = await t.eval(async () => {
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        const mk = (o) => { const c = Object.assign({id: uid('CMS'), rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}, o); initState('CMS', c); DB.clients.push(c); return c; };
        const caps = mk({cmsName: 'ZZ VISHAL KUMAR', clientCode: 'ZZVK01'});
        const hand = mk({cmsName: 'ZZ Vishal Kumar', dob: '1984-07-15', riskProfile: 'Moderate'});
        DB.platformHoldings = (DB.platformHoldings || []).concat([{id: 'PFH-ZZVK-1', clientId: hand.id, platform: 'Finowise', schemeName: 'Quant Flexi Cap Gr Reg Plan', invested: 200000, current: 260000, purchaseDate: '2022-01-05'}]);
        await save('clients'); await save('platformHoldings');
        const fam = riaPlanFamily('ZZ Vishal Kumar ka financial plan', null);
        return {ids: [caps.id, hand.id], fam: fam.map(c => ({name: c.cmsName, planIds: c._planIds || [c.id]}))};
      });
      t.dupIds = r.ids;
      if(r.fam.length !== 1 || r.fam[0].name !== 'ZZ Vishal Kumar' || r.fam[0].planIds.slice().sort().join() !== r.ids.slice().sort().join()) throw new Error('family ' + JSON.stringify(r));
      const a = await ask('ZZ Vishal Kumar ka financial plan, expenses 60k');
      const extra = await t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; const b = x.plan ? riaPlanPdfBlocks(x.plan) : [];
        return {clients: (x.clients || []).map(c => c.name), chips: (b[0] || {}).chips || [], value: x.plan && x.plan.household.value, user: (ai.turns[ai.turns.length - 2] || {}).content || ''}; });
      if(a.engine !== 'plan' || !a.plan || a.plan.members.join() !== 'ZZ Vishal Kumar' || !/^\*\*📘 Financial Plan — ZZ Vishal Kumar\*\* \(DRAFT/.test(a.content) || /&/.test(a.content.split('\n')[0])
        || extra.value !== 260000 || extra.clients.join() !== 'ZZ Vishal Kumar' || !extra.chips.includes('1 goal') || extra.chips.some(c => /^1 goals$/.test(c)))
        throw new Error(JSON.stringify({members: a.plan && a.plan.members, head: a.content.split('\n')[0], extra}));
      return 'one member "ZZ Vishal Kumar" with both record ids; holdings ₹2,60,000 picked up; PDF pill "' + extra.chips[1] + '"';
    });

    await t.step('4c. a first name alone ("Zzanand Lohar": three clients called Zzanand, none Lohar) or one name for two people: RIA AI asks which client, never a family of strangers', async () => {
      const made = await t.eval(async () => {
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        const mk = (o) => { const c = Object.assign({id: uid('CMS'), rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}, o); initState('CMS', c); DB.clients.push(c); return c; };
        const a = [mk({cmsName: 'Zzanand Wath', dob: '1985-01-01'}), mk({cmsName: 'Zzanand Kushwaha', dob: '1984-01-01'}), mk({cmsName: 'Zzanand Maurya', dob: '1981-01-01'}),
                   mk({cmsName: 'ZZ Same Name', pan: 'ZZZPS1111S', clientCode: 'ZZSN1'}), mk({cmsName: 'ZZ Same Name', pan: 'ZZZPS2222S', clientCode: 'ZZSN2'})];
        await save('clients'); return a.map(c => c.id);
      });
      t.askIds = made;
      const turn = () => t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', plan: !!x.plan, members: x.plan ? x.plan.members.map(m => m.name) : [], acts: (x.actions || []).map(a => a.label)}; });
      await ask('Zzanand Lohar ka financial plan');
      const first = await turn();
      const chips = first.acts.filter(l => /^📘 Zzanand /.test(l));
      if(first.plan || chips.length !== 3 || !/“zzanand lohar” was not found in your accessible CRM records\. Close matches/.test(first.content)) throw new Error('first name: ' + JSON.stringify(first));
      await ask('financial planning of Zzqqq Lohar');
      const none = await turn();
      if(none.plan || none.acts.some(l => /^📘/.test(l)) || !/“zzqqq lohar” was not found in your accessible CRM records\. Check the spelling/.test(none.content)) throw new Error('nobody: ' + JSON.stringify(none));
      await ask('financial plan for Zzanand Wath and Zzanand Kushwaha');
      const both = await turn();
      if(!both.plan || both.members.slice().sort().join() !== 'Zzanand Kushwaha,Zzanand Wath') throw new Error('two named: ' + JSON.stringify(both));
      await ask('ZZ Same Name ka financial plan');
      const twins = await turn();
      if(twins.plan || twins.acts.filter(l => /^📘 ZZ Same Name/.test(l)).length !== 2 || !/Multiple clients match — pick which one:/.test(twins.content) || !twins.acts.some(l => /ZZSN2/.test(l)))
        throw new Error('twins: ' + JSON.stringify(twins));
      /* a chip opens that one person's plan */
      await t.eval(async () => { const ti = ai.turns.length - 1, i = ai.turns[ti].actions.findIndex(a => /ZZSN1/.test(a.label)); await riaFollow(ti, i); });
      for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
      const picked = await turn();
      if(!picked.plan || picked.members.join() !== 'ZZ Same Name') throw new Error('picked: ' + JSON.stringify(picked));
      return 'first name only → not found + 3 pills, no plan; no match → not found, no pills; two full names → a 2-member plan; same name, two PANs → 2 pills (with client codes); a pill → one member, ' + picked.members.join();
    });

    await t.step('4d. middle names: "Zzvish maurya" finds "Zzvish Kumar Maurya" and never the other Zzvishes; two matching people → ask first (name · client code · branch), plan or analysis only after the pick', async () => {
      await t.eval(async () => {
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        const mk = (o) => { const c = Object.assign({id: uid('CMS'), rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}, o); initState('CMS', c); DB.clients.push(c); return c; };
        const m = mk({cmsName: 'Zzvish Kumar Maurya', pan: 'ZZZPM5555M', clientCode: 'ZZVM1', dob: '1983-03-03', riskProfile: 'Moderate'});
        ['Zzvish Koli', 'Zzvish Prajapati', 'Zzvish Damahe'].forEach((n, i) => mk({cmsName: n, clientCode: 'ZZVX' + i}));
        DB.platformHoldings = (DB.platformHoldings || []).concat([{id: 'PFH-ZZVM-1', clientId: m.id, platform: 'Finowise', schemeName: 'Quant Flexi Cap Gr Reg Plan', invested: 150000, current: 180000, purchaseDate: '2022-01-05'}]);
        await save('clients'); await save('platformHoldings');
      });
      const turn = () => t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, plan: !!x.plan, members: x.plan ? x.plan.members.map(m => m.name) : [],
        value: x.plan ? x.plan.household.value : null, acts: (x.actions || []).map(a => a.label)}; });
      await ask('financial plan for Zzvish maurya');
      const one = await turn();
      if(!one.plan || one.members.join() !== 'Zzvish Kumar Maurya' || one.value !== 180000 || one.acts.some(l => /Koli|Prajapati|Damahe/.test(l))) throw new Error('one match: ' + JSON.stringify(one));
      await t.eval(async () => { const c = {id: uid('CMS'), cmsName: 'Zzvish Maurya', pan: 'ZZZPM6666M', clientCode: 'ZZVM2', rmName: '', branch: 'Nagpur', createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients'); });
      await ask('financial plan for Zzvish maurya');
      const two = await turn();
      const pills = two.acts.filter(l => /^📘 /.test(l));
      if(two.plan || !/Multiple clients match — pick which one:/.test(two.content) || pills.length !== 2 || !pills.includes('📘 Zzvish Kumar Maurya · ZZVM1 · Pune') || !pills.includes('📘 Zzvish Maurya · ZZVM2 · Nagpur')
        || two.acts.some(l => /Koli|Prajapati|Damahe/.test(l)) || /ZZZPM/.test(JSON.stringify(two))) throw new Error('two matches: ' + JSON.stringify(two));
      await t.eval(async () => { const ti = ai.turns.length - 1, i = ai.turns[ti].actions.findIndex(a => /ZZVM1/.test(a.label)); await riaFollow(ti, i); });
      for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
      const picked = await turn();
      if(!picked.plan || picked.members.join() !== 'Zzvish Kumar Maurya' || picked.value !== 180000) throw new Error('picked plan: ' + JSON.stringify(picked));
      await ask('Zzvish maurya ka portfolio analysis');
      const an = await turn();
      if(an.engine === 'analyze' || !/Multiple clients match — pick which one:/.test(an.content) || an.acts.filter(l => /^🧮 /.test(l)).length !== 2) throw new Error('analysis ask: ' + JSON.stringify(an));
      await t.eval(async () => { const ti = ai.turns.length - 1, i = ai.turns[ti].actions.findIndex(a => /ZZVM1/.test(a.label)); await riaFollow(ti, i); });
      for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
      const an2 = await turn();
      if(an2.engine !== 'analyze' || !/Portfolio analysis — Zzvish Kumar Maurya/.test(an2.content)) throw new Error('analysis after pick: ' + JSON.stringify(an2).slice(0, 600));
      return '"Zzvish maurya" → plan for Zzvish Kumar Maurya (₹1,80,000), no other Zzvish; with a second Maurya → "Multiple clients match" + 2 pills (name · code · branch), no PAN; pick → that plan; analysis asks the same way, then runs for the pick';
    });

    await t.step('5. the route refuses without a session and outside the records; the engine kept the plans', async () => {
      t.expectConsole(/status of 404/);
      const anon = await new Promise((res) => { const rq = http.request({host: '127.0.0.1', port: PORT, path: '/api/ria/engine/financial-plan', method: 'POST', headers: {'Content-Type': 'application/json'}}, r => res(r.statusCode)); rq.end('{}'); });
      const nf = await t.eval(async () => (await fetch('/api/ria/engine/financial-plan', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({client_ids: ['CMS-NOT-HERE']})})).status);
      const h = await getJson(ENGINE_PORT, '/health');
      if(anon !== 401 || nf !== 404 || !(h.body.db.financial_plans >= 2)) throw new Error(JSON.stringify({anon, nf, db: h.body.db}));
      await t.eval(async (ids) => { DB.platformHoldings = DB.platformHoldings.filter(x => !/^PFH-ZZP-/.test(x.id)); DB.platformSips = DB.platformSips.filter(x => !/^PFS-ZZP-/.test(x.id));
        DB.clientGoals = DB.clientGoals.filter(x => x.id !== 'GOL-ZZP-1'); DB.clients = DB.clients.filter(x => x.id !== ids.head && x.id !== ids.sp && !/^ZZ Vishal Kumar$/i.test(x.cmsName || ''));
        DB.platformHoldings = DB.platformHoldings.filter(x => x.id !== 'PFH-ZZVK-1');
        DB.clients = DB.clients.filter(x => !/^(Zzanand (Wath|Kushwaha|Maurya)|ZZ Same Name|Zzvish .*)$/.test(x.cmsName || ''));
        DB.platformHoldings = DB.platformHoldings.filter(x => x.id !== 'PFH-ZZVM-1');
        await save('platformHoldings'); await save('platformSips'); await save('clientGoals'); await save('clients'); }, t.ids);
      return 'no session → 401; unknown client → 404; engine database: ' + JSON.stringify(h.body.db);
    });
  } finally { await stopEngine(); }
});
