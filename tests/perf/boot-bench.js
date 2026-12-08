/* HOW LONG BOSS TAKES TO OPEN — measured, not guessed (18-11-2026).

   Starts a server on a store the size of a working firm's, signs in, and
   reloads the page several times over a simulated office connection
   (latency and bandwidth below), reporting for each load:
     drawn    — from pressing reload to the first screen with data on it
     requests — how many went out before that, and how much came down
     data     — when the first and last store read finished
   Usage:  node tests/perf/boot-bench.js [latencyMs] [downMbps] [runs]   */
const path = require('path'), fs = require('fs'), {spawn, execFileSync} = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const {chromium} = require(path.join(__dirname, '..', 'node_modules', 'playwright-core'));
const LAT = Number(process.argv[2] || 60), MBPS = Number(process.argv[3] || 20), RUNS = Number(process.argv[4] || 3);
const PORT = 3091, WORK = path.join(__dirname, '..', '.work', 'perf');

function bigStore(){
  const now = new Date().toISOString(), s = {};
  const pad = (n, w) => String(n).padStart(w, '0');
  const team = Array.from({length: 60}, (_, i) => ({id: 'USR-P' + pad(i, 3), name: 'Person ' + i, email: 'p' + i + '@perf.test', role: i ? 'RM' : 'Admin',
    status: 'Active', scope: 'own', branch: ['Varanasi', 'Mumbai', 'Pune'][i % 3], perms: {CMS: {view: 1, edit: 1}}, adminFlags: {}, createdAt: now}));
  const filler = (n) => Object.fromEntries(Array.from({length: n}, (_, k) => ['field' + k, 'value ' + k + ' some text here']));
  const clients = Array.from({length: 2300}, (_, i) => Object.assign({id: 'CMS-P' + pad(i, 5), cmsName: 'Client ' + i, rmName: team[i % 60].id, branch: team[i % 60].branch,
    mobile: '98' + pad(i, 8), pan: 'ABCDE' + pad(i, 4) + 'F', state: 'cifSent', createdAt: now}, filler(30)));
  const leads = Array.from({length: 3000}, (_, i) => Object.assign({id: 'LMS-P' + pad(i, 5), firstName: 'Lead', lastName: String(i), assignedTo: team[i % 60].id,
    branch: team[i % 60].branch, mobile: '97' + pad(i, 8), createdAt: now}, filler(15)));
  const reviews = Array.from({length: 3000}, (_, i) => Object.assign({id: 'RMS-P' + pad(i, 5), clientId: clients[i % 2300].id, reviewType: 'Portfolio Review', meetingDate: '2027-01-01'}, filler(8)));
  const tasks = Array.from({length: 3000}, (_, i) => Object.assign({id: 'TSK-P' + pad(i, 5), title: 'Task ' + i, assignTo: team[i % 60].id, dueDate: '2026-12-01'}, filler(8)));
  const audit = Array.from({length: 20000}, (_, i) => ({id: 'AUD-P' + i, module: 'CMS', recordId: clients[i % 2300].id, action: 'Client Updated', by: team[i % 60].id, at: now,
    changes: [{field: 'city', oldValue: 'A', newValue: 'B'}]}));
  const uploads = Array.from({length: 40}, (_, i) => ({id: 'UP-P' + i, platform: 'NJ', fileName: 'f' + i + '.xlsx', uploadedAt: now, rows: 400}));
  Object.assign(s, {team, clients, leads, reviews, tasks, auditLog: audit, assetUploads: uploads,
    notifications: Array.from({length: 5000}, (_, i) => ({id: 'N' + i, userId: team[i % 60].id, text: 'Something happened ' + i, at: now}))});
  uploads.forEach((u, j) => { s['assetRows.' + u.id] = Array.from({length: 400}, (_, i) => ({cid: clients[(j * 400 + i) % 2300].id, scheme_name: 'Scheme ' + i, folio: 'F' + i,
    current_value: 100000 + i, invested: 90000, units: 12.3, nav: 45.6, platform: 'NJ', product: 'Mutual Fund'})); });
  const out = {}; Object.keys(s).forEach(k => { out[k] = JSON.stringify(s[k]); });
  return out;
}

module.exports = {bigStore};
if(require.main === module) (async () => {
  fs.rmSync(WORK, {recursive: true, force: true}); fs.mkdirSync(WORK, {recursive: true});
  const env = Object.assign({}, process.env, {CRM_USERS_DB: path.join(WORK, 'users.db')});
  execFileSync('node', ['scripts/user.js', 'add', 'perf@perf.test', 'perfpassword1'], {cwd: ROOT, env, stdio: 'ignore'});
  execFileSync('node', ['scripts/user.js', 'role', 'perf@perf.test', 'admin'], {cwd: ROOT, env, stdio: 'ignore'});
  const store = bigStore();
  fs.writeFileSync(path.join(WORK, 'data.json'), JSON.stringify(store));
  console.log('store: ' + (fs.statSync(path.join(WORK, 'data.json')).size / 1e6).toFixed(1) + ' MB on disk');
  const srv = spawn('node', ['server.js'], {cwd: ROOT, env: Object.assign(env, {PORT, CRM_DB_FILE: path.join(WORK, 'data.json'), CRM_REMINDERS: 'manual',
    CRM_CONNECTIONS_FILE: path.join(WORK, 'conn.json')}), stdio: 'ignore'});
  for(let i = 0; i < 100; i++){ try { await fetch('http://localhost:' + PORT + '/api/health'); break; } catch(e){ await new Promise(r => setTimeout(r, 100)); } }
  const browser = await chromium.launch({executablePath: process.env.BOSS_CHROME || undefined});
  try {
    const page = await browser.newPage();
    const base = 'http://localhost:' + PORT;
    await page.goto(base + '/login');
    await page.fill('#email', 'perf@perf.test'); await page.fill('#password', 'perfpassword1');
    await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
    const drawn = () => page.waitForFunction(() => typeof DB !== 'undefined' && DB && DB.config && DB.clients && DB.clients.length
      && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 120000, polling: 20});
    await drawn(); await page.waitForTimeout(3000);           // first load runs the one-off migrations; settle
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: LAT, downloadThroughput: MBPS * 125000, uploadThroughput: 5 * 125000});
    let bytes = 0, reqs = 0;
    cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; reqs++; });
    if(process.env.BENCH_DETAIL) cdp.on('Network.requestWillBeSent', e => { if(e.request.method !== 'GET') console.log('  ' + e.request.method + ' ' + e.request.url.replace(/^https?:\/\/[^/]+/, '') + ' ' + (e.request.url.indexOf('batch') < 0 ? (e.request.postData || '').slice(0, 700) : '')); });
    const res = [];
    for(let r = 0; r < RUNS; r++){
      bytes = 0; reqs = 0;
      const t0 = Date.now();
      await page.reload({waitUntil: 'commit'});
      await drawn();
      const ms = Date.now() - t0;
      const st = await page.evaluate(() => { const e = performance.getEntriesByType('resource').filter(x => /\/api\/storage/.test(x.name));
        return {n: e.length, first: Math.round(Math.min(...e.map(x => x.responseEnd))), last: Math.round(Math.max(...e.map(x => x.responseEnd))),
          html: Math.round(performance.getEntriesByType('navigation')[0].responseEnd), dcl: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd)}; });
      res.push(ms);
      const rep = await page.evaluate(() => new Promise(ok => { const t = setInterval(() => { if(typeof BOOT_T === 'object' && BOOT_T.report){ clearInterval(t); ok(BOOT_T.report); } }, 50); setTimeout(() => ok(null), 5000); }));
      if(rep) console.log(`        page's report: data ${Math.round(rep.data)} ms, drawn ${Math.round(rep.drawn)} ms · ${rep.stores} stores: ${rep.fromCache} from this browser, ${rep.sent} sent · ${(rep.bytesDown / 1e6).toFixed(2)} MB of data · server ${rep.serverMs} ms · writes ${rep.writes} · slowest steps: ${rep.slowSteps.slice(0, 4).map(s => s[0] + ' ' + Math.round(s[1])).join(', ')}`);
      if(process.env.BENCH_DETAIL && r === 0){
        const d = await page.evaluate(() => performance.getEntriesByType('resource').map(x => Math.round(x.startTime) + '→' + Math.round(x.responseEnd) + ' ' + Math.round(x.encodedBodySize / 1024) + 'KB ' + x.name.replace(location.origin, '')));
        console.log(d.join('\n'));
      }
      console.log(`load ${r + 1}: drawn ${ms} ms · ${reqs} requests, ${(bytes / 1e6).toFixed(2)} MB down · page html by ${st.html} ms, script ready ${st.dcl} ms · ${st.n} store reads, first done ${st.first} ms, last ${st.last} ms`);
      await page.waitForTimeout(2500);
    }
    res.sort((a, b) => a - b);
    console.log(`median drawn: ${res[Math.floor(res.length / 2)]} ms  (latency ${LAT} ms, ${MBPS} Mbps)`);
  } finally { await browser.close(); srv.kill(); }
})().catch(e => { console.error(e); process.exit(1); });
