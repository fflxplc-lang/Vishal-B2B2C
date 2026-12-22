// A CIF submitted through the public link must move the client from "Awaiting for CIF" to
// Documents Verification within seconds on any team page that may change the stage — not only
// on the RM's own page (the old code made everybody else wait 15 minutes, so a team working on
// conversions saw the old stage until a reload). /api/claim makes sure only one page moves it.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('1. /api/claim grants a name to one tab only', async () => {
    const r = await t.eval(async ()=>{
      const call = (name, tab) => fetch('/api/claim', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({name, tab})})
        .then(async x => ({status: x.status, body: x.ok ? await x.json() : null}));
      const n = 'cif:ZZCLAIM' + Date.now();
      return {a: await call(n, 'tabA'), b: await call(n, 'tabB'), a2: await call(n, 'tabA')};
    });
    if(r.a.status !== 200) throw new Error('claim endpoint missing: ' + JSON.stringify(r));
    if(!r.a.body.granted || r.b.body.granted || !r.a2.body.granted) throw new Error(JSON.stringify(r));
    // A malformed name is refused (asked from outside the page so the 400 is not a console error).
    const h = await t.eval(()=>apiHeaders());
    const bad = await t.page.request.post(t.url('/api/claim'), {headers: Object.assign({'Content-Type': 'application/json'}, h), data: {name: '../etc', tab: 'x'}});
    if(bad.status() !== 400) throw new Error('bad name answered ' + bad.status());
  });
  let s;
  await t.step('2. a CIF submitted for another RM\'s client moves on this page within seconds', async () => {
    s = await t.eval(async ()=>{
      const other = {id: uid('USR'), name: 'ZZ Heal Other RM', email: 'zz.heal.rm@finowise.test', role: 'Executive', status: 'Active', scope: 'own', branch: 'Varanasi', perms: {CMS: {view: 1}}, createdAt: new Date().toISOString(), documents: [], notes: []};
      DB.team.push(other); await save('team');
      const c = {id: uid('CMS'), cmsName: 'ZZ Heal Cif', rmName: other.id, branch: 'Varanasi', email: 'zz.heal@example.com', mobile: '9811100073', keepMe: 'ZZ untouched', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
      openSendCifModal('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 200));
      await submitSendCifNow('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 400));
      const cc = DB.clients.find(x=>x.id === c.id);
      return {cid: c.id, token: cc.cifDocToken, stage: cc.cmsStage};
    });
    if(s.stage !== 'cifReceived' || !s.token) throw new Error('setup: ' + JSON.stringify(s));
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage(); p.on('dialog', d=>d.accept().catch(()=>{}));
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForFunction(()=>(window._formRenderFields || []).length > 0, null, {timeout: 15000});
    await p.evaluate(()=>{
      const set = (id, v) => { const el = document.getElementById(id); if(!el) return; el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); };
      const first = el => { const o = [...(el.options || [])].find(o=>o.value); return o ? o.value : ''; };
      for(let pass = 0; pass < 2; pass++) (window._formRenderFields || []).forEach(f=>{
        const el = document.getElementById('f_' + f.k); if(!el || el.value) return;
        const v = f.t === 'select' ? first(el) : f.t === 'date' ? '1985-04-12' : f.t === 'phone' ? '9811100073' : f.t === 'email' ? 'zz.heal@example.com'
          : /pan/i.test(f.k) ? 'ABCDE1234F' : /ifsc/i.test(f.k) ? 'HDFC0001234' : /account/i.test(f.k) ? '000123456789' : f.t === 'textarea' ? 'ZZ Street, Varanasi' : f.t === 'text' ? 'ZZ ' + f.l : '';
        if(v) set('f_' + f.k, v);
      });
      set('f_cif_nominees_r0_name', 'ZZ Nominee'); set('f_cif_nominees_r0_relation', 'Spouse'); set('f_cif_nominees_r0_share', '100');
    });
    await p.evaluate(tok=>submitDocForm(tok), s.token);
    await ctx.close();
    const after = await t.eval(async cid=>{ let st = '';
      for(let i = 0; i < 40; i++){ await new Promise(z=>setTimeout(z, 250)); st = (DB.clients.find(x=>x.id === cid) || {}).cmsStage; if(st !== 'cifReceived') break; }
      const c = DB.clients.find(x=>x.id === cid) || {};
      return {stage: st, submitted: c.cifSubmittedAt || '', keep: c.keepMe, moves: (c.blueprintHistory || []).filter(h=>h.to === 'docsVerification' || h.state === 'docsVerification').length}; }, s.cid);
    if(!after.submitted) throw new Error('CIF not recorded: ' + JSON.stringify(after));
    if(after.stage !== 'docsVerification') throw new Error('stage did not move within 10 s on a non-RM page: ' + JSON.stringify(after));
    if(after.keep !== 'ZZ untouched') throw new Error('other fields lost: ' + JSON.stringify(after));
    s.after = after;
  });
  await t.step('3. the server copy has the move once, and a reload shows it', async () => {
    await new Promise(z=>setTimeout(z, 1500));
    await t.page.reload({waitUntil: 'domcontentloaded'});
    await t.page.waitForFunction(()=>typeof DB !== 'undefined' && (DB.clients || []).length > 0, null, {timeout: 20000});
    const r = await t.eval(async cid=>{
      const list = await sget('clients'); const c = (list || []).find(x=>x.id === cid) || {};
      return {stage: c.cmsStage, keep: c.keepMe, moves: (c.blueprintHistory || []).filter(h=>h.to === 'docsVerification' || h.state === 'docsVerification').length};
    }, s.cid);
    if(r.stage !== 'docsVerification' || r.keep !== 'ZZ untouched' || r.moves !== 1) throw new Error(JSON.stringify(r));
  });
});
