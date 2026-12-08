/* A PERSON NEVER REPORTS TO THEMSELVES, WHATEVER THE IDS SAY (01-12-2026).

   The same person can be on the books as an FBM and as an FBP — two partner
   records, two logins, two ids — known to be one person by their email, PAN
   or mobile with name. Neither the page nor the server lets one of those ids
   report to the other; a line already wrong is found in Setup › Users &
   Access and corrected there without removing anything; a real manager is
   untouched; and an import naming the same person as Reports To still
   imports the row, reporting to the RM. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('an FBM and an FBP login of one person (same PAN, two emails)', async () => {
    const r = await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString();
      const mk = (id, code, email, lvl, up) => {
        const rec = {id: 'POB-SR-' + id, partnerId: 'PMS-SR-' + id, firstName: 'Mahesh', lastName: 'Modhi', email, pan: 'ABCPM1234K', mobile: '98765000' + (id === 'FBM' ? '71' : '72'),
          partnerCode: code, role: 'Sherpa', assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
        initState('POB', rec); rec.pobStage = 'active'; pobRecords().push(rec);
        DB.team.push({id: 'TM-SR-' + id, name: 'Mahesh Modhi', email, role: 'Partner', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
          partnerPobId: rec.id, partnerLevel: lvl, parentUserId: up, managerIds: up ? [up] : [], createdAt: now});
      };
      DB.team.push({id: 'TM-SR-RAVI', name: 'Ravi Upline', email: 'ravi.upline@example.com', role: 'Relationship Manager', status: 'Active', scope: 'team',
        perms: {}, adminFlags: {}, parentUserId: currentUser, createdAt: now});
      mk('FBM', 'FA1003', 'mahesh.fbm@example.com', 'L4', 'TM-SR-RAVI');
      mk('FBP', 'FA1057', 'mahesh.fbp@example.com', 'L2', 'TM-SR-RAVI');
      await save('pjOnboarding'); await save('team');
      const fbp = DB.team.find(x => x.id === 'TM-SR-FBP');
      setUserManagers(fbp, ['TM-SR-FBM']);
      return {afterSet: fbp.parentUserId, problem: reportsToProblem(fbp, 'TM-SR-FBM')};
    });
    if(r.afterSet !== null || !/same person \(the same PAN\)/.test(r.problem) || !/cannot report to themselves/.test(r.problem)) throw new Error(JSON.stringify(r));
    return 'setting the FBP under the FBM is ignored; the message: "' + r.problem.slice(0, 90) + '…"';
  });

  await t.step('the server refuses it too, with the reason; a real manager still saves', async () => {
    t.expectConsole(/422/);
    const r = await t.eval(async () => {
      const put = async list => { const res = await fetch('/api/storage/team', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return {status: res.status, error: ((await res.json().catch(() => ({}))).error || '')}; };
      const team = JSON.parse(JSON.stringify(DB.team));
      const bad = team.map(x => x.id === 'TM-SR-FBP' ? Object.assign({}, x, {parentUserId: 'TM-SR-FBM', managerIds: ['TM-SR-FBM']}) : x);
      const good = team.map(x => x.id === 'TM-SR-FBP' ? Object.assign({}, x, {parentUserId: currentUser, managerIds: [currentUser]}) : x);
      const out = {bad: await put(bad), good: await put(good)};
      // The page takes the team as the server now holds it, as it would after a live update.
      const text = (await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value;
      DB.team = JSON.parse(text); storeBaseSet('team', text);
      return out;
    });
    if(r.bad.status !== 422 || !/same person/.test(r.bad.error) || r.good.status !== 200) throw new Error(JSON.stringify(r));
    return 'FBP → FBM refused (422, "' + r.bad.error.slice(0, 60) + '…"); FBP → admin saved (200)';
  });

  await t.step('a line already wrong is found and fixed, moving only the line; nothing is removed', async () => {
    const r = await t.eval(async () => {
      // An old line that is wrong, written past the check as a restore would.
      const fbp = DB.team.find(x => x.id === 'TM-SR-FBP');
      fbp.parentUserId = 'TM-SR-FBM'; fbp.managerIds = ['TM-SR-FBM'];
      const fbpRec = pobRecords().find(x => x.id === 'POB-SR-FBP'); fbpRec.fbmPobId = 'POB-SR-FBM';
      ssetBulkWrite = true; try { await save('team'); } finally { ssetBulkWrite = false; }
      await save('pjOnboarding');
      const teamCount = DB.team.filter(x => !x.deletedAt).length;
      const scan = selfReportScan();
      navigate('settings', 'usermanagement'); await new Promise(z => setTimeout(z, 300));
      const card = (document.getElementById('selfReportCard') || {}).textContent || '';
      openSelfReportReview();
      const rows = [...document.querySelectorAll('#srTable tbody tr')].map(tr => tr.textContent.replace(/\s+/g, ' ').trim());
      const groups = /One person, several IDs/i.test(document.getElementById('modalBody').innerText);
      await fixSelfReports();
      const after = selfReportScan();
      const server = JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value);
      const s = server.find(x => x.id === 'TM-SR-FBP');
      const pobs = JSON.parse((await (await fetch('/api/storage/pjOnboarding', {headers: apiHeaders()})).json()).value);
      const pr = pobs.find(x => x.id === 'POB-SR-FBP');
      return {found: scan.people.length, foundPob: scan.pobs.length, card, rows, groups, left: after.people.length + after.pobs.length,
        up: s.parentUserId, fbm: pr.fbmPobId || '', was: pr.fbmPobIdWas, count: server.filter(x => !x.deletedAt).length, teamCount,
        both: ['TM-SR-FBM', 'TM-SR-FBP'].every(id => server.some(x => x.id === id && !x.deletedAt)),
        audit: (DB.auditLog || []).some(a => a.recordId === 'TM-SR-FBP' && a.action === 'Reporting Line Corrected')};
    });
    const bad = [];
    if(r.found !== 1 || r.foundPob !== 1 || !/Reporting line check/.test(r.card)) bad.push('not found: ' + JSON.stringify([r.found, r.foundPob, r.card]));
    if(!r.rows.length || !/Ravi Upline/.test(r.rows[0]) || !r.groups) bad.push('review ' + JSON.stringify(r.rows));
    if(r.left !== 0 || r.up !== 'TM-SR-RAVI' || r.fbm || r.was !== 'POB-SR-FBM' || !r.audit) bad.push('fix ' + JSON.stringify(r));
    if(!r.both || r.count !== r.teamCount) bad.push('something was removed');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'found 1 login line and 1 FBM link; FBP now reports to Ravi (the FBM’s manager), FBM link cleared and kept as history; both IDs and the whole team kept';
  });

  await t.step('an import whose Reports To is the same person imports the row, under the RM, and says why', async () => {
    const r = await t.eval(async () => {
      const H = POB_MASTER_HEADERS, row = o => H.map(h => o[h] == null ? '' : o[h]);
      const text = [H, row({'Full Name': 'Mahesh Modhi', 'Levels': 'L2', 'Email': 'mahesh.second@example.com', 'PAN': 'ABCPM1234K', 'Reports To': 'mahesh.fbm@example.com'})]
        .map(x => x.join(',')).join('\n');
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'self.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      const p = (window._pobImport || [])[0] || {};
      closeModal();
      return {skip: p.skip, staff: !!p.staff, why: (p.problems || []).concat(p.warn || []).join('; ')};
    });
    if(r.skip || r.staff || !/same person/.test(r.why)) throw new Error(JSON.stringify(r));
    return 'not skipped; Reports To dropped: "' + r.why.slice(0, 100) + '…"';
  });

  await t.step('merge: the FBP folds into the FBM — records move, a second level, the code kept, the other ID to the bin', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      DB.clients.push({id: 'CL-MG-1', cmsName: 'Merge Client', partnerPobId: 'POB-SR-FBP', partnerCode: 'FA1057', createdAt: now});
      DB.leads.push({id: 'LD-MG-1', name: 'Merge Lead', mobile: '9876500081', assignedTo: 'TM-SR-FBP', createdAt: now});
      DB.tasks.push({id: 'DST-MG-1', taskType: 'Other', assignTo: 'TM-SR-FBP', assignedDate: now.slice(0, 10), dueDate: now.slice(0, 10), overallStatus: 'Not Started', createdAt: now});
      DB.team.push({id: 'TM-MG-KID', name: 'Kiran Under', email: 'kiran.under@example.com', role: 'Partner', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
        parentUserId: 'TM-SR-FBP', managerIds: ['TM-SR-FBP'], createdAt: now});
      await save('clients'); await save('leads'); await save('tasks'); await save('team');
      const scan = selfReportScan();
      const gi = scan.groups.findIndex(g => g.some(x => x.x.id === 'TM-SR-FBP'));
      openMergeWizard(gi);
      const keep = [...document.querySelectorAll('input[name="mgKeep"]')].findIndex((b, i) => window._mg.ids[i].pob.id === 'POB-SR-FBM');
      mgStep2(keep);
      const step2 = document.getElementById('modalBody').innerText;
      mgStep3();
      document.getElementById('mgConfirm').value = 'MERGE';
      await mgRun();
      const get = async k => JSON.parse((await (await fetch('/api/storage/' + k, {headers: apiHeaders()})).json()).value);
      const [team, pobs, clients, leads, tasks] = await Promise.all(['team', 'pjOnboarding', 'clients', 'leads', 'tasks'].map(get));
      const fbm = pobs.find(x => x.id === 'POB-SR-FBM'), fbp = pobs.find(x => x.id === 'POB-SR-FBP');
      return {step2: /Main level/.test(step2) && /Additional Levels/.test(step2) && /Recycle Bin/.test(step2),
        client: clients.find(x => x.id === 'CL-MG-1'), lead: leads.find(x => x.id === 'LD-MG-1').assignedTo, task: tasks.find(x => x.id === 'DST-MG-1').assignTo,
        kid: team.find(x => x.id === 'TM-MG-KID').parentUserId, fbpGone: !!fbp.deletedAt && fbp.mergedInto === 'POB-SR-FBM',
        fbpLogin: team.find(x => x.id === 'TM-SR-FBP'), fbmLogin: team.find(x => x.id === 'TM-SR-FBM'),
        extra: (fbm.payout || {}).extraLevels, codes: fbm.otherCodes, recent: mgRecent().length, groupsLeft: selfReportScan().groups.length};
    });
    const bad = [];
    if(!r.step2) bad.push('step 2 does not explain the merge');
    if(r.client.partnerPobId !== 'POB-SR-FBM' || r.client.partnerCode !== 'FA1003') bad.push('client ' + JSON.stringify(r.client));
    if(r.lead !== 'TM-SR-FBM' || r.task !== 'TM-SR-FBM' || r.kid !== 'TM-SR-FBM') bad.push('moves ' + [r.lead, r.task, r.kid]);
    if(!r.fbpGone || r.fbpLogin.status !== 'Inactive' || !r.fbpLogin.deletedAt || r.fbmLogin.deletedAt) bad.push('ids ' + JSON.stringify({fbpGone: r.fbpGone, fbp: r.fbpLogin.status, fbm: !!r.fbmLogin.deletedAt}));
    if(r.fbmLogin.partnerLevel !== 'L4' || JSON.stringify(r.extra) !== '[2]' || JSON.stringify(r.codes) !== '["FA1057"]') bad.push('kept ' + JSON.stringify([r.fbmLogin.partnerLevel, r.extra, r.codes]));
    if(r.recent !== 1 || r.groupsLeft !== 0) bad.push('after ' + [r.recent, r.groupsLeft]);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'client (and its code), lead, task and Kiran now on FA1003; FA1057 in the bin, its login closed; L4 with L2 as Additional Level; FA1057 kept as an earlier code';
  });

  await t.step('the merge is undone from the same screen: everything back where nobody changed it since', async () => {
    const r = await t.eval(async () => {
      window.confirm = () => true;
      const e = mgRecent()[0];
      await mgUndo(e.r.id, e.e.id);
      const get = async k => JSON.parse((await (await fetch('/api/storage/' + k, {headers: apiHeaders()})).json()).value);
      const [team, pobs, clients, leads] = await Promise.all(['team', 'pjOnboarding', 'clients', 'leads'].map(get));
      const fbm = pobs.find(x => x.id === 'POB-SR-FBM'), fbp = pobs.find(x => x.id === 'POB-SR-FBP');
      closeModal();
      return {client: clients.find(x => x.id === 'CL-MG-1').partnerPobId, lead: leads.find(x => x.id === 'LD-MG-1').assignedTo, kid: team.find(x => x.id === 'TM-MG-KID').parentUserId,
        fbp: !fbp.deletedAt && !fbp.mergedInto, login: team.find(x => x.id === 'TM-SR-FBP'), extra: (fbm.payout || {}).extraLevels, recent: mgRecent().length};
    });
    if(r.client !== 'POB-SR-FBP' || r.lead !== 'TM-SR-FBP' || r.kid !== 'TM-SR-FBP' || !r.fbp || r.login.deletedAt || r.login.status !== 'Active' || (r.extra || []).length || r.recent !== 0)
      throw new Error(JSON.stringify(r));
    return 'client, lead and Kiran back on FA1057; FA1057 out of the bin, its member active again; no Additional Level left';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
