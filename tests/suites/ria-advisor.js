/* RIA AI — FINANCIAL ADVISOR (ria/advisor, ria-bridge.js, public/ria.js).

   Against a local AMFI / NAV-history / price feed (ria/tests/mock_market.py):
   · a family portfolio: members linked to their head, scheme holdings valued
     at AMFI NAV, a platform snapshot by sleeve, the firm's policy applied
     (a fund named not recommended → switch; a fund failing the SOP numbers
     → switch to the firm's list), allocation against the risk profile,
     overlap, scenarios, health, goals, retirement; nothing personal sent;
   · market conditions, SIP maths and a fund comparison without a client;
   · access: an RM sees only their clients — a family member outside their
     reach is left out and said so; another RM's client is refused; a
     partner sees only their own clients;
   · the review record: saved and sent for approval, approved (with a
     change) by an approver who did not prepare it, sent, accepted,
     executed — every step in the audit trail; nobody without the client in
     reach can open it;
   · monitoring alerts, assumptions and rule versions (administrators), the
     outcome evaluation (approvers);
   · the chat: choose the client, ask, the recommendations card, save &
     send for approval, the review screen, the advisor dashboard. */
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const {suite, PORT} = require('../lib/harness');

const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.CRM_RIA_PYTHON || (fs.existsSync(path.join(ROOT, 'ria/.venv/bin/python')) ? path.join(ROOT, 'ria/.venv/bin/python') : 'python3');

function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers, timeout: 180000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const yearsAgo = (n) => new Date(Date.now() - n * 365.25 * 864e5).toISOString().slice(0, 10);

suite(async t => {
  // The market feeds the CRM is pointed at in the test runners (+311 NAV, +317 prices, +318 NAV history).
  const mock = spawn(PY, ['-m', 'ria.tests.mock_market', String(PORT + 311), String(PORT + 317), String(PORT + 318)], {cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit']});
  await new Promise((resolve, reject) => {
    let buf = '';
    mock.stdout.on('data', d => { buf += d; if(/"mock": "ready"/.test(buf)) resolve(); });
    mock.on('exit', c => reject(new Error('mock feed exited ' + c)));
    setTimeout(() => reject(new Error('mock feed did not start')), 30000);
  });
  try {
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const get = async (key) => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
  const put = async (key, value) => { const r = await req('PUT', '/api/storage/' + key, {cookie: admin, json: {value: JSON.stringify(value)}}); if(r.status !== 200) throw new Error(key + ' ' + r.status + ' ' + r.text); };
  const advise = (question, who, extra) => req('POST', '/api/ria/advise', {cookie: who || admin, json: Object.assign({question}, extra || {})});
  const ids = {};
  // Park the suite's own tab: it would save back the lists it loaded.
  await t.page.goto('about:blank');

  await t.step('seed: a family of three (one outside the RM\'s reach), holdings, a plan, goals, insurance, a partner\'s client', async () => {
    const team = await get('team');
    team.push({id: 'ZRM', name: 'ZZ Riya RM', email: 'zrm@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {CMS: {view: 1}}, adminFlags: {useAiAssistant: true}},
              {id: 'ZRM2', name: 'ZZ Other RM', email: 'zrm2@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {CMS: {view: 1}}, adminFlags: {useAiAssistant: true}},
              {id: 'ZAP', name: 'ZZ Approver', email: 'zap@zz.test', role: 'Manager', scope: 'all', status: 'Active', perms: {CMS: {view: 1}}, adminFlags: {useAiAssistant: true, approveAllocations: true}},
              {id: 'ZPT', name: 'ZZ Partner', email: 'zpt@zz.test', partnerPobId: 'ZPOB1', partnerLevel: 'L3', scope: 'team', status: 'Active', perms: {CMS: {view: 1}}, adminFlags: {useAiAssistant: true}});
    await put('team', team);
    const plan = {'7E': {'income.0.desc': 'Salary', 'income.0.gross': '2400000', 'expenses.0.desc': 'Household', 'expenses.0.mode': 'Monthly', 'expenses.0.amt': '80000',
      'loans.0.type': 'Home loan', 'loans.0.out': '3500000', 'loans.0.emi': '35000', 'family.0.name': 'Rahul Verma', 'family.1.relation': 'Son', 'family.1.dob': yearsAgo(8),
      'aspGoals.0.desc': 'Car', 'aspGoals.0.year': String(new Date().getFullYear() + 2), 'aspGoals.0.pv': '800000'}};
    await put('clients', [
      {id: 'ZC1', cmsName: 'Rahul Verma', rmName: 'ZRM', riskProfile: 'Moderate', iseqProfileDate: yearsAgo(0.3), familyMappingType: 'Family Head', dob: yearsAgo(42), annualIncome: '2400000',
       mobile: '9876543210', pan: 'ABCDE1234F', email: 'rahul@zz.test', formData: plan, planRounds: [{n: 1, type: '7E'}], createdAt: yearsAgo(3)},
      {id: 'ZC2', cmsName: 'Priya Verma', rmName: 'ZRM', familyMappingType: 'Family Member', familyHeadLookup: 'ZC1', relationshipWithFamilyHead: 'Spouse', dob: yearsAgo(39), mobile: '9876543211', createdAt: yearsAgo(3)},
      {id: 'ZC3', cmsName: 'Ankit Verma', rmName: 'ZRM2', familyMappingType: 'Family Member', familyHeadLookup: 'ZC1', relationshipWithFamilyHead: 'Brother', createdAt: yearsAgo(3)},
      {id: 'ZC9', cmsName: 'Meera Kapoor', rmName: 'ZRM2', riskProfile: 'Aggressive', createdAt: yearsAgo(2)},
      {id: 'ZC7', cmsName: 'Sanjay Partner Client', partnerPobId: 'ZPOB1', riskProfile: 'Conservative', createdAt: yearsAgo(1)}]);
    await put('platformHoldings', [
      {id: 'ZH1', clientId: 'ZC1', schemeName: 'HDFC Mid Cap Fund - Growth Plan', units: 2000, invested: 300000, current: 380000, report: 'AUM', format: 'manual'},
      {id: 'ZH2', clientId: 'ZC1', schemeName: 'Axis Bluechip Fund - Regular Plan - Growth', units: 6000, invested: 500000, current: 600000, report: 'AUM', format: 'manual'},
      {id: 'ZH3', clientId: 'ZC1', schemeName: 'Quant Multi Asset Fund - Growth', invested: 90000, current: 100000, report: 'AUM', format: 'manual'},
      {id: 'ZH4', clientId: 'ZC1', platform: 'NJ', report: 'AUM', invested: 700000, current: 900000, xirr: 13.2, sleeves: {Equity: {invested: 450000, current: 600000}, Debt: {invested: 250000, current: 300000}}},
      {id: 'ZH5', clientId: 'ZC2', schemeName: 'HDFC Mid Cap Fund - Growth Plan', units: 500, invested: 60000, current: 90000, report: 'AUM', format: 'manual'},
      {id: 'ZH6', clientId: 'ZC2', schemeName: 'Aditya Birla Sun Life Liquid Fund - Growth', units: 300, invested: 100000, current: 110000, report: 'AUM', format: 'manual'},
      {id: 'ZH7', clientId: 'ZC3', schemeName: 'Nippon India Large Cap Fund - Growth Plan', units: 4000, invested: 200000, current: 260000, report: 'AUM', format: 'manual'},
      {id: 'ZH8', clientId: 'ZC9', schemeName: 'Kotak Mid Cap Fund - Growth', units: 1000, invested: 100000, current: 120000, report: 'AUM', format: 'manual'},
      {id: 'ZH9', clientId: 'ZC7', schemeName: 'Invesco India Mid Cap Fund - Growth', units: 800, invested: 80000, current: 95000, report: 'AUM', format: 'manual'}]);
    await put('platformSips', [{id: 'ZS1', clientId: 'ZC1', schemeName: 'HDFC Mid Cap Fund - Growth Plan', amount: 10000, frequency: 'Monthly', status: 'Live'},
                               {id: 'ZS2', clientId: 'ZC2', schemeName: 'HDFC Mid Cap Fund - Growth Plan', amount: 5000, frequency: 'Monthly', status: 'Live'}]);
    await put('clientGoals', [{id: 'ZG1', clientId: 'ZC1', name: 'Child education', target: 2500000, targetDate: new Date(Date.now() + 8 * 365 * 864e5).toISOString().slice(0, 10), priority: 'High'}]);
    await put('insPolicies', [{id: 'ZP1', clientId: 'ZC1', insCategory: 'Life', insSumAssured: '10000000', insPremium: '15000', status: 'Active'},
                              {id: 'ZP2', clientId: 'ZC1', insCategory: 'Health', insSumAssured: '1000000', insPremium: '22000', status: 'Active'}]);
    const sign = async (id, email) => {
      const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: id, email}});
      if(!a.json || !a.json.ok) throw new Error('account for ' + id + ': ' + a.status + ' ' + a.text);
      const s = await req('POST', '/login', {form: {email, password: a.json.password}});
      return (await req('POST', '/api/account/password', {cookie: s.cookie, json: {current: a.json.password, password: 'Zz!adv-9-Kp' + id.length, confirm: 'Zz!adv-9-Kp' + id.length}})).cookie;
    };
    ids.rm = await sign('ZRM', 'zrm@zz.test'); ids.rm2 = await sign('ZRM2', 'zrm2@zz.test'); ids.ap = await sign('ZAP', 'zap@zz.test'); ids.pt = await sign('ZPT', 'zpt@zz.test');
    return '5 clients, 9 holdings, 4 accounts';
  });

  await t.step('the family portfolio: policy and SOP recommendations, allocation, overlap — nothing personal in the answer', async () => {
    const r = await advise('Analyze the entire family investment portfolio', admin, {clientId: 'ZC1'});
    if(r.status !== 200) throw new Error(r.status + ' ' + r.text.slice(0, 300));
    const j = r.json;
    if(!j.client || j.client.scope !== 'family' || j.client.members.length !== 3) throw new Error('family ' + JSON.stringify(j.client));
    const recs = (j.blocks.find(b => b.type === 'recs') || {}).items || [];
    const by = Object.fromEntries(recs.map(x => [x.product.split(' ')[0] + (x.owner_name ? '@' + x.owner_name.split(' ')[0] : ''), x]));
    if(!by['Quant@Rahul'] || by['Quant@Rahul'].action !== 'SWITCH' || !/not recommended/.test(by['Quant@Rahul'].reasons[0].text)) throw new Error('Quant ' + JSON.stringify(by['Quant@Rahul']));
    const axis = by['Axis@Rahul'];
    if(!axis || axis.action !== 'SWITCH' || !(axis.alternatives || []).length || !axis.tax) throw new Error('Axis ' + JSON.stringify(axis && {a: axis.action, alt: axis.alternatives}));
    if(!(axis.evidence.stages || []).some(s => /Consistency vs category/.test(s.stage) && s.result === 'fail')) throw new Error('Axis SOP stages missing');
    if(!/Nippon|HDFC|ICICI|DSP/.test(axis.alternatives[0].name)) throw new Error('the alternative is not from the firm\'s list: ' + axis.alternatives[0].name);
    if(!j.blocks.some(b => b.type === 'table' && /The same scheme held more than once/.test(b.title))) throw new Error('no overlap table (HDFC Mid Cap held by two members)');
    if(!j.blocks.some(b => b.type === 'table' && b.title === 'Allocation against the policy')) throw new Error('no allocation check');
    if(/9876543210|ABCDE1234F|rahul@zz\.test/.test(r.text)) throw new Error('personal data in the answer');
    if(!j.sources.some(s => /AMFI/.test(s.name))) throw new Error('AMFI not cited');
    if(!j.advice_payload) throw new Error('no recommendations to save');
    ids.run = j.id;
    return recs.length + ' recommendations: ' + recs.map(x => x.action).join(', ');
  });

  await t.step('scenarios, health, goals, retirement, market, SIP maths and a fund comparison', async () => {
    const sc = (await advise('What happens if the equity market falls 20%?', admin, {clientId: 'ZC1'})).json;
    if(!/fell 20%/.test(sc.answer) || !sc.warnings.some(w => /not predictions/.test(w))) throw new Error('scenario: ' + sc.answer);
    const h = (await advise('What is the current financial health of this client?', admin, {clientId: 'ZC1'})).json;
    if(!/score \d+\/100/.test(h.answer) || !h.blocks.some(b => b.title === 'Health check')) throw new Error('health: ' + h.answer);
    const g = (await advise('Show the goals and the SIP each needs', admin, {clientId: 'ZC1'})).json;
    if(!g.blocks.some(b => b.title === 'What each goal needs' && b.rows.length === 2)) throw new Error('goals: ' + g.answer);
    const rt = (await advise('Prepare a personalised retirement plan, retire at 58', admin, {clientId: 'ZC1'})).json;
    if(!/Retiring at 58/.test(rt.answer)) throw new Error('retirement: ' + rt.answer);
    const mk = (await advise('What are the current market conditions?')).json;
    if(!mk.blocks.some(b => b.title === 'Indices and gold' && b.rows.length >= 5) || !/zone/i.test(mk.answer)) throw new Error('market: ' + mk.answer);
    const sip = (await advise('how much SIP for 1 crore in 15 years')).json;
    if(!/₹21,2\d\d a month/.test(sip.answer)) throw new Error('sip: ' + sip.answer);
    const cmp = (await advise('compare HDFC Mid Cap Fund vs Kotak Mid Cap Fund')).json;
    if(!cmp.blocks.some(b => b.title === 'Side by side' && b.rows.length === 2)) throw new Error('compare: ' + cmp.answer);
    return 'all answered';
  });

  await t.step('the complete financial situation, independence, company research and book-wide trends (by access)', async () => {
    const ov = (await advise('Analyze the complete financial situation of this client', admin, {clientId: 'ZC1', family: true})).json;
    const titles = ov.blocks.map(b => b.title);
    if(!['Wealth and liabilities by family member', 'Portfolio health score', 'Goal progress'].every(x => titles.includes(x))) throw new Error('overview ' + titles.join(' | '));
    const fi = (await advise('How can this family achieve financial independence?', admin, {clientId: 'ZC1', family: true})).json;
    if(!/independence/.test(fi.answer)) throw new Error('fi: ' + fi.answer);
    const st = (await advise('Show the fundamentals of HDFC Bank')).json;
    if(!st.blocks.some(b => b.title === 'Fundamentals (as published by the feed)')) throw new Error('fundamentals: ' + st.answer);
    const bookA = (await advise('Show investment trends across all my clients')).json;
    const bookR = (await advise('Show investment trends across all my clients', ids.rm)).json;
    const n = (j) => +((j.blocks.find(b => b.type === 'kpis') || {items: [{}]}).items[0].value || 0);
    if(n(bookA) !== 5 || n(bookR) !== 2) throw new Error('book clients admin ' + n(bookA) + ' / RM ' + n(bookR));
    return 'overview, FI, fundamentals; book: admin 5 clients, RM 2';
  });

  await t.step('access: the RM\'s family view leaves out a member outside their reach; another RM\'s client and a partner\'s are refused', async () => {
    const r = (await advise('Analyze the entire family investment portfolio', ids.rm, {clientId: 'ZC1'})).json;
    if(!r.client || r.client.members.length !== 2) throw new Error('RM family ' + JSON.stringify(r.client));
    if(!r.warnings.some(w => /1 family member\(s\) are outside your access/.test(w))) throw new Error('the hidden member was not mentioned');
    // (Nippon India Large Cap may appear as the firm's alternative to a holding; the hidden member's own line must not.)
    if(/Ankit/.test(JSON.stringify(r.blocks)) || ((r.blocks.find(b => b.type === 'recs') || {}).items || []).some(x => /Nippon/.test(x.product))) throw new Error('the hidden member\'s holdings leaked');
    const other = await advise('Analyze this portfolio', ids.rm, {clientId: 'ZC9'});
    if(other.status !== 403) throw new Error('another RM\'s client: ' + other.status);
    const named = (await advise('Analyse the portfolio of Meera Kapoor', ids.rm)).json;
    if(named.client || !named.insufficient.length) throw new Error('a named client outside reach was analysed');
    const pt = (await advise('Analyze this client\'s complete portfolio', ids.pt, {clientId: 'ZC7'})).json;
    if(!pt.client || pt.client.id !== 'ZC7') throw new Error('partner own client: ' + JSON.stringify(pt.client) + ' ' + pt.error);
    const ptOther = await advise('Analyze this portfolio', ids.pt, {clientId: 'ZC1'});
    if(ptOther.status !== 403) throw new Error('partner reached a company client: ' + ptOther.status);
    const list = (await req('GET', '/api/ria/clients?q=', {cookie: ids.pt})).json.clients.map(c => c.id);
    if(list.join() !== 'ZC7') throw new Error('partner picker lists ' + list);
    ids.rmRun = r.id;
    return 'RM 2 of 3 members; ZC9 refused; partner sees only ZC7';
  });

  await t.step('the review record: sent for approval, approved with a change by another person, sent, accepted, executed — all in the audit trail', async () => {
    const s = await req('POST', '/api/ria/advice', {cookie: ids.rm, json: {run: ids.rmRun, submit: true, note: 'Annual review'}});
    if(s.status !== 200 || s.json.advice.status !== 'Pending Internal Approval') throw new Error('save ' + s.status + ' ' + s.text.slice(0, 200));
    const aid = s.json.advice.id; ids.advice = aid;
    const self = await req('POST', '/api/ria/advice/' + aid + '/act', {cookie: ids.rm, json: {action: 'approve'}});
    if(self.status !== 403) throw new Error('an RM without "Approve Allocations" approved: ' + self.status);
    const peek = await req('GET', '/api/ria/advice/' + aid, {cookie: ids.rm2});
    if(peek.status !== 403) throw new Error('another RM opened it: ' + peek.status);
    const rec = s.json.advice.payload.recs.find(x => x.action === 'SWITCH');
    const noNote = await req('POST', '/api/ria/advice/' + aid + '/act', {cookie: ids.ap, json: {action: 'modify', decisions: {[rec.id]: {action: 'HOLD'}}}});
    if(noNote.status !== 422) throw new Error('a change without a reason was accepted: ' + noNote.status);
    const mod = await req('POST', '/api/ria/advice/' + aid + '/act', {cookie: ids.ap, json: {action: 'modify', note: 'Hold one more quarter', decisions: {[rec.id]: {action: 'HOLD', note: 'client wants to wait'}}}});
    if(mod.status !== 200 || mod.json.advice.status !== 'Modified') throw new Error('modify ' + mod.status + ' ' + mod.text.slice(0, 200));
    if(mod.json.advice.payload.recs.find(x => x.id === rec.id).action !== 'HOLD') throw new Error('the change was not applied');
    const noConsent = await req('POST', '/api/ria/advice/' + aid + '/act', {cookie: ids.rm, json: {action: 'send'}});
    if(noConsent.status !== 422 || !/consent/.test(noConsent.text)) throw new Error('sent without a consent record: ' + noConsent.status + ' ' + noConsent.text.slice(0, 160));
    const comp = await req('GET', '/api/ria/advice/' + aid + '/compliance', {cookie: ids.rm});
    if(comp.status !== 200 || !comp.json.checks.some(c => c.check === 'Risk profile on record' && c.ok)) throw new Error('compliance ' + comp.status + ' ' + comp.text.slice(0, 200));
    for(const step of ['send', 'client_accept', 'executed']){
      const x = await req('POST', '/api/ria/advice/' + aid + '/act', {cookie: ids.rm, json: {action: step, consent: {mode: 'E-mail', date: '2026-11-29', reference: 'review mail'}}});
      if(x.status !== 200) throw new Error(step + ' ' + x.status + ' ' + x.text.slice(0, 200));
    }
    const fin = (await req('GET', '/api/ria/advice/' + aid, {cookie: ids.rm})).json.advice;
    const steps = fin.log.map(l => l.action);
    if(fin.status !== 'Executed' || steps.join('|') !== 'drafted by RIA|submit|modify|send|client accept|executed') throw new Error('trail ' + steps.join('|') + ' / ' + fin.status);
    if(!fin.log.find(l => l.action === 'modify').changes.length) throw new Error('the change is not in the trail');
    if((fin.payload.consents || []).length !== 2) throw new Error('consent records ' + JSON.stringify(fin.payload.consents));
    const rep = await req('GET', '/api/ria/advice/' + aid + '/report.html', {cookie: ids.rm});
    if(rep.status !== 200 || !/Client consent record/.test(rep.text) || !/Compliance checks/.test(rep.text) || /9876543210|ABCDE1234F/.test(rep.text)) throw new Error('client report ' + rep.status);
    if((await req('GET', '/api/ria/advice/' + aid + '/report.html', {cookie: ids.rm2})).status !== 403) throw new Error('another RM downloaded the client report');
    return 'Executed after ' + steps.length + ' steps';
  });

  await t.step('monitoring, assumptions, rule versions and the evaluation follow their permissions', async () => {
    const mon = await req('POST', '/api/ria/monitor/run', {cookie: admin});
    if(mon.status !== 200 || !(mon.json.alerts >= 1)) throw new Error('monitoring ' + mon.status + ' ' + mon.text);
    const rmA = await req('GET', '/api/ria/alerts', {cookie: ids.rm});
    const rmAlerts = rmA.json && rmA.json.alerts;
    if(!rmAlerts) throw new Error('alerts for the RM: ' + rmA.status + ' ' + rmA.text.slice(0, 200));
    if(!rmAlerts.some(a => a.client_id === 'ZC1' && /not recommended/.test(a.text))) throw new Error('RM alerts ' + JSON.stringify(rmAlerts));
    const oA = await req('GET', '/api/ria/alerts', {cookie: ids.rm2});
    const otherAlerts = oA.json && oA.json.alerts;
    if(!otherAlerts) throw new Error('alerts for the other RM: ' + oA.status + ' ' + oA.text.slice(0, 200));
    if(otherAlerts.some(a => a.client_id === 'ZC1')) throw new Error('another RM sees ZC1\'s alerts');
    if((await req('POST', '/api/ria/assumptions', {cookie: ids.rm, json: {key: 'inflation', value: 7}})).status !== 403) throw new Error('an RM changed an assumption');
    const asm = await req('POST', '/api/ria/assumptions', {cookie: admin, json: {key: 'inflation', value: 5.5, source: 'MOSPI CPI', as_of: '2026-10-31'}});
    if(asm.status !== 200 || asm.json.assumptions.inflation.value !== 5.5) throw new Error('assumption ' + asm.status);
    if((await req('POST', '/api/ria/rules', {cookie: admin, json: {rules: {max_single_pct: 25}}})).status !== 422) throw new Error('rules changed without a reason');
    const rv = await req('POST', '/api/ria/rules', {cookie: admin, json: {rules: {max_single_pct: 25}, note: 'Concentration flags on long-held core funds were mostly wrong'}});
    if(rv.status !== 200 || rv.json.version !== 2) throw new Error('rules ' + rv.status + ' ' + rv.text);
    if((await req('POST', '/api/ria/evaluate', {cookie: ids.rm})).status !== 403) throw new Error('an RM ran the evaluation');
    const ev = await req('POST', '/api/ria/evaluate', {cookie: ids.ap});
    if(ev.status !== 200 || !(ev.json.evaluated >= 1) || ev.json.evaluation.pending < 1) throw new Error('evaluation ' + ev.status + ' ' + ev.text.slice(0, 200));
    return mon.json.alerts + ' alert(s); rules v2; ' + ev.json.evaluated + ' outcome(s), too early to judge';
  });

  await t.step('the chat: choose the client, ask, the recommendations card, save & send, the review screen, the dashboard', async () => {
    await t.home();
    await t.eval(() => aiTogglePanel());
    await t.page.waitForSelector('#aiInput:not([disabled])');
    await t.page.click('.ai-menu summary');
    await t.page.click('.ai-menu-list button:has-text("Choose a client")');
    await t.page.waitForSelector('.ria-client');
    await t.page.fill('.ria-search', 'Rahul');
    await t.page.waitForFunction(() => document.querySelectorAll('.ria-client').length === 1);
    await t.page.click('.ria-client');
    await t.page.waitForSelector('.ria-clientbar .ria-chip.on');
    await t.page.check('.ria-clientbar input[type=checkbox]');
    await t.page.fill('#aiInput', 'Analyze the entire family investment portfolio');
    await t.page.keyboard.press('Enter');
    await t.page.waitForSelector('.ria-turn .ria-recs .ria-rec', {timeout: 90000});
    const card = await t.eval(() => ({recs: document.querySelectorAll('.ria-turn .ria-rec').length, save: !!document.querySelector('.ria-turn button.primary'),
      chip: document.querySelector('.ria-clientbar').textContent}));
    if(card.recs < 4 || !card.save) throw new Error('card ' + JSON.stringify(card));
    await t.page.click('.ria-turn .ria-rec summary');
    await t.page.waitForSelector('.ria-turn .ria-rec[open] .ria-rec-body');
    await t.page.click('.ria-turn button.primary');
    await t.page.waitForSelector('.ria-status', {timeout: 20000});
    const st = await t.eval(() => document.querySelector('.ria-status').textContent);
    if(st !== 'Pending Internal Approval') throw new Error('status ' + st);
    await t.page.click('.ai-menu summary');
    await t.page.click('.ai-menu-list button:has-text("Advisor dashboard")');
    await t.page.waitForFunction(() => /Portfolio review alerts/.test(document.querySelector('.ria-body').textContent) && /Market data/.test(document.querySelector('.ria-body').textContent), null, {timeout: 20000});
    await t.page.click('.ria-viewhead button');
    await t.page.waitForSelector('#aiInput');
    return card.recs + ' recommendation lines; saved as ' + st;
  });
  } finally { mock.kill(); }
});
