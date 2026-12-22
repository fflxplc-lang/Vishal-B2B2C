/* A SAVE WRITES ONLY WHAT CHANGED, AND NOTHING IS LOST (15-12-2026).

   Every save used to rewrite the whole of data.json (195 MB on the live
   server). A save now appends what changed to a journal beside it, and
   data.json is rewritten whole only now and then and on every clean stop.
   This checks:
     · one client's change does not rewrite data.json, and the journal line is small;
     · after a hard kill (no clean stop) every save is back on restart;
     · after a clean stop data.json alone holds everything (older code reads only it);
     · a journal that continues another data.json (a backup put back by hand) is set aside, never applied;
     · each moment of a rewrite that a crash can interrupt is recovered.
   Runs its own servers; no browser. Synthetic ZZ data only. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 9;
const BASE = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzjournal-'));
const FILE = path.join(dir, 'data.json');
const env = Object.assign({}, process.env, {PORT: String(PORT), CRM_DB_FILE: FILE, CRM_USERS_DB: path.join(dir, 'users.db'),
  CRM_CONNECTIONS_FILE: path.join(dir, 'c.json'), CRM_REMINDERS: 'manual', RIA_ENGINE_TOKEN: '', RIA_ENGINE_PORT: String(PORT + 400), CRM_BUILD_GATE: 'off'});

const fails = [];
async function step(name, fn){
  try { const n = await fn(); console.log('ok    ' + name + (n ? '  — ' + n : '')); }
  catch(e){ fails.push(name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const journals = () => fs.readdirSync(dir).filter(f => /^data\.json\.journal\.\d+$/.test(f)).sort();
const set = () => fs.readdirSync(dir).filter(f => /\.unapplied-/.test(f));
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');

let srv = null, log = '';
async function start(){
  srv = spawn(process.execPath, ['server.js'], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
  srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for(let i = 0; i < 150; i++){ try { const r = await fetch(BASE + '/api/health'); if(r.ok) return; } catch(e){} await sleep(100); }
  throw new Error('the server did not start: ' + log.slice(-400));
}
async function stop(hard){
  if(!srv) return;
  const s = srv; srv = null;
  const gone = new Promise(r => s.once('exit', r));
  s.kill(hard ? 'SIGKILL' : 'SIGTERM');
  await gone;
}
let cookie = '';
async function signIn(){
  const r = await fetch(BASE + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: 'email=' + encodeURIComponent('zz@journal.test') + '&password=zzpassword1'});
  cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if(!cookie) throw new Error('could not sign in');
}
const H = extra => Object.assign({Cookie: cookie, 'Content-Type': 'application/json'}, extra || {});
async function read(key){
  const r = await fetch(BASE + '/api/storage/' + key, {headers: H()});
  if(r.status === 404) return undefined;
  return JSON.parse((await r.json()).value);
}
async function patch(key, p){
  const r = await fetch(BASE + '/api/storage/' + key, {method: 'PUT', headers: H(), body: JSON.stringify({patch: p})});
  if(!r.ok) throw new Error('saving ' + key + ' answered ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function putWhole(key, value){
  const r = await fetch(BASE + '/api/storage/' + key, {method: 'PUT', headers: H(), body: JSON.stringify({value: JSON.stringify(value)})});
  if(!r.ok) throw new Error('saving ' + key + ' answered ' + r.status);
}
const clientsOf = async () => Object.fromEntries((await read('clients')).map(c => [c.id, c.mobile]));

(async () => {
  try {
    execFileSync(process.execPath, ['scripts/user.js', 'add', 'zz@journal.test', 'zzpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
    execFileSync(process.execPath, ['scripts/user.js', 'role', 'zz@journal.test', 'admin'], {cwd: ROOT, env, stdio: 'ignore'});
    const clients = [];
    for(let i = 0; i < 3000; i++) clients.push({id: 'ZZ-J' + i, cmsName: 'ZZ Journal ' + i, mobile: '9000' + String(i).padStart(6, '0'), notes: 'ZZ '.repeat(60)});
    const audit = [];
    for(let i = 0; i < 2000; i++) audit.push({id: 'ZZ-A' + i, at: '2026-12-01T10:00:00.000Z', by: 'zz', module: 'CMS', action: 'Viewed', _mt: 1});
    const seed = JSON.stringify({clients: JSON.stringify(clients), auditLog: JSON.stringify(audit), zzSmall: JSON.stringify({a: 1})});
    fs.writeFileSync(FILE, seed);
    const seedCopy = path.join(os.tmpdir(), 'zzjournal-seed-' + process.pid + '.json');
    fs.writeFileSync(seedCopy, seed);
    await start(); await signIn();
    await sleep(800);

    await step('one client\'s change does not rewrite data.json; the journal line is small', async () => {
      const before = fs.statSync(FILE), bytes = fs.readFileSync(FILE);
      await patch('clients', {kind: 'rows', adds: [], removed: [], changes: [{id: 'ZZ-J17', set: {mobile: '9111100017'}, unset: [], base: {mobile: '9000000017'}, baseHas: ['mobile']}]});
      await patch('auditLog', {kind: 'rows', adds: [{id: 'ZZ-ANEW1', at: new Date().toISOString(), by: 'zz', module: 'CMS', action: 'Edited'}], changes: [], removed: []});
      await sleep(600);
      const after = fs.statSync(FILE);
      if(after.mtimeMs !== before.mtimeMs || !fs.readFileSync(FILE).equals(bytes)) throw new Error('data.json (' + (before.size / 1e6).toFixed(1) + ' MB) was rewritten for one change');
      const j = journals();
      if(j.length !== 1) throw new Error('journals: ' + j.join(','));
      const size = fs.statSync(path.join(dir, j[0])).size;
      if(size > 8000) throw new Error('the journal is ' + size + ' bytes for one client and one audit line');
      return 'data.json untouched (' + (before.size / 1e6).toFixed(1) + ' MB); journal ' + size + ' bytes';
    });

    await step('after a hard kill every save is back on restart', async () => {
      await putWhole('zzSmall', {a: 2, b: 'ZZ'});
      await patch('clients', {kind: 'rows', adds: [], removed: [], changes: [{id: 'ZZ-J2999', set: {mobile: '9111102999'}, unset: [], base: {mobile: '9000002999'}, baseHas: ['mobile']}]});
      await stop(true);
      await start(); await signIn();
      const c = await clientsOf(), small = await read('zzSmall'), a = await read('auditLog');
      if(c['ZZ-J17'] !== '9111100017' || c['ZZ-J2999'] !== '9111102999') throw new Error('client changes lost: ' + c['ZZ-J17'] + ' ' + c['ZZ-J2999']);
      if(Object.keys(c).length !== 3000) throw new Error(Object.keys(c).length + ' clients');
      if(!small || small.a !== 2) throw new Error('zzSmall ' + JSON.stringify(small));
      if(!a.some(x => x.id === 'ZZ-ANEW1') || a.length !== 2001) throw new Error('audit ' + a.length);
      if(!/change\(s\) replayed/.test(log)) throw new Error('no replay reported');
      return 'all three saves back';
    });

    await step('after it, data.json is made whole again in the background', async () => {
      for(let i = 0; i < 50; i++){ const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); if(/9111102999/.test(d.clients)) break; await sleep(100); }
      const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if(!/"ZZ-J2999"[^}]*9111102999/.test(d.clients)) throw new Error('data.json was not rewritten with the replayed saves');
      if(journals().length !== 1) throw new Error('old journals left: ' + journals().join(','));
      return journals()[0];
    });

    await step('after a clean stop, data.json alone holds everything', async () => {
      await patch('clients', {kind: 'rows', adds: [], removed: [], changes: [{id: 'ZZ-J5', set: {mobile: '9111100005'}, unset: [], base: {mobile: '9000000005'}, baseHas: ['mobile']}]});
      await stop(false);
      const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      const c = Object.fromEntries(JSON.parse(d.clients).map(x => [x.id, x.mobile]));
      if(c['ZZ-J5'] !== '9111100005' || c['ZZ-J17'] !== '9111100017') throw new Error('data.json alone is missing saves');
      const j = journals();
      const lines = fs.readFileSync(path.join(dir, j[j.length - 1]), 'utf8').split('\n').filter(Boolean).length;
      if(j.length !== 1 || lines !== 1) throw new Error('journal left with ' + lines + ' line(s): ' + j.join(','));
      const head = fs.readFileSync(path.join(dir, j[0]), 'utf8').split('\n')[0];
      if(head.indexOf(sha1(fs.readFileSync(FILE))) < 0) throw new Error('the journal does not name this data.json');
      return 'data.json complete; journal empty and naming it';
    });

    await step('a journal continuing another data.json (a backup put back) is set aside, not applied', async () => {
      await start(); await signIn();
      await putWhole('zzSmall', {a: 3});
      await stop(true);                                   // the journal now holds a: 3, continuing the current data.json
      fs.copyFileSync(seedCopy, FILE);                    // somebody puts the seed (an old backup) back
      log = '';
      await start(); await signIn();
      const small = await read('zzSmall'), c = await clientsOf();
      if(!small || small.a !== 1) throw new Error('the backup was overwritten by a journal of another file: ' + JSON.stringify(small));
      if(c['ZZ-J17'] !== '9000000017') throw new Error('the backup was changed');
      if(!set().length) throw new Error('the journal was not set aside');
      return set().length + ' journal(s) set aside as ' + set()[0].replace(/^.*(\.unapplied-).*$/, '$1…');
    });
    await stop(false);

    /* the moments of a rewrite a crash can fall into, made by hand */
    const line = e => JSON.stringify(e) + '\n';
    const head = h => '{"journal":1,"base":"' + h + '"}\n';
    const ZERO = '0'.repeat(40);
    const reset = () => { fs.readdirSync(dir).filter(f => /^data\.json\.journal/.test(f)).forEach(f => fs.unlinkSync(path.join(dir, f))); };
    const base = {zzSmall: JSON.stringify({a: 1}), zzList: JSON.stringify([{id: 1}])};
    const after1 = {zzSmall: JSON.stringify({a: 5}), zzList: JSON.stringify([{id: 1}, {id: 2}])};

    await step('crash before the new data.json is named: old file + both journals are replayed', async () => {
      reset();
      const old = JSON.stringify(base); fs.writeFileSync(FILE, old);
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000001'), head(sha1(old)) + line(['s', 'zzSmall', after1.zzSmall]));
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000002'), head(ZERO) + line(['s', 'zzList', after1.zzList]));
      await start(); await signIn();
      const s = await read('zzSmall'), l = await read('zzList');
      await stop(false);
      if(s.a !== 5 || l.length !== 2) throw new Error(JSON.stringify({s, l}));
      return 'both applied';
    });

    await step('crash after naming, before the swap: old file + both journals are replayed', async () => {
      reset();
      const old = JSON.stringify(base); fs.writeFileSync(FILE, old);
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000001'), head(sha1(old)) + line(['s', 'zzSmall', after1.zzSmall]));
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000002'), head(sha1('the new file, never swapped in')) + line(['s', 'zzList', after1.zzList]));
      await start(); await signIn();
      const s = await read('zzSmall'), l = await read('zzList');
      await stop(false);
      if(s.a !== 5 || l.length !== 2) throw new Error(JSON.stringify({s, l}));
      return 'both applied';
    });

    await step('crash after the swap, before the old journal is removed: only the new journal is replayed', async () => {
      reset();
      const old = JSON.stringify(base);
      const swapped = JSON.stringify({zzSmall: after1.zzSmall, zzList: base.zzList});
      fs.writeFileSync(FILE, swapped);
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000001'), head(sha1(old)) + line(['s', 'zzSmall', JSON.stringify({a: 'stale'})]));
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000002'), head(sha1(swapped)) + line(['s', 'zzList', after1.zzList]) + '["s","zzSmall","{\\"a\\":');   // last line cut off
      await start(); await signIn();
      const s = await read('zzSmall'), l = await read('zzList');
      await stop(false);
      if(s.a !== 5) throw new Error('the old journal was applied over the new file: ' + JSON.stringify(s));
      if(l.length !== 2) throw new Error('the new journal was not applied');
      if(set().some(f => /00000001/.test(f))) throw new Error('the old journal was set aside instead of removed');
      return 'new journal only; a cut-off last line ignored';
    });

    await step('a span that does not fit is skipped and reported, not applied', async () => {
      reset();
      const big = JSON.stringify([{id: 'x', t: 'ZZ'.repeat(3000)}]);
      const old = JSON.stringify({zzBig: big}); fs.writeFileSync(FILE, old);
      fs.writeFileSync(path.join(dir, 'data.json.journal.00000001'), head(sha1(old)) + line(['p', 'zzBig', big.length + 5, 3, 3, 'BROKEN']));
      log = '';
      await start(); await signIn();
      const b = await read('zzBig');
      await stop(false);
      if(!Array.isArray(b) || b[0].id !== 'x') throw new Error('the store was damaged');
      if(!/does not fit; skipped/.test(log)) throw new Error('not reported');
      return 'store intact, reported';
    });
  } catch(e){
    fails.push('CRASHED: ' + (e && e.stack || e));
  } finally {
    await stop(false).catch(() => {});
  }
  if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n') + '\n--- server log ---\n' + log.slice(-1500)); process.exitCode = 1; }
  else { console.log('\nALL CLEAN'); fs.rmSync(dir, {recursive: true, force: true}); }
})();
