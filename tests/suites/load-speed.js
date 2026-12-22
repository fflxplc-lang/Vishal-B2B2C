/* OPENING BOSS QUICKLY (09-12-2026).

   Asked: "The website currently takes approximately 30 seconds to load." The live load reports
   (/api/load-stats) showed where: whenever anybody changed one row of a large list (a task, a client,
   a notification read), everybody who opened BOSS next downloaded that whole list again — up to
   16 MB per open — and the browser read all of its kept copies before even asking the server.

   Checked here, on synthetic data only:
   1. A list with one row changed, one row inserted in the middle and one row removed comes back as
      only those rows (a "delta"), and the list the browser rebuilds is exactly the server's.
   2. Rows that kept their content but moved are not sent as a delta (the whole list is sent instead),
      and the result is still exactly the server's.
   3. The browser asks the server from its index of fingerprints, without waiting for its copies; a copy
      that turns out to be gone is read again in one request for all of them, not one per store.
   4. The page goes compressed with brotli when the browser takes it, and names each of its own
      scripts by version; a named version is kept by the browser, an unnamed ask is checked again. */
const {suite} = require('../lib/harness');

suite(async t => {
  const reload = async () => {
    await t.page.reload({waitUntil: 'domcontentloaded'});
    await t.page.waitForFunction(() => typeof BOOT_T === 'object' && BOOT_T.report, null, {timeout: 60000});
    await t.wait(600);
  };
  const sameAsServer = keys => t.eval(async keys => {
    const out = {};
    for(const k of keys){
      const j = await (await fetch('/api/storage/' + k, {headers: apiHeaders()})).json();
      out[k] = j.value === JSON.stringify(DB[k]);
    }
    return out;
  }, keys);

  t.section('setting up a large list (synthetic)');
  await t.step('400 synthetic tasks, well over the size a delta is kept for', async () => {
    const n = await t.eval(async () => {
      const me = currentUser || (DB.team[0] && DB.team[0].id) || '';
      for(let i = 0; i < 400; i++) DB.tasks.push({id: 'ZZ-LOAD-' + String(i).padStart(4, '0'), assignTo: me, createdBy: me,
        assignedDate: '2026-12-01', dueDate: '2026-12-20', taskType: 'Follow-up Call', status: 'Not Started',
        description: 'Synthetic load-speed task ' + i + ' — ' + 'x'.repeat(220)});
      await save('tasks');
      return JSON.stringify(DB.tasks).length;
    });
    await reload();                                 // the browser now holds this version; the server keeps it
    if(n < 70000) throw new Error('only ' + n + ' characters');
    return n + ' characters';
  });

  t.section('1 · only the rows that changed');
  await t.step('one row changed, one inserted in the middle, one removed → a delta; the rebuilt list is the server\'s', async () => {
    await t.eval(async () => {
      const L = DB.tasks, at = id => L.findIndex(r => r.id === id);
      L[at('ZZ-LOAD-0100')].description = 'changed by the load-speed suite';
      L.splice(at('ZZ-LOAD-0200'), 0, {id: 'ZZ-LOAD-NEW', assignTo: L[0].assignTo, createdBy: L[0].createdBy, assignedDate: '2026-12-02',
        dueDate: '2026-12-21', taskType: 'Follow-up Call', status: 'Not Started', description: 'inserted in the middle'});
      L.splice(at('ZZ-LOAD-0300'), 1);
      ssetBulkNext = true; try { await save('tasks'); } finally { ssetBulkNext = false; }
    });
    await reload();
    const r = await t.eval(() => ({deltas: BOOT_T.report.deltas, whole: BOOT_T.report.biggest.map(b => b[0]), bytes: BOOT_T.report.bytesDown}));
    const same = await sameAsServer(['tasks']);
    const rows = await t.eval(() => ({added: DB.tasks.some(r => r.id === 'ZZ-LOAD-NEW'), gone: !DB.tasks.some(r => r.id === 'ZZ-LOAD-0300'),
      changed: (DB.tasks.find(r => r.id === 'ZZ-LOAD-0100') || {}).description}));
    if(!r.deltas || r.whole.includes('tasks')) throw new Error('tasks sent whole: ' + JSON.stringify(r));
    if(!same.tasks) throw new Error('the rebuilt list is not the server\'s');
    if(!rows.added || !rows.gone || rows.changed !== 'changed by the load-speed suite') throw new Error(JSON.stringify(rows));
    if(r.bytes > 20000) throw new Error(r.bytes + ' bytes came down');
    return r.deltas + ' delta(s), ' + r.bytes + ' bytes down; list identical to the server\'s';
  });

  t.section('2 · when a delta cannot be said');
  /* 20-12-2026: the kept-version delta cannot say a move, but the row-stamp delta can (it sends the ids in the
     server's order), so the list may now come either whole or as changed rows. Either way it must be exactly
     the server's list, with the swap kept. */
  await t.step('rows that moved without changing → still exactly the server\'s list, in the server\'s order', async () => {
    await t.eval(async () => {
      const L = DB.tasks, a = L.findIndex(r => r.id === 'ZZ-LOAD-0010'), b = L.findIndex(r => r.id === 'ZZ-LOAD-0020');
      const x = L[a]; L[a] = L[b]; L[b] = x;
      /* a whole write keeps the order it is given (a row-by-row save does not carry order at all) */
      const res = await fetch('/api/storage/tasks', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({value: JSON.stringify(L), removed: []})});
      if(!res.ok) throw new Error('whole write: HTTP ' + res.status);
    });
    await reload();
    const r = await t.eval(() => ({whole: BOOT_T.report.biggest.map(b => b[0])}));
    const same = await sameAsServer(['tasks']);
    if(!same.tasks) throw new Error('the list is not the server\'s');
    const order = await t.eval(() => [DB.tasks.findIndex(r => r.id === 'ZZ-LOAD-0010'), DB.tasks.findIndex(r => r.id === 'ZZ-LOAD-0020')]);
    if(!(order[0] > order[1])) throw new Error('the swap did not survive: ' + order);
    return (r.whole.includes('tasks') ? 'sent whole' : 'sent as rows in the server\'s order') + '; identical to the server\'s, the swap kept';
  });

  t.section('3 · asking without waiting for the kept copies');
  await t.step('the browser keeps an index of its copies\' fingerprints, and it names what is held', async () => {
    const r = await t.eval(() => {
      const idx = BossCache.index();
      return {n: idx ? Object.keys(idx).length : 0, tasks: idx && idx.tasks, fromCache: BOOT_T.report.fromCache};
    });
    if(!r.n || !r.tasks || !r.tasks[0]) throw new Error(JSON.stringify(r));
    return r.n + ' stores in the index; ' + r.fromCache + ' answered "same" on the last open';
  });
  await t.step('an index that names a copy wrongly does not get it used: that store is read whole, correctly', async () => {
    await t.eval(() => {
      const j = JSON.parse(localStorage.getItem('boss-cache-idx'));
      j.idx.tasks = ['AAAAAAAAAAAAAAAAAAAAAAAAAAA', 5, 1];
      localStorage.setItem('boss-cache-idx', JSON.stringify(j));
    });
    await reload();
    const same = await sameAsServer(['tasks']);
    if(!same.tasks) throw new Error('tasks is not the server\'s after a wrong index');
    return 'tasks identical to the server\'s';
  });

  await t.step('copies gone from the disk while the index stayed → read in one more request, not one per store', async () => {
    await t.eval(() => new Promise(ok => {
      const r = indexedDB.open('boss-cache', 1);
      r.onsuccess = () => { const tx = r.result.transaction('s', 'readwrite'); tx.objectStore('s').clear(); tx.oncomplete = () => { r.result.close(); ok(); }; };
      r.onerror = () => ok();
    }));
    const singles = [];
    const watch = req => { if(req.method() === 'GET' && /\/api\/storage\/[^/?]+$/.test(req.url())) singles.push(req.url().split('/').pop()); };
    t.page.on('request', watch);
    await reload();
    t.page.off('request', watch);
    const r = await t.eval(() => ({refetched: BOOT_T.net.refetched || 0}));
    const same = await sameAsServer(['tasks', 'team', 'settings']);
    if(singles.length > 3) throw new Error(singles.length + ' stores read one by one: ' + singles.slice(0, 8).join(', '));
    if(!r.refetched || !same.tasks || !same.team) throw new Error(JSON.stringify({r, same}));
    return r.refetched + ' stores read again in one request; ' + singles.length + ' single reads';
  });

  t.section('4 · the page and its scripts');
  await t.step('the page goes brotli-compressed and names its scripts by version; a named version is kept', async () => {
    let enc = '', html = '';
    for(let i = 0; i < 90 && enc !== 'br'; i++){              // the brotli copy is made in the background
      const res = await t.page.request.get(t.url('/'), {headers: {'Accept-Encoding': 'br, gzip'}});
      enc = res.headers()['content-encoding']; html = await res.text();
      if(enc !== 'br') await t.wait(1000);
    }
    if(enc !== 'br') throw new Error('page encoding: ' + enc);
    const m = /<script src="(\/multi-asset\.js\?v=[^"]+)"/.exec(html);
    if(!m || !/<script src="\/config\.js"/.test(html)) throw new Error('scripts not named by version');
    const named = await t.page.request.get(t.url(m[1]), {headers: {'Accept-Encoding': 'gzip'}});
    const plain = await t.page.request.get(t.url('/multi-asset.js'), {headers: {'Accept-Encoding': 'gzip'}});
    const stale = await t.page.request.get(t.url('/multi-asset.js?v=old'), {headers: {'Accept-Encoding': 'gzip'}});
    const keep = named.headers()['cache-control'] || '';
    if(!/immutable/.test(keep) || /immutable/.test(plain.headers()['cache-control'] || '') || /immutable/.test(stale.headers()['cache-control'] || ''))
      throw new Error([keep, plain.headers()['cache-control'], stale.headers()['cache-control']].join(' | '));
    return 'page: br; ' + m[1] + ' kept (' + keep + '); unnamed or old version: checked again';
  });

  t.section('tidying up');
  await t.step('the synthetic tasks are removed', async () => {
    const left = await t.eval(async () => {
      DB.tasks = DB.tasks.filter(r => !String(r.id).startsWith('ZZ-LOAD-'));
      ssetBulkNext = true; try { await save('tasks'); } finally { ssetBulkNext = false; }
      return DB.tasks.filter(r => String(r.id).startsWith('ZZ-LOAD-')).length;
    });
    if(left) throw new Error(left + ' left');
    return 'removed';
  });
});
