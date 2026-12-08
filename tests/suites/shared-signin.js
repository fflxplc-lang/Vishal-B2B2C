/* ONE PERSON, TWO PARTNER IDS, ONE SIGN-IN (02-12-2026).

   A partner who is both an FBM and an FBP keeps both of the firm's partner
   codes. A sheet listing them twice — same email, different levels, each row
   with its own code — imports two partner IDs: the higher level gets the
   sign-in, the other shares it. The login sees both IDs' clients and picks
   which ID it is working as; what it adds is marked with that ID. An admin
   can also link an ID to a sign-in by hand, and undo the link. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();

  await t.step('a sheet with the same email at L4 (FA1003) and L2 (FA1057) imports two partner IDs, one sign-in', async () => {
    const r = await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const H = POB_MASTER_HEADERS, row = o => H.map(h => o[h] == null ? '' : o[h]);
      const text = [H,
        row({'Partner Code': 'FA1057', 'Full Name': 'Mahesh Modhi', 'Levels': 'L2', 'Email': 'mahesh.two@example.com', 'Reports To': 'mahesh.two@example.com', 'Mobile No': '9876500091'}),
        row({'Partner Code': 'FA1003', 'Full Name': 'Mahesh Modhi', 'Levels': 'L4', 'Email': 'Mahesh.Two@example.com', 'City': 'Surat'}),
      ].map(x => x.join(',')).join('\n');
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'two ids.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      const plan = (window._pobImport || []).map(p => ({code: p.x.partnerCode, level: p.level, skip: p.skip, why: p.problems.concat(p.warn).join('; ')}));
      await pobImportApply();
      const a = pobLive().find(x => x.partnerCode === 'FA1003'), b = pobLive().find(x => x.partnerCode === 'FA1057');
      const m = a && pobMemberOf(a);
      return {plan, a: !!a, b: !!b, login: m ? m.email : '', level: m && m.partnerLevel, shared: b && b.sharedLoginOf === (m && m.id), bLevel: b && b.sharedLevel,
        bOwnLogin: !!(b && pobMemberOf(b)), extra: a && (a.payout || {}).extraLevels, members: DB.team.filter(x => !x.deletedAt && String(x.email || '').toLowerCase() === 'mahesh.two@example.com').length,
        bList: b ? pobListLevel(b) : '', mId: m && m.id, aId: a && a.id, bId: b && b.id};
    });
    const bad = [];
    if(r.plan.length !== 2 || r.plan.some(p => p.skip)) bad.push('plan ' + JSON.stringify(r.plan));
    if(!r.a || !r.b || r.login !== 'mahesh.two@example.com' || r.level !== 'L4' || r.members !== 1) bad.push('ids ' + JSON.stringify(r));
    if(!r.shared || r.bLevel !== 'L2' || r.bOwnLogin || JSON.stringify(r.extra) !== '[2]' || !/signs in as Mahesh Modhi/.test(r.bList)) bad.push('shared ' + JSON.stringify(r));
    if(bad.length) throw new Error(bad.join(' | '));
    t.ids = r;
    return 'FA1003 (L4) holds the sign-in; FA1057 (L2) keeps its code and shares it; one login, L2 paid as an Additional Level';
  });

  await t.step('signed in, they see both IDs’ clients, and pick which ID they work as', async () => {
    const r = await t.eval(async ids => {
      const now = new Date().toISOString();
      DB.clients.push({id: 'CL-SH-A', cmsName: 'Client of 1003', partnerPobId: ids.aId, partnerCode: 'FA1003', createdAt: now},
        {id: 'CL-SH-B', cmsName: 'Client of 1057', partnerPobId: ids.bId, partnerCode: 'FA1057', createdAt: now});
      await save('clients');
      const admin = currentUser; currentUser = ids.mId;
      const seen = visibleRecordsByScope(DB.clients, c => c.rmName, c => c.branch).map(c => c.id).filter(id => /^CL-SH-/.test(id)).sort();
      const picker = workingPobPicker();
      const asA = {}; partnerStamp(asA);
      setWorkingPob(ids.bId);
      const asB = {}; partnerStamp(asB);
      setWorkingPob(ids.aId);
      currentUser = admin; render();
      return {seen, picker: /FA1003/.test(picker) && /FA1057/.test(picker), asA: asA.partnerCode, asB: asB.partnerCode};
    }, t.ids);
    if(r.seen.join() !== 'CL-SH-A,CL-SH-B' || !r.picker || r.asA !== 'FA1003' || r.asB !== 'FA1057') throw new Error(JSON.stringify(r));
    return 'both clients visible; the top bar offers FA1003 and FA1057; a new client is marked with the ID chosen';
  });

  await t.step('an admin links an ID to a sign-in by hand, and can undo the link', async () => {
    const r = await t.eval(async ids => {
      const now = new Date().toISOString();
      const rec = {id: 'POB-SH-3', partnerId: 'PMS-SH-3', firstName: 'Mahesh', lastName: 'Modhi', email: 'mahesh.two@example.com', partnerCode: 'FA1190',
        role: 'Ninja', assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
      initState('POB', rec); rec.pobStage = 'active'; pobRecords().push(rec); await save('pjOnboarding');
      pobOpenShareLogin('POB-SH-3');
      const suggested = document.getElementById('shLogin').value;
      document.getElementById('shLevel').value = 'L1';
      await pobSaveShareLogin('POB-SH-3');
      const linked = {to: rec.sharedLoginOf, level: rec.sharedLevel, login: (rec.login || {}).status, ids: pobIdsOfMember(DB.team.find(x => x.id === ids.mId)).length};
      await pobStopShareLogin('POB-SH-3');
      return {suggested, linked, after: {to: rec.sharedLoginOf || '', login: (rec.login || {}).status, ids: pobIdsOfMember(DB.team.find(x => x.id === ids.mId)).length}};
    }, t.ids);
    if(r.suggested !== t.ids.mId || r.linked.to !== t.ids.mId || r.linked.level !== 'L1' || r.linked.ids !== 3 || r.after.to || r.after.ids !== 2) throw new Error(JSON.stringify(r));
    return 'the same person was suggested first; FA1190 linked at L1 (three IDs, one sign-in), then unlinked';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
