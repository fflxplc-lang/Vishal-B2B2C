/* RIA AI ASKED AS EACH ROLE WOULD ASK IT (QA round 10-12-2026).

   An RM, an Operations executive, an Admin, a developer and a tester asked
   RIA AI about seventy questions on a seeded book. These came back wrong and
   are checked here:
     1. "mere clients kitne hain" / "total clients kitne hain" / "revenue kitna
        hai" went to the model; the Dashboard's own cards answer them.
     2. "mera aaj ka DJT dikhao" did not open DJT ("aaj" was not filler) — while
        "aaj ke tasks dikhao" stays the filtered list.
     3. "aaj ke overdue tasks" always said 0: it asked for tasks dated today AND
        overdue.
     4. "<client> ka risk profile kya hai" did not say the risk profile first.
     5. "<client> ka KYC status kya hai" went to the model; the client's KYC card
        answers it.
     6. "<client> ke liye hold reduce switch batao" lost the per-holding verdict
        (taken for the market signals answer).
     7. BOSS's own how-to — "client holdings kaise upload kare", "naya user kaise
        add kare", "client list kaise import kare", workbook uploads — had no
        answer of its own; a platform SOP keeps its route.
     8. "what is CMS and RMS": both modules.
     9. With a client's page open, "review due clients" was answered with that
        one client's records.
    10. Client PAN, mobile and email reached the AI provider — in the records
        sent with a question and in the chat history (the profile card). The
        server now masks them before any provider call.
    11. (unchanged, checked) the model's "Buy" / "Sell" labels come out as the firm's words.
    12. A question typed as HTML is shown as text.
    13. "what is insights" fell back to "the SOPs do not answer it": a left-menu
        section, a page by its name ("Reports kya hai") and BOSS's named
        features (AI Insights, LEXI Insights) are answered from the menu.
   Synthetic data only. */
const http = require('http');
const {suite} = require('../lib/harness');

const MOCK_PORT = Number(process.env.BOSS_PORT || 3000) + 336;
const seen = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if(/\/models/.test(req.url)) return res.end(JSON.stringify({data: [{id: 'mock-model'}]}));
    let j = {}; try { j = JSON.parse(body || '{}'); } catch(e){}
    const all = JSON.stringify(j.messages || []);
    const planner = /WHICH RECORDS/.test(all);
    if(!planner) seen.push(all);
    const msgs = j.messages || [], lastUser = String(((msgs.filter(m => m.role === 'user').pop()) || {}).content || '');
    const content = planner ? '{"reads":[],"client":null}' : /ZZ ORDER WORDS/.test(lastUser) ? '**Buy** ZZ Steel\n- Sell: ZZ Paper\n| ZZ Gold | Buy |' : 'MOCK ANSWER';
    res.end(JSON.stringify({choices: [{message: {role: 'assistant', content}}]}));
  });
});

suite(async t => {
  await new Promise(r => mock.listen(MOCK_PORT, '127.0.0.1', r));
  try {
    await t.home();
    const ask = async (q) => {
      await t.eval(async (q) => { aiClearDesk(); ai.forceClient = null; const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
      for(let i = 0; i < 40 && (await t.eval(() => (ai.turns[ai.turns.length - 1] || {}).role)) === 'user'; i++) await t.wait(250);
      return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {};
        return {content: String(x.content || ''), engine: x.engine || null, opened: x.opened ? (x.opened.view || '') : null, actions: (x.actions || []).map(a => a.label), table: x.table ? x.table.rows.length : null}; });
    };
    const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); ai.activeClient = null; aiTogglePanel(); aiClearTurns(); });
    let who = null;

    await t.step('setup: an RM and an Operations executive; three ZZ clients, holdings, a SIP, an overdue task; the model is a local mock', async () => {
      who = await t.eval(async (port) => {
        const br = (DB.config.branches || ['Varanasi'])[0], now = new Date().toISOString(), today = now.slice(0, 10);
        const mk = (name, dept, scope) => { const m = {id: uid('TM'), name, role: 'Executive', department: dept, status: 'Active', scope, branch: br,
          email: name.replace(/\s+/g, '.').toLowerCase() + '@zz.in', adminFlags: Object.assign(fullAdminFlags(false), {useAiAssistant: true}), perms: fullPerms(true), createdAt: now}; DB.team.push(m); return m.id; };
        const rm = mk('ZZ Roleqa RM', 'Sales', 'own'), ops = mk('ZZ Roleqa Ops', 'Operations', 'branch');
        await save('team');
        const cl = (name, extra) => { const c = Object.assign({id: uid('CMS'), cmsName: name, rmName: rm, branch: br, createdAt: now, createdBy: currentUser}, extra || {}); initState('CMS', c); DB.clients.push(c); return c; };
        const a = cl('Zzrqa Rohitlal', {dob: '1985-04-12', pan: 'ZZQPR1234Q', mobile: '9800000777', email: 'zzrqa.rohit@zz.in', kycStatus: 'Validated', riskProfile: 'Aggressive'});
        const b = cl('Zzrqa Meenadevi', {kycStatus: ''}); cl('Zzrqa Arjunpal', {});
        const h = (c, n, v) => DB.platformHoldings.push({id: uid('PFH'), clientId: c.id, platform: 'nj', schemeName: n, invested: v * 0.8, current: v});
        h(a, 'ZZ Flexi Cap Fund Regular Growth', 300000); h(a, 'ZZ Small Cap Fund Regular Growth', 200000); h(b, 'ZZ Flexi Cap Fund Regular Growth', 150000);
        DB.platformSips.push({id: uid('PSP'), key: 'nj|' + a.id + '|5000', clientId: a.id, platform: 'nj', report: 'SIP', schemeName: 'ZZ Flexi Cap Fund Regular Growth', monthlyAmount: 5000, current: 60000, asOf: now});
        DB.tasks.push({id: uid('DST'), taskType: 'Other', title: 'ZZ nominee update', description: 'ZZ nominee update', clientId: a.id, assignTo: ops, assignedBy: currentUser, assignedDate: '2026-01-01', dueDate: '2026-01-02', overallStatus: 'Not Started', urgencyLevel: 'High', createdAt: now});
        await save('clients'); await save('platformHoldings'); await save('platformSips'); await save('tasks');
        await fetch('/api/connections/bossai', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({enabled: true, config: {baseUrl: 'http://127.0.0.1:' + port + '/v1', model: 'mock-model'}})});
        await fetch('/api/connections/bossai/test', {method: 'POST', headers: apiHeaders()});
        window.__adminUser = currentUser;
        return {rm, ops, a: a.id};
      }, MOCK_PORT);
      return 'ZZ Roleqa RM (own), ZZ Roleqa Ops (branch)';
    });
    const as = (id) => t.eval(async (id) => { currentUser = id || window.__adminUser; riaConsolidateCache = null; await aiRefreshStatus(true); }, id);

    t.section('Relationship Manager');
    await t.step('1. "mere clients kitne hain": the Dashboard\'s Number of Clients card, not the model', async () => {
      await as(who.rm); await fresh();
      const n = seen.length, a = await ask('mere clients kitne hain');
      if(a.engine !== 'dashboard' || !/^\*\*Number of Clients: 3\*\*/.test(a.content) || seen.length !== n) throw new Error(JSON.stringify(a).slice(0, 400));
      return a.content.split('\n')[0];
    });
    await t.step('2. "mera aaj ka DJT dikhao" opens DJT; "aaj ke tasks dikhao" is still the filtered list', async () => {
      const a = await ask('mera aaj ka DJT dikhao');
      if(a.opened !== 'djt') throw new Error(JSON.stringify(a));
      await fresh();
      const b = await ask('aaj ke tasks dikhao');
      if(b.opened === 'dst' || b.opened === 'tasks') throw new Error('opened the page: ' + JSON.stringify(b));
      return a.content + ' | "aaj ke tasks dikhao" → ' + (b.content.split('\n')[0] || b.engine);
    });
    await t.step('4. "<client> ka risk profile kya hai": the risk profile first', async () => {
      await fresh();
      const a = await ask('Zzrqa Rohitlal ka risk profile kya hai');
      if(!a.content.startsWith('**Zzrqa Rohitlal — Risk profile:** Aggressive')) throw new Error(a.content.slice(0, 300));
      return a.content.split('\n')[0];
    });
    await t.step('6. "<client> ke liye hold reduce switch batao": the per-holding verdict goes with the question', async () => {
      await fresh();
      const n = seen.length; await ask('Zzrqa Rohitlal ke liye hold reduce switch batao');
      const sent = seen.slice(n).join('\n');
      if(!/\\"intel\\"/.test(sent) || !/actions/.test(sent)) throw new Error('no verdict sent: ' + sent.slice(0, 300));
      const m = await t.eval(() => riaIntelModules('Zzrqa Rohitlal ke liye hold reduce switch batao').join() + ' | ' + riaIntelModules('hold reduce switch').join() + ' | ' + riaIntelModules('buy sell hold').join());
      if(m !== 'actions | actions | ') throw new Error(m);
      return 'intel (actions) sent; "buy sell hold" alone still the signals answer';
    });

    t.section('Operations');
    await t.step('3. "aaj ke overdue tasks": the overdue task, not 0', async () => {
      await as(who.ops); await fresh();
      const a = await ask('aaj ke overdue tasks');
      if(!/^\*\*Overdue — Tasks \(1 record\):\*\*/.test(a.content)) throw new Error(a.content.slice(0, 300));
      return a.content.split('\n')[0];
    });
    await t.step('5. "<client> ka KYC status kya hai": the client\'s KYC card, not the model', async () => {
      await fresh();
      const n = seen.length, a = await ask('Zzrqa Meenadevi ka KYC status kya hai');
      if(!/\*\*Zzrqa Meenadevi\*\*/.test(a.content) || !/\*\*KYC status:\*\*/.test(a.content) || seen.length !== n) throw new Error(a.content.slice(0, 300));
      return a.content.split('\n').filter(l => /KYC status/.test(l))[0];
    });
    await t.step('7. BOSS how-to answers from Setup\'s own names; a platform SOP keeps its route', async () => {
      const want = [['client holdings kaise upload kare', 'Uploading a client’s holdings (AUM / SIP files)', 'Platform Import Mapping'],
        ['NJ ki valuation report kahan upload kare', 'Uploading a client’s holdings (AUM / SIP files)', 'Platform Import Mapping'],
        ['naya user kaise add kare', 'Adding a user (team member with a sign-in)', 'Users & Access'],
        ['how do I add a new team member', 'Adding a user (team member with a sign-in)', 'Users & Access'],
        ['client list kaise import kare', 'Importing a client list', 'Bulk Import'],
        ['value matrix workbook kahan upload kare', 'Uploading the Value Matrix workbook', 'Value Matrix Data (RIA AI)'],
        ['trendlyne file kaise upload kare', 'Uploading the Trendlyne stock scores', 'Trendlyne Stock Scores (RIA AI)']];
      await as(null);
      for(const [q, title, open] of want){
        await fresh();
        const a = await ask(q);
        if(a.engine !== 'howto' || !a.content.startsWith('**' + title + '**') || !a.actions.includes('↗ Open ' + open)) throw new Error(q + ' → ' + JSON.stringify(a).slice(0, 300));
      }
      const not = await t.eval(() => ['SIP cancel kaise kare', 'nominee update kaise kare', 'client holdings dikhao', 'upload status kya hai'].map(x => x + '=' + !!riaHowToIntent(x)).join(', '));
      if(/=true/.test(not)) throw new Error(not);
      return want.length + ' how-to answers; not taken: ' + not;
    });

    t.section('Admin');
    await t.step('1. "total clients kitne hain" and "revenue kitna hai": the Dashboard\'s cards', async () => {
      await fresh();
      const a = await ask('total clients kitne hain');
      if(a.engine !== 'dashboard' || !/^\*\*Number of Clients: /.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 300));
      const b = await ask('revenue kitna hai');
      if(b.engine !== 'dashboard' || !/^\*\*Revenue: /.test(b.content)) throw new Error(JSON.stringify(b).slice(0, 300));
      const not = await t.eval(() => ['how many clients have KYC pending', 'kaunse clients ka KYC pending hai', 'clients ki list do'].map(x => x + '=' + !!(riaDashIntent(x) && riaDashIntent(x).cards.includes('clients'))).join(', '));
      if(/=true/.test(not)) throw new Error(not);
      return a.content.split('\n')[0] + ' · ' + b.content.split('\n')[0];
    });
    await t.step('8. "what is CMS and RMS": both modules, in the order asked', async () => {
      await fresh();
      const a = await ask('what is CMS and RMS');
      const i = a.content.indexOf('**CMS — Client Management System**'), j = a.content.indexOf('**RMS — Review Management System**');
      if(a.engine !== 'glossary' || i < 0 || j < i || !a.actions.includes('↗ Open CMS') || !a.actions.includes('↗ Open RMS')) throw new Error(JSON.stringify(a).slice(0, 400));
      return 'CMS then RMS, an Open button for each';
    });
    await t.step('13. "what is insights": the menu section and what is in it; AI / LEXI Insights; a page by name', async () => {
      await fresh();
      const a = await ask('what is insights');
      if(a.engine !== 'glossary' || !a.content.startsWith('**Insights** — a section of the left menu.') || !/\*\*Analytics\*\*/.test(a.content) || !/\*\*Reports\*\*/.test(a.content) || !/MIS — Management Information System/.test(a.content) || !/AI Insights/.test(a.content))
        throw new Error(JSON.stringify(a).slice(0, 500));
      const b = await ask('what is AI Insights');
      if(b.engine !== 'glossary' || !b.content.startsWith('**AI Insights**') || !/RMS review/.test(b.content)) throw new Error(JSON.stringify(b).slice(0, 300));
      const c = await ask('Operations kya hai');
      if(c.engine !== 'glossary' || !c.content.startsWith('**Operations** — a section of the left menu.')) throw new Error(JSON.stringify(c).slice(0, 300));
      const d = await ask('Reports kya hai');
      if(d.engine !== 'glossary' || !d.content.startsWith('**Reports**\nFourteen reports') || !d.actions.includes('↗ Open Reports')) throw new Error(JSON.stringify(d).slice(0, 300));
      const e = await ask('what is analytics');
      if(e.engine !== 'glossary' || !e.content.startsWith('**Analytics**\nCharts drawn from the live records you can see') || !e.actions.includes('↗ Open Analytics')) throw new Error(JSON.stringify(e).slice(0, 300));
      const not = await t.eval(() => ['what is my business', 'what is the total AUM', 'insights of Zzrqa Rohitlal', 'what is happening'].map(x => x + '=' + !!riaGlossaryIntent(x)).join(', '));
      if(/=true/.test(not)) throw new Error(not);
      return 'Insights (Analytics, Reports, MIS) · AI Insights · Operations · Reports · Analytics | not glossary: ' + not;
    });
    await t.step('9. with a client\'s page open, "review due clients" is about the book, not that client', async () => {
      await fresh();
      await t.eval((id) => { openClient360 ? openClient360(id) : null; }, who.a).catch(() => {});
      await t.eval((id) => { ai.context = {module: 'CMS', recordId: id}; }, who.a);
      const n = seen.length; await ask('review due clients');
      const sent = seen.slice(n).join('\n');
      if(/Zzrqa Rohitlal/.test(sent) && /ZZ Small Cap Fund/.test(sent)) throw new Error('the on-screen client\'s records went with a book question');
      const n2 = seen.length; await ask('is client ka kya pending hai');
      if(!/Zzrqa Rohitlal/.test(seen.slice(n2).join('\n'))) throw new Error('"is client" lost the client on screen');
      return 'book question without the on-screen client; "is client ka…" still with it';
    });

    t.section('Developer / tester');
    await t.step('10. PAN, mobile and email never reach the provider — not in the records, not in the history', async () => {
      await fresh();
      await ask('Zzrqa Rohitlal ka PAN aur mobile batao');               // the profile card, answered in the page, now in the history
      const n = seen.length; await ask('Zzrqa Rohitlal ka kya pending hai');
      const sent = seen.slice(n).join('\n');
      const leaked = ['ZZQPR1234Q', '9800000777', 'zzrqa.rohit@zz.in'].filter(x => sent.includes(x));
      if(leaked.length || !sent) throw new Error('reached the provider: ' + leaked.join(', ') + ' (sent ' + sent.length + ')');
      if(!/\*{6}234Q/.test(sent) || !/\*{6}0777/.test(sent) || !/z\*\*\*@zz\.in/.test(sent)) throw new Error('masked forms missing: ' + (sent.match(/.{40}234Q.{10}|.{40}0777.{10}/g) || []).join(' | '));
      return 'PAN ******234Q, mobile ******0777, email z***@zz.in — the full values nowhere in ' + (seen.length - n) + ' provider call(s)';
    });
    await t.step('11. the model\'s "Buy" / "Sell" labels come out as the firm\'s words', async () => {
      await fresh();
      const a = await ask('ZZ ORDER WORDS: kya karna chahiye');
      if(/\b(Buy|Sell)\b/.test(a.content) || !/\*\*Review\*\* ZZ Steel/.test(a.content) || !/- Reduce: ZZ Paper/.test(a.content)) throw new Error(a.content);
      return a.content.replace(/\n/g, ' · ');
    });
    await t.step('12. a question typed as HTML is shown as text', async () => {
      await fresh();
      await ask('<img src=x onerror="window.__zzx=1">');
      const r = await t.eval(() => ({img: !!document.querySelector('#aiTurns img[src="x"]'), ran: !!window.__zzx}));
      if(r.img || r.ran) throw new Error(JSON.stringify(r));
      return 'no element, nothing ran';
    });
  } finally {
    await t.eval(() => { if(window.__adminUser) currentUser = window.__adminUser; }).catch(() => {});
    mock.close();
  }
});
