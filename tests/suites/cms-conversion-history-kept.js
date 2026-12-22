// A client converted to RMS lost the conversion from their stage history (reported 14-12-2026: converted
// today, in RMS, but not in the CMS → RMS conversions report). A save from a page that had not seen the
// conversion kept the stage (a finished journey is not reopened) but replaced the stage history with the
// page's, which had no conversion in it; and a page that held an unsaved history entry of its own kept its
// older copy over a colleague's newer one. A stage history is only ever added to now, and the conversions
// lost this way are put back at start from the client's activity log.
const {suite} = require('../lib/harness');
const {spawn} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
suite(async t => {
  await t.home();
  const T0 = '2026-12-14T07:00:00.000Z', T1 = '2026-12-14T07:10:00.000Z', T2 = '2026-12-14T07:17:00.000Z', T3 = '2026-12-14T07:20:00.000Z';
  await t.step('setup: a client converted at 12:47 IST', async () => {
    await t.eval(async (a)=>{
      const c = {id: 'CMS-ZZK1', cmsName: 'ZZ Kept HUF', mobile: '9821071549', rmName: currentUser, branch: 'Varanasi', clientCategory: 'A', createdAt: a.T0,
        cmsStage: 'convertedToRMS', notes: [{id: 'N1', text: 'ZZ note', at: a.T0}],
        blueprintHistory: [{state: 'clientCreated', at: a.T0, by: currentUser}, {state: 'readyForRMS', at: a.T1, by: currentUser, via: 'ZZ'},
          {state: 'convertedToRMS', at: a.T2, by: currentUser, via: 'Convert to RMS'}]};
      DB.clients.push(c); await save('clients');
    }, {T0, T1, T2});
  });
  const put = (changes) => t.eval(async (ch)=>{
    const r = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
      body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: ch, removed: []}})});
    const c = (await sget('clients', null) || []).find(x=>x && x.id === 'CMS-ZZK1') || {};
    return {status: r.status, stage: c.cmsStage, hist: (c.blueprintHistory || []).map(e=>e.state + '@' + e.at), notes: (c.notes || []).length};
  }, changes);
  const older = [{state: 'clientCreated', at: T0, by: 'x'}, {state: 'readyForRMS', at: T1, by: 'x', via: 'ZZ'}];
  await t.step('a page that never saw the conversion: stage and history stay', async () => {
    const r = await t.eval(()=>DB.clients.find(c=>c.id === 'CMS-ZZK1').blueprintHistory);
    const stale = r.slice(0, 2);
    const got = await put([{id: 'CMS-ZZK1', set: {cmsStage: 'readyForRMS', blueprintHistory: stale.concat([{state: 'loginCredentials', at: T3, by: 'x', via: 'stale'}])},
      unset: [], base: {cmsStage: 'readyForRMS', blueprintHistory: stale}, baseHas: ['cmsStage', 'blueprintHistory']}]);
    if(got.stage !== 'convertedToRMS') throw new Error('stage ' + JSON.stringify(got));
    if(!got.hist.some(h=>h.startsWith('convertedToRMS@'))) throw new Error('conversion lost: ' + JSON.stringify(got));
    if(got.hist.some(h=>h.startsWith('loginCredentials@'))) throw new Error('the held move went into the history: ' + JSON.stringify(got));
  });
  await t.step('a page that kept its own older copy: both its entry and the conversion stay', async () => {
    const r = await t.eval(()=>DB.clients.find(c=>c.id === 'CMS-ZZK1').blueprintHistory);
    const mine = r.slice(0, 2).concat([{state: 'convertedToRMS', at: T3, by: 'y', via: 'ZZ own note'}]);
    const got = await put([{id: 'CMS-ZZK1', set: {blueprintHistory: mine}, unset: [], base: {blueprintHistory: r}, baseHas: ['blueprintHistory']}]);
    if(!got.hist.includes('convertedToRMS@' + T2) || !got.hist.includes('convertedToRMS@' + T3)) throw new Error(JSON.stringify(got));
  });
  await t.step('a note taken out on purpose still goes', async () => {
    const got = await put([{id: 'CMS-ZZK1', set: {notes: []}, unset: [], base: {notes: [{id: 'N1', text: 'ZZ note', at: T0}]}, baseHas: ['notes']}]);
    if(got.notes !== 0) throw new Error('notes ' + JSON.stringify(got));
  });
  await t.step('the page merges a colleague\'s history with its own unsaved entry', async () => {
    const r = await t.eval((a)=>{
      const base = {id: 'X1', cmsStage: 'readyForRMS', blueprintHistory: [{state: 'readyForRMS', at: a.T1}]};
      const L = {id: 'X1', cmsStage: 'readyForRMS', blueprintHistory: base.blueprintHistory.concat([{state: 'readyForRMS', at: a.T3, via: 'mine'}])};
      const s = {id: 'X1', cmsStage: 'convertedToRMS', blueprintHistory: base.blueprintHistory.concat([{state: 'convertedToRMS', at: a.T2}])};
      const cur = [L];
      storeMergeIncoming(cur, {kind: 'rows', map: new Map([['X1', JSON.stringify(base)]])}, [s], 'clients');
      return cur[0].blueprintHistory.map(e=>e.state + '@' + e.at);
    }, {T1, T2, T3});
    if(!r.includes('convertedToRMS@' + T2)) throw new Error('colleague\'s conversion dropped: ' + JSON.stringify(r));
  });
  await t.step('at start, a conversion lost this way is put back from the activity log', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzconv-'));
    const clients = [
      {id: 'CMS-ZZR1', cmsName: 'ZZ Restore', cmsStage: 'convertedToRMS', blueprintHistory: [{state: 'clientCreated', at: T0, by: 'USR-A'}, {state: 'readyForRMS', at: T1, by: 'USR-A'}]},
      {id: 'CMS-ZZR2', cmsName: 'ZZ No line', cmsStage: 'convertedToRMS', blueprintHistory: [{state: 'clientCreated', at: T0, by: 'USR-A'}]},
      {id: 'CMS-ZZR3', cmsName: 'ZZ Fine', cmsStage: 'convertedToRMS', blueprintHistory: [{state: 'convertedToRMS', at: T1, by: 'USR-A'}]}];
    const audit = [
      {id: 'AUD-1', at: T2, by: 'USR-A', module: 'CMS', recordId: 'CMS-ZZR1', action: 'Stage Change', details: [{field: 'stage', oldValue: 'Ready for RMS', newValue: 'Converted to RMS'}]},
      {id: 'AUD-2', at: '2026-12-14T07:17:03.000Z', by: 'USR-A', module: 'CMS', recordId: 'CMS-ZZR1', action: 'Converted to RMS', details: []},
      {id: 'AUD-3', at: T2, by: 'USR-A', module: 'CMS', recordId: 'CMS-ZZR3', action: 'Stage Change', details: [{field: 'stage', oldValue: 'x', newValue: 'Converted to RMS'}]}];
    const file = path.join(dir, 'data.json');
    fs.writeFileSync(file, JSON.stringify({clients: JSON.stringify(clients), auditLog: JSON.stringify(audit)}));
    const port = Number(process.env.BOSS_PORT) + 7;
    const srv = spawn(process.execPath, ['server.js'], {cwd: path.join(__dirname, '..', '..'), env: Object.assign({}, process.env, {PORT: String(port), CRM_DB_FILE: file,
      CRM_USERS_DB: path.join(dir, 'users.db'), CRM_CONNECTIONS_FILE: path.join(dir, 'c.json'), CRM_REMINDERS: 'manual', RIA_ENGINE_TOKEN: '', RIA_ENGINE_PORT: String(port + 400)}), stdio: ['ignore', 'pipe', 'pipe']});
    let log = ''; srv.stdout.on('data', d=>log += d); srv.stderr.on('data', d=>log += d);
    try {
      const up = async () => { for(let i = 0; i < 100; i++){ const ok = await new Promise(r=>http.get('http://127.0.0.1:' + port + '/api/health', x=>{ x.resume(); r(x.statusCode === 200); }).on('error', ()=>r(false))); if(ok) return true; await new Promise(z=>setTimeout(z, 150)); } return false; };
      if(!(await up())) throw new Error('second server did not start: ' + log.slice(-500));
      await new Promise(z=>setTimeout(z, 1500));
    } finally { srv.kill(); await new Promise(z=>setTimeout(z, 500)); }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const got = JSON.parse(data.clients);
    const h = id => (got.find(c=>c.id === id).blueprintHistory || []);
    const r1 = h('CMS-ZZR1').filter(e=>e.state === 'convertedToRMS');
    if(r1.length !== 1 || r1[0].at !== T2 || r1[0].by !== 'USR-A' || !r1[0].restored) throw new Error('ZZR1: ' + JSON.stringify(h('CMS-ZZR1')) + ' ' + log.slice(-300));
    if(h('CMS-ZZR2').some(e=>e.state === 'convertedToRMS')) throw new Error('ZZR2 made up');
    if(h('CMS-ZZR3').length !== 1) throw new Error('ZZR3 touched');
    if(!/put back on the stage history of 1 client/.test(log)) throw new Error('log: ' + log.slice(-300));
    fs.rmSync(dir, {recursive: true, force: true});
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
