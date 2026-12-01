/* RESTORE ONLY WHAT IS TICKED, FROM THE RECYCLE BIN (17-11-2026).

   Each record in the bin has a tick box; ticked ones are counted in a bar
   with "Restore selected"; only those come back, the rest stay in the bin;
   the header box ticks every record listed and nothing else. */
const {suite} = require('../lib/harness');

suite(async t => {
  let ids;
  await t.step('three reviews in the Recycle Bin', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Bin Client', rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const mk = n=>{ const r = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', assignTo: currentUser, createdAt: now, deletedAt: now, deletedBy: currentUser, name: 'ZZ Bin ' + n};
        initState('RMS', r); r.deletedAt = now; r.deletedBy = currentUser; DB.reviews.push(r); return r.id; };
      const out = [mk(1), mk(2), mk(3)];
      await save('reviews');
      window._rbSel = new Set();
      navigate('recyclebin'); await new Promise(z=>setTimeout(z, 300));
      return out;
    });
    return '3 deleted';
  });

  await t.step('tick two: the bar counts them, and Restore selected brings back only those', async () => {
    for(const id of ids.slice(0, 2)) await t.page.click('#rbTable input[data-rb="RMS|' + id + '"]');
    await t.wait(200);
    const bar = await t.eval(()=>(document.getElementById('rbBar') || {}).innerText || '');
    if(!/2 selected/.test(bar)) throw new Error('the bar does not count two: ' + bar);
    await t.page.click('#rbRestoreSel');
    await t.wait(600);
    const r = await t.eval(async (ids)=>{
      const srv = JSON.parse((await (await fetch('/api/storage/reviews', {headers: apiHeaders()})).json()).value || '[]');
      return ids.map(id=>!!(srv.find(x=>x.id === id) || {}).deletedAt);
    }, ids);
    if(r[0] || r[1]) throw new Error('a ticked review is still deleted');
    if(!r[2]) throw new Error('the unticked review was restored too');
    return 'two restored, the third still in the bin';
  });

  await t.step('the header box ticks the records listed, nothing more', async () => {
    const r = await t.eval(async (third)=>{
      rbToggleAll(true); await new Promise(z=>setTimeout(z, 100));
      const listed = document.querySelectorAll('#rbTable .rb-pick').length;
      const sel = Array.from(window._rbSel);
      window._rbSel.clear(); render();
      return {listed, n: sel.length, hasThird: sel.indexOf('RMS|' + third) >= 0};
    }, ids[2]);
    if(r.n !== r.listed || !r.hasThird) throw new Error(JSON.stringify(r));
    return r.n + ' ticked = ' + r.listed + ' listed';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
