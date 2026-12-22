/* PROPOSALS ARE READ AND WRITTEN BY THE SCOPE OF THE CLIENT THEY ARE FOR (17-12-2026).

   Proposals saved from Resources › Calculator are a record store (access.js RULES.proposals): one made for
   a client or lead is seen by whoever that record reaches, and always by its maker; one for a prospect not
   in BOSS is its maker's. A real server and real sign-ins; synthetic data only. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 19;
const BASE = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzprops-'));
const FILE = path.join(dir, 'data.json');
const env = Object.assign({}, process.env, {PORT: String(PORT), CRM_DB_FILE: FILE, CRM_USERS_DB: path.join(dir, 'users.db'),
  CRM_CONNECTIONS_FILE: path.join(dir, 'c.json'), CRM_REMINDER_FILE: path.join(dir, 'reminders.json'), CRM_REMINDERS: 'manual',
  CRM_BUSINESS_TZ: 'UTC', RIA_ENGINE_TOKEN: '', RIA_ENGINE_PORT: String(PORT + 400), CRM_BUILD_GATE: 'off', CRM_JOURNAL: 'off'});

const fails = [];
async function step(name, fn){
  try { const n = await fn(); console.log('ok    ' + name + (n ? '  — ' + n : '')); }
  catch(e){ fails.push(name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = null, log = '';

(async () => {
  try {
    const now = new Date().toISOString();
    const perms = {CMS: {view: 1, edit: 1, create: 1}};
    const mk = (id, name, extra) => Object.assign({id, name, email: id.toLowerCase() + '@prop.test', role: 'Relationship Manager', scope: 'own',
      status: 'Active', branch: 'ZZ', perms, createdAt: now}, extra);
    const team = [mk('ZZ-ADM', 'ZZ Admin', {role: 'Admin', scope: 'all'}), mk('ZZ-MGR', 'ZZ Mgr', {scope: 'team'}),
      mk('ZZ-RM1', 'ZZ Rm One', {parentUserId: 'ZZ-MGR'}), mk('ZZ-RM2', 'ZZ Rm Two', {branch: 'ZY'})];
    const clients = [{id: 'ZZ-C1', cmsName: 'ZZ Client One', rmName: 'ZZ-RM1', branch: 'ZZ'}, {id: 'ZZ-C2', cmsName: 'ZZ Client Two', rmName: 'ZZ-RM2', branch: 'ZY'}];
    const seed = {team, clients, leads: [], proposals: []};
    const out = {}; Object.keys(seed).forEach(k => { out[k] = JSON.stringify(seed[k]); });
    fs.writeFileSync(FILE, JSON.stringify(out));
    for(const t of team){
      execFileSync(process.execPath, ['scripts/user.js', 'add', t.email, 'zzpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
      if(t.role === 'Admin') execFileSync(process.execPath, ['scripts/user.js', 'role', t.email, 'admin'], {cwd: ROOT, env, stdio: 'ignore'});
    }
    srv = spawn(process.execPath, ['server.js'], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
    let up = false;
    for(let i = 0; i < 150 && !up; i++){ try { up = (await fetch(BASE + '/api/health')).ok; } catch(e){} if(!up) await sleep(100); }
    if(!up) throw new Error('the server did not start: ' + log.slice(-300));
    const signIn = async (who) => (await fetch(BASE + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(who.toLowerCase() + '@prop.test') + '&password=zzpassword1'})).headers.get('set-cookie').split(';')[0];
    const c = {};
    for(const t of team) c[t.id] = await signIn(t.id);
    const read = async (who) => JSON.parse((await (await fetch(BASE + '/api/storage/proposals', {headers: {Cookie: c[who]}})).json()).value || '[]').map(p => p.id).sort().join(',');
    const add = (who, row) => fetch(BASE + '/api/storage/proposals', {method: 'PUT', headers: {Cookie: c[who], 'Content-Type': 'application/json'},
      body: JSON.stringify({patch: {kind: 'rows', adds: [row], changes: [], removed: []}})}).then(r => r.json());
    const row = (id, by, extra) => Object.assign({id, calc: 'sip', title: 'ZZ ' + id, inputs: {amount: '10000'}, status: 'Draft', createdBy: by, createdAt: now}, extra);

    await step('an RM saves proposals for their client, a prospect and a client of another RM', async () => {
      await add('ZZ-RM1', row('ZZ-P1', 'ZZ-RM1', {clientId: 'ZZ-C1'}));
      await add('ZZ-RM1', row('ZZ-P2', 'ZZ-RM1', {preparedFor: 'ZZ Prospect'}));
      /* this project's one access policy: a new record may not hang off a client its maker cannot see (FINOWISE
         let it through with CMS Create). The proposal for ZZ-C2 is made by the admin, still as ZZ-RM1's. */
      const refused = await add('ZZ-RM1', row('ZZ-P3', 'ZZ-RM1', {clientId: 'ZZ-C2'}));
      if(!(await read('ZZ-ADM')).split(',').every(id => id !== 'ZZ-P3')) throw new Error('a proposal hung off another RM\'s client was stored: ' + JSON.stringify(refused).slice(0, 200));
      const j = await add('ZZ-ADM', row('ZZ-P3', 'ZZ-RM1', {clientId: 'ZZ-C2'}));
      const all = await read('ZZ-ADM');
      if(all !== 'ZZ-P1,ZZ-P2,ZZ-P3') throw new Error('stored: ' + all + ' ' + JSON.stringify(j).slice(0, 200));
      return 'saved; one hung off another RM\'s client refused to the RM (made by the admin instead)';
    });
    await step('each person reads only the proposals their scope reaches', async () => {
      const got = {RM1: await read('ZZ-RM1'), RM2: await read('ZZ-RM2'), MGR: await read('ZZ-MGR'), ADM: await read('ZZ-ADM')};
      if(got.RM1 !== 'ZZ-P1,ZZ-P2,ZZ-P3' || got.RM2 !== 'ZZ-P3' || got.MGR !== 'ZZ-P1,ZZ-P2,ZZ-P3' || got.ADM !== 'ZZ-P1,ZZ-P2,ZZ-P3') throw new Error(JSON.stringify(got));
      return 'RM1 their three (as maker), their manager the same, RM2 only the one for their own client, admin all';
    });
    await step('a proposal is changed only by someone it reaches', async () => {
      const ch = (who) => fetch(BASE + '/api/storage/proposals', {method: 'PUT', headers: {Cookie: c[who], 'Content-Type': 'application/json'},
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: 'ZZ-P1', set: {status: 'Shared'}, unset: [], base: {status: 'Draft'}, baseHas: ['status']}]}})});
      await ch('ZZ-RM2');
      const admView = async () => JSON.parse((await (await fetch(BASE + '/api/storage/proposals', {headers: {Cookie: c['ZZ-ADM']}})).json()).value).find(p => p.id === 'ZZ-P1').status;
      if(await admView() !== 'Draft') throw new Error('another RM changed it');
      await ch('ZZ-RM1');
      if(await admView() !== 'Shared') throw new Error('its maker could not change it');
    });
  } catch(e){
    fails.push('CRASHED: ' + (e && e.stack || e));
  } finally {
    if(srv){ const s = srv; srv = null; const gone = new Promise(r => s.once('exit', r)); s.kill('SIGTERM'); await Promise.race([gone, sleep(20000)]); try { s.kill('SIGKILL'); } catch(e){} }
  }
  if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n') + '\n--- server log ---\n' + log.slice(-1500)); process.exitCode = 1; }
  else { console.log('\nALL CLEAN'); fs.rmSync(dir, {recursive: true, force: true}); }
})();
