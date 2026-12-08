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
    await page.waitForFunction(() => typeof DB !== 'undefined' && DB && DB.clients && DB.clients.length && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 120000, polling: 100});
    await page.waitForTimeout(3000);
    const views = await page.evaluate(() => [...new Set([...document.querySelectorAll('[onclick*="navigate(\'"]')].map(el => (/navigate\('([a-z0-9_-]+)'\)/i.exec(el.getAttribute('onclick')) || [])[1]).filter(Boolean))]);
    const details = await page.evaluate(() => [['cms', DB.clients[5].id], ['lms', DB.leads[5].id], ['rms', DB.reviews[5].id], ['dst', DB.tasks[5].id],
      ['pob', (DB.pjOnboarding || [])[5] && DB.pjOnboarding[5].id], ['ptprofile', 'P:' + ((DB.pjOnboarding || [])[5] || {}).id]].filter(x => x[1] && !/undefined/.test(x[1])));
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
