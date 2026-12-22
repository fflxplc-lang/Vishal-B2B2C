/* HOW LONG EACH SCREEN TAKES TO DRAW — every module, on a firm-sized store.

   Starts a server on the same store as boot-bench (60 people, 2,300 clients,
   3,000 leads, reviews and tasks, 20,000 audit lines) plus partners, signs in
   as an admin, then opens every screen the menu offers, and one client, lead,
   review and task, timing each from the click to the screen being drawn and
   noting any script error it raised. Screens slower than the threshold are
   listed first.
   Usage:  node tests/perf/view-bench.js [slowMs]        (default 300) */
const path = require('path'), fs = require('fs'), {spawn, execFileSync} = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const {chromium} = require(path.join(__dirname, '..', 'node_modules', 'playwright-core'));
const {bigStore} = require('./boot-bench');
const SLOW = Number(process.argv[2] || 300);
const PORT = 3092, WORK = path.join(__dirname, '..', '.work', 'perf-views');

function withPartners(store){
  const now = new Date().toISOString(), pad = (n, w) => String(n).padStart(w, '0');
  const team = JSON.parse(store.team), clients = JSON.parse(store.clients);
  const pms = [], pob = [];
  for(let i = 0; i < 300; i++){
    const id = 'POB-P' + pad(i, 4), pid = 'PMS-P' + pad(i, 4);
    pms.push({id: pid, firstName: 'Partner', lastName: String(i), email: 'partner' + i + '@perf.test', mobile: '96' + pad(i, 8), assignedTo: team[i % 60].id, pmsStage: 'onboarded', createdAt: now});
    pob.push({id, partnerId: pid, firstName: 'Partner', lastName: String(i), email: 'partner' + i + '@perf.test', mobile: '96' + pad(i, 8), partnerCode: 'FLX-' + pad(i, 4),
      role: ['Ninja', 'Super Ninja', 'Sherpa'][i % 3], assignedTo: team[i % 60].id, pobStage: 'active', createdAt: now, payments: [], tasks: [], attempts: [], roleHistory: []});
    if(i < 120) team.push({id: 'USR-PP' + pad(i, 4), name: 'Partner ' + i, email: 'partner' + i + '@perf.test', role: 'Ninja', status: 'Active', scope: 'own',
      perms: {}, adminFlags: {}, partnerPobId: id, partnerLevel: ['L1', 'L2', 'L3'][i % 3], parentUserId: team[i % 60].id, createdAt: now});
  }
  clients.forEach((c, i) => { if(i % 4 === 0) c.partnerPobId = 'POB-P' + pad(i % 300, 4); });
  const holdings = clients.slice(0, 1500).map((c, i) => ({id: 'PH-' + i, clientId: c.id, platform: 'NJ', product: 'Mutual Fund', current: 100000 + i * 10, invested: 90000, source: i % 3 ? 'import' : 'multiasset'}));
  const sips = clients.slice(0, 1200).map((c, i) => ({id: 'PS-' + i, clientId: c.id, monthlyAmount: 2000 + i}));
  const meetings = Array.from({length: 1500}, (_, i) => ({id: 'MTG-' + i, subject: 'Meeting ' + i, clientId: clients[i % 2300].id, scheduledDate: '2026-12-0' + (1 + i % 9), assignTo: team[i % 60].id, status: 'Scheduled', createdAt: now}));
  return Object.assign({}, store, {team: JSON.stringify(team), clients: JSON.stringify(clients), pjPartners: JSON.stringify(pms), pjOnboarding: JSON.stringify(pob),
    platformHoldings: JSON.stringify(holdings), platformSips: JSON.stringify(sips), meetings: JSON.stringify(meetings)});
}

(async () => {
  fs.rmSync(WORK, {recursive: true, force: true}); fs.mkdirSync(WORK, {recursive: true});
  const env = Object.assign({}, process.env, {CRM_USERS_DB: path.join(WORK, 'users.db')});
  execFileSync('node', ['scripts/user.js', 'add', 'perf@perf.test', 'perfpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
  execFileSync('node', ['scripts/user.js', 'role', 'perf@perf.test', 'admin'], {cwd: ROOT, env, stdio: 'ignore'});
  fs.writeFileSync(path.join(WORK, 'data.json'), JSON.stringify(withPartners(bigStore())));
  const srv = spawn('node', ['server.js'], {cwd: ROOT, env: Object.assign(env, {PORT, CRM_DB_FILE: path.join(WORK, 'data.json'), CRM_REMINDERS: 'manual',
    CRM_CONNECTIONS_FILE: path.join(WORK, 'conn.json')}), stdio: 'ignore'});
  for(let i = 0; i < 100; i++){ try { await fetch('http://localhost:' + PORT + '/api/health'); break; } catch(e){ await new Promise(r => setTimeout(r, 100)); } }
  const browser = await chromium.launch({executablePath: process.env.BOSS_CHROME || undefined});
  const errors = [];
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 800}});
    page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 200)));
    page.on('dialog', d => d.dismiss().catch(() => {}));
    const base = 'http://localhost:' + PORT;
    await page.goto(base + '/login');
    await page.fill('#email', 'perf@perf.test'); await page.fill('#password', 'perfpassword1');
    await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
    await page.waitForFunction(() => typeof DB !== 'undefined' && DB && DB.clients && DB.clients.length && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 120000});
    await page.waitForTimeout(4000);
    if(process.env.AS === 'rm'){
      /* An RM's own account (USR-P001, own scope), the way BOSS makes one: synced from the team, then signed in. */
      const acct = await page.evaluate(async () => (await fetch('/api/users/sync', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({memberId: 'USR-P001', email: 'p1@perf.test'})})).json());
      const ctx = await browser.newContext({viewport: {width: 1500, height: 950}});
      const pg = await ctx.newPage();
      await pg.goto(base + '/login'); await pg.fill('#email', 'p1@perf.test'); await pg.fill('#password', acct.password);
      await Promise.all([pg.waitForNavigation(), pg.click('button[type=submit]')]);
      /* a new account chooses its own password first, as a person would */
      if(/set-password/.test(pg.url())){
        const pw = 'Zz!perf-rm-password1';
        const r = await pg.evaluate(async ([cur, pw]) => (await fetch('/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({current: cur, password: pw, confirm: pw})})).status, [acct.password, pw]);
        if(r !== 200) throw new Error('could not set the RM password: ' + r);
        await pg.goto(base + '/');
      }
      await pg.waitForFunction(() => typeof DB !== 'undefined' && DB && DB.clients && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 120000});
      await pg.waitForTimeout(3000);
      page = pg;
      console.log('signed in as an RM: ' + await page.evaluate(() => DB.clients.length + ' clients, ' + DB.reviews.length + ' reviews, ' + DB.tasks.length + ' tasks in reach'));
    }
    if(Number(process.env.THROTTLE) > 1){
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', {rate: Number(process.env.THROTTLE)});
      console.log('browser slowed ' + process.env.THROTTLE + 'x (an ordinary office PC)');
    }
    /* PROFILE=view: a CPU profile of drawing that one screen, the functions that took the time, by self time
       and by total time (21-12-2026, for the slow Insights › Analytics page). */
    if(process.env.PROFILE){
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', {interval: 100});
      await cdp.send('Profiler.start');
      await page.evaluate(v => { const [a, b] = v.split(':'); navigate(a, b); }, process.env.PROFILE);
      const {profile} = await cdp.send('Profiler.stop');
      const byId = new Map(profile.nodes.map(n => [n.id, n])), self = new Map(), parent = new Map();
      profile.nodes.forEach(n => (n.children || []).forEach(c => parent.set(c, n.id)));
      const dt = profile.timeDeltas, cnt = new Map();
      profile.samples.forEach((id, i) => cnt.set(id, (cnt.get(id) || 0) + (dt[i] || 0)));
      const name = n => (n.callFrame.functionName || '(anon)') + ':' + (n.callFrame.lineNumber + 1);
      const tot = new Map();
      for(const [id, us] of cnt){
        const n = byId.get(id); self.set(name(n), (self.get(name(n)) || 0) + us);
        const seen = new Set(); let cur = id;
        while(cur){ const nm = name(byId.get(cur)); if(!seen.has(nm)){ seen.add(nm); tot.set(nm, (tot.get(nm) || 0) + us); } cur = parent.get(cur); }
      }
      const top = m => [...m].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => '  ' + String(Math.round(v / 1000)).padStart(6) + ' ms  ' + k).join('\n');
      console.log('self time:\n' + top(self) + '\ntotal time:\n' + top(tot));
      return;
    }
    /* REPORTS=1: how long each report under Insights › Reports takes to draw. */
    if(process.env.REPORTS){
      const r = await page.evaluate(async () => {
        const out = [];
        for(const rep of REPORTS){
          const t0 = performance.now(); let err = '';
          try { openReport(rep.id); } catch(e){ err = String(e).slice(0, 80); }
          await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
          out.push([rep.id, Math.round(performance.now() - t0), err]);
        }
        return out;
      });
      r.forEach(x => console.log(('report ' + x[0]).padEnd(34) + String(x[1]).padStart(6) + ' ms ' + x[2]));
      return;
    }
    const views = (process.env.VIEWS || 'dashboard,lms,lng,cms,rms,dst,recommendations,meetings,calls,arc,dwt,djt,business,transactions,campaigns,projects,reports,mis,analytics,sdcanalytics,skills,teammembers,queries,recyclebin,approvals,profile,hrdashboard,hrattendance,portfolio').split(',');
    const ids = await page.evaluate(() => ({c: DB.clients[5].id, r: DB.reviews[5].id, l: DB.leads[5].id}));
    const cases = views.map(v => [v, null]).concat([['cms', ids.c], ['rms', ids.r], ['lms', ids.l], ['settings', 'importmgmt'], ['settings', 'sdccourses']]);
    const out = [];
    const time = async (v, arg) => {
      const before = errors.length;
      const ms = await page.evaluate(async ([v, arg]) => {
        const t0 = performance.now();
        if(arg) navigate(v, arg); else navigate(v);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return Math.round(performance.now() - t0) + (window.BENCH_ROWS ? 0 : 0);
      }, [v, arg]).catch(e => -1);
      const rows = await page.evaluate(() => document.querySelectorAll('#content tr').length).catch(() => 0);
      out.push({view: v + (arg ? ' (record)' : ''), ms, rows, errors: errors.slice(before)});
      await page.waitForTimeout(150);
    };
    if(process.env.PROFILE){
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', {interval: 200});
      for(const v of process.env.PROFILE.split(',')){
        await page.evaluate(() => navigate('dashboard')); await page.waitForTimeout(300);
        await cdp.send('Profiler.start');
        await page.evaluate(async v => { navigate(v); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }, v);
        const {profile} = await cdp.send('Profiler.stop');
        const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
        const dt = profile.timeDeltas; profile.samples.forEach((id, i) => { const n = byId.get(id); const k = (n.callFrame.functionName || '(anon)') + ':' + (n.callFrame.lineNumber + 1);
          self.set(k, (self.get(k) || 0) + (dt[i] || 0)); });
        console.log('--- ' + v + ' — self time ---');
        [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).forEach(([k, us]) => console.log(String(Math.round(us / 1000)).padStart(6) + ' ms  ' + k));
      }
      return;
    }
    for(const v of views) await time(v);
    for(const [v, id] of details) await time(v, id);
    out.sort((a, b) => b.ms - a.ms);
    const slow = out.filter(x => x.ms >= SLOW), broken = out.filter(x => x.errors.length || x.ms < 0);
    console.log(out.length + ' screens · slower than ' + SLOW + ' ms: ' + slow.length + ' · with script errors: ' + broken.length);
    out.slice(0, 25).forEach(x => console.log(String(x.ms).padStart(6) + ' ms  ' + String(x.rows).padStart(5) + ' rows  ' + x.view + (x.errors.length ? '   ERROR: ' + x.errors.join(' | ') : '')));
    if(broken.length){ console.log('--- errors ---'); broken.forEach(x => console.log(x.view + ': ' + (x.errors.join(' | ') || 'navigation failed'))); }
    const med = out.map(x => x.ms).sort((a, b) => a - b)[Math.floor(out.length / 2)];
    console.log('median ' + med + ' ms');
  } finally { await browser.close(); srv.kill(); }
})().catch(e => { console.error(e); process.exit(1); });
