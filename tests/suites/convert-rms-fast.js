/* CONVERT TO RMS DOES NOT KEEP A SLOW PC WAITING (21-11-2026).

   The step saves the client, writes the audit line, schedules the review,
   raises its Prepare Review Form task and runs the automation rules and
   stage emails — each a round trip to the server. The screen used to wait
   for all of it. Now the client shows converted at once; the rest follows
   behind and all of it reaches the server. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let id;
  await t.step('a client at Ready to Convert to RMS', async () => {
    id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Convert Fast', rmName: currentUser, clientCategory: (cfgLabels('cms.clientCategories')[0] || 'Alpha'), createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'readyForRMS'; DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300)); return c.id;
    });
    return id;
  });
  await t.step('with every save held back 1.5s: shown converted at once; the stage, the review and its task all reach the server', async () => {
    await t.page.route('**/api/storage/**', async route => {
      if(route.request().method() === 'PUT') await new Promise(z=>setTimeout(z, 1500));
      await route.continue();
    });
    const r = await t.eval(async (id)=>{
      /* a marker the old page carries: gone only once the page is drawn again */
      document.getElementById('content').insertAdjacentHTML('beforeend', '<i id="zzBefore"></i>');
      const t0 = performance.now();
      const p = doTransition('CMS', id, 'convertToRMS');
      const ms = Math.round(performance.now() - t0);
      const shown = !document.getElementById('zzBefore') && DB.clients.find(x=>x.id === id).cmsStage === 'convertedToRMS';
      const t1 = performance.now();
      await p;
      const total = Math.round(performance.now() - t1);
      const get = async k => JSON.parse((await (await fetch('/api/storage/' + k, {headers: apiHeaders()})).json()).value || '[]');
      const c = (await get('clients')).find(x=>x.id === id);
      const reviews = (await get('reviews')).filter(x=>x.clientId === id && !x.deletedAt);
      const tasks = (await get('tasks')).filter(x=>!x.deletedAt && (x.reviewId && reviews.some(rv=>rv.id === x.reviewId) || x.clientId === id) && /Prepare Review Form/.test(x.taskType || x.title || x.description || ''));
      return {ms, shown, total, stage: c.cmsStage, reviews: reviews.length, tasks: tasks.length};
    }, id);
    await t.page.unroute('**/api/storage/**');
    const bad = [];
    if(r.ms > 1000 || !r.shown) bad.push('screen: ' + JSON.stringify({ms: r.ms, shown: r.shown}));
    if(r.stage !== 'convertedToRMS' || r.reviews !== 1 || r.tasks < 1) bad.push('server: ' + JSON.stringify(r));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'shown converted in ' + r.ms + 'ms; the rest took ' + (r.total / 1000).toFixed(1) + 's behind it: stage, 1 review and its Prepare Review Form task on the server';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
