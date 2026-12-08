/* ONE PAN, TWO PARTNERS (04-12-2026).

   Finowise Katni is registered on Manish Singh's PAN but has its own name,
   email and phone. That is a partner of its own: it gets its own sign-in and
   may report to Manish. A PAN with the same name, email or mobile is still
   one person, who cannot report to themselves. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('a sheet with Manish (L5) and Finowise Katni (L3, same PAN, own email and phone, reports to Manish)', async () => {
    const r = await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const H = POB_MASTER_HEADERS, row = o => H.map(h => o[h] == null ? '' : o[h]);
      const text = [H,
        row({'Partner Code': 'FA1016', 'Full Name': 'Manish Singh', 'Levels': 'L5', 'Email': 'manish.sp@example.com', 'Mobile No': '7974737121', 'PAN': 'CRYPS5383M'}),
        row({'Partner Code': 'FA1099', 'Full Name': 'Finowise Katni', 'Levels': 'L3', 'Email': 'katni.sp@example.com', 'Mobile No': '8224979882', 'PAN': 'CRYPS5383M', 'Reports To': 'manish.sp@example.com'}),
      ].map(x => x.join(',')).join('\n');
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'pan.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      const warn = (window._pobImport || []).map(p => p.problems.concat(p.warn).join('; ')).join(' | ');
      await pobImportApply();
      const a = pobLive().find(x => x.partnerCode === 'FA1016'), b = pobLive().find(x => x.partnerCode === 'FA1099');
      const ma = a && pobMemberOf(a), mb = b && pobMemberOf(b);
      const server = JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value);
      const sb = mb && server.find(x => x.id === mb.id);
      return {warn, pan: b && b.pan, ma: !!ma, mb: mb ? mb.email : '', level: mb && mb.partnerLevel, up: sb && sb.parentUserId, manish: ma && ma.id, shared: b && b.sharedLoginOf || ''};
    });
    const bad = [];
    if(/same person/.test(r.warn)) bad.push('called the same person: ' + r.warn);
    if(!r.ma || r.mb !== 'katni.sp@example.com' || r.level !== 'L3' || r.shared) bad.push('sign-ins ' + JSON.stringify(r));
    if(r.up !== r.manish) bad.push('Katni reports to ' + r.up + ' on the server, not Manish');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'two partners, two sign-ins; Katni (L3) reports to Manish — saved on the server';
  });

  await t.step('the duplicate-ID check does not list them as one person', async () => {
    const r = await t.eval(async () => selfReportScan().groups.map(g => g.map(a => a.label).join(' + ')).filter(l => /Katni|Manish Singh/.test(l)));
    if(r.length) throw new Error(JSON.stringify(r));
    return 'not grouped';
  });

  await t.step('the same PAN with the same mobile is still one person, and the server still refuses it', async () => {
    t.expectConsole(/status of 422/);           // the refusal is the point
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const manish = DB.team.find(x => x.email === 'manish.sp@example.com');
      const twin = {id: 'TM-SP-TWIN', name: 'Manish S', email: 'manish.other@example.com', mobile: '7974737121', pan: 'CRYPS5383M', role: 'Ninja', status: 'Active', scope: 'own', perms: {}, adminFlags: {}, createdAt: now};
      const client = samePersonBy(Object.assign({}, twin, {name: 'Manish Singh'}), manish);
      const list = JSON.parse(JSON.stringify(DB.team)).concat([Object.assign({}, twin, {name: 'Manish Singh', parentUserId: manish.id, managerIds: [manish.id]})]);
      const res = await fetch('/api/storage/team', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
      return {client, status: res.status};
    });
    if(!r.client || r.status !== 422) throw new Error(JSON.stringify(r));
    return 'same PAN + same mobile and name: ' + r.client + '; server answered ' + r.status;
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok';
  });
});
