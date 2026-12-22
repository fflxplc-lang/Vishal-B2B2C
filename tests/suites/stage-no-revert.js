/* A CLIENT DOES NOT GO BACK A STEP BY ITSELF (09-12-2026). Reported again and again, with a timeline: a
   client moved through Mandate Status and Place Order and skipped on to Unit Allotted, then stood at an
   earlier step, with nothing on the timeline saying it had been moved back.
   Cause, reproduced here: a page held a stage move it had never saved. When a colleague's change to that
   client was read in, the unsaved move was kept and the page's "last known" copy moved to the server's, so
   the next save of the client list — made for a different client — sent the old stage with a base that
   matched, and the server took it for a real move.
   - the page: a stage that moved on elsewhere wins over an unsaved one held here
   - the server: a stage change stands only on top of every stage-history entry on file, whatever base is sent
   - ordinary moves and skips still go through
   Synthetic data only. */
const {suite} = require('../lib/harness');

const SRV = `async (id) => JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id===id)`;
const PUT = `async (changes) => (await fetch('/api/storage/clients', {method:'PUT', headers: Object.assign({'Content-Type':'application/json'}, apiHeaders(), {'X-Client-Id':'other-tab'}),
  body: JSON.stringify({patch:{kind:'rows', adds:[], removed:[], changes}})})).json()`;

suite(async t => {
  await t.home();
  let id = null;

  await t.step('a client at Mandate Registration; this page holds an unsaved move to Mandate Status', async () => {
    id = await t.eval(async ()=>{
      window.confirm = ()=>true;
      const c = {id: uid('C'), cmsName: 'ZZ Stage Client', email: 'zzstage@example.com', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'mandateRegistration';
      c.blueprintHistory = [{state: 'mandateRegistration', at: '2026-12-09T11:03:00.000Z', by: currentUser, via: 'Onboarding done'}];
      DB.clients.push(c); await save('clients');
      const L = DB.clients.find(x=>x.id === c.id);
      L.cmsStage = 'mandateStatus';
      L.blueprintHistory = L.blueprintHistory.concat([{state: 'mandateStatus', at: '2026-12-09T11:04:00.000Z', by: currentUser, via: 'E Mandate'}]);
      return c.id;
    });
    return id;
  });

  await t.step('moved on elsewhere to Unit Allotted, then this page saves another client: it stays at Unit Allotted', async () => {
    const r = await t.eval(async (a)=>{
      const srv = eval('(' + a.SRV + ')'), put = eval('(' + a.PUT + ')');
      const s = await srv(a.id);
      const moved = await put([{id: a.id, set: {cmsStage: 'unitAllotted', blueprintHistory: s.blueprintHistory.concat([{state: 'unitAllotted', at: new Date().toISOString(), by: currentUser, via: 'Skipped'}])},
        base: {cmsStage: 'mandateRegistration', blueprintHistory: s.blueprintHistory}, baseHas: ['cmsStage', 'blueprintHistory']}]);
      await liveRefresh(['clients']);
      const screenAfterRead = DB.clients.find(x=>x.id === a.id).cmsStage;
      const other = {id: uid('C'), cmsName: 'ZZ Other Client', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', other);
      DB.clients.push(other); await save('clients');
      await new Promise(z=>setTimeout(z, 400));
      return {moved: moved.ok, screenAfterRead, server: (await srv(a.id)).cmsStage, screen: DB.clients.find(x=>x.id === a.id).cmsStage};
    }, {SRV, PUT, id});
    if(!r.moved) throw new Error('the move elsewhere did not save');
    if(r.server !== 'unitAllotted') throw new Error('the server went back to ' + r.server);
    if(r.screen !== 'unitAllotted' || r.screenAfterRead !== 'unitAllotted') throw new Error('the page shows ' + r.screenAfterRead + ' / ' + r.screen);
    return 'server and page: Unit Allotted';
  });

  await t.step('the server alone: an old stage sent with a matching base but without the later history is refused', async () => {
    const r = await t.eval(async (a)=>{
      const srv = eval('(' + a.SRV + ')'), put = eval('(' + a.PUT + ')');
      const s = await srv(a.id);
      const oldHist = s.blueprintHistory.filter(e=>e.state !== 'unitAllotted').concat([{state: 'mandateStatus', at: '2026-12-09T11:04:00.000Z', by: currentUser, via: 'E Mandate'}]);
      const back = await put([{id: a.id, set: {cmsStage: 'mandateStatus', blueprintHistory: oldHist}, base: {cmsStage: 'unitAllotted', blueprintHistory: s.blueprintHistory}, baseHas: ['cmsStage', 'blueprintHistory']}]);
      const after = await srv(a.id);
      return {denied: back.denied, stage: after.cmsStage, kept: after.blueprintHistory.some(e=>e.state === 'unitAllotted')};
    }, {SRV, PUT, id});
    if(r.stage !== 'unitAllotted' || !r.kept) throw new Error('went back: ' + JSON.stringify(r));
    if(!(r.denied || []).some(d=>/already moved on to unitAllotted/.test(d.why))) throw new Error('not reported as held: ' + JSON.stringify(r.denied));
    return 'held at Unit Allotted, history kept';
  });

  await t.step('an ordinary move on top of the history still goes through, and so do moves and skips from the page', async () => {
    const r = await t.eval(async (a)=>{
      const srv = eval('(' + a.SRV + ')'), put = eval('(' + a.PUT + ')');
      const s = await srv(a.id);
      const fwd = await put([{id: a.id, set: {cmsStage: 'familyMapping', blueprintHistory: s.blueprintHistory.concat([{state: 'familyMapping', at: new Date().toISOString(), by: currentUser, via: 'Send Report to Client'}])},
        base: {cmsStage: 'unitAllotted', blueprintHistory: s.blueprintHistory}, baseHas: ['cmsStage', 'blueprintHistory']}]);
      const one = (await srv(a.id)).cmsStage;
      const c = {id: uid('C'), cmsName: 'ZZ Skip Client', email: 'zzskip@example.com', rmName: currentUser, createdAt: new Date().toISOString(), kycStatus: 'Validated', accountActivated: 'Yes', mandateId: 'ZZM1', mandateAmount: '5000'};  // Approved asks for both (09-12)
      initState('CMS', c); c.cmsStage = 'mandateStatus'; DB.clients.push(c); await save('clients');
      await doTransition('CMS', c.id, 'mandateApproved'); await cmsSkipAny(c.id); await cmsSkipAny(c.id);
      await new Promise(z=>setTimeout(z, 3000));
      return {fwd: (fwd.denied || []).length, one, two: (await srv(c.id)).cmsStage, screen: DB.clients.find(x=>x.id === c.id).cmsStage};
    }, {SRV, PUT, id});
    if(r.fwd || r.one !== 'familyMapping') throw new Error('the ordinary move was held: ' + JSON.stringify(r));
    if(r.two !== 'unitAllotted' || r.screen !== 'unitAllotted') throw new Error('page moves: ' + JSON.stringify(r));
    return 'Family Mapping; Mandate Status → Place Order → skip → skip ends at Unit Allotted';
  });
});
