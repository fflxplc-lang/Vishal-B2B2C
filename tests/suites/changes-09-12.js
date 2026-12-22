/* CHANGES 09-12-2026 — "All" on every pager, and the two limits of the load-speed work.

   1. An "All" button beside Next shows every record the filters leave on one page; "15 per page"
      goes back. It works on the big lists drawn a page at a time (DST here) and on ordinary tables,
      and stays chosen through a search.
   2. The audit log is read just after the first screen, not before it: the first screen's batch does
      not carry it, it is in a moment later, and a line written before it came in is kept (nothing
      is overwritten).
   3. The list versions the server keeps are written when it is stopped and read back when it starts,
      so the first open after a deploy is sent only what changed. Checked on a server of the suite's
      own, stopped and started again.
   4. An expired session's sign-in page no longer wipes the data this browser kept; Sign out still does.
   Synthetic data only. */
const {spawn, execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const {suite} = require('../lib/harness');

const ROOT = path.resolve(__dirname, '..', '..');
const OWN_PORT = Number(process.env.BOSS_PORT || 3000) + 401;

function req(method, p, body, headers){
  return new Promise((ok, no) => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({host: '127.0.0.1', port: OWN_PORT, path: p, method, headers: Object.assign(
      data ? {'Content-Type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', 'Content-Length': Buffer.byteLength(data)} : {}, headers || {})}, res => {
      let b = ''; res.setEncoding('utf8'); res.on('data', c => b += c); res.on('end', () => ok({status: res.statusCode, headers: res.headers, body: b}));
    });
    r.on('error', no); if(data) r.write(data); r.end();
  });
}
function startOwn(work){
  const env = Object.assign({}, process.env, {PORT: String(OWN_PORT), CRM_DB_FILE: path.join(work, 'data.json'), CRM_USERS_DB: path.join(work, 'users.db'),
    CRM_CONNECTIONS_FILE: path.join(work, 'connections.json'), CRM_REMINDERS: 'manual', CRM_MEDIA_DIR: path.join(work, 'media')});
  const child = spawn(process.execPath, ['server.js'], {cwd: ROOT, env, stdio: ['ignore', 'ignore', 'ignore']});
  return new Promise((ok, no) => {
    let n = 0;
    const poll = () => req('GET', '/api/health').then(() => ok(child)).catch(() => { if(++n > 150) no(new Error('own server did not start')); else setTimeout(poll, 100); });
    poll();
  });
}
function stopOwn(child){ return new Promise(ok => { child.once('exit', ok); child.kill('SIGTERM'); }); }

suite(async t => {
  t.section('1 · "All" beside Next');
  await t.step('DST: "All" shows every task on one page; "15 per page" goes back; it stays through a search', async () => {
    const r = await t.eval(async () => {
      const me = currentUser || (DB.team[0] && DB.team[0].id) || '';
      for(let i = 0; i < 40; i++) DB.tasks.push({id: 'ZZ-ALL-' + String(i).padStart(3, '0'), assignTo: me, createdBy: me, assignedDate: '2026-12-01',
        dueDate: '2026-12-20', taskType: 'Follow-up Call', status: 'Not Started', description: 'Synthetic All-button task ' + i});
      await save('tasks');
      navigate('dst'); await new Promise(z => setTimeout(z, 600));
      const bar = () => document.querySelector('#content .pg-bar');
      const rows = () => document.querySelectorAll('#dstTable tbody tr:not(.pg-hide)').length;
      const before = rows(), hasAll = !!(bar() && bar().querySelector('.pg-all'));
      bar().querySelector('.pg-all').click(); await new Promise(z => setTimeout(z, 500));
      const all = rows(), info = bar() ? bar().textContent.replace(/\s+/g, ' ') : '';
      const total = DB.tasks.filter(x => !x.deletedAt && !x.parentTaskId).length;
      const s = document.querySelector('#content input.search, #content input[type="search"], #content input[placeholder="Search"]');
      let afterSearch = null;
      if(s){ s.value = 'Synthetic All-button'; s.dispatchEvent(new Event('input', {bubbles: true})); await new Promise(z => setTimeout(z, 700));
        afterSearch = {rows: rows(), info: bar() ? bar().textContent.replace(/\s+/g, ' ') : ''};
        s.value = ''; s.dispatchEvent(new Event('input', {bubbles: true})); await new Promise(z => setTimeout(z, 500)); }
      bar().querySelector('.pg-paged').click(); await new Promise(z => setTimeout(z, 500));
      const back = rows(), backInfo = bar() ? bar().querySelector('.pg-info').textContent.replace(/\s+/g, ' ') : '';
      return {before, hasAll, all, info, total, afterSearch, back, backInfo};
    });
    if(!r.hasAll) throw new Error('no All button');
    if(r.before > 15 || r.all <= 15 || !/Showing all/.test(r.info)) throw new Error(JSON.stringify(r));
    if(r.afterSearch && (!/Showing all/.test(r.afterSearch.info) || r.afterSearch.rows < 40)) throw new Error('search: ' + JSON.stringify(r.afterSearch));
    if(r.back > 15 || !/Page 1 of/.test(r.backInfo)) throw new Error('back: ' + JSON.stringify(r));
    return r.all + ' rows on one page (' + r.info.trim() + '); back to ' + r.back + ' a page';
  });
  await t.step('an ordinary table (hidden rows, not drawn a page at a time) takes "All" too', async () => {
    const r = await t.eval(async () => {
      const c = document.getElementById('content');
      c.insertAdjacentHTML('beforeend', '<div class="table-wrap"><table id="zzAllT"><tbody>' + Array.from({length: 33}, (_, i) => '<tr><td>row ' + i + '</td></tr>').join('') + '</tbody></table></div>');
      pgApply(); const t0 = document.getElementById('zzAllT');
      const shown = () => t0.querySelectorAll('tbody tr:not(.pg-hide)').length;
      const a = shown(); t0.__pgBar.querySelector('.pg-all').click(); const b = shown();
      t0.__pgBar.querySelector('.pg-paged').click(); const c2 = shown();
      t0.closest('.table-wrap').remove(); if(t0.__pgBar) t0.__pgBar.remove();
      return {a, b, c: c2};
    });
    if(r.a !== 15 || r.b !== 33 || r.c !== 15) throw new Error(JSON.stringify(r));
    return '15 → all 33 → 15';
  });

  t.section('2 · the audit log after the first screen');
  await t.step('the first screen\'s read does not carry the audit log; it is in a moment later', async () => {
    await t.eval(async () => { for(let i = 0; i < 5; i++) await logAudit('Clients', 'ZZ-AUD-' + i, 'Synthetic line', []); });
    const batches = [];
    const watch = r => { if(r.url().endsWith('/api/storage-batch') && r.method() === 'POST') { try { batches.push(JSON.parse(r.postData() || '{}').keys || []); } catch(e){} } };
    t.page.on('request', watch);
    await t.page.reload({waitUntil: 'domcontentloaded'});
    await t.page.waitForFunction(() => typeof BOOT_T === 'object' && BOOT_T.report, null, {timeout: 60000});
    await t.page.waitForFunction(() => deferredStores.loaded.has('auditLog'), null, {timeout: 30000});
    t.page.off('request', watch);
    const first = batches[0] || [];
    const r = await t.eval(() => ({n: DB.auditLog.filter(x => /^ZZ-AUD-/.test(x.recordId)).length}));
    if(first.indexOf('auditLog') >= 0) throw new Error('the first read carried the audit log');
    if(!batches.some(b => b.indexOf('auditLog') >= 0)) throw new Error('the audit log was never read');
    if(r.n !== 5) throw new Error(r.n + ' of the 5 lines');
    return 'first read: ' + first.length + ' stores, no audit log; then the log, with all 5 lines';
  });
  await t.step('a line written before the log came in is kept, and nothing already in it is lost', async () => {
    const r = await t.eval(async () => {
      const before = (await (await fetch('/api/storage/auditLog', {headers: apiHeaders()})).json()).value;
      const had = JSON.parse(before).length;
      /* as if the log had not come in yet */
      deferredStores.loaded.delete('auditLog'); deferredStores.promise = null; DB.auditLog = []; storeBaseSet('auditLog', null);
      await logAudit('Clients', 'ZZ-AUD-EARLY', 'Written before the log came in', []);
      /* the line goes to the server on its own (FINOWISE, "Audit lines are sent as themselves"); the rest of the
         log comes with the page's background load, as it does on a live page */
      await deferredReady();
      const after = JSON.parse((await (await fetch('/api/storage/auditLog', {headers: apiHeaders()})).json()).value);
      return {had, now: after.length, early: after.filter(x => x.recordId === 'ZZ-AUD-EARLY').length, page: DB.auditLog.length, loaded: deferredStores.loaded.has('auditLog')};
    });
    if(r.now !== r.had + 1 || r.early !== 1 || r.page !== r.now || !r.loaded) throw new Error(JSON.stringify(r));
    return r.had + ' lines → ' + r.now + '; the early line kept; the page holds all of them';
  });

  t.section('3 · list versions kept across a restart');
  await t.step('stopped and started again, the server still sends a browser only the rows that changed', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'boss-0912-'));
    execFileSync(process.execPath, ['scripts/user.js', 'add', 'own@finowise.test', 'ownpassword1'], {cwd: ROOT, env: Object.assign({}, process.env, {CRM_USERS_DB: path.join(work, 'users.db')}), stdio: 'ignore'});
    execFileSync(process.execPath, ['scripts/user.js', 'role', 'own@finowise.test', 'admin'], {cwd: ROOT, env: Object.assign({}, process.env, {CRM_USERS_DB: path.join(work, 'users.db')}), stdio: 'ignore'});
    let child = await startOwn(work);
    try {
      const login = await req('POST', '/login', 'email=own%40finowise.test&password=ownpassword1&next=%2F');
      const cookie = String((login.headers['set-cookie'] || [])[0] || '').split(';')[0];
      const build = JSON.parse((await req('GET', '/api/build', undefined, {Cookie: cookie})).body).build;
      const H = {Cookie: cookie, 'X-CRM-Build': build, 'X-CRM-Stamped': '1'};
      const rows = Array.from({length: 400}, (_, i) => ({id: 'ZZ-R-' + i, description: 'Synthetic restart row ' + i + ' ' + 'x'.repeat(200)}));
      const put = await req('PUT', '/api/storage/tasks', {value: JSON.stringify(rows), removed: []}, H);
      if(put.status !== 200) throw new Error('first write: ' + put.status + ' ' + put.body.slice(0, 200));
      const b1 = JSON.parse((await req('POST', '/api/storage-batch', {keys: ['tasks'], deltas: true}, H)).body);
      const held = b1.hashes.tasks;
      const edited = JSON.parse(JSON.parse((await req('GET', '/api/storage/tasks', undefined, H)).body).value);
      edited[123].description = 'changed while the server was up';
      const put2 = await req('PUT', '/api/storage/tasks', {value: JSON.stringify(edited), removed: []}, Object.assign({'X-CRM-Replace': '1'}, H));
      if(put2.status !== 200) throw new Error('second write: ' + put2.status);
      await stopOwn(child); child = null;
      const kept = path.join(work, 'media', '.delta-cache.json');
      if(!fs.existsSync(kept)) throw new Error('nothing kept at the stop');
      const mode = (fs.statSync(kept).mode & 0o777).toString(8);
      child = await startOwn(work);
      await new Promise(z => setTimeout(z, 600));             // the kept versions are read just after the start
      /* signed in again: without CRM_SESSION_SECRET a test server's sessions do not outlive it */
      const login2 = await req('POST', '/login', 'email=own%40finowise.test&password=ownpassword1&next=%2F');
      H.Cookie = String((login2.headers['set-cookie'] || [])[0] || '').split(';')[0];
      const b2 = JSON.parse((await req('POST', '/api/storage-batch', {keys: ['tasks'], have: {tasks: held}, haveLen: {}, deltas: true}, H)).body);
      const d = b2.deltas && b2.deltas.tasks;
      if(!d) throw new Error('sent ' + (b2.values && b2.values.tasks ? 'whole' : 'nothing') + ' after the restart');
      if(d.put.length !== 1 || d.put[0][0] !== 123 || d.removed.length) throw new Error(JSON.stringify(d).slice(0, 300));
      return 'after the restart: 1 changed row of 400 sent; kept file mode ' + mode;
    } finally {
      if(child) await stopOwn(child);
      fs.rmSync(work, {recursive: true, force: true});
    }
  });

  t.section('4 · an expired session keeps what this browser holds');
  await t.step('the sign-in page no longer wipes the browser\'s copy; Sign out still does', async () => {
    const html = await new Promise((ok, no) => http.get(t.url('/login'), res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => b += c); res.on('end', () => ok(b)); }).on('error', no));
    if(!/id="password"/.test(html)) throw new Error('not the sign-in page');
    if(/deleteDatabase\('boss-cache'\)/.test(html)) throw new Error('the sign-in page still wipes it');
    const src = await t.eval(() => String(signOut));
    if(!/BossCache\.clear\(\)/.test(src)) throw new Error('Sign out no longer wipes it');
    return 'sign-in page leaves it; Sign out clears it';
  });

  t.section('tidying up');
  await t.step('the synthetic tasks are removed', async () => {
    await t.eval(async () => {
      DB.tasks = DB.tasks.filter(r => !String(r.id).startsWith('ZZ-ALL-'));
      ssetBulkNext = true; try { await save('tasks'); } finally { ssetBulkNext = false; }
    });
    return 'removed';
  });
});
