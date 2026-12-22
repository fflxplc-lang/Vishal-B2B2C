/* A 2,328-row client sheet froze the page ("This page isn't responding")
   on the import preview and again on Import: the field list was rebuilt
   for every cell of the sheet, on every redraw. These steps fail on that
   code: they count how many times the field list is built, and time it. */
const {suite} = require('../lib/harness');

suite(async t => {
  let ids;
  await t.step('2,400 clients on file and a 2,328-row sheet: 12 of them changed, the rest the same', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString(), out = [];
      for(let i = 0; i < 2400; i++){
        const c = {id: 'CMS-ZZBIG' + String(i).padStart(5, '0'), cmsName: 'ZZ Big ' + i, pan: 'ZZBIG' + String(i).padStart(4, '0') + 'A',
          mobile: '98' + String(10000000 + i), rmName: currentUser, createdAt: now, createdBy: currentUser, profession: 'Teacher'};
        for(let k = 0; k < 60; k++) c['zzExtra' + k] = 'value ' + k + ' of ' + i;
        initState('CMS', c); DB.clients.push(c); out.push(c.id);
      }
      await save('clients');
      return out;
    });
    return ids.length + ' clients';
  });

  let plan;
  await t.step('the preview is built once per redraw, with the field list made a handful of times, not once per cell', async () => {
    plan = await t.eval(async (ids)=>{
      const rows = [['Client ID', 'CMS Name (Client Name)', 'PAN No.', 'Mobile', 'Profession', 'Email']];
      for(let i = 0; i < 2328; i++) rows.push([ids[i], 'ZZ Big ' + i, 'ZZBIG' + String(i).padStart(4, '0') + 'A', '98' + String(10000000 + i),
        i % 200 === 0 ? 'Doctor' : 'Teacher', '']);
      const file = new File([xlsxWrite([{name: 'Clients', rows}])], 'ZZ_big_sheet.xlsx',
        {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      navigate('settings', 'importback'); await new Promise(z=>setTimeout(z, 300));
      let fieldLists = 0; const orig = window.bulkFieldsFor;
      window.bulkFieldsFor = function(){ fieldLists++; return orig.apply(this, arguments); };
      let t0 = performance.now();
      await mapImpLoad(file, 'clients');
      const loadMs = Math.round(performance.now() - t0);
      const loadLists = fieldLists;
      fieldLists = 0; t0 = performance.now();
      render();
      const redrawMs = Math.round(performance.now() - t0), redrawLists = fieldLists;
      window.bulkFieldsFor = orig;
      const p = mapImpBuild();
      return {loadMs, loadLists, redrawMs, redrawLists, update: p.update, same: p.same, add: p.add, conflict: p.conflict,
        shown: !!document.querySelector('#mapImpConflicts') || /What would happen/.test(document.body.textContent)};
    }, ids);
    const bad = [];
    if(plan.update !== 12 || plan.same !== 2316 || plan.add || plan.conflict) bad.push('verdicts: ' + JSON.stringify(plan));
    if(!plan.shown) bad.push('the preview is not on the page');
    if(plan.redrawLists > 20) bad.push('one redraw built the field list ' + plan.redrawLists + ' times');
    if(plan.redrawMs > 1500) bad.push('one redraw took ' + plan.redrawMs + ' ms');
    if(bad.length) throw new Error(bad.join(' | '));
    return '12 updates, 2316 up to date · load ' + plan.loadMs + ' ms · a redraw ' + plan.redrawMs + ' ms, field list built '
      + plan.redrawLists + ' time(s)';
  });

  await t.step('Import writes the 12 changes, and only those, without holding the page', async () => {
    const r = await t.eval(async (ids)=>{
      window.confirm = ()=>true;
      const t0 = performance.now();
      await mapImpApply();
      const ms = Math.round(performance.now() - t0);
      await new Promise(z=>setTimeout(z, 300));
      const live = DB.clients.filter(c=>!c.deletedAt && /^CMS-ZZBIG/.test(c.id));
      return {ms, total: live.length, nashik: live.filter(c=>c.profession === 'Doctor').map(c=>c.id),
        extraKept: live.every(c=>c.zzExtra7 === 'value 7 of ' + Number(c.id.slice(9)))};
    }, ids);
    const want = ids.filter((_, i)=>i < 2328 && i % 200 === 0);
    const bad = [];
    if(r.total !== 2400) bad.push('client count ' + r.total);
    if(r.nashik.sort().join() !== want.sort().join()) bad.push('updated: ' + r.nashik.length + ' ' + r.nashik.slice(0, 3));
    if(!r.extraKept) bad.push('a field the sheet does not carry changed');
    if(r.ms > 3000) bad.push('Import took ' + r.ms + ' ms');
    if(bad.length) throw new Error(bad.join(' | '));
    return '12 professions changed, nothing else · ' + r.ms + ' ms';
  });
});
