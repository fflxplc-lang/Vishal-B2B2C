/* SKIP MOVES TO THE NEXT STEP AT ONCE, HOWEVER SLOW THE PC OR LINE (21-11-2026).

   Reported: pressing Skip on a slow PC took a while to show the next step.
   The step waited for the save and the audit line to come back. Now the
   next step is drawn straight away and the save follows behind; quick
   skips one after another are all saved, in order. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let id;
  await t.step('a client at Place Order', async () => {
    id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Skip Fast', rmName: currentUser, createdAt: new Date().toISOString(), bulkUpload: true};
      initState('CMS', c); c.cmsStage = 'initiateTransaction'; DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300)); return c.id;
    });
    return id;
  });
  await t.step('with every save held back 2 seconds: the next step shows at once; three quick skips all reach the server, in order', async () => {
    await t.page.route('**/api/storage/clients', async route => {
      if(route.request().method() === 'PUT') await new Promise(z=>setTimeout(z, 2000));
      await route.continue();
    });
    const r = await t.eval(async (id)=>{
      window.confirm = ()=>true;
      const shownAfter = [];
      /* what is drawn, not what is in memory: the number of steps the progress bar shows as skipped */
      const label = () => (document.getElementById('content').innerText.match(/\(skipped\)/g) || []).length;
      const t0 = performance.now();
      const p1 = cmsSkipAny(id); shownAfter.push({ms: Math.round(performance.now() - t0), stage: label()});
      const t1 = performance.now();
      const p2 = cmsSkipAny(id); shownAfter.push({ms: Math.round(performance.now() - t1), stage: label()});
      const t2 = performance.now();
      const p3 = cmsSkipAny(id); shownAfter.push({ms: Math.round(performance.now() - t2), stage: label()});
      const onScreen = (document.getElementById('content').innerText.match(/Skipped:[^\n]*/) || [''])[0];
      await Promise.all([p1, p2, p3]);
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === id);
      return {shownAfter, onScreen, server: srv.cmsStage, history: (srv.blueprintHistory || []).map(h=>h.state).slice(-3), clashes: sync.conflicts.length};
    }, id);
    await t.page.unroute('**/api/storage/clients');
    const bad = [];
    if(r.shownAfter.some(x=>x.ms > 1000)) bad.push('waited: ' + JSON.stringify(r.shownAfter));
    if(r.shownAfter.map(x=>x.stage).join() !== '1,2,3') bad.push('screen did not move on: ' + JSON.stringify(r.shownAfter));
    if(r.server !== 'familyMapping' || r.history.join() !== 'transactionPlaced,unitAllotted,familyMapping') bad.push('server: ' + r.server + ' ' + r.history);
    if(r.clashes) bad.push(r.clashes + ' clash(es)');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'each skip drawn in ' + r.shownAfter.map(x=>x.ms + 'ms').join(', ') + ' while each save took 2s; the server ends at Family Mapping with all three steps in order';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
