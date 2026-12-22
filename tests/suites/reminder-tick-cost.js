/* THE REMINDER CHECK IS CHEAP (15-12-2026).

   The site went down: the reminder check, run every 30 s, took about 45 s on
   the live server, so it ran back to back and the server answered nobody.
   Each in-app notification parsed, rebuilt and saved the whole notifications
   store (5 MB live), and the DJT letters, the DWT reminders and the
   attendance check parsed whole stores again inside their per-person loops.
   This sets up a firm-sized day — 80 people, each with activities starting
   now, a 4 MB notifications store — runs one check, and asks that it is quick,
   that every reminder was written exactly once, and that nothing already in
   the notifications store was lost. Runs its own server; no browser. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 11;
const BASE = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzremind-'));
const FILE = path.join(dir, 'data.json');
const env = Object.assign({}, process.env, {PORT: String(PORT), CRM_DB_FILE: FILE, CRM_USERS_DB: path.join(dir, 'users.db'),
  CRM_CONNECTIONS_FILE: path.join(dir, 'c.json'), CRM_REMINDER_FILE: path.join(dir, 'reminders.json'), CRM_REMINDERS: 'manual',
  CRM_BUSINESS_TZ: 'UTC', RIA_ENGINE_TOKEN: '', RIA_ENGINE_PORT: String(PORT + 400), CRM_BUILD_GATE: 'off'});
const LIMIT_MS = Number(process.env.REMINDER_TICK_LIMIT_MS || 15000);

const fails = [];
async function step(name, fn){
  try { const n = await fn(); console.log('ok    ' + name + (n ? '  — ' + n : '')); }
  catch(e){ fails.push(name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = null, log = '';

(async () => {
  try {
    const DAY = new Date().toISOString().slice(0, 10), PEOPLE = 80, PER = 12;
    const team = Array.from({length: PEOPLE}, (_, i) => ({id: 'ZZ-U' + i, name: 'ZZ Person ' + i, email: 'zz' + i + '@remind.test', role: i ? 'RM' : 'Admin', scope: i ? 'own' : 'all', branch: 'ZZ'}));
    const clients = Array.from({length: 3000}, (_, i) => ({id: 'ZZ-C' + i, cmsName: 'ZZ Client ' + i, rmName: 'ZZ-U' + (i % PEOPLE), notes: 'ZZ '.repeat(300)}));
    const acts = [];
    team.forEach((m, i) => { for(let k = 0; k < PER; k++) acts.push({id: 'ZZ-WA-' + i + '-' + k, userId: m.id, title: 'ZZ block ' + k, activityType: 'Client Call', date: DAY, plannedStart: '10:0' + (k % 5), plannedEnd: '11:00', clientId: 'ZZ-C' + ((i * PER + k) % 3000)}); });
    const oldNotes = Array.from({length: 12000}, (_, i) => ({id: 'ZZ-NTF-OLD-' + i, at: DAY + 'T05:00:00.000Z', userId: 'ZZ-U' + (i % PEOPLE), title: 'ZZ old ' + i, body: 'ZZ '.repeat(100), kind: 'general', by: 'server'}));
    const tasks = Array.from({length: 6000}, (_, i) => ({id: 'ZZ-T' + i, description: 'ZZ task ' + i, assignTo: 'ZZ-U' + (i % PEOPLE), dueDate: DAY, clientId: 'ZZ-C' + (i % 3000), overallStatus: 'Not Started'}));
    fs.writeFileSync(FILE, JSON.stringify({team: JSON.stringify(team), clients: JSON.stringify(clients), workActivities: JSON.stringify(acts),
      notifications: JSON.stringify(oldNotes), tasks: JSON.stringify(tasks), config: JSON.stringify({general: {djtTeamEmail: false}})}));
    execFileSync(process.execPath, ['scripts/user.js', 'add', 'zz0@remind.test', 'zzpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
    execFileSync(process.execPath, ['scripts/user.js', 'role', 'zz0@remind.test', 'admin'], {cwd: ROOT, env, stdio: 'ignore'});
    srv = spawn(process.execPath, ['server.js'], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
    let up = false;
    for(let i = 0; i < 150 && !up; i++){ try { up = (await fetch(BASE + '/api/health')).ok; } catch(e){} if(!up) await sleep(100); }
    if(!up) throw new Error('the server did not start: ' + log.slice(-300));
    const r = await fetch(BASE + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: 'email=zz0%40remind.test&password=zzpassword1'});
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const H = {Cookie: cookie, 'Content-Type': 'application/json'};
    const notes = async () => JSON.parse((await (await fetch(BASE + '/api/storage/notifications', {headers: H})).json()).value);

    let took = 0;
    await step('one reminder check on a firm-sized day is quick', async () => {
      const t = Date.now();
      const res = await fetch(BASE + '/api/reminders/run', {method: 'POST', headers: H, body: JSON.stringify({at: DAY + 'T10:06:00.000Z'})});
      await res.text();
      took = Date.now() - t;
      if(res.status !== 200) throw new Error('answered ' + res.status);
      if(took > LIMIT_MS) throw new Error('took ' + took + ' ms (limit ' + LIMIT_MS + ' ms): the server answers nobody meanwhile');
      return took + ' ms';
    });

    await step('every activity\'s reminder was written once, and the old notifications are all kept', async () => {
      await sleep(300);
      const list = await notes();
      const dwt = list.filter(n => n && n.kind === 'dwt-reminder');
      const old = list.filter(n => n && /^ZZ-NTF-OLD-/.test(n.id));
      if(old.length !== 12000) throw new Error(old.length + ' of 12000 old notifications kept');
      if(dwt.length !== PEOPLE * PER) throw new Error(dwt.length + ' DWT reminders written, expected ' + PEOPLE * PER);
      const tags = new Set(dwt.map(n => n.tag));
      if(tags.size !== dwt.length) throw new Error('a reminder was written twice');
      if(dwt.some(n => !/^ZZ-U\d+$/.test(n.userId))) throw new Error('a reminder went to nobody');
      return dwt.length + ' reminders, ' + old.length + ' old kept';
    });

    await step('a second check at the same minute writes nothing new and is quicker still', async () => {
      const before = (await notes()).length;
      const t = Date.now();
      await (await fetch(BASE + '/api/reminders/run', {method: 'POST', headers: H, body: JSON.stringify({at: DAY + 'T10:06:30.000Z'})})).text();
      const ms = Date.now() - t;
      await sleep(300);
      const after = (await notes()).length;
      if(after !== before) throw new Error((after - before) + ' notification(s) written again');
      if(ms > LIMIT_MS) throw new Error('took ' + ms + ' ms');
      return ms + ' ms, nothing repeated';
    });
  } catch(e){
    fails.push('CRASHED: ' + (e && e.stack || e));
  } finally {
    if(srv){ const s = srv; srv = null; const gone = new Promise(r => s.once('exit', r)); s.kill('SIGTERM'); await Promise.race([gone, sleep(20000)]); try { s.kill('SIGKILL'); } catch(e){} }
  }
  if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n') + '\n--- server log ---\n' + log.slice(-1200)); process.exitCode = 1; }
  else { console.log('\nALL CLEAN'); fs.rmSync(dir, {recursive: true, force: true}); }
})();
