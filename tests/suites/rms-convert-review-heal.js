// Converted to RMS in CMS, but no review in RMS (reported 14-12-2026). Convert to RMS shows the client
// converted at once and makes the review in work behind the screen; when that stopped part-way (a save
// refused, the page reloaded) the client was converted with no review. A page that may work on the client
// now makes the missing review, once, and leaves alone every client that has, or had, one.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('setup: converted clients with and without reviews', async () => {
    await t.eval(async ()=>{
      const ago = m => new Date(Date.now() - m * 60000).toISOString();
      const mk = (id, entry, extra) => {
        const c = Object.assign({id, cmsName: 'ZZ ' + id, mobile: '9821071547', rmName: currentUser, branch: 'Varanasi', clientCategory: 'A', createdAt: ago(600)}, extra || {});
        initState('CMS', c); c.cmsStage = 'convertedToRMS';
        c.blueprintHistory = (c.blueprintHistory || []).concat([Object.assign({state: 'convertedToRMS', by: currentUser, via: 'Convert to RMS'}, entry)]);
        DB.clients.push(c);
      };
      mk('CMS-ZZH1', {at: ago(5)});                                 // lost its review: made now
      mk('CMS-ZZH2', {at: ago(0.2)});                               // converted seconds ago: its page is still at it
      mk('CMS-ZZH3', {at: ago(5), reviewId: 'RMS-ZZX'});            // marked converted because it was in RMS
      mk('CMS-ZZH4', {at: '2026-10-01T10:00:00.000Z'});             // before the change: left as it is
      mk('CMS-ZZH5', {at: ago(5)});                                 // has a closed review: left as it is
      await save('clients');
      const r = {id: 'RMS-ZZH5', clientId: 'CMS-ZZH5', reviewType: 'Portfolio Review', meetingDate: '2026-12-01'};
      initState('RMS', r); r.rmsStage = 'closed'; r.closedAt = ago(3); DB.reviews.push(r); await save('reviews');
    });
  });
  await t.step('the missing review is made once, from the day of the conversion', async () => {
    const r = await t.eval(async ()=>{
      const n1 = await rmsHealMissingReviews();
      const n2 = await rmsHealMissingReviews();
      const server = await sget('reviews', null);
      const of = id => server.filter(x=>x && x.clientId === id && !x.deletedAt);
      const tasks = (await sget('tasks', null) || []).filter(x=>x && x.clientId === 'CMS-ZZH1' && x.taskType === 'Prepare Review Form');
      const aud = DB.auditLog.filter(a=>a.recordId === 'CMS-ZZH1' && /review made/.test(a.action)).map(a=>a.by);
      return {n1, n2, h1: of('CMS-ZZH1').map(x=>x.meetingDate), h2: of('CMS-ZZH2').length, h3: of('CMS-ZZH3').length, h4: of('CMS-ZZH4').length, h5: of('CMS-ZZH5').length,
        want: nextReviewDateFrom('A', new Date(Date.now() - 5 * 60000).toISOString().slice(0, 10)), tasks: tasks.length, aud};
    });
    if(r.n1 !== 1 || r.n2 !== 0) throw new Error('made ' + JSON.stringify(r));
    if(r.h1.length !== 1 || r.h1[0] !== r.want) throw new Error('review: ' + JSON.stringify(r));
    if(r.h2 || r.h3 || r.h4 || r.h5 !== 1) throw new Error('touched others: ' + JSON.stringify(r));
    if(r.tasks !== 1) throw new Error('Prepare Review Form tasks: ' + r.tasks);
    if(r.aud.length !== 1 || r.aud[0] !== 'system') throw new Error('audit: ' + JSON.stringify(r.aud));
    return r.h1[0];
  });
  await t.step('RMS lists the client', async () => {
    const r = await t.eval(async ()=>{
      window._rmsSearch = 'ZZH1'; window._rmsChip = ''; navigate('rms'); await new Promise(z=>setTimeout(z, 400));
      const rows = [...document.querySelectorAll('tbody tr')].map(tr=>tr.textContent.replace(/\s+/g, ' ').trim());
      window._rmsSearch = '';
      return {ok: rows.some(x=>/ZZ CMS-ZZH1/.test(x)), rows: rows.slice(0, 3), view: currentView, has: (DB.reviews || []).filter(x=>x.clientId === 'CMS-ZZH1').length};
    });
    if(!r.ok) throw new Error('not listed in RMS: ' + JSON.stringify(r));
  });
  await t.step('a conversion whose review step fails is repaired by the same page', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZH6', cmsName: 'ZZ CMS-ZZH6', mobile: '9821071548', rmName: currentUser, branch: 'Varanasi', clientCategory: 'A', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'convertedToRMS';
      /* what a stopped Convert to RMS leaves: the stage saved, no review — dated past the wait */
      c.blueprintHistory = c.blueprintHistory.concat([{state: 'convertedToRMS', at: new Date(Date.now() - 2 * 60000).toISOString(), by: currentUser, via: 'Convert to RMS'}]);
      DB.clients.push(c); await save('clients');
      liveOnChange({v: (live.seen || live.version || 0) + 1, keys: ['clients'], origin: 'ZZ-other-tab'}); await new Promise(z=>setTimeout(z, 3000));
      return (DB.reviews || []).filter(x=>x && x.clientId === 'CMS-ZZH6').length;
    });
    if(r !== 1) throw new Error('reviews after a live refresh: ' + r);
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
