/* A CLIENT MAPPED TO A PARTNER BELONGS TO THE PARTNER (03-12-2026).

   The partner does the client's work; the company team supports the partner.
   So a partner client's RM / Partner (owner) is the partner's own sign-in —
   set by the form, by the bulk upload's Partner Code, and by the server on
   every save — while the employee the partner is assigned to still sees the
   partner's clients. */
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

  await t.step('a partner with a sign-in, supported by an employee', async () => {
    await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString();
      DB.team.push({id: 'TM-PO-EMP', name: 'Esha Support', email: 'esha.support@example.com', role: 'Relationship Manager', status: 'Active', scope: 'own', perms: fullPerms(true), adminFlags: {}, createdAt: now});
      const r = {id: 'POB-PO-1', partnerId: 'PMS-PO-1', firstName: 'Pavan', lastName: 'Partner', email: 'pavan.partner@example.com', partnerCode: 'FLX-PO-1', role: 'Sherpa',
        assignedTo: 'TM-PO-EMP', createdAt: now, payments: [], tasks: []};
      initState('POB', r); r.pobStage = 'active'; pobRecords().push(r);
      DB.team.push({id: 'TM-PO-PAVAN', name: 'Pavan Partner', email: 'pavan.partner@example.com', role: 'Sherpa', status: 'Active', scope: 'own', perms: fullPerms(true), adminFlags: {},
        partnerPobId: 'POB-PO-1', partnerLevel: 'L3', parentUserId: 'TM-PO-EMP', createdAt: now});
      await save('team'); await save('pjOnboarding');
    });
    return 'Pavan (FLX-PO-1, L3) supported by Esha';
  });

  await t.step('the bulk upload’s Partner Code makes the partner the owner', async () => {
    const r = await t.eval(async (FEED) => {
      await eval('(' + FEED + ')')('clients', [['CMS Name (Client Name)', 'Mobile', 'PAN No.', 'RM Name', 'Partner Code'],
        ['ZZ Owned Import', '9800009901', 'ZZOWI1234F', 'Esha Support', 'FLX-PO-1']]);
      await mapImpApply();
      const clients = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      const c = clients.find(x => x.cmsName === 'ZZ Owned Import') || {};
      return {owner: c.rmName, pob: c.partnerPobId};
    }, FEED);
    if(r.owner !== 'TM-PO-PAVAN' || r.pob !== 'POB-PO-1') throw new Error(JSON.stringify(r));
    return 'owner Pavan, even with Esha in the RM column';
  });

  await t.step('the server puts the partner as owner on any save that says otherwise', async () => {
    const r = await t.eval(async () => {
      const list = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      list.push({id: 'CL-PO-RAW', cmsName: 'ZZ Owned Raw', partnerPobId: 'POB-PO-1', partnerCode: 'FLX-PO-1', rmName: 'TM-PO-EMP', createdAt: new Date().toISOString()},
        {id: 'CL-PO-OWN', cmsName: 'ZZ Company Client', rmName: 'TM-PO-EMP', createdAt: new Date().toISOString()});
      const res = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
      const back = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      DB.clients = back; storeBaseSet('clients', JSON.stringify(back));
      return {status: res.status, raw: (back.find(x => x.id === 'CL-PO-RAW') || {}).rmName, company: (back.find(x => x.id === 'CL-PO-OWN') || {}).rmName};
    });
    if(r.status !== 200 || r.raw !== 'TM-PO-PAVAN' || r.company !== 'TM-PO-EMP') throw new Error(JSON.stringify(r));
    return 'partner client → Pavan; a company client keeps its RM';
  });

  await t.step('Esha, who supports Pavan, still sees his clients; the label reads RM / Partner', async () => {
    const r = await t.eval(async () => {
      const admin = currentUser; currentUser = 'TM-PO-EMP';
      const seen = visibleRecordsByScope(DB.clients, c => c.rmName, c => c.branch).map(c => c.cmsName).filter(n => /^ZZ /.test(n)).sort();
      currentUser = admin;
      const f = cmsFieldsFlatVisible().find(x => x.k === 'rmName') || {};
      return {seen, label: f.l};
    });
    if(r.seen.join() !== 'ZZ Company Client,ZZ Owned Import,ZZ Owned Raw' || r.label !== 'RM / Partner') throw new Error(JSON.stringify(r));
    return 'Esha sees ' + r.seen.length + ' (her own and Pavan’s two); field label "RM / Partner"';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
