/* OPENING SENDS ONLY THE ROWS CHANGED SINCE THIS BROWSER'S COPY (20-12-2026). Synthetic data only (ZZ names).

   A busy list (communications, clients, tasks…) moves on many versions between two opens, past the few
   the server keeps, and was then sent whole — 10-50 MB on an ordinary open on the live server. Now the
   browser says the newest row stamp in its copy and the server sends only the rows written after it.

     1. a colleague changes rows many times between two opens: the second open is sent only those rows
        (not the list), and the page shows exactly the server's list;
     2. this browser's copy is damaged: the rebuilt list does not match the server's fingerprint, so it is
        not used — the list is read whole and the page shows the server's list;
     3. nothing went wrong on the page. */
const {suite} = require('../lib/harness');

suite(async t => {
  const page = t.page;
  async function reload(){
    const got = [];
    const on = async r => { if(r.url().endsWith('/api/storage-batch')){ try { const raw = await r.text(); const j = JSON.parse(raw); got.push({len: raw.length, j}); } catch(e){} } };
    page.on('response', on);
    await t.home(); await t.wait(1500);
    page.off('response', on);
    return got;
  }
  await t.home();
  const ids = await t.eval(async ()=>{
    const pad = 'ZZ padding so the list is large enough to be sent in parts. '.repeat(8);
    const list = Array.from({length: 260}, (_, i)=>{ const c = {id: uid('CMS'), cmsName: 'ZZ Stamp Client ' + i, rmName: currentUser, notes: pad, createdAt: new Date().toISOString()}; initState('CMS', c); return c; });
    DB.clients.push(...list); await save('clients');
    return list.map(c=>c.id);
  });
  await reload();                                            // this browser now holds the list
  /* A colleague changes three clients, one save at a time, and reads the list after each (as their own
     open would): the server's few kept versions move past the one this browser holds. */
  const colleague = async (n, tag) => t.eval(async a=>{
    for(let i = 0; i < a.n; i++){
      const r = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json', 'X-Client-Id': 'zz-colleague'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id: a.ids[i * 7], set: {city: a.tag + i}}], removed: []}})});
      if(!r.ok) throw new Error('colleague save ' + r.status);
      await fetch('/api/storage-batch', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({keys: ['clients'], have: {}, haveLen: {}})});
    }
  }, {n, tag, ids});
  await t.step('1. after many versions, only the changed rows are sent, and the page shows the server\'s list', async () => {
    await colleague(5, 'ZZ After ');
    const got = await reload();
    const b = got.find(x=>x.j && (x.j.deltas && x.j.deltas.clients || x.j.values && 'clients' in x.j.values));
    if(!b) throw new Error('clients not read: ' + JSON.stringify(got.map(x=>Object.keys(x.j.values || {}))));
    const d = b.j.deltas && b.j.deltas.clients;
    if(!d || !Array.isArray(d.ids)) throw new Error('sent whole, not as changed rows (' + (b.j.values && b.j.values.clients ? b.j.values.clients.length : 0) + ' chars)');
    if(d.put.length !== 5) throw new Error('rows sent: ' + d.put.length);
    const r = await t.eval(async ids=>{
      const srv = await sgetPeek('clients', []);
      const pick = l=>JSON.stringify(l.filter(c=>ids.includes(c.id)).map(c=>[c.id, c.city || '']));
      return {same: pick(DB.clients) === pick(srv), n: DB.clients.filter(c=>/^ZZ After /.test(c.city || '')).length, total: DB.clients.length, srv: srv.length};
    }, ids);
    if(!r.same || r.n !== 5 || r.total !== r.srv) throw new Error(JSON.stringify(r));
    return '5 changed rows sent (' + Math.round(b.len / 1024) + ' KB in all), not the list';
  });
  await t.step('2. a damaged copy in this browser is never used: the list is read whole', async () => {
    await colleague(5, 'ZZ Again ');
    /* damage one row this browser holds that the colleague did not touch, keeping the length */
    const damaged = await t.eval(async id=>{
      const db = await BossCache.open();
      return await new Promise(ok=>{
        const st = db.transaction('s', 'readwrite').objectStore('s');
        const r = st.get('clients');
        r.onsuccess = ()=>{ const v = r.result; const t0 = v.t; v.t = t0.replace('"cmsName":"ZZ Stamp Client 3"', '"cmsName":"ZZ Stamp Clientx3"'); st.put(v, 'clients').onsuccess = ()=>ok(v.t !== t0); };
        r.onerror = ()=>ok(false);
      });
    }, ids[3]);
    if(!damaged) throw new Error('could not damage the copy');
    const got = await reload();
    const r = await t.eval(async ids=>{
      const srv = await sgetPeek('clients', []);
      const pick = l=>JSON.stringify(l.filter(c=>ids.includes(c.id)).map(c=>[c.id, c.cmsName, c.city || '']));
      return {same: pick(DB.clients) === pick(srv), bad: DB.clients.some(c=>c.cmsName === 'ZZ Stamp Clientx3')};
    }, ids);
    if(!r.same || r.bad) throw new Error('the damaged copy reached the page: ' + JSON.stringify(r));
    return 'the rebuilt list did not match the server\'s fingerprint; read whole (' + got.length + ' requests)';
  });
  await t.step('3. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
