// "It is automatic return back previous stage — I want it to go back only when I click Back" (15-12-2026).
// A client moved on was found back at Client Created with nothing on its timeline: a save that carried it
// as a new record (an old copy kept in the browser and sent again) was laid over the client on file whole.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const put = (adds) => t.eval(async adds=>{
    const r = await fetch('/api/storage/clients', {method:'PUT', headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()),
      body: JSON.stringify({patch: {kind:'rows', adds, changes:[], removed:[]}})});
    return {status: r.status, body: await r.json().catch(()=>null)};
  }, adds);
  const srv = id => t.eval(async id=>(await sget('clients', null)).find(x=>x.id === id), id);
  let old;
  await t.step('a client moved on to Awaiting for CIF', async () => {
    old = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZAD1', cmsName: 'ZZ Add Client', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      const copy = JSON.parse(JSON.stringify((await sget('clients', null)).find(x=>x.id === c.id)));
      await doTransition('CMS', c.id, 'toInvestment'); await new Promise(z=>setTimeout(z, 600));
      await doTransition('CMS', c.id, 'cifNotRequired').catch(()=>{});
      await new Promise(z=>setTimeout(z, 800));
      return copy;
    });
    const s = await srv('CMS-ZZAD1');
    if(s.cmsStage === 'clientCreated') throw new Error('setup did not move: ' + s.cmsStage);
    return s.cmsStage;
  });
  await t.step('an old copy of it, sent as new, does not take it back', async () => {
    const before = await srv('CMS-ZZAD1');
    const r = await put([old]);
    const s = await srv('CMS-ZZAD1');
    if(s.cmsStage !== before.cmsStage) throw new Error('taken back to ' + s.cmsStage + ' ' + JSON.stringify(r));
    if(s.blueprintHistory.length < before.blueprintHistory.length) throw new Error('stage history shortened');
    if(!(r.body.denied || []).length) throw new Error('the page was not told: ' + JSON.stringify(r.body));
    return 'stays at ' + s.cmsStage;
  });
  await t.step('the same old copy without its stamp: other fields taken, the stage is not', async () => {
    const before = await srv('CMS-ZZAD1');
    const o = Object.assign({}, old, {city: 'ZZ Town'}); delete o._mt;
    await put([o]);
    const s = await srv('CMS-ZZAD1');
    if(s.cmsStage !== before.cmsStage || s.blueprintHistory.length < before.blueprintHistory.length) throw new Error('stage: ' + s.cmsStage);
    if(s.city !== 'ZZ Town') throw new Error('the other field was not taken');
    return 'ok';
  });
  await t.step('a copy that holds the whole history and a Back made after it does go back', async () => {
    const s0 = await srv('CMS-ZZAD1');
    const back = Object.assign({}, s0, {cmsStage: 'cifStage', blueprintHistory: s0.blueprintHistory.concat([{state: 'cifStage', at: new Date(Date.now() + 1000).toISOString(), by: 'zz', via: 'Back', back: true}])});
    delete back._mt;
    await put([back]);
    const s = await srv('CMS-ZZAD1');
    if(s.cmsStage !== 'cifStage') throw new Error('the Back was not taken: ' + s.cmsStage);
    return 'back at CIF Stage';
  });
  await t.step('a client sent as new for the first time is added as it is', async () => {
    await put([{id: 'CMS-ZZAD2', cmsName: 'ZZ Add Two', rmName: 'x', branch: 'Varanasi', cmsStage: 'cifStage', blueprintHistory: [{state: 'cifStage', at: new Date().toISOString(), by: 'zz'}]}]);
    const s = await srv('CMS-ZZAD2');
    if(!s || s.cmsStage !== 'cifStage') throw new Error(JSON.stringify(s));
    return 'added';
  });
});
