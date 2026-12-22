/* A MANAGER OPENS THEIR TEAM'S DJT, AND THEIR TEAM'S TEAM'S; AN ADMIN OPENS ANYONE'S (17-12-2026).

   Asked for: "at time anyone can show only djt but i want a user see their team member djt and also see
   the team member's team member djt and admin see all one djt". The DJT page showed only your own day
   (there was no way to pick anybody else), and a manager whose access scope is "own" is not sent their
   team's tasks or meetings, so even a picked report's day would have been empty.

   A real server with real sign-ins: ZZ Mgr (scope own) ← ZZ Rep (reports to Mgr) ← ZZ Sub (reports to
   Rep through a second-manager mapping). ZZ Other reports to nobody here. Synthetic data only. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 17;
const BASE = 'http://127.0.0.1:' + PORT;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zzdjtteam-'));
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
let srv = null, log = '', browser = null;

(async () => {
  try {
    const now = new Date().toISOString(), today = now.slice(0, 10);
    const perms = {DST: {view: 1, edit: 1, create: 1}, Meetings: {view: 1}, CMS: {view: 1}};
    const mk = (id, name, extra) => Object.assign({id, name, email: id.toLowerCase() + '@djt.test', role: 'Relationship Manager', scope: 'own',
      status: 'Active', branch: 'ZZ', perms, createdAt: now}, extra);
    const team = [mk('ZZ-ADM', 'ZZ Admin', {role: 'Admin', scope: 'all'}), mk('ZZ-MGR', 'ZZ Mgr', {role: 'Manager'}),
      mk('ZZ-REP', 'ZZ Rep', {parentUserId: 'ZZ-MGR'}), mk('ZZ-SUB', 'ZZ Sub', {managerIds: ['ZZ-REP']}), mk('ZZ-OTH', 'ZZ Other', {})];
    const clients = [{id: 'ZZ-C1', cmsName: 'ZZ Client One', rmName: 'ZZ-SUB', branch: 'ZZ', mobile: '9800000001', pan: 'ZZZZZ1234Z'}];
    const task = (id, who, desc, parent) => ({id, description: desc, taskType: 'ZZ Type', assignTo: who, assignedDate: today, dueDate: today,
      overallStatus: 'Not Started', createdBy: who, createdAt: now, parentTaskId: parent || '', clientId: parent ? 'ZZ-C1' : ''});
    const tasks = [task('ZZ-T1', 'ZZ-SUB', 'ZZ Sub main task'), task('ZZ-T1a', 'ZZ-SUB', 'ZZ Sub job today', 'ZZ-T1'),
      task('ZZ-T2', 'ZZ-OTH', 'ZZ Other main task'), task('ZZ-T2a', 'ZZ-OTH', 'ZZ Other job today', 'ZZ-T2')];
    const meetings = [{id: 'ZZ-M1', subject: 'ZZ Rep meeting today', meetingType: 'Internal', assignTo: 'ZZ-REP', createdBy: 'ZZ-REP',
      scheduledDate: today, scheduledTime: '11:00', status: 'Scheduled', createdAt: now}];
    const seed = {team, clients, tasks, meetings, leads: [], reviews: [], businessEntries: [], workActivities: [], djtEntries: [], hrLearning: []};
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
      body: 'email=' + encodeURIComponent(who.toLowerCase() + '@djt.test') + '&password=zzpassword1'})).headers.get('set-cookie').split(';')[0];
    const cookies = {};
    for(const id of ['ZZ-ADM', 'ZZ-MGR', 'ZZ-SUB']) cookies[id] = await signIn(id);
    const rows = (who, user) => fetch(BASE + '/api/djt/rows?user=' + user + '&from=' + today + '&to=' + today, {headers: {Cookie: cookies[who]}});

    await step('a manager on scope "own" is not sent the team\'s tasks with the stores (why the page needs more)', async () => {
      const j = await (await fetch(BASE + '/api/storage/tasks', {headers: {Cookie: cookies['ZZ-MGR']}})).json();
      const ids = JSON.parse(j.value || '[]').map(t => t.id);
      if(ids.includes('ZZ-T1a')) throw new Error('the store already reaches it — the test no longer shows the gap');
      return 'tasks sent: ' + (ids.join(', ') || 'none');
    });

    await step('the manager gets the day of a report\'s report — only that day\'s rows, clients cut to names', async () => {
      const r = await rows('ZZ-MGR', 'ZZ-SUB');
      if(r.status !== 200) throw new Error('answered ' + r.status + ' ' + (await r.text()).slice(0, 200));
      const j = (await r.json()).rows;
      const ids = j.tasks.map(t => t.id).sort().join(',');
      if(ids !== 'ZZ-T1,ZZ-T1a') throw new Error('tasks ' + ids);
      const c = j.clients[0] || {};
      if(c.cmsName !== 'ZZ Client One' || c.mobile || c.pan) throw new Error('client sent as ' + JSON.stringify(c));
      const rep = (await (await rows('ZZ-MGR', 'ZZ-REP')).json()).rows;
      if(!rep.meetings.some(m => m.id === 'ZZ-M1')) throw new Error('the direct report\'s meeting is missing');
      return 'ZZ Sub: ' + ids + '; ZZ Rep: their meeting';
    });

    await step('nobody gets the day of someone who does not report to them', async () => {
      const a = await rows('ZZ-MGR', 'ZZ-OTH'), b = await rows('ZZ-SUB', 'ZZ-MGR');
      if(a.status !== 403 || b.status !== 403) throw new Error('answered ' + a.status + ' / ' + b.status);
      const c = await rows('ZZ-ADM', 'ZZ-OTH');
      if(c.status !== 200) throw new Error('the admin was refused: ' + c.status);
      return 'Mgr → Other 403, Sub → Mgr 403, Admin → Other 200';
    });

    const pw = require('playwright');
    browser = await pw.chromium.launch(process.env.BOSS_CHROME ? {executablePath: process.env.BOSS_CHROME} : {});
    const open = async (who) => {
      const ctx = await browser.newContext({viewport: {width: 1366, height: 900}});
      const [name, value] = cookies[who].split('=');
      await ctx.addCookies([{name, value, url: BASE}]);
      const page = await ctx.newPage();
      await page.goto(BASE + '/', {waitUntil: 'domcontentloaded'});
      await page.waitForFunction(() => typeof DB !== 'undefined' && typeof navigate === 'function' && DB.team && DB.team.length, null, {timeout: 60000});
      await page.waitForTimeout(800);
      await page.evaluate(() => navigate('djt'));
      await page.waitForTimeout(300);
      return page;
    };
    const options = page => page.evaluate(() => Array.from(document.querySelectorAll('#f_djtWho option')).map(o => o.value));

    await step('the manager picks from themselves, their report and their report\'s report — nobody else', async () => {
      const page = await open('ZZ-MGR');
      const o = await options(page);
      if(o.join(',') !== 'ZZ-MGR,ZZ-REP,ZZ-SUB') throw new Error('offered ' + o.join(','));
      await page.selectOption('#f_djtWho', 'ZZ-SUB');
      await page.waitForFunction(() => /ZZ Sub job today/.test(document.body.innerText), null, {timeout: 10000})
        .catch(() => { throw new Error('the report\'s job did not show:\n' + ''); });
      const r = await page.evaluate(() => ({text: document.body.innerText, kept: DB.tasks.some(t => t.id === 'ZZ-T1a'),
        btn: !!Array.from(document.querySelectorAll('button')).find(b => /✓ Complete/.test(b.textContent))}));
      if(!/ZZ Sub — yesterday and today/.test(r.text)) throw new Error('the header does not name ZZ Sub');
      if(r.kept) throw new Error('the report\'s task was kept in the manager\'s own store');
      if(r.btn) throw new Error('the manager can tick a report\'s job complete');
      await page.selectOption('#f_djtWho', 'ZZ-REP');
      await page.waitForFunction(() => /ZZ Rep meeting today/.test(document.body.innerText), null, {timeout: 10000});
      await page.context().close();
      return 'ZZ Sub\'s job and ZZ Rep\'s meeting shown, read-only, nothing kept';
    });

    await step('an admin can pick anybody', async () => {
      const page = await open('ZZ-ADM');
      const o = await options(page);
      for(const id of ['ZZ-MGR', 'ZZ-REP', 'ZZ-SUB', 'ZZ-OTH']) if(!o.includes(id)) throw new Error(id + ' not offered: ' + o.join(','));
      await page.selectOption('#f_djtWho', 'ZZ-OTH');
      await page.waitForFunction(() => /ZZ Other job today/.test(document.body.innerText), null, {timeout: 10000});
      await page.context().close();
      return o.length + ' people offered';
    });

    await step('someone with nobody below them sees just their own day, as before', async () => {
      const page = await open('ZZ-SUB');
      const o = await options(page);
      const txt = await page.evaluate(() => document.body.innerText);
      if(o.length) throw new Error('a picker was offered: ' + o.join(','));
      if(!/ZZ Sub job today/.test(txt)) throw new Error('their own job is missing');
      await page.context().close();
    });
  } catch(e){
    fails.push('CRASHED: ' + (e && e.stack || e));
  } finally {
    if(browser) await browser.close().catch(() => {});
    if(srv){ const s = srv; srv = null; const gone = new Promise(r => s.once('exit', r)); s.kill('SIGTERM'); await Promise.race([gone, sleep(20000)]); try { s.kill('SIGKILL'); } catch(e){} }
  }
  if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n') + '\n--- server log ---\n' + log.slice(-1500)); process.exitCode = 1; }
  else { console.log('\nALL CLEAN'); fs.rmSync(dir, {recursive: true, force: true}); }
})();
