/* RIA AI — REPORT HISTORY, UPDATED REPORTS, BATCHES AND TEMPLATE MANAGEMENT.

     1. every prepared report is kept with what it used: template and version,
        subject, each source and how many records, period, when read, gaps
     2. "the same report as last time, updated": today's records, the same
        format, and a comparison with the earlier one
     3. one template for every branch / every client of a partner / the whole
        team — each report from its own subject's records only
     4. any module: an attendance template for a team member and for a
        department; a required section with no data is flagged
     5. templates: a saved change is a new version, an old one can be put
        back; duplicate; archive hides it from the chat; company standard
     6. report history: open a kept report, prepare it again; a colleague
        sees only the reports they may see
   Synthetic data only. */
const {suite} = require('../lib/harness');

async function personLogin(t, member){
  const made = await t.eval(async (m) => {
    const role = (DB.config.roles || []).map(r => r.name || r).find(r => r && r !== ADMIN_ROLE);
    const now = new Date().toISOString();
    const row = Object.assign({id: uid('USR'), role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id,
      branch: 'Varanasi', scope: 'own', perms: {CMS: {view: 1}, Business: {view: 1}}, adminFlags: {useAiAssistant: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []}, m);
    DB.team.push(row); await save('team');
    const s = await syncMemberAccount(row, {});
    return {id: row.id, email: row.email, password: s.password};
  }, member);
  const login = await fetch(t.url('/login'), {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({email: made.email, password: made.password}).toString()});
  const ck = r2 => (r2.headers.getSetCookie ? r2.headers.getSetCookie() : []).map(c => c.split(';')[0]).join('; ');
  let cookie = ck(login);
  const ch = await fetch(t.url('/api/me/password'), {method: 'POST', headers: {Cookie: cookie, 'Content-Type': 'application/json'}, body: JSON.stringify({password: 'Hist#Chosen9x', confirm: 'Hist#Chosen9x'})});
  cookie = ck(ch) || cookie;
  made.call = async (method, url, body) => { const x = await fetch(t.url(url), {method, headers: {Cookie: cookie, 'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined}); return {status: x.status, json: await x.json().catch(() => null)}; };
  return made;
}

suite(async t => {
  await t.home();
  let rm;
  const ask = (q) => t.eval(async (q) => {
    if(!ai.open) aiTogglePanel();
    const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q;
    await aiSend();
    const last = ai.turns[ai.turns.length - 1] || {};
    return {kind: last.kind || '', content: last.content || '', report: last.kind === 'rpt' ? last.report : null, batch: last.batch || null, said: ai.turns.slice(-3).map(x => x.content || '').join(' | ')};
  }, q);

  await t.step('setup: two branches, an RM and their team, a partner, business, attendance', async () => {
    rm = await personLogin(t, {name: 'ZZ Neha Histrm', email: 'zz.neha.hist@finowise.test'});
    return t.eval(async (rmId) => {
      const now = new Date().toISOString(), d = new Date(), today = d.toISOString().slice(0, 10);
      const role = (DB.config.roles || []).map(x => x.name || x).find(x => x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push({id: 'TM-HI-1', name: 'ZZ Arun Histone', email: 'zz.arun.hist@finowise.test', role, status: 'Active', branch: 'Varanasi', department: 'Operations', parentUserId: rmId, perms: {}, createdAt: now},
        {id: 'TM-HI-2', name: 'ZZ Bela Histtwo', email: 'zz.bela.hist@finowise.test', role, status: 'Active', branch: 'Mumbai', department: 'Operations', parentUserId: rmId, perms: {}, createdAt: now});
      await save('team');
      DB.pjOnboarding = (DB.pjOnboarding || []).concat([{id: 'POB-HI-1', firstName: 'ZZ Pavan', lastName: 'Histpartner', status: 'Active', createdAt: now}]); await save('pjOnboarding');
      const cl = (id, name, branch, rm, extra) => Object.assign({id, cmsName: name, mobile: '95000' + id.slice(-5).replace(/\D/g, '0').padStart(5, '0'), branch, rmName: rm, pan: 'ZZHIS1234' + id.slice(-1), riskProfile: 'Moderate', createdAt: now}, extra || {});
      [cl('CMS-HI-1', 'ZZ Charu Histclient', 'Varanasi', rmId), cl('CMS-HI-2', 'ZZ Dev Histclient', 'Mumbai', DB.team[0].id, {partnerPobId: 'POB-HI-1'}),
       cl('CMS-HI-3', 'ZZ Esha Histclient', 'Mumbai', DB.team[0].id, {partnerPobId: 'POB-HI-1'})].forEach(c => { initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.platformHoldings = (DB.platformHoldings || []).concat([{id: 'PFH-HI-1', clientId: 'CMS-HI-1', schemeName: 'ZZ Flexi Cap Fund', invested: 100000, current: 150000},
        {id: 'PFH-HI-2', clientId: 'CMS-HI-2', schemeName: 'ZZ Large Cap Fund', invested: 200000, current: 260000}, {id: 'PFH-HI-3', clientId: 'CMS-HI-3', schemeName: 'ZZ Gilt Fund', invested: 50000, current: 52000}]);
      await save('platformHoldings');
      DB.businessEntries = (DB.businessEntries || []).concat([{id: 'BE-HI-1', clientId: 'CMS-HI-1', amount: 40000, entryDate: today, createdBy: rmId, createdAt: now}]); await save('businessEntries');
      // Yesterday's day: today's punch-in is refused before the punch-in window opens (08:45 IST), whatever time the suite runs.
      const yday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      DB.hrAttendance = (DB.hrAttendance || []).concat([{id: 'HRA-HI-1', userId: 'TM-HI-1', date: yday, sessions: [{in: yday + 'T03:30:00.000Z', out: yday + 'T12:30:00.000Z'}]}]); await save('hrAttendance');
      return 'ok';
    }, rm.id);
  });

  let first;
  await t.step('a report is kept with what it used: template version, subject, sources and counts, period, gaps', async () => {
    const r = await ask('Branch Business Report for Varanasi');
    if(r.kind !== 'rpt') throw new Error(JSON.stringify(r).slice(0, 300));
    first = await t.eval(() => RptTemplates.runs().slice(-1)[0]);
    const tr = first.trace;
    if(!first || first.subject.label !== 'Varanasi' || tr.templateVersion !== 1 || !tr.sources.some(s => s.source === 'clients' && s.rows >= 1) || !tr.retrievedAt) throw new Error(JSON.stringify(first).slice(0, 400));
    const shown = await t.eval(() => [...document.querySelectorAll('#aiTurns .rpt-trace')].pop().textContent);
    if(!/Sources:/.test(shown) || !/Clients/.test(shown)) throw new Error(shown.slice(0, 200));
    return tr.sources.map(s => s.label + ' ' + s.rows).join(', ');
  });
  await t.step('"the same report as last time, updated": today’s records, the same format, and what changed', async () => {
    await t.eval(async () => { DB.businessEntries.push({id: 'BE-HI-2', clientId: 'CMS-HI-1', amount: 60000, entryDate: new Date().toISOString().slice(0, 10), createdBy: currentUser, createdAt: new Date().toISOString()}); await save('businessEntries'); });
    const r = await ask('generate the same Varanasi report as last time, updated');
    if(r.kind !== 'rpt') throw new Error(JSON.stringify(r).slice(0, 300));
    const cmp = r.report.sections[0];
    if(!cmp.compare || !/Compared with the report of/.test(cmp.title)) throw new Error(JSON.stringify(r.report.sections.map(s => s.title)));
    const biz = cmp.rows.find(x => /Business in period/.test(x[0]));
    if(!biz || !/40,000/.test(biz[1]) || !/1,00,000/.test(biz[2]) || !/\+/.test(biz[3])) throw new Error(JSON.stringify(cmp.rows));
    const last = await t.eval(() => RptTemplates.runs().slice(-1)[0]);
    if(last.previousRunId !== first.id) throw new Error('not linked to the earlier report');
    return biz.join(' | ');
  });

  await t.step('one template for every branch: each report from its own branch’s records only', async () => {
    const r = await ask('Branch Business Report for all branches');
    if(r.kind !== 'rpt-batch') throw new Error(JSON.stringify(r).slice(0, 300));
    const labels = r.batch.reports.map(x => x.subject.label);
    if(!labels.includes('Varanasi') || !labels.includes('Mumbai')) throw new Error(labels.join(', '));
    const mum = r.batch.reports.find(x => x.subject.label === 'Mumbai');
    const names = JSON.stringify(mum.sections.filter(s => s.type === 'table').map(s => s.rows));
    if(/Charu/.test(names) || !/Dev Histclient/.test(names)) throw new Error('Mumbai report: ' + names.slice(0, 300));
    return r.batch.reports.length + ' branch reports; Mumbai has only Mumbai’s clients';
  });
  await t.step('every client of a partner: only that partner’s clients', async () => {
    const r = await ask('Client Portfolio Report for all clients of partner ZZ Pavan Histpartner');
    if(r.kind !== 'rpt-batch') throw new Error(JSON.stringify(r).slice(0, 300));
    const labels = r.batch.reports.map(x => x.subject.label).sort();
    if(labels.join() !== 'ZZ Dev Histclient,ZZ Esha Histclient') throw new Error(labels.join());
    const dev = r.batch.reports.find(x => /Dev/.test(x.subject.label));
    if(/Gilt/.test(JSON.stringify(dev.sections))) throw new Error('Esha’s holding in Dev’s report');
    return labels.join(', ');
  });
  await t.step('a template that does not fit is refused for a batch of another kind', async () => {
    const r = await ask('Branch Business Report for all clients');
    if(r.kind === 'rpt-batch' || !/cannot be prepared for every client/.test(r.content)) throw new Error(JSON.stringify(r).slice(0, 300));
    return 'refused: different meaning';
  });

  await t.step('any module: an attendance template for a team member, for a department, with a required section', async () => {
    const r = await t.eval(async () => {
      DB.reportTemplates.push({id: 'RPT-HI-ATT', name: 'ZZ Attendance Summary', kind: 'rm', mode: 'sections', shared: true, createdBy: currentUser, createdAt: new Date().toISOString(), version: 1,
        sections: [{type: 'table', title: 'Attendance', source: 'attendance', fields: ['member', 'date', 'firstIn', 'hours']}, {type: 'table', title: 'Leave', source: 'leave', fields: ['member', 'type', 'from', 'to'], required: true}]});
      await save('reportTemplates');
      return 'ok';
    });
    const one = await ask('ZZ Attendance Summary for ZZ Arun Histone');
    const att = one.report && one.report.sections.find(s => s.title === 'Attendance');
    if(!att || att.rows.length !== 1 || att.rows[0][0] !== 'ZZ Arun Histone' || !/9/.test(att.rows[0][3])) throw new Error(JSON.stringify(one).slice(0, 400));
    const tr = await t.eval(() => RptTemplates.runs().slice(-1)[0].trace.validation);
    if(!tr.some(v => v.level === 'error' && /Required section “Leave” has no data/.test(v.text))) throw new Error(JSON.stringify(tr));
    const dept = await ask('ZZ Attendance Summary for all departments');
    if(dept.kind !== 'rpt-batch' || !dept.batch.reports.some(x => x.subject.label === 'Operations')) throw new Error(JSON.stringify(dept).slice(0, 300));
    return 'member report (9 hours), required Leave flagged, department batch';
  });

  await t.step('templates: a change is a new version, the old one can be put back; duplicate; archive; standard', async () => {
    const r = await t.eval(async () => {
      const t0 = DB.reportTemplates.find(x => x.id === 'RPT-HI-ATT');
      RptTemplates.openEditor('RPT-HI-ATT');
      RptTemplates._ui.draft.sections.pop();
      await RptTemplates.saveDraft();
      const t1 = DB.reportTemplates.find(x => x.id === 'RPT-HI-ATT');
      const v = [t1.version, t1.versions.length, t1.sections.length];
      await RptTemplates.restoreVersion('RPT-HI-ATT', 1);
      const t2 = DB.reportTemplates.find(x => x.id === 'RPT-HI-ATT');
      await RptTemplates.duplicate('RPT-HI-ATT');
      const copy = DB.reportTemplates.find(x => x.name === 'ZZ Attendance Summary (copy)');
      await RptTemplates.archive(copy.id, true);
      const hidden = !RptTemplates.intent('ZZ Attendance Summary (copy) for ZZ Arun Histone') || RptTemplates.intent('ZZ Attendance Summary (copy) for ZZ Arun Histone').tpl.id !== copy.id;
      closeModal();
      return {v, restored: [t2.version, t2.sections.length], copy: !!copy, hidden};
    });
    if(r.v.join() !== '2,1,1' || r.restored.join() !== '3,2' || !r.copy || !r.hidden) throw new Error(JSON.stringify(r));
    return 'v2 saved, v1 put back as v3, copy made and archived out of the chat';
  });

  await t.step('report history: open a kept report and prepare it again', async () => {
    const r = await t.eval(async () => {
      RptTemplates.openManager('history');
      const rows = document.querySelectorAll('#rtHistory tbody tr').length;
      const id = RptTemplates.runs().find(x => x.subject && x.subject.label === 'Varanasi').id;
      RptTemplates.openRun(id);
      const opened = ai.turns[ai.turns.length - 1].kind;
      await RptTemplates.againRun(id);
      const last = ai.turns[ai.turns.length - 1];
      return {rows, opened, again: last.kind, compare: !!(last.report && last.report.sections[0].compare)};
    });
    if(r.rows < 5 || r.opened !== 'rpt' || r.again !== 'rpt' || !r.compare) throw new Error(JSON.stringify(r));
    return r.rows + ' kept reports listed; opened and prepared again with a comparison';
  });
  await t.step('a colleague sees only the reports they may see', async () => {
    const mine = await rm.call('GET', '/api/storage/reportRuns');
    const rows = JSON.parse((mine.json || {}).value || '[]');
    const others = rows.filter(r => r.subject && /Dev|Esha|Mumbai/.test(r.subject.label));
    if(others.length) throw new Error('the RM sees: ' + others.map(r => r.subject.label).join(', '));
    return rows.length + ' visible to the RM (their own client’s), none of Mumbai’s or the partner’s clients';
  });
});
