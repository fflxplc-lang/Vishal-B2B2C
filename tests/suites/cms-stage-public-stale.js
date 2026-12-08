/* A CLIENT'S OWN PAGE NEVER TAKES A STAGE BACK (05-12-2026). Synthetic data only.
   Reported (again): a client the team skipped on to Family Mapping went back to Documents Verification
   "via Mark CIF Received (automatic)" the moment the client submitted the CIF — their page held a copy
   from when the link was opened (Awaiting CIF), moved it, and its stage and stage history were taken
   over the client's. Here that exact sequence is run for real, then the route is tried directly:
   - the client opens the CIF, the team skips the client on, the client submits: the client stays where
     the team put them, every stage-history line stays, and the CIF is recorded as received
   - a page that names an older stage than the one on file, or names none (an older copy of BOSS), moves
     no stage; history sent from a client's page is added to, never replaces what is on file
   - a page that names the stage on file still moves it */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const s = await t.eval(async ()=>{
    const c = {id: uid('CMS'), cmsName: 'ZZ Stale Cif', rmName: currentUser, branch: 'Varanasi', email: 'zz.stalecif@example.com', mobile: '9811100072', createdAt: new Date().toISOString()};
    initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
    openSendCifModal('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 200));
    await submitSendCifNow('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 400));
    const cc = DB.clients.find(x=>x.id === c.id);
    return {cid: c.id, token: cc.cifDocToken, stage: cc.cmsStage};
  });
  const server = () => t.eval(async cid=>{ const c = (await sget('clients', [])).find(x=>x.id === cid) || {};
    return {stage: c.cmsStage, hist: (c.blueprintHistory || []).map(h=>h.state + (h.skipped ? '(skipped)' : '') + (h.auto ? '(auto)' : '')), cif: c.cifSubmittedAt || ''}; }, s.cid);

  await t.step('client opens the CIF, the team skips the client on, the client submits: the client stays put', async () => {
    if(!s.token || s.stage !== 'cifReceived') throw new Error('sending: ' + JSON.stringify(s));
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const dialogs = []; p.on('dialog', async d=>{ dialogs.push(d.message()); await d.accept(); });
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    /* meanwhile the team moves the client on, skip by skip, as the screenshot shows */
    await t.eval(async cid=>{
      const c = DB.clients.find(x=>x.id === cid);
      for(const [from, to] of [['cifReceived', 'docsVerification'], ['docsVerification', 'kycStage'], ['kycStage', 'familyMapping']]){
        c.cmsStage = to; c.blueprintHistory = (c.blueprintHistory || []).concat([{state: to, at: new Date().toISOString(), by: currentUser, via: 'Skipped — ' + stateLabel('CMS', from), skipped: true, skippedFrom: from}]);
        await save('clients'); await new Promise(z=>setTimeout(z, 30));
      }
    }, s.cid);
    const before = await server();
    await p.evaluate(()=>{
      const set = (id, v) => { const el = document.getElementById(id); if(!el) return false; el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); return true; };
      const first = el => { const o = [...(el.options || [])].find(o=>o.value); return o ? o.value : ''; };
      for(let pass = 0; pass < 2; pass++) (window._formRenderFields || []).forEach(f=>{
        const el = document.getElementById('f_' + f.k); if(!el || el.value) return;
        const v = f.t === 'select' ? first(el) : f.t === 'date' ? '1985-04-12' : f.t === 'phone' ? '9811100072' : f.t === 'email' ? 'zz.stalecif@example.com'
          : /pan/i.test(f.k) ? 'ABCDE1234F' : /ifsc/i.test(f.k) ? 'HDFC0001234' : /account/i.test(f.k) ? '000123456789' : f.t === 'textarea' ? 'ZZ Street, Varanasi' : f.t === 'text' ? 'ZZ ' + f.l : '';
        if(v) set('f_' + f.k, v);
      });
      set('f_cif_nominees_r0_name', 'ZZ Nominee'); set('f_cif_nominees_r0_relation', 'Spouse'); set('f_cif_nominees_r0_share', '100');
    });
    await p.evaluate(async tok=>{ await submitDocForm(tok); }, s.token);
    await p.waitForTimeout(1500);
    await ctx.close();
    /* and the RM's page sees the CIF come in */
    await t.eval(async ()=>{ await liveRefresh(['clients', 'docLinks', 'docSubmissions']); await cifHealStage(); await new Promise(z=>setTimeout(z, 400)); });
    const after = await server();
    const bad = dialogs.filter(d=>/not valid|could not be saved|Please/i.test(d));
    if(bad.length) throw new Error('the client was told: ' + bad.join(' | '));
    if(after.stage !== 'familyMapping') throw new Error('stage went to ' + after.stage + ' — history ' + after.hist.join(' → '));
    const lost = before.hist.filter(h=>!after.hist.includes(h));
    if(lost.length) throw new Error('history lines lost: ' + lost.join(', '));
    if(after.hist.some(h=>/\(auto\)/.test(h))) throw new Error('an automatic move was recorded: ' + after.hist.join(' → '));
    if(!after.cif) throw new Error('the CIF was not recorded as received');
    return 'still at Family Mapping · ' + after.hist.length + ' history lines kept · CIF received ' + after.cif.slice(0, 16);
  });

  await t.step('the route itself: an older stage, or none named, moves nothing; history is only added to', async () => {
    const r = await t.eval(async ({cid, token})=>{
      const post = (updates) => fetch('/api/public/patch?token=' + encodeURIComponent(token), {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({appends: {}, updates: {clients: {[cid]: updates}}})}).then(x=>x.json());
      const old = (await sget('clients', [])).find(x=>x.id === cid);
      const shortHist = (old.blueprintHistory || []).slice(0, 1).concat([{state: 'docsVerification', at: new Date().toISOString(), by: 'system', via: 'Mark CIF Received (automatic)', auto: true}]);
      const a = await post({__set: {cmsStage: 'docsVerification', blueprintHistory: shortHist, zzNote: 'a'}, __unset: [], __was: {cmsStage: 'cifReceived'}});
      const b = await post({__set: {cmsStage: 'docsVerification', blueprintHistory: shortHist, zzNote: 'b'}, __unset: []});
      const c = await post(Object.assign({}, old, {cmsStage: 'cifReceived', blueprintHistory: [], zzNote: 'c'}));
      const now = (await sget('clients', [])).find(x=>x.id === cid);
      return {ok: [a.ok, b.ok, c.ok], stage: now.cmsStage, note: now.zzNote, kept: (old.blueprintHistory || []).every(h=>(now.blueprintHistory || []).some(x=>JSON.stringify(x) === JSON.stringify(h))),
        autoAdded: (now.blueprintHistory || []).some(h=>h.auto && h.state === 'docsVerification')};
    }, {cid: s.cid, token: s.token});
    if(r.stage !== 'familyMapping') throw new Error('stage moved to ' + r.stage);
    if(!r.kept) throw new Error('history lines on file were lost');
    if(r.autoAdded) throw new Error('the held move\'s history line was added');
    if(r.note !== 'c') throw new Error('the rest of what was sent was not kept: ' + r.note);
    return 'older stage named · no stage named · old whole copy: all held at Family Mapping; history kept; other fields saved';
  });

  await t.step('naming the stage on file still moves it, and adds its history line', async () => {
    const r = await t.eval(async ({cid, token})=>{
      const old = (await sget('clients', [])).find(x=>x.id === cid);
      const line = {state: 'loginCredentials', at: new Date().toISOString(), by: 'client', via: 'ZZ test move'};
      const j = await fetch('/api/public/patch?token=' + encodeURIComponent(token), {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({appends: {}, updates: {clients: {[cid]: {__set: {cmsStage: 'loginCredentials', blueprintHistory: (old.blueprintHistory || []).concat([line])}, __unset: [], __was: {cmsStage: old.cmsStage}}}}})}).then(x=>x.json());
      const now = (await sget('clients', [])).find(x=>x.id === cid);
      return {ok: j.ok, stage: now.cmsStage, n: (now.blueprintHistory || []).length, was: (old.blueprintHistory || []).length};
    }, {cid: s.cid, token: s.token});
    if(!r.ok || r.stage !== 'loginCredentials' || r.n !== r.was + 1) throw new Error(JSON.stringify(r));
    return 'moved Family Mapping → Login Credentials; one history line added';
  });
});
