/* THE SERVER AT THE LIVE SHAPE, WITH PEOPLE WORKING ON IT (15-12-2026). Synthetic data only.

   boss.finowise.com (public /api/load-stats, 15-12-2026): 195 MB in 5,201 stores — auditLog 17.7 MB,
   communications 13.3, clients 6.0, assetRows.* 5.8, platformSips 5.1, notifications 5.0, team 4.6,
   tasks 3.4, docSubmissions 2.8, workActivities 2.7, hrAttendance 2.3, docLinks 1.4, platformHoldings 1.4,
   uploaded files kept in the store (assetFile.*) — and from outside, /api/health unanswered for 10–13 s
   every 15–20 s. This builds a store of that shape, signs in N people (RMs, "own" scope, plus admins),
   keeps each one's live stream open and does what their tab does when a change is announced (reads the
   changed stores again), while each saves something every few seconds — and records every stall of the
   server, with a CPU profile of the run.
   Usage:  node tests/perf/live-shape-bench.js [people=20] [seconds=60] [admins=3]
   The profile: CPU_PROF=1 writes tests/.work/perf-live/*.cpuprofile  */
const path = require('path'), fs = require('fs'), crypto = require('crypto'), {spawn, execFileSync} = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const PORT = 3094, WORK = path.join(__dirname, '..', '.work', 'perf-live');
const PEOPLE = Number(process.argv[2] || 20), SECS = Number(process.argv[3] || 60), ADMINS = Number(process.argv[4] || 3);
const pad = (n, w) => String(n).padStart(w, '0');
const now = new Date().toISOString();

function bigStore(){
  const s = {};
  const team = Array.from({length: 120}, (_, i) => ({id: 'USR-P' + pad(i, 3), name: 'Person ' + i, email: 'p' + i + '@perf.test', role: i < ADMINS ? 'Admin' : 'RM',
    status: 'Active', scope: i < ADMINS ? 'all' : 'own', branch: ['Varanasi', 'Mumbai', 'Pune'][i % 3],
    perms: {CMS: {view: 1, edit: 1, changeStage: 1}, LMS: {view: 1, edit: 1}, RMS: {view: 1, edit: 1}, DST: {view: 1, edit: 1}},
    adminFlags: {}, parentUserId: i ? 'USR-P000' : null, createdAt: now, photo: 'data:image/jpeg;base64,' + 'A'.repeat(36000)}));
  const filler = (n, w) => Object.fromEntries(Array.from({length: n}, (_, k) => ['field' + k, 'value ' + k + ' ' + 'x'.repeat(w || 12)]));
  const clients = Array.from({length: 4500}, (_, i) => Object.assign({id: 'CMS-P' + pad(i, 5), cmsName: 'Client ' + i, rmName: team[ADMINS + i % (120 - ADMINS)].id,
    branch: team[i % 120].branch, mobile: '98' + pad(i, 8), pan: 'ABCDE' + pad(i, 4) + 'F', cmsStage: 'kycStage', createdAt: now,
    blueprintHistory: [{state: 'clientCreated', at: now, by: 'USR-P001'}, {state: 'kycStage', at: now, by: 'USR-P001'}]}, filler(40)));
  const rmOf = i => team[ADMINS + i % (120 - ADMINS)].id;
  Object.assign(s, {team, clients,
    leads: Array.from({length: 3000}, (_, i) => Object.assign({id: 'LMS-P' + pad(i, 5), firstName: 'Lead', lastName: String(i), assignedTo: rmOf(i), branch: 'Mumbai', mobile: '97' + pad(i, 8), createdAt: now}, filler(15))),
    reviews: Array.from({length: 1000}, (_, i) => Object.assign({id: 'RMS-P' + pad(i, 5), clientId: clients[i].id, reviewType: 'Portfolio Review', meetingDate: '2027-01-15'}, filler(8))),
    tasks: Array.from({length: 8000}, (_, i) => Object.assign({id: 'TSK-P' + pad(i, 5), title: 'Task ' + i, assignTo: rmOf(i), dueDate: '2026-12-01', clientId: clients[i % 4500].id}, filler(10))),
    communications: Array.from({length: 14000}, (_, i) => ({id: 'COM-P' + i, clientId: clients[i % 4500].id, by: rmOf(i), at: now, channel: 'Email', subject: 'About your portfolio ' + i, body: 'Dear client, '.repeat(68)})),
    auditLog: Array.from({length: 70000}, (_, i) => ({id: 'AUD-P' + i, module: 'CMS', recordId: clients[i % 4500].id, action: 'Client Updated', by: rmOf(i), at: now,
      details: [{field: 'city', oldValue: 'Varanasi', newValue: 'Mumbai'}, {field: 'notes', oldValue: '', newValue: 'called, will revert'}]})),
    notifications: Array.from({length: 18000}, (_, i) => ({id: 'N' + i, userId: rmOf(i), title: 'Something happened ' + i, body: 'details '.repeat(25), at: now, read: false})),
    platformSips: Array.from({length: 16000}, (_, i) => ({id: 'SIP-P' + i, clientId: clients[i % 4500].id, scheme: 'Scheme ' + (i % 300), amount: 5000, platform: 'NJ', day: 5, status: 'Active', folio: 'F' + i, extra: 'y'.repeat(150)})),
    platformHoldings: Array.from({length: 5000}, (_, i) => ({id: 'PH-P' + i, clientId: clients[i % 4500].id, scheme: 'Scheme ' + (i % 300), value: 100000, extra: 'y'.repeat(150)})),
    docSubmissions: Array.from({length: 2500}, (_, i) => ({id: 'DS-P' + i, token: 'tok' + i, type: 'CIF', answers: filler(40, 10), submittedAt: now})),
    docLinks: Array.from({length: 4000}, (_, i) => ({id: 'DL-P' + i, token: 'tok' + i, type: 'CIF', recordModule: 'CMS', recordId: clients[i % 4500].id, status: 'Submitted', submittedAt: now, extra: 'y'.repeat(200)})),
    hrAttendance: Array.from({length: 9000}, (_, i) => ({id: 'ATT-P' + i, userId: rmOf(i), date: '2026-11-' + pad(1 + i % 28, 2), sessions: [{in: '09:30', out: '18:30', loc: 'x'.repeat(150)}]})),
    workActivities: Array.from({length: 7000}, (_, i) => Object.assign({id: 'WA-P' + i, userId: rmOf(i), title: 'Block ' + i, date: '2026-12-01', plannedStart: '10:00', plannedEnd: '11:00'}, filler(8))),
    assetUploads: Array.from({length: 1100}, (_, i) => ({id: 'UP-P' + i, platform: 'NJ', fileName: 'f' + i + '.xlsx', uploadedAt: now, rows: 12, extra: 'y'.repeat(800)})),
    config: {branches: ['Varanasi', 'Mumbai', 'Pune'], big: filler(2000, 300)}});
  for(let j = 0; j < 1100; j++) s['assetRows.UP-P' + j] = Array.from({length: 12}, (_, i) => ({cid: clients[(j * 12 + i) % 4500].id, scheme_name: 'Scheme ' + i, folio: 'F' + i,
    current_value: 100000 + i, invested: 90000, units: 12.3, nav: 45.6, platform: 'NJ', product: 'Mutual Fund', extra: 'y'.repeat(200)}));
  for(let j = 0; j < 110; j++) s['assetFile.UP-P' + j] = {name: 'f' + j + '.xlsx', dataUrl: 'data:application/octet-stream;base64,' + 'Q'.repeat(950000)};
  for(let i = 0; i < 2850; i++) s['misc.' + i] = {n: i, text: 'y'.repeat(800)};
  const out = {}; Object.keys(s).forEach(k => { out[k] = JSON.stringify(s[k]); });
  return out;
}

(async () => {
  fs.rmSync(WORK, {recursive: true, force: true}); fs.mkdirSync(WORK, {recursive: true});
  const env = Object.assign({}, process.env, {CRM_USERS_DB: path.join(WORK, 'users.db')});
  const n = PEOPLE;
  const store = bigStore();
  fs.writeFileSync(path.join(WORK, 'data.json'), JSON.stringify(store));
  console.log('store: ' + (fs.statSync(path.join(WORK, 'data.json')).size / 1e6).toFixed(1) + ' MB on disk, ' + Object.keys(store).length + ' keys; ' + n + ' people (' + ADMINS + ' admins), ' + SECS + ' s');
  for(let i = 0; i < n; i++) execFileSync('node', ['scripts/user.js', 'add', 'p' + i + '@perf.test', 'perfpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
  const nodeArgs = process.env.CPU_PROF ? ['--cpu-prof', '--cpu-prof-dir=' + WORK] : process.env.V8_PROF ? ['--prof', '--logfile=' + WORK + '/v8.log', '--no-logfile-per-isolate'] : [];
  const srv = spawn('node', nodeArgs.concat(['-e', "process.on('SIGTERM', () => process.exit(0)); require('./server.js')"]), {cwd: ROOT, env: Object.assign(env, {PORT, CRM_DB_FILE: path.join(WORK, 'data.json'),
    CRM_REMINDERS: process.env.REMINDERS === 'on' ? '' : 'manual', CRM_CONNECTIONS_FILE: path.join(WORK, 'conn.json'), CRM_BUILD_GATE: 'off'}), stdio: ['ignore', 'pipe', 'inherit']});
  srv.stdout.on('data', d => { fs.appendFileSync(path.join(WORK, 'server.out'), d); const t = String(d); if(/stall/.test(t)) process.stdout.write('  server: ' + t.trim() + '\n'); });
  const base = 'http://localhost:' + PORT;
  const tStart = Date.now();
  for(let i = 0; i < 1200; i++){ try { await fetch(base + '/api/health'); break; } catch(e){ await new Promise(r => setTimeout(r, 100)); } }
  console.log('started in ' + ((Date.now() - tStart) / 1000).toFixed(1) + ' s');
  let stop = false;
  const lat = [];
  const watch = (async () => { while(!stop){ const t = Date.now(); try { await fetch(base + '/api/health'); } catch(e){} lat.push(Date.now() - t); await new Promise(r => setTimeout(r, 100)); } })();
  try {
    const signIn = async (email) => {
      const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'email=' + encodeURIComponent(email) + '&password=perfpassword1'});
      return (r.headers.get('set-cookie') || '').split(';')[0];
    };
    const people = [];
    for(let i = 0; i < n; i++) people.push({i, cookie: await signIn('p' + i + '@perf.test'), member: 'USR-P' + pad(i, 3)});
    const H = (c, extra) => Object.assign({Cookie: c, 'Accept-Encoding': 'br, gzip'}, extra || {});
    /* every tab opens BOSS: one batch read of every store */
    const keys = Object.keys(store).filter(k => !/^(assetFile|misc)\./.test(k));
    let t0 = Date.now();
    /* HERD=old|new: everybody opens BOSS at the same moment on a cold server (just restarted), each
       request given up after NGINX_MS like nginx does (504). old: a failed batch is followed by every
       store read on its own (the page before 15-12-2026); new: the batch is asked again after a pause. */
    /* TICK=1: how long one reminder check takes (/api/reminders/run, CRM_REMINDERS=manual), three in a row, at
       10:30 on the day the synthetic tasks and activities are dated. */
    if(process.env.TICK){
      for(let i = 0; i < 3; i++){
        const t = Date.now();
        const r = await fetch(base + '/api/reminders/run', {method: 'POST', headers: H(people[0].cookie, {'Content-Type': 'application/json'}), body: JSON.stringify({at: '2026-12-01T05:00:00.000Z'})});
        await r.text();
        console.log('reminder tick ' + (i + 1) + ': ' + (Date.now() - t) + ' ms (' + r.status + ')');
      }
      stop = true; await watch; srv.kill('SIGTERM'); return;
    }
    /* CLIENTSAVE=1: one person's client saves one after another, nothing else running — what a CIF
       submit or a stage move costs the server (15-12-2026: 1.0–1.7 s each on the live server). */
    if(process.env.CLIENTSAVE){
      for(const who of [people[ADMINS], people[0]]){
        const ms = [];
        for(let k = 0; k < 12; k++){
          const cid = 'CMS-P' + pad(((who.i >= ADMINS ? who.i - ADMINS : who.i) + 117 * k + (who.i < ADMINS ? 2000 : 0)) % 4500, 5);
          const t = Date.now();
          const r = await fetch(base + '/api/storage/clients', {method: 'PUT', headers: H(who.cookie, {'Content-Type': 'application/json'}),
            body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: cid, set: {field1: 'changed ' + t, cifSubmittedAt: new Date().toISOString(),
              blueprintHistory: [{state: 'clientCreated', at: now, by: 'USR-P001'}, {state: 'kycStage', at: now, by: 'USR-P001'}, {state: 'cifStage', at: new Date(t).toISOString(), by: who.member}], cmsStage: 'cifStage'},
              unset: [], base: {field1: 'value 1 xxxxxxxxxxxx', cmsStage: 'kycStage'}, baseHas: ['field1', 'cmsStage', 'cifSubmittedAt']}]}})});
          const txt = await r.text();
          if(r.status !== 200) console.log('  save ' + r.status + ' ' + txt.slice(0, 200));
          ms.push(Date.now() - t);
        }
        console.log((who.i < ADMINS ? 'admin' : 'RM (own)') + ' client saves, ms: ' + ms.join(' '));
      }
      const ls = lat.slice().sort((a, b) => a - b);
      console.log('/api/health meanwhile: median ' + ls[ls.length >> 1] + ' ms, worst ' + ls[ls.length - 1] + ' ms');
      stop = true; await watch; srv.kill('SIGTERM'); await new Promise(r => setTimeout(r, 3000)); return;
    }
    /* CIFSUBMIT=1: clients sending their CIF back on their links (/api/public/patch), one after another. */
    if(process.env.CIFSUBMIT){
      const ms = [];
      for(let k = 0; k < 12; k++){
        const tok = 'tok' + (3000 + k), t = Date.now();
        const r = await fetch(base + '/api/public/patch?token=' + tok, {method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({appends: {docSubmissions: [{id: 'DS-N' + k + '-' + t, token: tok, type: 'CIF', answers: {name: 'ZZ Client', city: 'Varanasi'}, submittedAt: new Date().toISOString(), submittedBy: 'Client'}]}, updates: {}})});
        const txt = await r.text();
        if(r.status !== 200) console.log('  submit ' + r.status + ' ' + txt.slice(0, 200));
        ms.push(Date.now() - t);
      }
      console.log('CIF submits, ms: ' + ms.join(' '));
      const ls = lat.slice().sort((a, b) => a - b);
      console.log('/api/health meanwhile: median ' + ls[ls.length >> 1] + ' ms, worst ' + ls[ls.length - 1] + ' ms');
      stop = true; await watch; srv.kill('SIGTERM'); await new Promise(r => setTimeout(r, 3000)); return;
    }
    if(process.env.HERD){
      const NGINX = Number(process.env.NGINX_MS || 60000), PAR = Number(process.env.PAR || 6);
      const timed = (url, opts) => fetch(url, Object.assign({}, opts, {signal: AbortSignal.timeout(NGINX)})).then(async r => { await r.arrayBuffer(); return r.ok; }).catch(() => false);
      let fails = 0, singles = 0;
      const opened = await Promise.all(people.map(async p => {
        const t = Date.now();
        const batch = () => timed(base + '/api/storage-batch', {method: 'POST', headers: H(p.cookie, {'Content-Type': 'application/json'}), body: JSON.stringify({keys})});
        let ok = await batch();
        if(!ok && process.env.HERD === 'new'){
          for(const w of [3, 6, 12, 20, 30]){ fails++; await new Promise(r => setTimeout(r, w * 1000 * (0.75 + Math.random() * 0.5))); if(await batch()){ ok = true; break; } }
        }
        if(!ok){
          fails++;
          const q = keys.slice();
          await Promise.all(Array.from({length: PAR}, async () => { while(q.length){ const k = q.shift(); singles++; await timed(base + '/api/storage/' + encodeURIComponent(k), {headers: H(p.cookie)}); } }));
        }
        return Date.now() - t;
      }));
      opened.sort((a, b) => a - b);
      const ls = lat.slice().sort((a, b) => a - b);
      console.log('HERD=' + process.env.HERD + ' people ' + n + ': opened median ' + opened[opened.length >> 1] + ' ms, worst ' + opened[opened.length - 1] + ' ms; failed batches ' + fails + ', single reads ' + singles);
      console.log('/api/health during it: median ' + ls[ls.length >> 1] + ' ms, p95 ' + ls[Math.floor(ls.length * 0.95)] + ' ms, worst ' + ls[ls.length - 1] + ' ms');
      try { const st = await (await fetch(base + '/api/load-stats')).json(); console.log('server: ' + JSON.stringify({memoryMB: st.server && st.server.memoryMB, batch: st.batch, worstStall: st.server && st.server.stalls && st.server.stalls.length ? Math.max(...st.server.stalls.map(x => x.ms || 0)) : 0})); } catch(e){}
      stop = true; await watch; srv.kill('SIGTERM'); return;
    }
    const LIVE_DELTA = process.env.LIVE !== 'whole';       // the page since 15-12-2026: re-read only what changed
    const hashOf = t => crypto.createHash('sha1').update(t).digest('base64').slice(0, 27);
    await Promise.all(people.map(async p => { const r = await fetch(base + '/api/storage-batch', {method: 'POST', headers: H(p.cookie, {'Content-Type': 'application/json'}), body: JSON.stringify({keys})});
      const j = await r.json(); p.held = {};
      if(LIVE_DELTA) ['clients', 'tasks', 'notifications', 'communications', 'docLinks', 'team', 'reviews', 'leads'].forEach(k => { if(typeof j.values[k] === 'string') p.held[k] = {h: j.hashes[k], t: j.values[k]}; }); }));
    console.log('everybody opened BOSS: ' + (Date.now() - t0) + ' ms; worst /api/health meanwhile ' + Math.max(0, ...lat) + ' ms');
    lat.length = 0;
    /* each tab's live stream: a change announced is read again, whole (liveFetch) — auditLog by its tail */
    const counts = {reads: 0, readMB: 0, saves: 0, saveMs: []};
    const streams = people.map(p => (async () => {
      const ac = new AbortController(); p.abort = ac;
      try {
        const r = await fetch(base + '/api/events', {headers: H(p.cookie), signal: ac.signal});
        const rd = r.body.getReader(); let buf = '';
        while(!stop){
          const {value, done} = await rd.read(); if(done) break;
          buf += Buffer.from(value).toString();
          let k; while((k = buf.indexOf('\n\n')) >= 0){
            const ev = buf.slice(0, k); buf = buf.slice(k + 2);
            const m = /event: change\ndata: (.*)/.exec(ev); if(!m) continue;
            const j = JSON.parse(m[1]);
            for(const key of j.keys){ if(key === 'auditLog') continue;
              const hd = p.held[key];
              if(LIVE_DELTA && hd){
                const rr = await fetch(base + '/api/storage-batch', {method: 'POST', headers: H(p.cookie, {'Content-Type': 'application/json'}),
                  body: JSON.stringify({keys: [key], have: {[key]: hd.h}, haveLen: {[key]: hd.t.length}, deltas: true})});
                const raw = await rr.text(); counts.reads++; counts.readMB += raw.length / 1e6;
                const j2 = JSON.parse(raw);
                if(j2.values && typeof j2.values[key] === 'string') p.held[key] = {h: j2.hashes[key], t: j2.values[key]};
                else if(j2.tails && j2.tails[key]) p.held[key] = {h: j2.hashes[key], t: hd.t.slice(0, -1) + j2.tails[key]};
                else if(j2.deltas && j2.deltas[key]){
                  const d = j2.deltas[key], list = JSON.parse(hd.t), out = new Set(d.removed.map(String)); d.put.forEach(x => out.add(String(x[1].id)));
                  const kept = list.filter(r => !out.has(String(r.id))); d.put.slice().sort((a, b) => a[0] - b[0]).forEach(x => kept.splice(x[0], 0, x[1]));
                  const t = JSON.stringify(kept); if(hashOf(t) !== j2.hashes[key]) counts.bad = (counts.bad || 0) + 1; p.held[key] = {h: j2.hashes[key], t};
                }
                continue;
              }
              const rr = await fetch(base + '/api/storage/' + encodeURIComponent(key), {headers: H(p.cookie)}); const b = await rr.arrayBuffer();
              counts.reads++; counts.readMB += b.byteLength / 1e6; }
          }
        }
      } catch(e){ /* aborted */ }
    })());
    /* and each person saves something every few seconds: one field on one of their clients, a task, an audit line */
    const workers = people.map(p => (async () => {
      let k = 0;
      while(!stop){
        await new Promise(r => setTimeout(r, 4000 + Math.random() * 8000));
        if(stop) break;
        const cid = 'CMS-P' + pad(((p.i >= ADMINS ? p.i - ADMINS : p.i) + 117 * (k++ % 38)) % 4500, 5);   // one of their own clients
        const t = Date.now();
        const kind = k % 3;
        const body = kind === 0 ? {key: 'clients', patch: {kind: 'rows', adds: [], changes: [{id: cid, set: {field1: 'changed ' + t}, unset: [], base: {field1: 'value 1 xxxxxxxxxxxx'}, baseHas: ['field1']}], removed: []}}
          : kind === 1 ? {key: 'tasks', patch: {kind: 'rows', adds: [{id: 'TSK-N' + crypto.randomBytes(5).toString('hex'), title: 'New', assignTo: p.member, dueDate: '2026-12-20'}], changes: [], removed: []}}
          : {key: 'auditLog', patch: {kind: 'rows', adds: [{id: 'AUD-N' + crypto.randomBytes(5).toString('hex'), module: 'CMS', recordId: cid, action: 'Edit', by: p.member, at: new Date().toISOString(), details: []}], changes: [], removed: []}};
        try { const r = await fetch(base + '/api/storage/' + body.key, {method: 'PUT', headers: H(p.cookie, {'Content-Type': 'application/json'}), body: JSON.stringify({patch: body.patch})}); await r.text(); } catch(e){}
        counts.saves++; counts.saveMs.push(Date.now() - t);
      }
    })());
    if(process.env.REMINDERS === 'tick') (async () => { while(!stop){ await new Promise(r => setTimeout(r, 30000)); if(!stop) await fetch(base + '/api/reminders/run', {method: 'POST', headers: H(people[0].cookie, {'Content-Type': 'application/json'}), body: '{}'}).catch(()=>{}); } })();
    await new Promise(r => setTimeout(r, SECS * 1000));
    stop = true; people.forEach(p => p.abort && p.abort.abort());
    await Promise.all(workers);
    const sorted = lat.slice().sort((a, b) => a - b), q = f => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))] || 0;
    const sm = counts.saveMs.slice().sort((a, b) => a - b), sq = f => sm[Math.min(sm.length - 1, Math.floor(sm.length * f))] || 0;
    console.log(`/api/health: median ${q(0.5)} ms, p95 ${q(0.95)} ms, worst ${sorted[sorted.length - 1] || 0} ms, over 1 s ${sorted.filter(x => x > 1000).length} times`);
    console.log(`saves: ${counts.saves}, median ${sq(0.5)} ms, p95 ${sq(0.95)} ms, worst ${sm[sm.length - 1] || 0} ms`);
    console.log(`reads after a change: ${counts.reads}, ${counts.readMB.toFixed(1)} MB sent` + (counts.bad ? `, ${counts.bad} rebuilt lists did not match` : ''));
    const st = await (await fetch(base + '/api/load-stats')).json();
    console.log('server: ' + JSON.stringify(st.server && {memoryMB: st.server.memoryMB, stalls: st.server.stalls.length, worstStall: Math.max(0, ...st.server.stalls.map(x => x.ms)), gc: st.server.gcPauses.slice(0, 5)}));
    (st.server && st.server.stalls || []).slice(0, 5).forEach(x => console.log('  stall ' + x.ms + ' ms; in flight: ' + x.inflight.map(r => r.path).join(', ')));
  } finally { stop = true; srv.kill(); await new Promise(r => srv.on('exit', r)); await watch; }
})().catch(e => { console.error(e); process.exit(1); });
