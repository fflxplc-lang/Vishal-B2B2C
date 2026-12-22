/* A CLIENT SAVE AND A CIF SUBMIT DO NOT RE-READ THE WHOLE CLIENT LIST (15-12-2026).

   Reported: "after submit the CIF it will take time to submit and return". On the live server every client
   save (a CIF, a stage move, one field) took 1.0–1.7 s and held everybody else up meanwhile: the save parsed
   the 6 MB client list about six times and wrote it out as text three times — the stage check, the patch,
   the client rules (twice, then again to stamp the rows the rules had rewritten). A CIF coming back on the
   client's link did the same with six stores to find its link, then read and rewrote the whole notifications
   store to tell the RM.

   Time limits depend on the machine, so this counts what the cost is made of instead: how many times the
   server parses a stored list of 1 MB or more (a preload counts JSON.parse calls by size and answers over
   IPC). And it checks that nothing the rules did changed: a full Aadhaar number is still cut to four digits
   (on the row saved and on an old row that had one), the client form's rules still refuse a bad mobile,
   a stage still moves only from the stage on file, the CIF is still marked received, the link Submitted,
   the RM told, and every other client exactly as it was. Synthetic data only; no browser. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 13;
const BASE = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzclientsave-'));
const FILE = path.join(dir, 'data.json');
const PRE = path.join(dir, 'count-parses.js');
fs.writeFileSync(PRE, `
const parse = JSON.parse; let big = 0;
JSON.parse = function (t) { if (typeof t === 'string' && t.length >= 1000000) big++; return parse.apply(this, arguments); };
process.on('message', (m) => { if (m === 'count') process.send({ big }); });
`);
const env = Object.assign({}, process.env, {PORT: String(PORT), CRM_DB_FILE: FILE, CRM_USERS_DB: path.join(dir, 'users.db'),
  CRM_CONNECTIONS_FILE: path.join(dir, 'c.json'), CRM_REMINDER_FILE: path.join(dir, 'reminders.json'), CRM_REMINDERS: 'manual',
  RIA_ENGINE_TOKEN: '', RIA_ENGINE_PORT: String(PORT + 400), CRM_BUILD_GATE: 'off', CRM_JOURNAL: 'off'});

const fails = [];
async function step(name, fn){
  try { const n = await fn(); console.log('ok    ' + name + (n ? '  — ' + n : '')); }
  catch(e){ fails.push(name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = null, log = '';
const pad = (n, w) => String(n).padStart(w, '0');

(async () => {
  try {
    const now = new Date().toISOString();
    const team = [{id: 'ZZ-ADM', name: 'ZZ Admin', email: 'zzadm@cs.test', role: 'Admin', scope: 'all', status: 'Active', branch: 'ZZ'},
      {id: 'ZZ-RM', name: 'ZZ Rm', email: 'zzrm@cs.test', role: 'RM', scope: 'own', status: 'Active', branch: 'ZZ', parentUserId: 'ZZ-ADM',
        perms: {CMS: {view: 1, edit: 1, create: 1, changeStage: 1}}}];
    const filler = Object.fromEntries(Array.from({length: 30}, (_, k) => ['zzField' + k, 'ZZ value ' + k + ' ' + 'x'.repeat(14)]));
    const clients = Array.from({length: 3500}, (_, i) => Object.assign({id: 'ZZ-C' + pad(i, 5), cmsName: 'ZZ Client ' + i, rmName: i % 2 ? 'ZZ-RM' : 'ZZ-ADM',
      branch: 'ZZ', mobile: '98' + pad(i, 8), cmsStage: 'kycStage', createdAt: now, _mt: 1,
      blueprintHistory: [{state: 'clientCreated', at: now, by: 'ZZ-ADM'}, {state: 'kycStage', at: now, by: 'ZZ-ADM'}]}, filler));
    clients[7].aadhaar = '1234 5678 9012';            // an old row that still has a full number
    const docLinks = Array.from({length: 3000}, (_, i) => ({id: 'ZZ-DL' + i, token: 'zztok' + i, type: 'CIF', recordModule: 'CMS', recordId: clients[i].id,
      status: 'Sent', createdAt: now, extra: 'y'.repeat(300)}));
    const docSubmissions = Array.from({length: 2000}, (_, i) => ({id: 'ZZ-DS' + i, token: 'zzold' + i, type: 'CIF', answers: filler, submittedAt: now}));
    const notifications = Array.from({length: 6000}, (_, i) => ({id: 'ZZ-N' + i, userId: 'ZZ-RM', title: 'ZZ old ' + i, body: 'ZZ '.repeat(80), at: now}));
    const seed = {team, clients, docLinks, docSubmissions, notifications, leads: [], reviews: [], recommendations: []};
    const out = {}; Object.keys(seed).forEach(k => { out[k] = JSON.stringify(seed[k]); });
    fs.writeFileSync(FILE, JSON.stringify(out));
    for(const [e, role] of [['zzadm@cs.test', 'admin'], ['zzrm@cs.test', null]]){
      execFileSync(process.execPath, ['scripts/user.js', 'add', e, 'zzpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
      if(role) execFileSync(process.execPath, ['scripts/user.js', 'role', e, role], {cwd: ROOT, env, stdio: 'ignore'});
    }
    srv = spawn(process.execPath, ['-r', PRE, 'server.js'], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
    srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
    const bigParses = () => new Promise(r => { srv.once('message', m => r(m.big)); srv.send('count'); });
    let up = false;
    for(let i = 0; i < 150 && !up; i++){ try { up = (await fetch(BASE + '/api/health')).ok; } catch(e){} if(!up) await sleep(100); }
    if(!up) throw new Error('the server did not start: ' + log.slice(-300));
    const signIn = async (email) => (await fetch(BASE + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(email) + '&password=zzpassword1'})).headers.get('set-cookie').split(';')[0];
    const adm = await signIn('zzadm@cs.test'), rm = await signIn('zzrm@cs.test');
    const H = (c, extra) => Object.assign({Cookie: c, 'Content-Type': 'application/json'}, extra || {});
    const read = async (key) => JSON.parse((await (await fetch(BASE + '/api/storage/' + key, {headers: H(adm)})).json()).value);
    const put = (c, key, patch, extra) => fetch(BASE + '/api/storage/' + key, {method: 'PUT', headers: H(c, extra), body: JSON.stringify({patch})});
    const change = (id, set, base) => ({kind: 'rows', adds: [], removed: [], changes: [{id, set, unset: [], base: base || {}, baseHas: Object.keys(base || {})}]});
    const others = (list, skip) => JSON.stringify(list.filter(r => skip.indexOf(r.id) < 0).map(r => Object.assign({}, r, {_mt: 0})));
    const before = await read('clients');
    await read('clients');                                  // whatever a page's read parses is parsed now, not in the save
    /* here one access policy works out what the RM may reach from every list their records link through (CIF links
       and submissions too), once per version of those lists: the RM's own page load does that, not the save */
    await fetch(BASE + '/api/storage/clients', {headers: H(rm)});

    await step('an RM\'s one-field save of their client parses the client list at most once', async () => {
      const n0 = await bigParses();
      const r = await put(rm, 'clients', change('ZZ-C00001', {zzField3: 'ZZ changed'}, {zzField3: before[1].zzField3}));
      const n = await bigParses() - n0;
      if(r.status !== 200) throw new Error('save answered ' + r.status + ' ' + (await r.text()).slice(0, 200));
      if(n > 1) throw new Error('the save parsed a list of 1 MB or more ' + n + ' times');
      return n + ' parse(s)';
    });

    await step('a stage move from the stage on file parses at most once, and is saved', async () => {
      const n0 = await bigParses();
      const hist = before[3].blueprintHistory.concat([{state: 'cifStage', at: new Date().toISOString(), by: 'ZZ-RM'}]);
      const r = await put(rm, 'clients', change('ZZ-C00003', {cmsStage: 'cifStage', blueprintHistory: hist}, {cmsStage: 'kycStage', blueprintHistory: before[3].blueprintHistory}));
      const n = await bigParses() - n0;
      if(r.status !== 200) throw new Error('save answered ' + r.status);
      const now = (await read('clients')).find(c => c.id === 'ZZ-C00003');
      if(now.cmsStage !== 'cifStage' || now.blueprintHistory.length !== 3) throw new Error('the stage did not move: ' + now.cmsStage);
      if(n > 1) throw new Error('the save parsed a list of 1 MB or more ' + n + ' times');
      return n + ' parse(s)';
    });

    await step('a stage move from a stage that is no longer on file is still held', async () => {
      const r = await put(rm, 'clients', change('ZZ-C00003', {cmsStage: 'familyMapping'}, {cmsStage: 'kycStage'}));
      const j = await r.json();
      const now = (await read('clients')).find(c => c.id === 'ZZ-C00003');
      if(now.cmsStage !== 'cifStage') throw new Error('an old page moved the stage to ' + now.cmsStage);
      if(!(j.denied || []).some(d => /moved on/.test(d.why))) throw new Error('the page was not told: ' + JSON.stringify(j).slice(0, 200));
    });

    await step('a full Aadhaar number is still cut to its last four, on the row saved and on an old row', async () => {
      const r = await put(adm, 'clients', change('ZZ-C00005', {aadhaar: '987654321098'}));
      if(r.status !== 200) throw new Error('save answered ' + r.status);
      const now = await read('clients');
      const a5 = now.find(c => c.id === 'ZZ-C00005').aadhaar, a7 = now.find(c => c.id === 'ZZ-C00007').aadhaar;
      if(a5 !== '1098') throw new Error('the saved row kept ' + a5);
      if(a7 !== '9012') throw new Error('the old row kept ' + a7);
      if(!(now.find(c => c.id === 'ZZ-C00007')._mt > 1)) throw new Error('the old row was changed but not stamped');
    });

    await step('the client form\'s rules still refuse a bad mobile, and nothing is saved', async () => {
      const r = await put(adm, 'clients', change('ZZ-C00009', {mobile: '12'}, {mobile: before[9].mobile}), {'X-CRM-Form': 'client'});
      if(r.status !== 422) throw new Error('answered ' + r.status);
      const m = (await read('clients')).find(c => c.id === 'ZZ-C00009').mobile;
      if(m !== before[9].mobile) throw new Error('the mobile became ' + m);
    });

    await step('every client nobody saved is exactly as it was', async () => {
      const now = await read('clients');
      if(now.length !== before.length) throw new Error(now.length + ' clients, was ' + before.length);
      if(others(now, ['ZZ-C00001', 'ZZ-C00003', 'ZZ-C00005', 'ZZ-C00007']) !== others(before, ['ZZ-C00001', 'ZZ-C00003', 'ZZ-C00005', 'ZZ-C00007'])) throw new Error('another client changed');
    });

    await step('a CIF coming back on the client\'s link parses the big lists at most three times, and lands', async () => {
      const tok = 'zztok11', t = new Date().toISOString();
      const notesBefore = (await read('notifications')).length;
      const n0 = await bigParses();
      const r = await fetch(BASE + '/api/public/patch?token=' + tok, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({appends: {docSubmissions: [{id: 'ZZ-DS-NEW', token: tok, type: 'CIF', answers: {city: 'ZZ City'}, submittedAt: t, submittedBy: 'Client'}]},
          updates: {clients: {'ZZ-C00011': {__set: {formData: {CIF: {city: 'ZZ City'}}}, __was: {cmsStage: 'kycStage'}}}}})});
      const j = await r.json();
      await sleep(200);
      const n = await bigParses() - n0;
      if(!j.ok) throw new Error('the submit answered ' + JSON.stringify(j).slice(0, 200));
      const c = (await read('clients')).find(x => x.id === 'ZZ-C00011');
      if(!c.cifSubmittedAt || c.cifSubmissionId !== 'ZZ-DS-NEW') throw new Error('the CIF is not marked received');
      if(!c.formData || !c.formData.CIF || c.formData.CIF.city !== 'ZZ City') throw new Error('the answers are not on the client');
      const link = (await read('docLinks')).find(l => l.token === tok);
      if(link.status !== 'Submitted' || !(link.history || []).length) throw new Error('the link is ' + link.status);
      if(!(await read('docSubmissions')).some(x => x.id === 'ZZ-DS-NEW')) throw new Error('the submission is not on file');
      const notes = await read('notifications');
      const mine = notes.filter(x => x.kind === 'submission' && x.arg === 'ZZ-C00011');
      if(mine.length !== 1 || mine[0].userId !== 'ZZ-RM' || !mine[0]._mt) throw new Error('the RM was told ' + mine.length + ' time(s): ' + JSON.stringify(mine[0] || {}));
      if(notes.length !== notesBefore + 1) throw new Error((notes.length - notesBefore) + ' notifications added');
      if(n > 3) throw new Error('the submit parsed a list of 1 MB or more ' + n + ' times');
      return n + ' parse(s)';
    });

    await step('after it, every other client and link is exactly as it was', async () => {
      const now = await read('clients');
      if(others(now, ['ZZ-C00001', 'ZZ-C00003', 'ZZ-C00005', 'ZZ-C00007', 'ZZ-C00011']) !== others(before, ['ZZ-C00001', 'ZZ-C00003', 'ZZ-C00005', 'ZZ-C00007', 'ZZ-C00011'])) throw new Error('another client changed');
      const links = await read('docLinks');
      if(JSON.stringify(links.filter(l => l.token !== 'zztok11')) !== JSON.stringify(docLinks.filter(l => l.token !== 'zztok11'))) throw new Error('another link changed');
    });

    await step('opening a client\'s form again parses no big list', async () => {
      await (await fetch(BASE + '/api/public/bundle?token=zztok12')).text();   // the first open marks the link opened…
      await (await fetch(BASE + '/api/public/bundle?token=zztok12')).text();   // …and the next reads each list once
      const n0 = await bigParses();
      const r = await fetch(BASE + '/api/public/bundle?token=zztok12');
      const j = await r.json();
      const n = await bigParses() - n0;
      if(!j.ok || !j.store.clients.length || j.store.clients[0].id !== 'ZZ-C00012') throw new Error('the form got ' + JSON.stringify(j).slice(0, 200));
      if(n > 0) throw new Error('opening it parsed a list of 1 MB or more ' + n + ' times');
    });
  } catch(e){
    fails.push('CRASHED: ' + (e && e.stack || e));
  } finally {
    if(srv){ const s = srv; srv = null; const gone = new Promise(r => s.once('exit', r)); s.kill('SIGTERM'); await Promise.race([gone, sleep(20000)]); try { s.kill('SIGKILL'); } catch(e){} }
  }
  if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n') + '\n--- server log ---\n' + log.slice(-1500)); process.exitCode = 1; }
  else { console.log('\nALL CLEAN'); fs.rmSync(dir, {recursive: true, force: true}); }
})();
