/* THE FIRM'S OWN CLIENT ID (02-12-2026).

   Add New Client takes an optional Client ID; left empty, BOSS numbers the
   client as before. The CMS bulk upload can keep the sheet's Client ID for
   new clients when "keep my own client IDs" is chosen: a Client ID BOSS does
   not have becomes a new client under that ID, unless its PAN or mobile is
   already somebody's. A bad or taken ID is refused, saying why. */
const {suite} = require('../lib/harness');

const FEED = `async (srcId, rows, own) => {
  window._mapImpSrc = srcId;
  const bytes = xlsxWrite([{name:'Sheet1', rows}]);
  const file = new File([bytes], 'clients.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const inp = document.createElement('input');
  Object.defineProperty(inp, 'files', {value: [file]});
  await mapImpPick(inp);
  if(own !== undefined) mapImpSetOwnIds(own);
  return mapImpBuild();
}`;

suite(async t => {
  await t.home();

  await t.step('Add New Client: an own Client ID is kept; a taken or bad one is refused; empty is numbered by BOSS', async () => {
    const r = await t.eval(async () => {
      const said = []; window.alert = m => said.push(m);
      const add = async (own, name, mobile) => {
        openClientForm('');
        document.getElementById('f_ownClientId').value = own;
        document.getElementById('f_cmsName').value = name;
        const mob = document.getElementById('f_mobile'); if(mob) mob.value = mobile;
        // Whatever else the form requires, given its first choice.
        (window._cmsForm.fields || []).filter(f => f.req).forEach(f => { const el = document.getElementById('f_' + f.k);
          if(el && !el.value){ if(el.tagName === 'SELECT'){ const o = [...el.options].find(x => x.value); if(o) el.value = o.value; } else if(f.t === 'date') el.value = '2026-12-01'; else el.value = 'x'; } });
        await saveClient('');
        closeModal();
        return (DB.clients.find(c => c.cmsName === name) || {}).id || '';
      };
      const a = await add('FLX-C-0001', 'ZZ Own Id A', '9800008801');
      const b = await add('flx-c-0001', 'ZZ Own Id B', '9800008802');
      const c = await add('BAD ID', 'ZZ Own Id C', '9800008803');
      const d = await add('', 'ZZ Own Id D', '9800008804');
      return {a, b, c, d, said};
    });
    const bad = [];
    if(r.a !== 'FLX-C-0001') bad.push('own id ' + r.a);
    if(r.b || !r.said.some(m => /already/.test(m))) bad.push('taken id ' + JSON.stringify([r.b, r.said]));
    if(r.c || !r.said.some(m => /only use letters/.test(m))) bad.push('bad id ' + r.c);
    if(!/^CMS/.test(r.d)) bad.push('empty → ' + r.d);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'FLX-C-0001 kept; flx-c-0001 refused (taken); "BAD ID" refused; empty → ' + r.d;
  });

  await t.step('bulk upload: with "keep my own client IDs", new Client IDs make new clients under them', async () => {
    const r = await t.eval(async (FEED) => {
      window.confirm = () => true;
      const rows = [['Client ID', 'CMS Name (Client Name)', 'Mobile', 'PAN No.'],
        ['FA-CL-101', 'ZZ Sheet One', '9800008811', 'ZZSHO1234F'],
        ['FA-CL-102', 'ZZ Sheet Two', '9800008812', 'ZZSHT1234F'],
        ['FA-CL-103', 'ZZ Sheet Dup', '9800008801', ''],
        ['FA-CL-102', 'ZZ Sheet Again', '9800008813', 'ZZSHA1234F']];
      const off = await eval('(' + FEED + ')')('clients', rows, false);
      const offV = off.rows.map(x => x.verdict);
      const plan = await eval('(' + FEED + ')')('clients', rows, true);
      const v = plan.rows.map(x => ({v: x.verdict, note: x.note}));
      const optionShown = mapImp.ownIds === true;
      await mapImpApply();
      const clients = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value);
      const ids = clients.filter(c => /^ZZ Sheet /.test(c.cmsName || '')).map(c => c.id + '=' + c.cmsName).sort();
      return {offV, v, optionShown, ids};
    }, FEED);
    const bad = [];
    if(r.offV.slice(0, 2).join() !== 'conflict,conflict') bad.push('off ' + r.offV);
    if(!r.optionShown) bad.push('the option is not set');
    if(r.v[0].v !== 'add' || r.v[1].v !== 'add' || r.v[2].v !== 'conflict' || !/already CMS|already FLX-C-0001/.test(r.v[2].note) || r.v[3].v !== 'skip') bad.push('plan ' + JSON.stringify(r.v));
    if(r.ids.join() !== 'FA-CL-101=ZZ Sheet One,FA-CL-102=ZZ Sheet Two') bad.push('written ' + r.ids);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'held back by default; with the option, FA-CL-101 and FA-CL-102 added under their own IDs; a known mobile held back; the repeated ID skipped';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
