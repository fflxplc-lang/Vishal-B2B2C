/* CHANGES 17-11-2026 (third sheet).

   1. Approvals sits above Dashboard in the rail.
   2. A DWT slot goes into the DJT only when "Add to DJT" is ticked.
   4/5. Sending a CIF twice sends one, with one link that stays valid.
   5. "Somebody else changed this" is asked only for a real clash: a blank
      never wipes a colleague's saved value, and two people changing different
      parts of one record are combined without asking.
   6. A save never quietly removes a block of saved detail (a checklist). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('1 · Approvals is in the top bar, left of Ask AI (18-11-2026); the rail starts at Dashboard', async () => {
    const r = await t.eval(async ()=>{
      const bar = document.getElementById('apTopBtn');
      const ai = document.querySelector('.ai-open-btn');
      const left = bar && (!ai || (bar.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING) && bar.getBoundingClientRect().right <= ai.getBoundingClientRect().left + 1);
      const rail = [...document.querySelectorAll('.sidebar .nav-item')].map(n=>n.innerText.replace(/\s+/g, ' ').trim());
      if(bar) bar.click();
      await new Promise(z=>setTimeout(z, 300));
      return {bar: !!bar, ai: !!ai, left: !!left, railHas: rail.some(x=>/Approvals/.test(x)), first: rail[0], view: currentView};
    });
    if(!r.bar || !r.left || r.railHas || !/Dashboard/.test(r.first || '') || r.view !== 'approvals') throw new Error(JSON.stringify(r));
    await t.eval(()=>navigate('dashboard'));
    return 'top bar, ' + (r.ai ? 'left of Ask AI' : 'Ask AI off here') + '; opens Approvals; rail starts at ' + r.first;
  });

  await t.step('2 · "Add to DJT" decides whether the slot is on the DJT', async () => {
    const r = await t.eval(async ()=>{
      const day = localDateKey ? localDateKey() : new Date().toISOString().slice(0, 10);
      const mk = (title, flag)=>({id: uid('WA'), userId: currentUser, date: day, days: [new Date(day + 'T00:00:00').getDay()], repeatWeekly: false, activityType: 'Client servicing',
        title, plannedStart: '15:00', plannedEnd: '15:30', status: 'Planned', sourceType: 'manual', addToDjt: flag, createdAt: '2026-11-20T09:00:00.000Z', createdBy: currentUser});
      DB.workActivities.push(mk('ZZ In DJT', true), mk('ZZ Not In DJT', false));
      await save('workActivities');
      const titles = djtWork(day, currentUser).filter(w=>w.source === 'DWT').map(w=>w.title);
      openDwtSlotEditor && 0;
      return titles;
    });
    if(!r.includes('ZZ In DJT') || r.includes('ZZ Not In DJT')) throw new Error(JSON.stringify(r));
    return 'ticked: on the DJT · not ticked: not on it';
  });

  await t.step('4/5 · pressing Send CIF twice sends one CIF, with one link', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Cif Once', email: 'zz.cif@finowise.test', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const forms = activeFormsInCategory('CIF').filter(x=>formQuestionCount(x));
      const tr = getBlueprint('CMS').transitions.find(x=>x.to === 'cifReceived') || {};
      openSendCifModal('CMS', c.id, tr.id || '');
      await new Promise(z=>setTimeout(z, 100));
      const btn = document.querySelector('.modal-foot .btn.primary');
      btn.click(); btn.click(); btn.click();
      await new Promise(z=>setTimeout(z, 1500));
      const links = DB.docLinks.filter(l=>l.recordModule === 'CMS' && l.recordId === c.id);
      const srv = JSON.parse((await (await fetch('/api/storage/docLinks', {headers: apiHeaders()})).json()).value || '[]').filter(l=>l.recordId === c.id);
      return {forms: forms.length, links: links.length, srv: srv.length};
    });
    if(!r.forms) return 'no CIF format with questions on this build — skipped';
    if(r.links !== 1 || r.srv !== 1) throw new Error(JSON.stringify(r));
    return 'three presses → one CIF link, stored on the server';
  });

  await t.step('5 · a blank does not wipe a colleague\'s saved value; different parts of one record combine — nobody asked', async () => {
    t.expectConsole(/409/);          // the server holding the save back to settle the clash is the point
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Clash Client', rmName: currentUser, createdAt: new Date().toISOString(), notesMap: {a: 1}}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const base = JSON.stringify(DB.clients);
      // a colleague fills in the checklist and changes part of notesMap
      const cur = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value || '[]');
      await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({}, apiHeaders(), {'Content-Type': 'application/json', 'X-Client-Id': 'colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id: c.id, set: {docsVerify: {answers: {X: {v: 'Yes'}}, status: 'Draft'}, notesMap: {a: 1, theirs: 2}}, unset: []}], removed: []}})});
      // this tab, not having heard: changes another part of notesMap
      storeBaseSet('clients', base);
      const L = DB.clients.find(x=>x.id === c.id); L.notesMap = {a: 1, mine: 3};
      await save('clients');
      const asked = !!document.getElementById('syncAsk');
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value || '[]').find(x=>x.id === c.id);
      return {asked, docs: srv.docsVerify, notes: srv.notesMap};
    });
    if(r.asked) throw new Error('a clash was asked about');
    if(!r.docs || r.docs.answers.X.v !== 'Yes') throw new Error('the colleague\'s checklist was wiped: ' + JSON.stringify(r.docs));
    if(!r.notes || r.notes.theirs !== 2 || r.notes.mine !== 3) throw new Error('not combined: ' + JSON.stringify(r.notes));
    return 'checklist kept; {theirs, mine} combined; no question';
  });

  await t.step('5 · the same item set two ways: nobody is asked — the latest change stands, the later of two times stands, the stage stays (19-11-2026)', async () => {
    const r = await t.eval(async ()=>{
      const res = syncAutoResolve([{id: 'X', field: 'city', base: 'Pune', mine: 'Varanasi', theirs: 'Mumbai'},
        {id: 'X', field: 'cifSubmittedAt', base: undefined, mine: '2026-11-18T09:34:45.148Z', theirs: '2026-11-18T09:35:04.537Z'},
        {id: 'X', field: 'cmsStage', base: 'cifReceived', mine: 'docsVerification', theirs: 'kycStage'}], 'clients');
      const v = f => (res.auto.find(a=>a.field === f) || {}).value;
      return {ask: res.ask.length, city: v('city'), at: v('cifSubmittedAt'), stage: v('cmsStage')};
    });
    if(r.ask || r.city !== 'Varanasi' || r.at !== '2026-11-18T09:35:04.537Z' || r.stage !== 'kycStage') throw new Error(JSON.stringify(r));
    return 'city: Varanasi (the latest); time: 09:35:04 (the later); stage: KYC (where it is); nothing asked';
  });

  await t.step('6 · a save from a copy that lost a block of detail does not remove it', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Block Client', rmName: currentUser, createdAt: new Date().toISOString(), docsVerify: {answers: {A: {v: 'Yes'}}, status: 'Submitted'}}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const L = DB.clients.find(x=>x.id === c.id); delete L.docsVerify; L.city = 'ZZ Nashik';
      await save('clients');
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value || '[]').find(x=>x.id === c.id);
      return {docs: srv.docsVerify, city: srv.city};
    }).catch(e=>({err: e.message}));
    if(r.err) throw new Error(r.err);
    if(!r.docs || r.docs.status !== 'Submitted' || r.city !== 'ZZ Nashik') throw new Error(JSON.stringify(r));
    return 'checklist kept; the real change (city) saved';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
