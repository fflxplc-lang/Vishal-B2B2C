/* NOTHING IS LOST OR TURNED BACK BY ITSELF (critical fix 16-11-2026).

   1. A page left open from before an update cannot save over newer work:
      the server refuses it, the change is kept in the browser, and the page
      says to reload; after the reload the change goes through.
   2. Every change is written to a version history (who, when, old → new);
      an admin sees a record's versions, undoes one, and restores a removed
      record whole. An undo never overwrites a value changed since.
   3. One save cannot quietly take out many records: the server stops it,
      the person is asked, and "no" puts the records back.
   (Two people on the same field — asked before saving — is in
   work-never-lost.js.) */
const {suite} = require('../lib/harness');

suite(async t => {
  const srvList = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);
  let ids;

  await t.step('clients to work on', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = n=>{ const c = {id: uid('CMS'), cmsName: 'ZZ Keep ' + n, mobile: '98222' + String(10000 + n), rmName: currentUser, createdAt: now, createdBy: currentUser}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const out = {a: mk(1), b: mk(2), many: []};
      for(let i = 0; i < 25; i++) out.many.push(mk(100 + i));
      await save('clients');
      return out;
    });
    return '27 clients';
  });

  await t.step('1 · a save from another build is refused and changes nothing', async () => {
    t.expectConsole(/409/);
    const r = await t.eval(async (id)=>{
      const send = h => fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), h),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id, set: {designation: 'ZZ From An Old Page'}}], removed: [], force: true}})});
      const old = await send({'X-CRM-Build': 'an-old-build'});
      const hdr = apiHeaders(); delete hdr['X-CRM-Build'];
      const none = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, hdr),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id, set: {designation: 'ZZ From No Page'}}], removed: [], force: true}})});
      return {old: old.status, oldBody: await old.json(), none: none.status};
    }, ids.a);
    const s = (await srvList('clients')).find(c=>c.id === ids.a);
    if(r.old !== 409 || r.oldBody.error !== 'outdated') throw new Error('an old build was let through: ' + JSON.stringify(r));
    if(r.none !== 409) throw new Error('a save saying no build was let through: ' + r.none);
    if(s.designation) throw new Error('it was written anyway: ' + s.designation);
    return 'both refused (409 outdated), the client untouched';
  });

  await t.step('1 · the old page keeps the change, says to reload, and the change goes through after', async () => {
    t.expectConsole(/409/);
    const r = await t.eval(async (id)=>{
      const real = window.CRM_BUILD;
      window.CRM_BUILD = 'an-old-build';
      DB.clients.find(c=>c.id === id).designation = 'ZZ Made On An Old Page';
      await save('clients');
      const bar = document.getElementById('crmOutdated');
      const kept = syncOutbox().some(x=>x.key === 'clients' && /ZZ Made On An Old Page/.test(x.body));
      const out = {bar: bar ? bar.innerText : '', kept};
      window.CRM_BUILD = real; sync.outdated = false; if(bar) bar.remove();   // "the reload"
      await syncReplayOutbox();
      return out;
    }, ids.a);
    if(!/updated/i.test(r.bar) || !/lost/i.test(r.bar)) throw new Error('no reload notice: ' + r.bar);
    if(!r.kept) throw new Error('the change was not kept in the browser');
    const s = (await srvList('clients')).find(c=>c.id === ids.a);
    if(s.designation !== 'ZZ Made On An Old Page') throw new Error('not sent after the reload: ' + s.designation);
    return 'refused, kept, sent after the reload';
  });

  await t.step('2 · a change is in the record\'s history with its old and new value', async () => {
    const r = await t.eval(async (id)=>{
      DB.clients.find(c=>c.id === id).city = 'ZZ Lucknow'; await save('clients');
      DB.clients.find(c=>c.id === id).city = 'ZZ Kanpur'; await save('clients');
      await new Promise(z=>setTimeout(z, 300));
      const d = await vhApi('/api/history?key=clients&id=' + encodeURIComponent(id));
      return d.entries.filter(e=>e.op === 'update' && e.after && e.after.city !== undefined).map(e=>({hid: e.hid, from: e.before.city, to: e.after.city, by: e.by}));
    }, ids.b);
    if(r.length < 2 || r[0].to !== 'ZZ Kanpur' || r[0].from !== 'ZZ Lucknow' || r[1].to !== 'ZZ Lucknow') throw new Error(JSON.stringify(r));
    return r.length + ' versions: ' + r.map(x=>(x.from || 'blank') + ' → ' + x.to).join(', ');
  });

  await t.step('2 · the History button shows them, and Undo puts the old value back', async () => {
    const r = await t.eval(async (id)=>{
      window._clientTab = 'overview'; navigate('cms', id); await new Promise(z=>setTimeout(z, 300));
      const btn = Array.from(document.querySelectorAll('button')).find(b=>/History/.test(b.textContent) && /vhOpen/.test(b.getAttribute('onclick') || ''));
      if(!btn) return {err: 'no History button'};
      btn.click(); await new Promise(z=>setTimeout(z, 600));
      const table = (document.querySelector('#vhBody table') || {}).innerText || '';
      const last = document.querySelector('#vhBody tr[data-hid]').getAttribute('data-hid');
      await vhUndo(last); await new Promise(z=>setTimeout(z, 300));
      closeModal();
      return {table, city: DB.clients.find(c=>c.id === id).city};
    }, ids.b);
    if(r.err) throw new Error(r.err);
    if(!/ZZ Kanpur/.test(r.table) || !/ZZ Lucknow/.test(r.table)) throw new Error('the versions are not listed: ' + r.table.slice(0, 300));
    const s = (await srvList('clients')).find(c=>c.id === ids.b);
    if(s.city !== 'ZZ Lucknow' || r.city !== 'ZZ Lucknow') throw new Error('undo did not put Lucknow back: server ' + s.city + ', screen ' + r.city);
    return 'Kanpur undone → Lucknow, on the server and on screen';
  });

  await t.step('2 · an undo never overwrites a value changed since', async () => {
    t.expectConsole(/409/);
    const r2 = await t.eval(async (id)=>{
      DB.clients.find(c=>c.id === id).city = 'ZZ Agra'; await save('clients');
      const d = await vhApi('/api/history?key=clients&id=' + encodeURIComponent(id));
      const kanpur = d.entries.find(e=>e.op === 'update' && e.after && e.after.city === 'ZZ Kanpur');
      try { await vhApi('/api/history/undo', {method: 'POST', body: JSON.stringify({hid: kanpur.hid})}); return 'accepted'; }
      catch(e){ return e.message; }
    }, ids.b);
    const s = (await srvList('clients')).find(c=>c.id === ids.b);
    if(r2 === 'accepted' || s.city !== 'ZZ Agra') throw new Error('an old undo overwrote a newer value: ' + s.city + ' / ' + r2);
    return 'refused: "' + r2.slice(0, 90) + '"';
  });

  await t.step('2 · a removed record is listed in Setup and restored whole', async () => {
    const r = await t.eval(async (id)=>{
      const was = JSON.parse(JSON.stringify(DB.clients.find(c=>c.id === id)));
      DB.clients = DB.clients.filter(c=>c.id !== id); await save('clients');
      await new Promise(z=>setTimeout(z, 300));
      window._vh = {tab: 'deleted', key: 'clients'};
      navigate('settings', 'versionhistory'); await new Promise(z=>setTimeout(z, 800));
      const row = Array.from(document.querySelectorAll('#vhList tr[data-hid]')).find(tr=>/ZZ Keep 1\b/.test(tr.innerText));
      if(!row) return {err: 'not listed: ' + ((document.getElementById('vhList') || {}).innerText || 'no screen').slice(0, 300)};
      await vhUndo(row.getAttribute('data-hid')); await new Promise(z=>setTimeout(z, 400));
      const back = DB.clients.find(c=>c.id === id);
      return {back: !!back, same: back && back.cmsName === was.cmsName && back.designation === was.designation && back.mobile === was.mobile};
    }, ids.a);
    if(r.err) throw new Error(r.err);
    const s = (await srvList('clients')).find(c=>c.id === ids.a);
    if(!s || !r.back || !r.same) throw new Error('not restored whole: ' + JSON.stringify(r));
    return 'listed under Removed records, restored with every field';
  });

  await t.step('3 · one save taking out 25 records is stopped; "no" keeps them', async () => {
    t.expectConsole(/409/, /was stopped/);
    const r = await t.eval(async (many)=>{
      const real = window.confirm; let asked = '';
      window.confirm = m=>{ asked = m; return false; };
      try {
        const set = new Set(many);
        DB.clients = DB.clients.filter(c=>!set.has(c.id)); await save('clients');
      } finally { window.confirm = real; }
      return {asked, local: DB.clients.filter(c=>many.includes(c.id)).length};
    }, ids.many);
    const s = (await srvList('clients')).filter(c=>ids.many.includes(c.id)).length;
    if(!/25/.test(r.asked)) throw new Error('nobody was asked: ' + r.asked);
    if(s !== 25) throw new Error('the server lost ' + (25 - s));
    if(r.local !== 25) throw new Error('the screen lost ' + (25 - r.local));
    return 'asked ("' + r.asked.split('\n')[0].slice(0, 70) + '…"); all 25 kept';
  });

  await t.step('3 · and "yes" removes them, each one still restorable', async () => {
    const r = await t.eval(async (many)=>{
      const real = window.confirm; window.confirm = ()=>true;
      try { const set = new Set(many); DB.clients = DB.clients.filter(c=>!set.has(c.id)); await save('clients'); }
      finally { window.confirm = real; }
      await new Promise(z=>setTimeout(z, 300));
      const d = await vhApi('/api/history/deleted?key=clients');
      return d.entries.filter(e=>many.includes(String(e.id))).length;
    }, ids.many);
    const s = (await srvList('clients')).filter(c=>ids.many.includes(c.id)).length;
    if(s !== 0) throw new Error(s + ' still there after yes');
    if(r !== 25) throw new Error('only ' + r + ' of 25 can be restored');
    return 'removed on purpose; all 25 listed for restore';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
