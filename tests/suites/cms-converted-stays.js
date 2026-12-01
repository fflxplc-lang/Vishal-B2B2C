/* A CLIENT CONVERTED TO RMS STAYS CONVERTED (26-11-2026).
   Reported: converted to RMS, their NJ portfolio uploaded, then found at the KYC step — the timeline
   showing "Stage: Documents Verification via Mark CIF Received (automatic)". The automatic CIF move
   now never moves a client past that step, reads the server's copy before acting, the server
   refuses any move out of Converted to RMS, and a client this happened to can be put back. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(()=>{ window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m)); });

  await t.step('a converted client whose page still holds an old "Awaiting CIF" copy is not moved by the CIF check', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const c = {id: 'CMS-ZZCV1', cmsName: 'ZZ CONVERTED ONE', rmName: currentUser, cifSubmittedAt: now, createdAt: now};
      initState('CMS', c); c.cmsStage = 'convertedToRMS';
      c.blueprintHistory.push({state: 'cifReceived', at: now, by: currentUser}, {state: 'convertedToRMS', at: now, by: currentUser});
      DB.clients.push(c); await save('clients');
      /* this page's copy goes stale: it reads Awaiting CIF again (as a page that missed the updates would) */
      c.cmsStage = 'cifReceived';
      const n1 = await cifHealStage();
      /* even with the history trimmed in this copy, the server's copy says Converted */
      c.blueprintHistory = c.blueprintHistory.slice(0, 1);
      const n2 = await cifHealStage();
      const server = (await sget('clients', [])).find(x=>x.id === 'CMS-ZZCV1');
      DB.clients = await sget('clients', []);
      return {n1, n2, stage: server.cmsStage, hist: (server.blueprintHistory || []).map(h=>h.state).join('>')};
    });
    if(r.stage !== 'convertedToRMS' || /docsVerification/.test(r.hist)) throw new Error(JSON.stringify(r));
    return 'not moved (by its history, and by the server\'s copy) — still Converted to RMS';
  });

  await t.step('the server refuses a save that moves a converted client to another stage', async () => {
    const r = await t.eval(async ()=>{
      DB.clients = await sget('clients', []);
      const c = DB.clients.find(x=>x.id === 'CMS-ZZCV1');
      c.cmsStage = 'docsVerification';
      c.blueprintHistory = (c.blueprintHistory || []).concat([{state: 'docsVerification', at: new Date().toISOString(), by: 'system', auto: true}]);
      await save('clients');
      const server = (await sget('clients', [])).find(x=>x.id === 'CMS-ZZCV1');
      DB.clients = await sget('clients', []);
      return server.cmsStage;
    });
    if(r !== 'convertedToRMS') throw new Error('server took ' + r);
    return 'held at Converted to RMS';
  });

  await t.step('a client already moved back by an automatic step shows a banner, and Put back restores Converted to RMS', async () => {
    const r = await t.eval(async ()=>{
      const t0 = Date.now();
      const at = n => new Date(t0 + n * 60000).toISOString();
      const c = {id: 'CMS-ZZCV2', cmsName: 'ZZ MOVED BACK', rmName: currentUser, createdAt: at(0)};
      initState('CMS', c);
      c.blueprintHistory.push({state: 'convertedToRMS', at: at(1), by: currentUser}, {state: 'docsVerification', at: at(6), by: 'system', via: 'Mark CIF Received (automatic)', auto: true});
      c.cmsStage = 'docsVerification';
      DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300));
      const banner = (document.getElementById('cmsReopenedBanner') || {}).textContent || '';
      await cmsPutBackConverted(c.id);
      const server = (await sget('clients', [])).find(x=>x.id === 'CMS-ZZCV2');
      await new Promise(z=>setTimeout(z, 200));
      const gone = !document.getElementById('cmsReopenedBanner');
      /* a client a person moved back is not flagged */
      const p = {id: 'CMS-ZZCV3', cmsName: 'ZZ PERSON MOVED', rmName: currentUser, createdAt: at(0)};
      initState('CMS', p); p.blueprintHistory.push({state: 'convertedToRMS', at: at(1), by: currentUser}, {state: 'kycCheck', at: at(2), by: currentUser});
      p.cmsStage = 'kycCheck';
      return {banner: banner.replace(/\s+/g, ' '), stage: server.cmsStage, gone, person: !!cmsReopened(p)};
    });
    if(!/converted to RMS/i.test(r.banner) || !/automatic step moved them back/.test(r.banner)) throw new Error('banner: ' + r.banner);
    if(r.stage !== 'convertedToRMS' || !r.gone) throw new Error(JSON.stringify(r));
    if(r.person) throw new Error('flagged a move a person made');
    return 'banner shown → put back → Converted to RMS, banner gone · a person\'s move is not flagged';
  });

  await t.step('the CIF check still moves a client genuinely waiting for their CIF', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const c = {id: 'CMS-ZZCV4', cmsName: 'ZZ WAITING CIF', rmName: currentUser, cifSubmittedAt: now, createdAt: now};
      initState('CMS', c); c.cmsStage = 'cifReceived'; c.blueprintHistory.push({state: 'cifReceived', at: now, by: currentUser});
      DB.clients.push(c); await save('clients');
      await cifHealStage(); await new Promise(z=>setTimeout(z, 300));
      return ((await sget('clients', [])).find(x=>x.id === 'CMS-ZZCV4') || {}).cmsStage;
    });
    if(r !== 'docsVerification') throw new Error('stage ' + r);
    return 'Awaiting CIF → Documents Verification, as before';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
