// Reported 21-12-2026: "the process is again go back in previous step". A client's timeline said Converted to
// RMS (15 Dec) while the client stood at an earlier step and was then worked on from there. Two ways a stage
// history could say a stage the client was not at:
//  1. a stage move the server refused (the page's last-known stage was not the one on file) still took the
//     page's stage history, with the entry for the move that was not made;
//  2. "Undo this change" put a stage back on its own, while its history (changed since) stayed — and could take
//     a client off Converted to RMS.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const T0 = '2026-12-10T05:00:00.000Z', T1 = '2026-12-12T05:00:00.000Z', T2 = '2026-12-15T06:14:00.000Z', T3 = '2026-12-16T06:00:00.000Z';
  const hist = [{state: 'clientCreated', at: T0, by: 'x'}, {state: 'readyForRMS', at: T1, by: 'x', via: 'ZZ'}];
  await t.step('setup: a client at Ready for RMS', async () => {
    await t.eval(async (a)=>{
      DB.clients.push({id: 'CMS-ZZSH1', cmsName: 'ZZ Stage History', mobile: '9821071550', rmName: currentUser, branch: 'Varanasi',
        clientCategory: 'A', createdAt: a.T0, cmsStage: 'readyForRMS', blueprintHistory: a.hist});
      await save('clients');
    }, {T0, hist});
  });
  const put = (changes) => t.eval(async (ch)=>{
    const r = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
      body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: ch, removed: []}})});
    const c = (await sgetPeek('clients', null) || []).find(x=>x && x.id === 'CMS-ZZSH1') || {};
    return {status: r.status, stage: c.cmsStage, hist: (c.blueprintHistory || []).map(e=>e.state + '@' + e.at)};
  }, changes);
  await t.step('a refused move (stale last-known stage) leaves no entry for it in the stage history', async () => {
    t.expectConsole(/409/);   // the refusal is the server's answer to this save (FINOWISE's copy expected it only from the undo step)
    const got = await put([{id: 'CMS-ZZSH1', set: {cmsStage: 'convertedToRMS', blueprintHistory: hist.concat([{state: 'convertedToRMS', at: T2, by: 'y', via: 'Convert to RMS'}])},
      unset: [], base: {cmsStage: 'docsVerification', blueprintHistory: hist}, baseHas: ['cmsStage', 'blueprintHistory']}]);
    if(got.stage !== 'readyForRMS') throw new Error('stage moved: ' + JSON.stringify(got));
    if(got.hist.some(h=>h.startsWith('convertedToRMS@'))) throw new Error('the timeline says Converted to RMS, the client is at ' + got.stage + ': ' + JSON.stringify(got.hist));
    return 'stage ' + got.stage + ', history ' + got.hist.length + ' entries';
  });
  await t.step('a real move from the stage on file still goes through, with its history', async () => {
    const got = await put([{id: 'CMS-ZZSH1', set: {cmsStage: 'convertedToRMS', blueprintHistory: hist.concat([{state: 'convertedToRMS', at: T2, by: 'y', via: 'Convert to RMS'}])},
      unset: [], base: {cmsStage: 'readyForRMS', blueprintHistory: hist}, baseHas: ['cmsStage', 'blueprintHistory']}]);
    if(got.stage !== 'convertedToRMS' || !got.hist.includes('convertedToRMS@' + T2)) throw new Error(JSON.stringify(got));
  });
  await t.step('Undo never takes a client off Converted to RMS, nor puts a stage back without its history', async () => {
    t.expectConsole(/409/);
    const r = await t.eval(async (a)=>{
      // a later history entry (a note on the stage) so the conversion's history is no longer what is on file
      const c = DB.clients.find(x=>x.id === 'CMS-ZZSH1');
      await new Promise(z=>setTimeout(z, 300));
      const d = await vhApi('/api/history?key=clients&id=CMS-ZZSH1');
      const conv = d.entries.find(e=>e.op === 'update' && e.after && e.after.cmsStage === 'convertedToRMS');
      if(!conv) return {err: 'no history line for the conversion'};
      let msg;
      try { await vhApi('/api/history/undo', {method: 'POST', body: JSON.stringify({hid: conv.hid})}); msg = 'accepted'; } catch(e){ msg = e.message; }
      const s = (await sgetPeek('clients', null) || []).find(x=>x && x.id === 'CMS-ZZSH1') || {};
      return {msg, stage: s.cmsStage, hist: (s.blueprintHistory || []).map(e=>e.state)};
    }, {T3});
    if(r.err) throw new Error(r.err);
    if(r.stage !== 'convertedToRMS') throw new Error('undo took the client off Converted to RMS: ' + JSON.stringify(r));
    const last = r.hist[r.hist.length - 1];
    if(last !== r.stage) throw new Error('stage and history disagree: ' + JSON.stringify(r));
    return 'refused: ' + String(r.msg).slice(0, 80);
  });
});
