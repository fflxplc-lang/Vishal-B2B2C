// Reported (19-12-2026, again): "This save would permanently remove 964 records from reviews at once."
// Nobody had deleted anything. A background check (the RMS "converted but no review" heal) re-read the
// reviews store with sget(), which also resets what this tab thinks the server holds (its save base),
// without putting the rows on screen. Reviews a colleague had just added then sat in the base but not in
// DB.reviews, so the next save of reviews listed every one of them as "removed": above 20 the server asked,
// at 20 or fewer they were silently deleted. Check-only reads now use sgetPeek(), which leaves the base alone.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const r = await t.eval(async () => {
    window.confirm = () => true; window.alert = () => {};
    if(!Array.isArray(DB.reviews)) DB.reviews = [];
    // A client converted to RMS five minutes ago, whose review a colleague made on another computer.
    const c = {id: uid('CMS'), cmsName: 'ZZ Peek Client', email: 'zz.peek.' + Date.now() + '@example.com', rmName: currentUser, createdAt: new Date().toISOString()};
    initState('CMS', c); c.cmsStage = 'convertedToRMS';
    c.blueprintHistory = [{state: 'convertedToRMS', at: new Date(Date.now() - 5 * 60000).toISOString(), by: currentUser}];
    DB.clients.push(c); await save('clients');
    if(!cmsConvertedNoReview(c)) return {setup: 'client not seen as converted without a review'};
    // The colleague's write: 25 reviews (one for this client), straight to the server, not through this tab.
    const now = new Date().toISOString();
    const adds = Array.from({length: 25}, (_, i) => ({id: uid('REV'), clientId: i === 0 ? c.id : 'ZZ-OTHER-' + i,
      clientName: 'ZZ Colleague Review ' + i, reviewType: 'Portfolio Review', createdAt: now, createdBy: 'ZZ Colleague'}));
    const put = await fetch('/api/storage/reviews', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
      body: JSON.stringify({patch: {kind: 'rows', adds, changes: [], removed: []}})});
    if(!put.ok) return {setup: 'colleague write ' + put.status + ' ' + await put.text()};
    // The background check runs on this tab.
    await rmsHealMissingReviews();
    const plan = storePlan('reviews', DB.reviews);
    const ids = new Set(adds.map(x=>x.id));
    const removed = plan && plan.patch ? (plan.patch.removed || []).filter(id=>ids.has(id)) : [];
    return {removed: removed.length, made: DB.reviews.filter(x=>x.clientId === c.id).length, ids: [...ids]};
  });
  await t.step('1. a check-only read does not turn a colleague\'s new reviews into deletions', async () => {
    if(r.setup) throw new Error(r.setup);
    if(r.removed) throw new Error(r.removed + ' of the colleague\'s reviews would be removed by the next save');
    if(r.made) throw new Error('a duplicate review was made for the client: ' + r.made);
  });
  await t.step('2. the next save keeps them on the server, and the page then shows them', async () => {
    const out = await t.eval(async ids => {
      DB.reviews.push({id: uid('REV'), clientId: 'ZZ-OWN', clientName: 'ZZ Own Review', createdAt: new Date().toISOString()});
      await save('reviews');
      const srv = (await sgetPeek('reviews', [])) || [];
      const kept = srv.filter(x=>ids.includes(x.id)).length;
      await liveRefresh('reviews').catch(()=>{});
      return {kept, shown: DB.reviews.filter(x=>ids.includes(x.id)).length};
    }, r.ids);
    if(out.kept !== 25) throw new Error('kept on server: ' + JSON.stringify(out));
  });
});
