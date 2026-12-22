// Asked 21-12-2026: "if at the merging time one is converted CMS to RMS, then after merging it is also converted".
// A client converted on 15 Dec was merged with a duplicate standing at Documents Verification; afterwards the
// client stood at the duplicate's step with "Converted to RMS" on its timeline. The merge chose the furthest
// stage, but the save was refused when this page's last-known copy of the record was a step behind the server's,
// and the joined timeline put the duplicate's newer early steps after the conversion.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const make = (tag) => t.eval(async (tag)=>{
    const pan = 'ZZMG' + tag + Math.floor(Math.random() * 900 + 100) + 'Q';
    const mob = '98201' + Math.floor(Math.random() * 90000 + 10000);
    const conv = {id: uid('CMS'), cmsName: 'ZZ Merge Conv ' + tag, pan, mobile: mob, rmName: currentUser, createdAt: '2026-12-01T05:00:00.000Z',
      cmsStage: 'convertedToRMS', blueprintHistory: [{state: 'clientCreated', at: '2026-12-01T05:00:00.000Z', by: currentUser},
        {state: 'readyForRMS', at: '2026-12-14T05:00:00.000Z', by: currentUser}, {state: 'convertedToRMS', at: '2026-12-15T06:14:00.000Z', by: currentUser, via: 'Convert to RMS'}]};
    const docs = {id: uid('CMS'), cmsName: 'ZZ Merge Docs ' + tag, pan, mobile: mob, rmName: currentUser, createdAt: '2026-12-18T05:00:00.000Z',
      cmsStage: 'docsVerification', blueprintHistory: [{state: 'clientCreated', at: '2026-12-18T05:00:00.000Z', by: currentUser},
        {state: 'docsVerification', at: '2026-12-19T05:00:00.000Z', by: currentUser}]};
    DB.clients.push(conv, docs); await save('clients');
    return {conv: conv.id, docs: docs.id};
  }, tag);
  const after = (id) => t.eval(async (id)=>{
    const s = (await sgetPeek('clients', [])).find(x=>x.id === id) || {};
    const h = (s.blueprintHistory || []).slice().sort((a, b)=>String(a.at).localeCompare(String(b.at)));
    return {stage: s.cmsStage, screen: (DB.clients.find(x=>x.id === id) || {}).cmsStage, last: (h[h.length - 1] || {}).state};
  }, id);
  await t.step('the duplicate at Documents Verification as master: the client is converted, the timeline ends there', async () => {
    const ids = await make('A');
    await t.eval(async (ids)=>{ await cmMerge(ids.docs, [ids.docs, ids.conv], {}); }, ids);
    const r = await after(ids.docs);
    if(r.stage !== 'convertedToRMS' || r.screen !== 'convertedToRMS' || r.last !== 'convertedToRMS') throw new Error(JSON.stringify(r));
    return JSON.stringify(r);
  });
  await t.step('merged from a page a step behind the server: still converted', async () => {
    const ids = await make('B');
    const r0 = await t.eval(async (ids)=>{
      window.__liveBusyWas = liveBusy; liveBusy = () => true;               // this page does not take the colleague's move in
      const srv = (await sgetPeek('clients', [])).find(x=>x.id === ids.docs);
      const h = srv.blueprintHistory.concat([{state: 'kycStage', at: '2026-12-20T22:24:26.000Z', by: 'USR-ZZCOLLEAGUE', via: 'ZZ colleague'}]);
      const res = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.docs, set: {cmsStage: 'kycStage', blueprintHistory: h}, unset: [],
          base: {cmsStage: 'docsVerification', blueprintHistory: srv.blueprintHistory}, baseHas: ['cmsStage', 'blueprintHistory']}]}})});
      return {status: res.status, here: DB.clients.find(x=>x.id === ids.docs).cmsStage};
    }, ids);
    if(r0.here !== 'docsVerification') return 'skipped: the page took the move in (' + JSON.stringify(r0) + ')';
    await t.eval(async (ids)=>{ try { await cmMerge(ids.docs, [ids.docs, ids.conv], {}); } finally { liveBusy = window.__liveBusyWas; } }, ids);
    const r = await after(ids.docs);
    if(r.stage !== 'convertedToRMS' || r.last !== 'convertedToRMS') throw new Error('after the merge: ' + JSON.stringify(r));
    return JSON.stringify(r);
  });
  await t.step('the server: a stage move whose history ends in it, newer than anything on file, stands; an older one does not', async () => {
    const ids = await make('C');
    const r = await t.eval(async (ids)=>{
      const srv = (await sgetPeek('clients', [])).find(x=>x.id === ids.docs);
      const put = (stage, at) => fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', force: true, adds: [], removed: [], changes: [{id: ids.docs, set: {cmsStage: stage, blueprintHistory: srv.blueprintHistory.concat([{state: stage, at, by: 'x'}])}, unset: [],
          base: {cmsStage: 'cifStage', blueprintHistory: srv.blueprintHistory}, baseHas: ['cmsStage', 'blueprintHistory']}]}})});
      await put('cifReceived', '2026-12-18T06:00:00.000Z');                  // older than the last entry on file
      const a = (await sgetPeek('clients', [])).find(x=>x.id === ids.docs).cmsStage;
      const res = await put('kycStage', '2026-12-21T06:00:00.000Z');
      const b = (await sgetPeek('clients', [])).find(x=>x.id === ids.docs).cmsStage;
      return {a, b, why: res.status + ' ' + (await res.text()).slice(0, 300)};
    }, ids);
    if(r.a !== 'docsVerification' || r.b !== 'kycStage') throw new Error(JSON.stringify(r));
  });
});
