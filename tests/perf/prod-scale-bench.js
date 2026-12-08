/* THE SERVER AT THE LIVE FIRM'S SIZE (04-12-2026). Synthetic data only.

   boss.finowise.com reported (its public /api/load-stats) a 126 MB store in 3,300 keys — a 10 MB
   audit log, 10 MB of communications, 1,000+ portfolio-row stores — and page loads of 20 to 140 s,
   with the server unable to answer even /api/health for 12–21 s at a time. boot-bench.js builds a
   16 MB store and never saw it. This builds one of the live shape and times, for a non-admin (an RM
   with "own" scope, the person whose reads go through the record filter):
     cold   — the first load, nothing held by the browser
     warm   — a refresh, every store held, nothing changed
     audit  — a refresh after 20 audit lines were added (the commonest change of all)
     save   — one audit line saved, as the page saves it
     stall  — the longest /api/health wait while four people load at once
   Usage:  node tests/perf/prod-scale-bench.js            */
const path = require('path'), fs = require('fs'), crypto = require('crypto'), {spawn, execFileSync} = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const PORT = 3093, WORK = path.join(__dirname, '..', '.work', 'perf-prod');
const pad = (n, w) => String(n).padStart(w, '0');

function bigStore(){
  const now = new Date().toISOString(), s = {};
  const team = Array.from({length: 60}, (_, i) => ({id: 'USR-P' + pad(i, 3), name: 'Person ' + i, email: 'p' + i + '@perf.test', role: i ? 'RM' : 'Admin',
    status: 'Active', scope: 'own', branch: ['Varanasi', 'Mumbai', 'Pune'][i % 3], perms: {CMS: {view: 1, edit: 1}, LMS: {view: 1, edit: 1}, RMS: {view: 1}, DST: {view: 1, edit: 1}},
    adminFlags: {}, parentUserId: i ? 'USR-P000' : null, createdAt: now}));
  const filler = (n, w) => Object.fromEntries(Array.from({length: n}, (_, k) => ['field' + k, 'value ' + k + ' ' + 'x'.repeat(w || 12)]));
  const clients = Array.from({length: 4500}, (_, i) => Object.assign({id: 'CMS-P' + pad(i, 5), cmsName: 'Client ' + i, rmName: team[i % 60].id, branch: team[i % 60].branch,
    mobile: '98' + pad(i, 8), pan: 'ABCDE' + pad(i, 4) + 'F', state: 'cifSent', createdAt: now}, filler(30)));
  const leads = Array.from({length: 3000}, (_, i) => Object.assign({id: 'LMS-P' + pad(i, 5), firstName: 'Lead', lastName: String(i), assignedTo: team[i % 60].id,
    branch: team[i % 60].branch, mobile: '97' + pad(i, 8), createdAt: now}, filler(15)));
  const reviews = Array.from({length: 3000}, (_, i) => Object.assign({id: 'RMS-P' + pad(i, 5), clientId: clients[i % 4500].id, reviewType: 'Portfolio Review'}, filler(8)));
  const tasks = Array.from({length: 6000}, (_, i) => Object.assign({id: 'TSK-P' + pad(i, 5), title: 'Task ' + i, assignTo: team[i % 60].id, dueDate: '2026-12-01'}, filler(10)));
  const communications = Array.from({length: 14000}, (_, i) => ({id: 'COM-P' + i, clientId: clients[i % 4500].id, by: team[i % 60].id, at: now, channel: 'email',
    subject: 'About your portfolio ' + i, body: 'Dear client, '.repeat(50)}));
  const audit = Array.from({length: 45000}, (_, i) => ({id: 'AUD-P' + i, module: 'CMS', recordId: clients[i % 4500].id, action: 'Client Updated', by: team[i % 60].id, at: now,
    details: [{field: 'city', oldValue: 'Varanasi', newValue: 'Mumbai'}, {field: 'notes', oldValue: '', newValue: 'called, will revert'}]}));
  const platformSips = Array.from({length: 16000}, (_, i) => ({id: 'SIP-P' + i, clientId: clients[i % 4500].id, scheme: 'Scheme ' + (i % 300), amount: 5000, platform: 'NJ', day: 5, status: 'Active', folio: 'F' + i}));
  const uploads = Array.from({length: 1100}, (_, i) => ({id: 'UP-P' + i, platform: 'NJ', fileName: 'f' + i + '.xlsx', uploadedAt: now, rows: 12}));
  Object.assign(s, {team, clients, leads, reviews, tasks, communications, auditLog: audit, platformSips, assetUploads: uploads,
    notifications: Array.from({length: 15000}, (_, i) => ({id: 'N' + i, userId: team[i % 60].id, title: 'Something happened ' + i, body: 'details '.repeat(20), at: now})),
    hrAttendance: Array.from({length: 9000}, (_, i) => ({id: 'ATT-P' + i, userId: team[i % 60].id, date: '2026-11-' + pad(1 + i % 28, 2), sessions: [{in: '09:30', out: '18:30'}]})),
    workActivities: Array.from({length: 7000}, (_, i) => Object.assign({id: 'WA-P' + i, userId: team[i % 60].id, title: 'Block ' + i, date: '2026-12-01', plannedStart: '10:00', plannedEnd: '11:00'}, filler(4))),
    config: {branches: ['Varanasi', 'Mumbai', 'Pune'], big: filler(2000, 300)}});
  uploads.forEach((u, j) => { s['assetRows.' + u.id] = Array.from({length: 12}, (_, i) => ({cid: clients[(j * 12 + i) % 4500].id, scheme_name: 'Scheme ' + i, folio: 'F' + i,
    current_value: 100000 + i, invested: 90000, units: 12.3, nav: 45.6, platform: 'NJ', product: 'Mutual Fund'})); });
  for(let i = 0; i < 2100; i++) s['misc.' + i] = {n: i, text: 'y'.repeat(800)};
  const out = {}; Object.keys(s).forEach(k => { out[k] = JSON.stringify(s[k]); });
  return out;
}

const hashOf = t => crypto.createHash('sha1').update(t).digest('base64').slice(0, 27);

(async () => {
  fs.rmSync(WORK, {recursive: true, force: true}); fs.mkdirSync(WORK, {recursive: true});
  const env = Object.assign({}, process.env, {CRM_USERS_DB: path.join(WORK, 'users.db')});
  for(let i = 1; i <= 4; i++) execFileSync('node', ['scripts/user.js', 'add', 'p' + i + '@perf.test', 'perfpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
  const store = bigStore();
  fs.writeFileSync(path.join(WORK, 'data.json'), JSON.stringify(store));
  console.log('store: ' + (fs.statSync(path.join(WORK, 'data.json')).size / 1e6).toFixed(1) + ' MB on disk, ' + Object.keys(store).length + ' keys');
  /* exits on SIGTERM through process.exit, so a --cpu-prof run (NODE_OPTIONS) writes its profile */
  const srv = spawn('node', ['-e', "process.on('SIGTERM', () => process.exit(0)); require('./server.js')"], {cwd: ROOT, env: Object.assign(env, {PORT, CRM_DB_FILE: path.join(WORK, 'data.json'), CRM_REMINDERS: 'manual',
    CRM_CONNECTIONS_FILE: path.join(WORK, 'conn.json'), CRM_BUILD_GATE: 'off'}), stdio: ['ignore', 'ignore', 'inherit']});
  const base = 'http://localhost:' + PORT;
  for(let i = 0; i < 600; i++){ try { await fetch(base + '/api/health'); break; } catch(e){ await new Promise(r => setTimeout(r, 100)); } }
  try {
    const signIn = async (email) => {
      const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'email=' + encodeURIComponent(email) + '&password=perfpassword1'});
      return (r.headers.get('set-cookie') || '').split(';')[0];
    };
    const cookies = [];
    for(let i = 1; i <= 4; i++) cookies.push(await signIn('p' + i + '@perf.test'));
    const keys = Object.keys(store);
    const load = async (cookie, held, withLen) => {
      const have = {}, haveLen = {};
      Object.keys(held).forEach(k => { have[k] = held[k].h; if(withLen && held[k].t.charAt(0) === '[') haveLen[k] = held[k].t.length; });
      const t0 = Date.now();
      const r = await fetch(base + '/api/storage-batch', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie, 'Accept-Encoding': 'gzip'},
        body: JSON.stringify({keys, have, haveLen})});
      const raw = await r.text(); const ms = Date.now() - t0;
      const j = JSON.parse(raw);
      Object.keys(j.values || {}).forEach(k => { if(typeof j.values[k] === 'string') held[k] = {h: j.hashes[k], t: j.values[k]}; });
      let tailsOk = 0;
      Object.keys(j.tails || {}).forEach(k => { const t = held[k].t.slice(0, -1) + j.tails[k]; if(hashOf(t) !== j.hashes[k]) throw new Error('tail for ' + k + ' does not add up'); held[k] = {h: j.hashes[k], t}; tailsOk++; });
      return {ms, server: j.ms, mb: raw.length / 1e6, sent: Object.keys(j.values || {}).length, tails: tailsOk, same: (j.same || []).length};
    };
    const show = (n, x) => console.log(`${n.padEnd(6)} ${String(x.ms).padStart(6)} ms (server ${x.server} ms) · ${x.mb.toFixed(2)} MB · sent ${x.sent}, appended ${x.tails}, same ${x.same}`);
    const held = {};
    show('cold', await load(cookies[0], held));
    show('warm', await load(cookies[0], held, true));
    const save = async (rows) => {
      const t0 = Date.now();
      const r = await fetch(base + '/api/storage/auditLog', {method: 'PUT', headers: {'Content-Type': 'application/json', Cookie: cookies[0], 'X-CRM-Patch': '1'},
        body: JSON.stringify({patch: {kind: 'rows', adds: rows, changes: [], removed: []}})});
      await r.text(); return {ms: Date.now() - t0, status: r.status};
    };
    const add = (n) => Array.from({length: n}, (_, i) => ({id: uid(), module: 'CMS', recordId: 'CMS-P00001', action: 'Client Updated', by: 'USR-P001', at: new Date().toISOString(), details: []}));
    const uid = () => 'AUD-N' + crypto.randomBytes(5).toString('hex');
    const s1 = await save(add(1)); console.log(`save   ${String(s1.ms).padStart(6)} ms (status ${s1.status})`);
    for(let i = 0; i < 19; i++) await save(add(1));
    show('audit', await load(cookies[0], held, true));
    /* four people opening BOSS at once, while somebody watches /api/health */
    const helds = [held, {}, {}, {}];
    for(let i = 1; i < 4; i++) await load(cookies[i], helds[i]);
    for(let i = 0; i < 4; i++) await save(add(1));
    let worst = 0, stop = false;
    const watch = (async () => { while(!stop){ const t = Date.now(); await fetch(base + '/api/health'); worst = Math.max(worst, Date.now() - t); await new Promise(r => setTimeout(r, 50)); } })();
    const t0 = Date.now();
    await Promise.all(cookies.map((c, i) => load(c, helds[i], true)));
    const all4 = Date.now() - t0;
    stop = true; await watch;
    console.log(`four   ${String(all4).padStart(6)} ms for four refreshes at once · longest /api/health wait meanwhile ${worst} ms`);
  } finally { srv.kill(); await new Promise(r => srv.on('exit', r)); }
})().catch(e => { console.error(e); process.exit(1); });
