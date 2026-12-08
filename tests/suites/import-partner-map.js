/* CMS BULK UPLOAD MAPS A CLIENT TO ITS PARTNER (02-12-2026).

   The client sample sheet has a Partner Code column. A partner code (or an
   earlier code, the partner's email or their exact name) maps the client to
   that partner as it is imported — new clients and clients updated alike —
   so the client is on the partner's list at once. A partner BOSS does not
   know is named on the row and left out; the rest of the row still goes in. */
const {suite} = require('../lib/harness');

const FEED = `async (srcId, rows) => {
  window._mapImpSrc = srcId;
  const bytes = xlsxWrite([{name:'Sheet1', rows}]);
  const file = new File([bytes], 'clients.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const inp = document.createElement('input');
  Object.defineProperty(inp, 'files', {value: [file]});
  await mapImpPick(inp);
  return mapImpBuild();
}`;

suite(async t => {
  await t.home();

  await t.step('the client sample sheet has a Partner Code column, explained in the guide', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const mk = (id, code, first, email) => { const rec = {id, partnerId: 'PMS-' + id, firstName: first, lastName: 'Partner', email, partnerCode: code,
        assignedTo: currentUser, createdAt: now, payments: [], tasks: []}; initState('POB', rec); rec.pobStage = 'active'; pobRecords().push(rec); return rec; };
      mk('POB-IPM-1', 'FLX-7701', 'Asha', 'asha.partner@example.com');
      const b = mk('POB-IPM-2', 'FLX-7702', 'Bhanu', 'bhanu.partner@example.com'); b.otherCodes = ['FA-OLD-9'];
      await save('pjOnboarding');
      const sheets = mapImpTemplateSheets('clients');
      const head = sheets[0].rows[0], at = head.indexOf('Partner Code');
      const guide = sheets[1].rows.find(x => x[0] === 'Partner Code') || [];
      return {at, example: sheets[0].rows[1][at], guide: guide.join(' | ')};
    });
    if(r.at < 0 || !/^FLX-77/.test(r.example) || !/partner code/i.test(r.guide)) throw new Error(JSON.stringify(r));
    return 'Partner Code column (example ' + r.example + '); guide: ' + r.guide.slice(0, 90);
  });

  await t.step('code, earlier code, email and name each map the client; an unknown partner is named and left out', async () => {
    const r = await t.eval(async (FEED) => {
      window.alert = () => {}; window.confirm = () => true;
      const plan = await eval('(' + FEED + ')')('clients', [
        ['CMS Name (Client Name)', 'Mobile', 'PAN No.', 'Partner Code'],
        ['ZZ Map Code', '9800007701', 'ZZMAC1234F', 'flx-7701'],
        ['ZZ Map Old', '9800007702', 'ZZMAO1234F', 'FA-OLD-9'],
        ['ZZ Map Email', '9800007703', 'ZZMAE1234F', 'Asha.Partner@example.com'],
        ['ZZ Map Name', '9800007704', 'ZZMAN1234F', 'Bhanu Partner'],
        ['ZZ Map Nobody', '9800007705', 'ZZMAX1234F', 'NOPE-1'],
      ]);
      const pre = {};
      plan.rows.forEach(x => { pre[x.rec.cmsName] = {verdict: x.verdict, code: x.rec.partnerCode || '', dropped: x.dropped.map(d => d.label + ': ' + d.why).join('; ')}; });
      await mapImpApply();
      const clients = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      const got = {};
      clients.filter(c => /^ZZ Map /.test(c.cmsName || '')).forEach(c => { got[c.cmsName] = {pob: c.partnerPobId || '', code: c.partnerCode || ''}; });
      const list = pobPartnerClients(pobRecords().find(x => x.id === 'POB-IPM-1')).map(c => c.cmsName).sort();
      return {pre, got, list};
    }, FEED);
    const g = r.got, bad = [];
    if(!g['ZZ Map Code'] || g['ZZ Map Code'].pob !== 'POB-IPM-1' || g['ZZ Map Code'].code !== 'FLX-7701') bad.push('code ' + JSON.stringify(g['ZZ Map Code']));
    if(!g['ZZ Map Old'] || g['ZZ Map Old'].pob !== 'POB-IPM-2' || g['ZZ Map Old'].code !== 'FLX-7702') bad.push('old code ' + JSON.stringify(g['ZZ Map Old']));
    if(!g['ZZ Map Email'] || g['ZZ Map Email'].pob !== 'POB-IPM-1') bad.push('email ' + JSON.stringify(g['ZZ Map Email']));
    if(!g['ZZ Map Name'] || g['ZZ Map Name'].pob !== 'POB-IPM-2') bad.push('name ' + JSON.stringify(g['ZZ Map Name']));
    if(!g['ZZ Map Nobody'] || g['ZZ Map Nobody'].pob || !/not a partner in BOSS/.test(r.pre['ZZ Map Nobody'].dropped)) bad.push('unknown ' + JSON.stringify([g['ZZ Map Nobody'], r.pre['ZZ Map Nobody']]));
    if(r.list.join() !== 'ZZ Map Code,ZZ Map Email') bad.push('Asha’s clients ' + r.list);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'flx-7701 → FLX-7701; FA-OLD-9 → FLX-7702; email and name found; NOPE-1 named and left out, the client still added; Asha’s list has her two';
  });

  await t.step('an update moves an existing client to the partner named', async () => {
    const r = await t.eval(async (FEED) => {
      await eval('(' + FEED + ')')('clients', [['CMS Name (Client Name)', 'Mobile', 'PAN No.', 'Partner Code'], ['ZZ Map Nobody', '9800007705', 'ZZMAX1234F', 'FLX-7702']]);
      await mapImpApply();
      const clients = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      const c = clients.filter(x => x.cmsName === 'ZZ Map Nobody');
      return c.map(x => ({pob: x.partnerPobId || '', code: x.partnerCode || ''}));
    }, FEED);
    if(r.length !== 1 || r[0].pob !== 'POB-IPM-2' || r[0].code !== 'FLX-7702') throw new Error(JSON.stringify(r));
    return 'the same client (matched on PAN), now Bhanu’s — FLX-7702';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
