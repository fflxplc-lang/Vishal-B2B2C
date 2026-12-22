/* BOSS OPENS QUICKLY, AND OPENING CHANGES NOTHING (18-11-2026).

   A refresh read 120-odd stores one after another, uncompressed, and saved
   the firm's config twice — removing the department list and rebuilding it —
   which sent every colleague's open tab to re-read it. Now:

     · the stores arrive in one or two requests, compressed;
     · a refresh writes nothing at all;
     · a department nobody is filed under survives refreshes;
     · the scripts and the page go compressed, and come back "not modified"
       on a refresh. */
const {suite} = require('../lib/harness');

suite(async t => {
  const page = t.page;

  /* What one refresh sends: every request, and every write. */
  async function reload(){
    const reqs = [];
    const on = r => reqs.push({m: r.method(), u: r.url().replace(t.base, '')});
    page.on('request', on);
    await t.home();
    await t.wait(1500);
    page.off('request', on);
    return reqs;
  }

  await t.step('a department nobody is filed under is set up', async () => {
    await t.eval(async ()=>{
      DB.config.departments = (DB.config.departments || []).concat([{id: 'DEP-ZZ-EMPTY', name: 'ZZ Research Desk', active: true, createdAt: '2026-01-02T00:00:00.000Z'}]);
      await save('config');
    });
    await reload();                                   // the first refresh may tidy what earlier builds left
    return 'ZZ Research Desk, no members';
  });

  await t.step('a refresh reads the stores in one or two requests and writes nothing', async () => {
    const reqs = await reload();
    const batch = reqs.filter(r=>r.u === '/api/storage-batch').length;
    const single = reqs.filter(r=>r.m === 'GET' && /^\/api\/storage\//.test(r.u)).map(r=>r.u);
    const writes = reqs.filter(r=>r.m !== 'GET' && r.u !== '/api/storage-batch' && !/^\/api\/(events|presence|heartbeat|errors?|client-log|load-report)/.test(r.u)).map(r=>r.m + ' ' + r.u);
    const bad = [];
    if(batch < 1 || batch > 2) bad.push(batch + ' batch reads');
    if(single.length > 3) bad.push(single.length + ' single reads: ' + single.join(', '));
    if(writes.length) bad.push('wrote on opening: ' + writes.join(', '));
    if(bad.length) throw new Error(bad.join(' | '));
    return batch + ' batch request(s), ' + single.length + ' single read(s), no writes';
  });

  await t.step('the department nobody is in is still there, as it was', async () => {
    await reload();
    const d = await t.eval(async ()=>{
      const live = JSON.parse((await (await fetch('/api/storage/config', {headers: apiHeaders()})).json()).value).departments || [];
      return live.find(x=>x.id === 'DEP-ZZ-EMPTY') || null;
    });
    if(!d || d.name !== 'ZZ Research Desk' || d.createdAt !== '2026-01-02T00:00:00.000Z' || d.restored) throw new Error(JSON.stringify(d));
    return 'kept, with its own creation date';
  });

  await t.step('the batch read answers exactly what single reads answer, and a store that does not exist as null', async () => {
    const r = await t.eval(async ()=>{
      const keys = ['clients', 'team', 'config', 'zzNoSuchStore'];
      const b = await (await fetch('/api/storage-batch', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({keys})})).json();
      const out = {};
      for(const k of keys){
        const res = await fetch('/api/storage/' + k, {headers: apiHeaders()});
        const one = res.status === 404 ? null : (await res.json()).value;
        out[k] = one === b.values[k];
      }
      return out;
    });
    if(Object.values(r).some(x=>!x)) throw new Error(JSON.stringify(r));
    return 'clients, team, config the same; the missing store null';
  });

  await t.step('data, the page and its scripts go compressed; a refresh of a script comes back "not modified"', async () => {
    const r = await t.eval(async ()=>{
      const h = {'Accept-Encoding': 'gzip'};
      const big = await fetch('/api/storage-batch', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, h, apiHeaders()), body: JSON.stringify({keys: ['config']})});
      return {batch: big.headers.get('content-encoding')};
    });
    const raw = async (p, extra) => {
      const http = require('http');
      return new Promise((ok, no) => {
        const cookie = (await_cookie || '');
        http.get(t.base + p, {headers: Object.assign({'Accept-Encoding': 'gzip', Cookie: cookie}, extra || {})}, res => { res.resume(); ok({status: res.statusCode, enc: res.headers['content-encoding'], etag: res.headers.etag}); }).on('error', no);
      });
    };
    const cookies = await page.context().cookies();
    var await_cookie = cookies.map(c=>c.name + '=' + c.value).join('; ');
    const html = await raw('/'), js = await raw('/multi-asset.js');
    const again = await raw('/multi-asset.js', {'If-None-Match': js.etag});
    const bad = [];
    // a browser always offers brotli too, and the server prefers it since 09-12-2026 (load-speed.js)
    if(r.batch !== 'gzip' && r.batch !== 'br') bad.push('batch not compressed: ' + r.batch);
    if(html.status !== 200 || html.enc !== 'gzip') bad.push('page: ' + JSON.stringify(html));
    if(js.status !== 200 || js.enc !== 'gzip') bad.push('script: ' + JSON.stringify(js));
    if(again.status !== 304) bad.push('refresh of the script: ' + again.status);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'batch ' + r.batch + ' · page gzip · script gzip, then 304';
  });

  await t.step('a refresh reuses what this browser already holds: the server sends only what changed', async () => {
    await reload();                                   // the browser now holds every store
    const sizes = [];
    const on = async r => { if(r.url().endsWith('/api/storage-batch')){ try { const j = JSON.parse(await r.text()); sizes.push({sent: Object.keys(j.hashes || {}).length, same: (j.same || []).length}); } catch(e){} } };
    page.on('response', on);
    await reload();
    page.off('response', on);
    const sent = sizes.reduce((a, x)=>a + x.sent, 0), same = sizes.reduce((a, x)=>a + x.same, 0);
    if(same < 5 || sent > 2) throw new Error(JSON.stringify(sizes));
    return same + ' stores reused from this browser, ' + sent + ' sent';
  });

  await t.step('a colleague\'s change made between two refreshes is on screen after the second — the browser\'s copy is never trusted on its own', async () => {
    const id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Cache Client', rmName: currentUser, city: 'Before', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients'); return c.id;
    });
    await reload();
    /* somebody else's save, straight to the server */
    await t.eval(async id=>{
      const r = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json', 'X-Client-Id': 'zz-colleague'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id, set: {city: 'After'}}], removed: []}})});
      if(!r.ok) throw new Error('colleague save ' + r.status);
    }, id);
    await reload();
    const city = await t.eval(id=>(DB.clients.find(c=>c.id === id) || {}).city, id);
    if(city !== 'After') throw new Error('shows ' + city);
    return 'the colleague\'s "After" is on screen';
  });

  await t.step('each load reports its timings; opening wrote nothing', async () => {
    await t.wait(2000);
    const st = await t.eval(async ()=>(await (await fetch('/api/load-stats')).json()));
    const last = (st.loads || [])[0];
    if(!last || !(last.total > 0) || last.writes !== 0) throw new Error(JSON.stringify(last));
    return 'last load: ' + last.total + ' ms, ' + last.fromCache + ' stores from the browser, ' + last.writes + ' writes · store ' + st.storeMB + ' MB';
  });

  await t.step('signing out wipes what the browser kept', async () => {
    const before = await t.eval(async ()=>{ const dbs = indexedDB.databases ? await indexedDB.databases() : []; return dbs.some(d=>d.name === 'boss-cache'); });
    await Promise.all([page.waitForNavigation({waitUntil: 'domcontentloaded'}), t.eval(()=>signOut())]);
    await t.wait(700);
    const after = await page.evaluate(async ()=>{ const dbs = indexedDB.databases ? await indexedDB.databases() : []; return {at: location.pathname, db: dbs.some(d=>d.name === 'boss-cache'), who: localStorage.getItem('boss-cache-who')}; });
    await require('../lib/signin')(page, t.base);
    if(!before || after.db || after.who || after.at !== '/login') throw new Error(JSON.stringify({before, after}));
    return 'held before; gone once signed out';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
