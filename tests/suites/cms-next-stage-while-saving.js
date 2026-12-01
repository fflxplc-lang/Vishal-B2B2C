/* THE NEXT STAGE WORKS WHILE THE LAST ONE IS STILL SAVING (21-11-2026).

   Reported: a CMS stage was completed and the next one shown, but while it
   still said "Saving…" the next stage's buttons did nothing; they worked
   only once the save had finished. The record was held for the whole of the
   last step and a press in that time was dropped. Now the press is taken
   and queued behind the last step's saves, in order. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let id;
  await t.step('a client at Family Mapping', async () => {
    id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Next While Saving', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'familyMapping'; DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300)); return c.id;
    });
    return id;
  });
  await t.step('with every save held back 1.5s: Individual, then at once Sent via Mail — both taken, both saved, in order', async () => {
    await t.page.route('**/api/storage/**', async route => {
      if(route.request().method() === 'PUT') await new Promise(z=>setTimeout(z, 1500));
      await route.continue();
    });
    const r = await t.eval(async (id)=>{
      const p1 = doTransition('CMS', id, 'individual');
      await new Promise(z=>setTimeout(z, 100));
      const saving = sync.inFlight > 0;
      const offered = [...document.querySelectorAll('#content button')].some(b=>/Sent via Mail/.test(b.textContent));
      const p2 = doTransition('CMS', id, 'loginMail');
      const local = DB.clients.find(x=>x.id === id).cmsStage;
      const alerts = [];
      await Promise.all([p1, p2]);
      const c = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === id);
      return {saving, offered, local, server: c.cmsStage, family: c.familyMappingType, login: c.loginCredsChannel,
        history: (c.blueprintHistory || []).map(h=>h.state).slice(-2), clashes: sync.conflicts.length};
    }, id);
    await t.page.unroute('**/api/storage/**');
    const bad = [];
    if(!r.saving) bad.push('the first step was not still saving when the second was pressed');
    if(!r.offered) bad.push('the next stage\'s button was not drawn');
    if(r.local !== 'readyForRMS') bad.push('the press was not taken: ' + r.local);
    if(r.server !== 'readyForRMS' || r.history.join() !== 'loginCredentials,readyForRMS') bad.push('server: ' + JSON.stringify(r));
    if(r.family !== 'Individual' || r.login !== 'Mail') bad.push('step data: ' + JSON.stringify({family: r.family, login: r.login}));
    if(r.clashes) bad.push(r.clashes + ' clash(es)');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'pressed while "Saving…": taken; the server holds Ready to Convert, with Family Mapping (Individual) and Login (Mail) both saved, in order';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
