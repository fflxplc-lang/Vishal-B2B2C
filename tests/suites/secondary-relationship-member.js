/* SECONDARY RELATIONSHIP MEMBER (10-12-2026). Asked: "Add a field Secondary Relationship Member (in LMS, CMS);
   the client also shows them; add this in import and export so that bulk mapping is easy." One team field, on
   the lead and client forms, carried from the lead onto the client it converts into, shown on both profiles,
   read from an import sheet by the person's name or email, written by the export and offered to bulk edit.
   Synthetic data only. */
const {suite} = require('../lib/harness');

const FEED = `async (src, rows) => {
  window._mapImpSrc = src;
  const bytes = xlsxWrite([{name:'Sheet1', rows}]);
  const file = new File([bytes], 'srm.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const inp = document.createElement('input');
  Object.defineProperty(inp, 'files', {value: [file]});
  await mapImpPick(inp);
  return mapImpBuild();
}`;

suite(async t => {
  await t.home();
  let ids;
  await t.step('a colleague to name, and the field on the lead and client forms', async () => {
    ids = await t.eval(async () => {
      const m = {id: uid('USR'), name: 'ZZ Second Member', email: 'zz.second@example.com', role: defaultRole(), status: 'Active', branch: DB.config.branches[0],
        perms: {}, adminFlags: {}, documents: [], notes: [], createdAt: new Date().toISOString()};
      DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([m]); await save('team');
      const lms = moduleFieldsAll('LMS').some(f => f.k === 'secondaryRelationshipMember' && f.t === 'team');
      const cms = cmsFieldsFlatAll().some(f => f.k === 'secondaryRelationshipMember' && f.t === 'team');
      return {m: m.id, lms, cms};
    });
    if(!ids.lms || !ids.cms) throw new Error(JSON.stringify(ids));
    return 'Secondary Relationship Member on LMS and CMS';
  });

  await t.step('a lead converted to a client takes it along; both profiles show it', async () => {
    const r = await t.eval(async ids => {
      const l = {id: uid('LEAD'), firstName: 'ZZ', lastName: 'Second Lead', mobile: '9811122233', email: 'zz.sl@example.com', assignedTo: currentUser,
        secondaryRelationshipMember: ids.m, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      navigate('lms', l.id); await new Promise(z => setTimeout(z, 300));
      const leadTxt = document.getElementById('content').innerText;
      const c = await convertLeadIntoClientNow(l); await save('clients');
      navigate('cms', c.id); await new Promise(z => setTimeout(z, 400));
      return {kept: c.secondaryRelationshipMember, leadTxt: /Secondary Relationship Member[\s\S]{0,40}ZZ Second Member/.test(leadTxt),
        clientTxt: /Secondary Relationship Member[\s\S]{0,40}ZZ Second Member/.test(document.getElementById('content').innerText), cid: c.id};
    }, ids);
    if(r.kept !== ids.m || !r.leadTxt || !r.clientTxt) throw new Error(JSON.stringify(r));
    ids.cid = r.cid;
    return 'carried onto ' + r.cid + ', shown on the lead and the client';
  });

  await t.step('an import sheet names the person (by name or email) and it maps to them', async () => {
    const r = await t.eval(async a => {
      const feed = eval('(' + a.FEED + ')');
      const pc = await feed('clients', [['CMS Name (Client Name)', 'Mobile', 'Secondary Relationship Member'],
        ['ZZ SRM Import One', '9822233344', 'ZZ Second Member'], ['ZZ SRM Import Two', '9822233355', 'ZZ.SECOND@example.com']]);
      const pl = await feed('leads', [['First Name', 'Last Name', 'Mobile', 'Secondary Relationship Member'], ['ZZ', 'SRM Lead', '9833344455', 'zz second member']]);
      return {c: pc.rows.map(x => x.rec.secondaryRelationshipMember), l: pl.rows.map(x => x.rec.secondaryRelationshipMember)};
    }, {FEED});
    if(r.c[0] !== ids.m || r.c[1] !== ids.m || r.l[0] !== ids.m) throw new Error(JSON.stringify(r));
    return 'clients and leads: the name and the email both map to ZZ Second Member';
  });

  await t.step('the export writes the column, and bulk edit offers the field', async () => {
    const r = await t.eval(async ids => {
      const cols = exportColumns(exportRows(exportSource('clients')), 'CMS');
      const lcols = exportColumns(exportRows(exportSource('leads')), 'LMS');
      const bulk = bulkFieldsFor('CMS').some(f => f.k === 'secondaryRelationshipMember') && bulkFieldsFor('LMS').some(f => f.k === 'secondaryRelationshipMember');
      const csv = exportCsvText(exportRows(exportSource('clients')).filter(c => c.id === ids.cid), cols);
      const blank = exportColumns([{id: 'x'}], 'CMS').includes('secondaryRelationshipMember') && exportColumns([{id: 'x'}], 'LMS').includes('secondaryRelationshipMember');
      return {c: cols.includes('secondaryRelationshipMember'), l: lcols.includes('secondaryRelationshipMember'), bulk, csv: csv.includes(ids.m), blank};
    }, ids);
    if(!r.c || !r.l || !r.bulk || !r.csv || !r.blank) throw new Error(JSON.stringify(r));
    return 'client and lead exports carry the column (even before anybody has one); bulk edit offers it on both';
  });
});
