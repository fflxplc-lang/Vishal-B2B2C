/* A COLLEAGUE'S SAVE BRINGS ONLY WHAT CHANGED (15-12-2026).

   When a colleague saves one client, every other open tab used to read the
   whole clients store again (6 MB on the live firm, then filtered, escaped
   and compressed by the server for every tab). Now the tab names the version
   it holds and the server sends only the changed rows; the tab keeps the
   result only when its fingerprint matches the server's. This suite checks
   the tab does not read the store whole, and ends up with exactly what the
   server holds. */
const {suite} = require('../lib/harness');

suite(async t => {
  const put = (key, rows) => t.eval(async ([key, rows])=>{
    const r = await fetch('/api/storage/' + key, {method: 'PUT',
      headers: Object.assign({}, apiHeaders(), {'Content-Type': 'application/json', 'X-Client-Id': 'colleague'}),
      body: JSON.stringify({value: JSON.stringify(rows)})});
    return r.status;
  }, [key, rows]);

  const rows = [];
  for(let i = 0; i < 40; i++) rows.push({id: 'ZZ-DELTA-' + i, name: 'ZZ Delta Client ' + i, mobile: '90000000' + String(i).padStart(2, '0'),
    stage: 'clientCreated', notes: 'ZZ '.repeat(200), createdAt: '2026-12-01T10:00:00.000Z'});

  await t.step('the page opens holding the clients', async () => {
    const s = await put('clients', rows);
    if(s !== 200) throw new Error('seeding clients answered ' + s);
    await t.home();
    await t.wait(1500);
    const n = await t.eval(()=>(DB.clients || []).filter(c=>/^ZZ-DELTA-/.test(c.id)).length);
    if(n !== 40) throw new Error('the page holds ' + n + ' of 40 clients');
    return '40 clients held';
  });

  await t.step('a colleague changes one client: the tab reads only the change, not the whole store', async () => {
    const whole = [], batch = [];
    const seen = req => {
      const u = req.url();
      if(/\/api\/storage\/clients(\?|$)/.test(u) && req.method() === 'GET') whole.push(u);
      if(/\/api\/storage-batch/.test(u) && /"clients"/.test(req.postData() || '')) batch.push(req.postData());
    };
    t.page.on('request', seen);
    const changed = rows.map(r=>Object.assign({}, r));
    changed[7] = Object.assign({}, changed[7], {mobile: '9111111107', _mt: Date.now()});
    const s = await put('clients', changed);
    if(s !== 200) throw new Error('the colleague\'s save answered ' + s);
    let got = null;
    for(let i = 0; i < 40 && got !== '9111111107'; i++){
      await t.wait(250);
      got = await t.eval(()=>((DB.clients || []).find(c=>c.id === 'ZZ-DELTA-7') || {}).mobile);
    }
    t.page.off('request', seen);
    if(got !== '9111111107') throw new Error('the change never reached the tab (mobile ' + got + ')');
    if(whole.length) throw new Error('the tab read the whole clients store again (' + whole.length + 'x)');
    if(!batch.length) throw new Error('no versioned re-read was made');
    if(!batch.some(b=>/"have"\s*:\s*\{\s*"clients"/.test(b))) throw new Error('the re-read did not name the version it holds');
    return 'change arrived through ' + batch.length + ' versioned read(s); no whole read';
  });

  await t.step('the tab holds exactly what the server holds', async () => {
    const r = await t.eval(async ()=>{
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders(), cache: 'no-store'})).json()).value);
      const mine = (DB.clients || []).filter(c=>/^ZZ-DELTA-/.test(c.id));
      const key = c => c.id + '|' + c.mobile + '|' + c.name;
      const a = srv.filter(c=>/^ZZ-DELTA-/.test(c.id)).map(key).sort().join(','), b = mine.map(key).sort().join(',');
      return {same: a === b, n: mine.length};
    });
    if(!r.same) throw new Error('the tab and the server differ');
    return r.n + ' clients match the server';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
