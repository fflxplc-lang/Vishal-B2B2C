/* LEXI — THE AGENTS.

   The Python orchestrator plans and calculates; Node runs every BOSS tool as
   the person who asked and executes nothing at level 3+ without an approval
   it issued itself. Checked here end to end, with synthetic records and no
   model connected (every answer is BOSS's own):

     A. a family portfolio: analysis, health, recommendations and the
        compliance review; approving the recommendations needs an advisor
        (Approve Allocations) — the person who asked cannot approve
     B. why a team member cannot open a module, and an access request
        prepared — raised only once approved
     C. branches compared for the previous month, with the period assumed
        when none is named
     D. a follow-up task for the client's mapped RM: nothing is created until
        approved, and the task id is reported only after BOSS confirms it
     + roles: an agent closed to a role is not offered and is refused by name;
       a partner L1 does not get the business agent
     + configuration: switching an agent off, invalid rules refused, history
       and restore
     + history and monitoring; the chat card and Setup › AI Management */
const {suite} = require('../lib/harness');

const api = (t, method, url, body) => t.eval(async ([method, url, body]) => {
  const r = await fetch(url, {method, headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: body === undefined ? undefined : JSON.stringify(body)});
  return {status: r.status, json: await r.json().catch(()=>null)};
}, [method, url, body]);
const ask = (t, message, extra) => api(t, 'POST', '/api/lexi/run', Object.assign({message}, extra || {}));
const approve = (t, id, decision) => api(t, 'POST', '/api/lexi/runs/' + id + '/approve', {decision: decision || 'approve'});

async function personLogin(t, member){
  const made = await t.eval(async (m) => {
    const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
    const now = new Date().toISOString();
    const row = Object.assign({id: uid('USR'), role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id,
      branch: 'Varanasi', scope: 'own', perms: {}, adminFlags: {useAiAssistant: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []}, m);
    DB.team.push(row); await save('team');
    const s = await syncMemberAccount(row, {});
    return {id: row.id, email: row.email, password: s.password};
  }, member);
  const login = await fetch(t.url('/login'), {method:'POST', redirect:'manual', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body: new URLSearchParams({email: made.email, password: made.password}).toString()});
  const ck = r2 => (r2.headers.getSetCookie ? r2.headers.getSetCookie() : []).map(c=>c.split(';')[0]).join('; ');
  let cookie = ck(login);
  const ch = await fetch(t.url('/api/me/password'), {method:'POST', headers:{Cookie: cookie, 'Content-Type':'application/json'}, body: JSON.stringify({password:'Lexi#Chosen9x', confirm:'Lexi#Chosen9x'})});
  cookie = ck(ch) || cookie;
  made.call = async (method, url, body) => { const x = await fetch(t.url(url), {method, headers:{Cookie: cookie, 'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : undefined});
    return {status: x.status, json: await x.json().catch(()=>null)}; };
  return made;
}

suite(async t => {
  t.expectConsole(/status of (400|403|404|409|422|503)/);
  await t.home();
  let amit, partner;

  t.section('setup');
  await t.step('synthetic clients, a family, an RM, branches, business last month', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString(), d = new Date();
      const lm = (day) => new Date(d.getFullYear(), d.getMonth() - 1, day, 12).toISOString().slice(0, 10);
      const role = (DB.config.roles || []).map(x => x.name || x).find(x => x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push({id: 'TM-LX-RM', name: 'ZZ Meera Lexirm', email: 'zz.meera.lx@finowise.test', role, status: 'Active', scope: 'own', branch: 'Varanasi',
        perms: fullPerms(true), adminFlags: {}, parentUserId: DB.team[0].id, createdAt: now});
      await save('team');
      const cl = (id, name, branch, extra) => Object.assign({id, cmsName: name, mobile: '98111' + id.slice(-5).replace(/\D/g, '0').padStart(5, '0'), branch, rmName: 'TM-LX-RM',
        pan: 'ZZLXP1234' + id.slice(-1), riskProfile: 'Conservative', kycStatus: 'Validated', annualIncome: 1800000, createdAt: now, dateOfOnboarding: lm(10)}, extra || {});
      const cs = [cl('CMS-LX-1', 'ZZ Ravi Lexione', 'Varanasi'), cl('CMS-LX-2', 'ZZ Sita Lexione', 'Varanasi', {familyHeadLookup: 'CMS-LX-1', relationshipWithFamilyHead: 'Spouse'}),
        cl('CMS-LX-3', 'ZZ Kabir Lexitwo', 'Mumbai', {riskProfile: 'Aggressive'})];
      cs.forEach(c => { initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.platformHoldings = (DB.platformHoldings || []).concat([
        {id: 'PFH-LX-1', clientId: 'CMS-LX-1', schemeName: 'ZZ Flexi Cap Fund Direct Growth', invested: 400000, current: 700000, xirr: 14},
        {id: 'PFH-LX-2', clientId: 'CMS-LX-1', schemeName: 'ZZ Liquid Fund', invested: 100000, current: 104000, xirr: 6},
        {id: 'PFH-LX-3', clientId: 'CMS-LX-2', schemeName: 'ZZ Flexi Cap Fund Regular Growth', invested: 50000, current: 60000},
        {id: 'PFH-LX-4', clientId: 'CMS-LX-3', schemeName: 'ZZ Small Cap Fund', invested: 300000, current: 330000}]);
      await save('platformHoldings');
      DB.businessEntries = (DB.businessEntries || []).concat([
        {id: 'BE-LX-1', clientId: 'CMS-LX-1', amount: 75000, executionDate: lm(5), createdBy: 'TM-LX-RM', createdAt: now},
        {id: 'BE-LX-2', clientId: 'CMS-LX-3', amount: 20000, executionDate: lm(8), createdBy: 'TM-LX-RM', createdAt: now}]);
      await save('businessEntries');
      return DB.clients.filter(c => /^CMS-LX/.test(c.id)).length;
    });
    amit = await personLogin(t, {name: 'ZZ Amit Lexiteam', email: 'zz.amit.lexi@finowise.test',
      perms: {LMS: {view: 1, create: 1}, DST: {view: 1, create: 1}}, adminFlags: {useAiAssistant: true}});
    partner = await personLogin(t, {name: 'ZZ Pooja Lexipartner', email: 'zz.pooja.lexi@finowise.test', partnerPobId: 'POB-LX-1', partnerLevel: 'L1',
      adminFlags: {useAiAssistant: true}});
    return r + ' clients; Amit (no Clients access) and a partner L1 signed in';
  });

  t.section('the service and the agents offered');
  await t.step('status lists the thirteen agents (the RIA Assistant planner since 26-12-2026) for an administrator', async () => {
    const r = await api(t, 'GET', '/api/lexi/status');
    if(r.status !== 200 || r.json.agents.length !== 13) throw new Error(JSON.stringify(r.json).slice(0, 300));
    return r.json.agents.map(a => a.id).join(', ');
  });
  await t.step('a partner L1 is not offered the business agent, and is refused it by name', async () => {
    const s = await partner.call('GET', '/api/lexi/status');
    if(s.status !== 200) throw new Error(JSON.stringify(s));
    if(s.json.agents.some(a => a.id === 'business')) throw new Error('business offered to L1');
    const r = await partner.call('POST', '/api/lexi/run', {message: 'compare branches last month', agent: 'business'});
    if(r.json.status !== 'refused') throw new Error(JSON.stringify(r.json).slice(0, 300));
    return s.json.agents.length + ' agents; business refused';
  });

  t.section('C — branches compared');
  await t.step('Compare the performance of all branches for the previous month', async () => {
    const r = (await ask(t, 'Compare the performance of all branches for the previous month')).json;
    if(r.status !== 'done' || r.agent.id !== 'business') throw new Error(JSON.stringify(r).slice(0, 400));
    const tbl = r.answer.sections.find(s => s.kind === 'table');
    const v = tbl.rows.find(x => x[1] === 'Varanasi'), m = tbl.rows.find(x => x[1] === 'Mumbai');
    if(!v || !m || !/75,000/.test(v[7]) || !/20,000/.test(m[7])) throw new Error(JSON.stringify(tbl.rows));
    if(tbl.rows.indexOf(v) > tbl.rows.indexOf(m)) throw new Error('not ranked by business');
    if(!r.answer.sections.some(s => s.kind === 'chart')) throw new Error('no chart');
    return 'Varanasi ' + v[7] + ' ranked above Mumbai ' + m[7];
  });
  await t.step('no period named: last month is assumed, and the answer says so', async () => {
    const r = (await ask(t, 'compare branch performance')).json;
    if(r.status !== 'done' || !r.answer.validation.some(v => /last month was used/.test(v.text))) throw new Error(JSON.stringify(r.answer).slice(0, 400));
    return 'assumption shown';
  });

  t.section('D — a follow-up task, only after approval');
  let runD;
  await t.step('prepared for the mapped RM; nothing created yet', async () => {
    const before = await t.eval(() => fetch('/api/storage/tasks', {headers: apiHeaders()}).then(r => r.json()).then(j => JSON.parse(j.value || '[]').length));
    const r = (await ask(t, 'Create a follow-up task for ZZ Ravi Lexione for tomorrow and assign it to the mapped RM')).json;
    runD = r;
    if(r.status !== 'needs_approval' || r.agent.id !== 'workflow' || r.pending.tool !== 'boss.task_create') throw new Error(JSON.stringify(r).slice(0, 400));
    const pv = Object.fromEntries(r.pending.preview);
    if(pv['Assigned to'] !== 'ZZ Meera Lexirm') throw new Error(JSON.stringify(pv));
    const after = await t.eval(() => fetch('/api/storage/tasks', {headers: apiHeaders()}).then(r => r.json()).then(j => JSON.parse(j.value || '[]').length));
    if(after !== before || /DST-/.test(r.answer.text)) throw new Error('a task was created before approval');
    return 'assigned to ' + pv['Assigned to'] + ', due ' + pv['Due'];
  });
  await t.step('approved: BOSS creates it and only then is the task id reported', async () => {
    const r = (await approve(t, runD.id)).json;
    if(r.status !== 'done') throw new Error(JSON.stringify(r).slice(0, 400));
    const id = (/(DST-[A-Z0-9]+)/.exec(r.answer.text) || [])[1];
    const task = await t.eval((id) => fetch('/api/storage/tasks', {headers: apiHeaders()}).then(r => r.json()).then(j => JSON.parse(j.value || '[]').find(x => x.id === id)), id);
    if(!task || task.assignTo !== 'TM-LX-RM' || task.clientId !== 'CMS-LX-1' || task.via !== 'LEXI') throw new Error(JSON.stringify(task));
    return id + ' → ' + task.assignTo + ', due ' + task.dueDate;
  });
  await t.step('the same approval cannot be given twice', async () => {
    const r = await approve(t, runD.id);
    if(r.status !== 409) throw new Error(JSON.stringify(r));
    return '409';
  });
  await t.step('rejected: nothing is created', async () => {
    const r = (await ask(t, 'Create a follow-up task for ZZ Kabir Lexitwo for tomorrow')).json;
    const x = (await approve(t, r.id, 'reject')).json;
    if(x.status !== 'done' || !/Not carried out/.test(x.answer.text) || /DST-/.test(x.answer.text)) throw new Error(JSON.stringify(x.answer));
    return 'not carried out';
  });

  t.section('A — a family portfolio, approved by an advisor');
  let runA;
  await t.step('analysis, recommendations and compliance; waiting for an advisor', async () => {
    const r = (await ask(t, 'Analyze ZZ Ravi Lexione complete family portfolio and suggest what changes are required')).json;
    runA = r;
    if(r.status !== 'needs_approval' || r.agent.id !== 'portfolio' || r.pending.approver !== 'approver') throw new Error(JSON.stringify(r).slice(0, 500));
    const titles = r.answer.sections.map(s => s.title);
    for(const want of [/^Portfolio$/, /^Allocation/, /^Holdings/, /^Financial health/, /^Recommendations/, /^Compliance review/])
      if(!titles.some(x => want.test(x))) throw new Error('missing ' + want + ' in ' + titles.join(' | '));
    const kv = Object.fromEntries(r.answer.sections.find(s => s.title === 'Portfolio').rows);
    if(!/ZZ Sita Lexione/.test(kv.Members) || !/8,64,000/.test(kv.Value)) throw new Error(JSON.stringify(kv));
    return 'value ' + kv.Value + ', ' + titles.length + ' sections';
  });
  await t.step('the person who asked without Approve Allocations cannot approve; an administrator can', async () => {
    const no = await amit.call('POST', '/api/lexi/runs/' + runA.id + '/approve', {decision: 'approve'});
    if(no.status !== 403 && no.status !== 404) throw new Error('Amit approved: ' + JSON.stringify(no));
    const r = (await approve(t, runA.id)).json;
    if(r.status !== 'done' || !/Approved\. BOSS raised task \*\*DST-/.test(r.answer.text)) throw new Error(JSON.stringify(r.answer).slice(0, 400));
    return 'Amit ' + no.status + '; admin approved → task';
  });

  t.section('B — access explained, request prepared');
  await t.step('why Amit cannot open Client Journey', async () => {
    const r = (await ask(t, 'Why is my team member ZZ Amit Lexiteam unable to access the Client Journey module?')).json;
    if(r.status !== 'needs_approval' || r.agent.id !== 'boss_system' || r.pending.tool !== 'boss.access_request') throw new Error(JSON.stringify(r).slice(0, 500));
    if(!/No View permission on CMS/.test(JSON.stringify(r.answer.sections))) throw new Error(JSON.stringify(r.answer.sections));
    const before = await t.eval(() => fetch('/api/storage/accessRequests', {headers: apiHeaders()}).then(r => r.json()).then(j => JSON.parse(j.value || '[]').length));
    const x = (await approve(t, r.id)).json;
    const reqs = await t.eval(() => fetch('/api/storage/accessRequests', {headers: apiHeaders()}).then(r => r.json()).then(j => JSON.parse(j.value || '[]')));
    const mine = reqs.filter(q => q.via === 'LEXI' && /Amit/.test(q.userName));
    if(x.status !== 'done' || reqs.length <= before || !mine.some(q => q.module === 'CMS' && q.status === 'Pending')) throw new Error(JSON.stringify(x.answer) + JSON.stringify(mine));
    return mine.map(q => q.id + ' ' + q.permission).join(', ');
  });
  await t.step('Amit asking about himself: told, and asking about someone outside his team is refused', async () => {
    const own = (await amit.call('POST', '/api/lexi/run', {message: 'Why am I unable to access the Client Journey module?'})).json;
    if(!/ZZ Amit Lexiteam cannot open Client Journey/.test(own.answer.text)) throw new Error(JSON.stringify(own.answer).slice(0, 300));
    const other = (await amit.call('POST', '/api/lexi/run', {message: 'Why is ZZ Meera Lexirm unable to access the Client Journey module?'})).json;
    if(!/does not report to you/.test(other.answer.text)) throw new Error(JSON.stringify(other.answer).slice(0, 300));
    return 'self explained; others refused';
  });

  t.section('permissions on data');
  await t.step('Amit (no Clients access) cannot reach a client through any agent', async () => {
    const r = (await amit.call('POST', '/api/lexi/run', {message: 'Analyze ZZ Ravi Lexione complete family portfolio'})).json;
    if(/7,00,000|8,64,000|Flexi Cap/.test(JSON.stringify(r))) throw new Error('portfolio leaked');
    if(r.status !== 'needs_input' && r.status !== 'done') throw new Error(JSON.stringify(r).slice(0, 300));
    return r.status + ': ' + r.answer.text.slice(0, 80);
  });
  await t.step('runs are private: Amit cannot read an administrator’s run, nor the monitoring', async () => {
    const r = await amit.call('GET', '/api/lexi/runs/' + runA.id);
    const m = await amit.call('GET', '/api/lexi/metrics');
    if(r.status !== 404 || m.status !== 403) throw new Error(r.status + ' ' + m.status);
    return 'run 404, metrics 403';
  });

  t.section('configuration');
  await t.step('switching the business agent off: not offered, comparison not routed to it', async () => {
    const cfg = (await api(t, 'GET', '/api/ai/platform')).json;
    const agents = JSON.parse(JSON.stringify(cfg.sections.agents));
    agents.list.find(a => a.id === 'business').enabled = false;
    const put = await api(t, 'PUT', '/api/ai/platform/agents', {value: agents});
    if(put.status !== 200) throw new Error(JSON.stringify(put.json));
    const s = (await api(t, 'GET', '/api/lexi/status')).json;
    const r = (await ask(t, 'Compare the performance of all branches for the previous month')).json;
    if(s.agents.some(a => a.id === 'business') || (r.agent && r.agent.id === 'business')) throw new Error('still used');
    agents.list.find(a => a.id === 'business').enabled = true;
    await api(t, 'PUT', '/api/ai/platform/agents', {value: agents});
    return 'off → ' + (r.agent ? r.agent.id : r.status) + '; back on';
  });
  await t.step('unsafe rules are refused: a level-4 tool lowered, level 5 without an administrator', async () => {
    const a = await api(t, 'PUT', '/api/ai/platform/agentTools', {value: {tools: {'boss.task_create': {level: 2}}}});
    const b = await api(t, 'PUT', '/api/ai/platform/approvals', {value: {levels: {'3': 'none', '5': 'user'}}});
    if(a.status !== 400 || b.status !== 400) throw new Error(a.status + ' ' + b.status + JSON.stringify(a.json));
    return 'both 400';
  });
  await t.step('a tool switched off is refused in every agent', async () => {
    await api(t, 'PUT', '/api/ai/platform/agentTools', {value: {tools: {'boss.task_create': {enabled: false}}}});
    const r = (await ask(t, 'Create a follow-up task for ZZ Ravi Lexione for tomorrow')).json;
    await api(t, 'PUT', '/api/ai/platform/agentTools', {value: {tools: {}}});
    if(r.status === 'needs_approval' || !r.answer.validation.some(v => /switched off/.test(v.text))) throw new Error(JSON.stringify(r).slice(0, 300));
    return 'skipped: switched off';
  });

  t.section('the chat card');
  const chat = (q) => t.eval(async (q) => {
    if(!ai.open) aiTogglePanel();
    const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q;
    await aiSend();
    const last = ai.turns[ai.turns.length - 1] || {};
    const cards = document.querySelectorAll('#aiTurns .lx-card');
    const card = cards[cards.length - 1];
    return {kind: last.kind || '', status: last.run && last.run.status, ti: ai.turns.length - 1, text: card ? card.textContent : '',
      approve: !!(card && [...card.querySelectorAll('button')].some(b => b.textContent === 'Approve')), table: !!(card && card.querySelector('table.lx-tbl')), chart: !!(card && card.querySelector('.lx-bar'))};
  }, q);
  await t.step('a branch comparison asked in the RIA AI chat comes back as the agent’s card', async () => {
    const r = await chat('Compare the performance of all branches for the previous month');
    if(r.kind !== 'lexi' || r.status !== 'done' || !r.table || !r.chart || !/Business Intelligence Agent/.test(r.text)) throw new Error(JSON.stringify(r).slice(0, 300));
    return 'card with table and chart';
  });
  await t.step('a task asked in the chat waits on Approve; pressing it creates the task and shows its id', async () => {
    const r = await chat('@workflow create a follow-up task for ZZ Kabir Lexitwo for tomorrow');
    if(r.status !== 'needs_approval' || !r.approve || /DST-/.test(r.text)) throw new Error(JSON.stringify(r).slice(0, 300));
    const after = await t.eval(async (ti) => {
      window.prompt = () => '';
      const card = document.querySelector('#aiTurns [data-ti="' + ti + '"] .lx-card');
      [...card.querySelectorAll('button')].find(b => b.textContent === 'Approve').click();
      for(let i = 0; i < 100 && ai.turns[ti].run.status === 'needs_approval'; i++) await new Promise(r => setTimeout(r, 100));
      const c2 = document.querySelector('#aiTurns [data-ti="' + ti + '"] .lx-card');
      return {status: ai.turns[ti].run.status, text: c2 ? c2.textContent : ''};
    }, r.ti);
    const id = (/(DST-[A-Z0-9]+)/.exec(after.text) || [])[1];
    if(after.status !== 'done' || !id) throw new Error(JSON.stringify(after).slice(0, 300));
    return id + ' shown after approval';
  });
  await t.step('a meeting with an SMS asked in the chat reaches the RIA Assistant (no AI model here: it says it needs one)', async () => {
    const g = await t.eval(async () => (await Lexi.intent('Schedule a meeting with ZZ Kabir Lexitwo tomorrow at 11 am and SMS him the invitation') || {}).guess);
    if(g !== 'assistant') throw new Error('routed to ' + g);
    const r = await chat('Schedule a meeting with ZZ Kabir Lexitwo tomorrow at 11 am and SMS him the invitation');
    if(r.kind !== 'lexi' || r.status !== 'no_agent' || !/needs a connected AI model/.test(r.text)) throw new Error(JSON.stringify(r).slice(0, 400));
    return 'card: ' + r.text.slice(0, 90);
  });
  await t.step('an ordinary question is not taken by an agent', async () => {
    const r = await t.eval(async () => { const s = await Lexi.status(true); return [await Lexi.intent('what is a mutual fund'), await Lexi.intent('total AUM'), s.agents.length]; });
    if(r[0] || r[1]) throw new Error(JSON.stringify(r));
    return 'not claimed';
  });

  await t.step('the Report Generation agent finds the last report and prepares it again from a button', async () => {
    const r = await t.eval(async () => {
      if(!ai.open) aiTogglePanel();
      const ask = async q => { const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q; await aiSend(); return ai.turns[ai.turns.length - 1]; };
      await ask('Client Portfolio Report for ZZ Ravi Lexione');
      const card = await ask('@reports prepare the same report for ZZ Ravi Lexione again, updated');
      const ti = ai.turns.length - 1;
      const btn = [...document.querySelectorAll('#aiTurns [data-ti="' + ti + '"] button')].find(b => b.textContent === 'Prepare it');
      if(!btn) return {kind: card.kind, text: (card.run && card.run.answer || {}).text};
      btn.click();
      for(let i = 0; i < 50 && ai.turns[ai.turns.length - 1].kind !== 'rpt'; i++) await new Promise(r => setTimeout(r, 100));
      const last = ai.turns[ai.turns.length - 1];
      const none = await ask('@knowledge what does the saved plan say about insurance?');
      return {agent: card.run.agent.id, last: last.kind, compare: !!(last.report && last.report.sections[0].compare), none: (none.run && none.run.answer || {}).text || ''};
    });
    if(r.agent !== 'reports' || r.last !== 'rpt' || !r.compare || !/no saved references/i.test(r.none)) throw new Error(JSON.stringify(r));
    return 'prepared again with a comparison; Knowledge agent says there are no references';
  });

  t.section('Setup › AI Management');
  await t.step('the four screens draw', async () => {
    const r = await t.eval(async () => {
      const out = {};
      for(const k of ['lxagents', 'lxtools', 'lxapprovals', 'lxmonitor']){
        openSetupScreen(k);
        for(let i = 0; i < 60; i++){ await new Promise(r => setTimeout(r, 100)); const tx = document.body.textContent; if(!/Loading/.test((document.querySelector('.card:nth-of-type(2)') || {}).textContent || '') && /Agents \(|Save tools|Save rules|By agent/.test(tx)) break; }
        const tx = document.body.textContent;
        out[k] = {lxagents: /Agents \(13\)/, lxtools: /Save tools/, lxapprovals: /Save rules/, lxmonitor: /By agent/}[k].test(tx);
      }
      return out;
    });
    if(Object.values(r).some(x => !x)) throw new Error(JSON.stringify(r));
    return Object.keys(r).join(', ');
  });
  await t.step('an agent edited in the editor: a keyword added and saved as a new version, then used for routing', async () => {
    const r = await t.eval(async () => {
      window.prompt = () => 'test: add a keyword';
      openSetupScreen('lxagents');
      for(let i = 0; i < 50 && !/Agents \(/.test(document.body.textContent); i++) await new Promise(r => setTimeout(r, 100));
      const idx = AIC.data.sections.agents.list.findIndex(a => a.id === 'business');
      Lexi.edit(idx);
      await new Promise(r => setTimeout(r, 50));
      const kw = document.getElementById('lxA_kw');
      kw.value = kw.value + ', zz league table';
      const before = AIC.data.ver;
      await Lexi.saveAgent();
      const saved = AIC.data.sections.agents.list.find(a => a.id === 'business');
      await Lexi.status(true);
      return {ver: [before, AIC.data.ver], has: saved.routing.keywords.includes('zz league table'), claims: !!(await Lexi.intent('show me the zz league table'))};
    });
    if(!(r.ver[1] > r.ver[0]) || !r.has || !r.claims) throw new Error(JSON.stringify(r));
    return 'version ' + r.ver[0] + ' → ' + r.ver[1] + '; routed';
  });
  await t.step('the approval queue lists a recommendation waiting for an advisor, and approving it there carries it out', async () => {
    const run = (await ask(t, 'Analyze ZZ Ravi Lexione complete family portfolio and suggest what changes are required')).json;
    const r = await t.eval(async (id) => {
      window.prompt = () => '';
      Lexi.state.queue = null;
      openSetupScreen('lxapprovals');
      for(let i = 0; i < 60 && !(Lexi.state.queue && document.getElementById('lxQueue')); i++) await new Promise(r => setTimeout(r, 100));
      const row = [...document.querySelectorAll('#lxQueue tr')].find(tr => tr.innerHTML.indexOf(id) >= 0);
      if(!row) return {listed: false};
      await Lexi.queueDecide(id, 'approve');
      for(let i = 0; i < 60 && !(Lexi.state.queue && !Lexi.state.queue.runs.some(x => x.id === id)); i++) await new Promise(r => setTimeout(r, 100));
      return {listed: true, note: (AIC.note.queue || {}).text || ''};
    }, run.id);
    if(!r.listed || !/DST-/.test(r.note)) throw new Error(JSON.stringify(r));
    return r.note.slice(0, 90);
  });

  t.section('history and monitoring');
  await t.step('history lists the runs; monitoring counts agents and tools', async () => {
    const h = (await api(t, 'GET', '/api/lexi/runs?all=1')).json;
    const m = (await api(t, 'GET', '/api/lexi/metrics')).json;
    if(h.runs.length < 6 || !m.agents.some(a => a.agent === 'business') || !m.tools.some(x => x.tool === 'boss.task_create')) throw new Error(JSON.stringify(m).slice(0, 300));
    const mine = (await amit.call('GET', '/api/lexi/runs?all=1')).json;
    if(mine.runs.some(r => r.userId !== mine.runs[0].userId)) throw new Error('Amit sees others');
    return h.runs.length + ' runs; ' + m.agents.length + ' agents, ' + m.tools.length + ' tools in monitoring';
  });
});
