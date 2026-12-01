/* A CLIENT CONVERTED TO RMS STAYS CONVERTED WHEN THEIR PORTFOLIO IS UPLOADED (19-11-2026).

   Reported: a client converted to RMS "started the whole CMS journey again"
   after their portfolio was uploaded. The platform upload matched report
   rows by PAN or by the spelling of the name, never by the client's code; a
   report naming them by code and spelling the name another way made a new
   client, who began at the first CMS step. Now the client's code (UCC /
   client code, and any code an earlier upload put to them) finds them, and
   merging such a copy back keeps the stage furthest along. */
const {suite} = require('../lib/harness');
const {xlsx} = require('../lib/xlsx-write');
const fs = require('fs'), os = require('os'), path = require('path');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bosscsu-'));
const FILE = path.join(DIR, 'ZZ_Sharma_Current_Portfolio.xlsx');
fs.writeFileSync(FILE, xlsx('Current Portfolio', [
  ['NAME: ZZ ABHI SHARMA (ZZABH2087L)', '', '', 'Investment Report as on 19-Nov-2026'],
  ['Scheme Name', 'Folio No', 'Start Date', 'Units', 'Average NAV', 'Inv. Cost', 'Current Value'],
  ['ZZ Small Cap Fund Reg Gr', '7771', '12-01-2026', '614.097', '9.7704', '6000', '6736'],
]));
suite(async t => {
  await t.home();
  let cid;
  await t.step('a client walked through CMS to Converted to RMS', async () => {
    cid = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ ABHI SHARMA', pan: 'ZZABH2087L', mobile: '9920320980', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      c.cmsStage = 'convertedToRMS'; c.blueprintHistory.push({state: 'convertedToRMS', at: new Date().toISOString(), by: currentUser});
      await save('clients');
      return c.id;
    });
    return cid;
  });
  await t.step('upload from the client page: the stage stays Converted to RMS', async () => {
    await t.eval((cid)=>{ navigate('cms', cid); cwiOpen(cid); }, cid); await t.wait(150);
    await t.eval(()=>{ document.getElementById('cwiPlatform').value = 'mf-finowise'; cwi.platformId = 'mf-finowise'; document.getElementById('cwiKind').value = 'aum'; cwi.kind = 'aum'; });
    await t.page.setInputFiles('#cwiFile', FILE);
    await t.eval(async ()=>{ await cwiRead(); });
    for(let i = 0; i < 40; i++){ const s = await t.eval(()=>cwi && !cwi.busy ? cwi.step : 'busy'); if(s !== 'busy') break; await t.wait(150); }
    await t.eval(()=>{ if(cwi.needsChoice){ cwi.confirm = true; cwiDraw(); } });
    const r = await t.eval(async (cid)=>{
      await cwiImport(); await new Promise(z=>setTimeout(z, 400)); cwiClose(); await new Promise(z=>setTimeout(z, 600));
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === cid);
      const loc = DB.clients.find(x=>x.id === cid);
      return {srv: srv.cmsStage, loc: loc.cmsStage, step: (document.getElementById('content').innerText.match(/Converted to RMS|Select Product|Client Created/g) || []).slice(0, 3)};
    }, cid);
    if(r.srv !== 'convertedToRMS' || r.loc !== 'convertedToRMS') throw new Error(JSON.stringify(r));
    return JSON.stringify(r);
  });
  await t.step('a platform report naming them by code, the name spelt another way, no PAN: lands on them, no new client', async () => {
    const r = await t.eval(async (cid)=>{
      const c = DB.clients.find(x=>x.id === cid); c.uccNo = 'ABHISHEKS'; await save('clients');
      const before = DB.clients.filter(x=>!x.deletedAt).length;
      const rows = [{client_name: 'SHARMA ABHISHEK S', client_id: 'ABHISHEKS'}];
      const res = await maApplyClients(rows, {create: true, overwrite: false, rm: '', platform: 'Finowise', file: 'zz.xlsx'});
      return {created: res.created, n: DB.clients.filter(x=>!x.deletedAt).length - before, to: rows[0].cid, stage: c.cmsStage};
    }, cid);
    if(r.created.length || r.n || r.to !== cid || r.stage !== 'convertedToRMS') throw new Error(JSON.stringify(r));
    return 'matched by the client code; no second client; still Converted to RMS';
  });

  await t.step('a code an earlier upload put to them finds them too, though it is not on their record', async () => {
    const r = await t.eval(async (cid)=>{
      const live = DB.clients.filter(x=>!x.deletedAt);
      await maCreateUpload({uploadType: 'client', clientName: 'ZZ ABHI SHARMA', clientId: cid, platform: 'NJ', product: 'MF', kind: 'aum', batchId: 'ZZB-' + Date.now(),
        file: 'zz-nj.xlsx', status: 'Processed', rows: [{client_name: 'ZZ ABHI SHARMA', client_id: 'NJ778812', cid, security_name: 'ZZ Fund', current_value: 1000, invested: 900}]});
      const m = impMatchClient({name: 'A SHARMA', code: 'NJ778812'}, live, impClientIndex(live));
      const other = impMatchClient({name: 'Somebody Else', code: 'NJ000001'}, live, impClientIndex(live));
      return {m: m.clientId, how: m.how, other: other.how};
    }, cid);
    if(r.m !== cid || r.how !== 'code' || r.other !== 'new') throw new Error(JSON.stringify(r));
    return 'NJ778812 (from an earlier NJ upload) → this client; an unknown code is still a new client';
  });

  await t.step('merging a copy made earlier keeps the stage furthest along, whichever is kept as master', async () => {
    const r = await t.eval(async (cid)=>{
      const dup = {id: uid('CMS'), cmsName: 'SHARMA ABHISHEK S', createdAt: new Date().toISOString(), createdVia: 'Platform upload · Finowise'};
      initState('CMS', dup); DB.clients.push(dup); await save('clients');
      const plan = cmPlan(dup.id, [dup.id, cid], {});
      return {stage: plan.out.cmsStage, hist: plan.out.blueprintHistory.map(h=>h.state)};
    }, cid);
    if(r.stage !== 'convertedToRMS' || r.hist.indexOf('convertedToRMS') < 0) throw new Error(JSON.stringify(r));
    return 'merged into the upload\'s copy: Converted to RMS, with its history';
  });

  await t.step('a save that would blank the stage leaves it as it is', async () => {
    const r = await t.eval(async (cid)=>{
      await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-old'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: cid, set: {city: 'ZZ Vashi'}, unset: ['cmsStage'], base: {}, baseHas: []}]}})});
      return JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === cid);
    }, cid);
    if(r.cmsStage !== 'convertedToRMS' || r.city !== 'ZZ Vashi') throw new Error(JSON.stringify({stage: r.cmsStage, city: r.city}));
    return 'the city saved; the stage stayed Converted to RMS';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
