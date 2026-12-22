/* A SUBMITTED CIF NEVER LEAVES THE CLIENT "ON HOLD" (12-12-2026).

   Reported (screenshot): the CIF was submitted, and the client still showed
   "Waiting for the client's CIF — On hold". The stage read only the client's
   own cifSubmittedAt, which the server wrote only for a form with "CIF" in
   its type. A CIF the firm built itself in Setup › Forms is CUSTOM:<id>
   with category CIF, so it was never marked — and nothing moved.

     1. a firm-built CIF (CUSTOM:…, category CIF), sent from the stage and
        submitted on the client's own link: the server marks it received,
        and the client moves on to Documents Verification;
     2. a client whose CIF link is in but whose record was never marked
        (as left by the old code): the stage does not say On hold, it says
        the CIF is in, and the client moves on;
     3. a client with no CIF back is still On hold.

   Synthetic data only (ZZ names). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);

  await t.step('a CIF the firm built itself, submitted by the client: marked received and the client moves on', async () => {
    const s = await t.eval(async ()=>{
      DB.config.customForms = DB.config.customForms || [];
      DB.config.customForms.push({id:'ZZKYF7', name:'ZZ Firm CIF', category:'CIF', module:'CMS', createdAt:new Date().toISOString()});
      DB.config.formTemplates = DB.config.formTemplates || {};
      DB.config.formTemplates['CUSTOM:ZZKYF7'] = [
        {id:'ZC1', k:'zzcif_name', l:'Full name', t:'text'},
        {id:'ZC2', k:'zzcif_city', l:'City', t:'text'}];
      await save('config');
      const c = {id: uid('CMS'), cmsName: 'ZZ Firm Cif', rmName: currentUser, branch: 'Varanasi',
        email: 'zz.firmcif@example.com', mobile: '9811100072', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
      openSendCifModal('CMS', c.id, 'cifRequired');
      await new Promise(z=>setTimeout(z, 200));
      const sel = document.getElementById('f_cifForm');
      if(sel && ![...sel.options].some(o=>o.value === 'CUSTOM:ZZKYF7')){ const o = document.createElement('option'); o.value = 'CUSTOM:ZZKYF7'; sel.appendChild(o); }
      if(sel) sel.value = 'CUSTOM:ZZKYF7';
      await submitSendCifNow('CMS', c.id, 'cifRequired');
      await new Promise(z=>setTimeout(z, 400));
      closeModal();
      const cc = DB.clients.find(x=>x.id === c.id);
      return {cid: c.id, token: cc.cifDocToken, stage: cc.cmsStage, type: cc.cifFormType};
    });
    if(!s.token || s.stage !== 'cifReceived' || s.type !== 'CUSTOM:ZZKYF7') throw new Error('sending: ' + JSON.stringify(s));
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const dialogs = []; p.on('dialog', async d=>{ dialogs.push(d.message()); await d.accept(); });
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForSelector('#f_zzcif_name', {timeout: 15000});
    await p.fill('#f_zzcif_name', 'ZZ Firm Cif'); await p.fill('#f_zzcif_city', 'Varanasi');
    await p.evaluate(async tok=>{ await submitDocForm(tok); }, s.token);
    await p.waitForTimeout(1500);
    await ctx.close();
    // the server's own copy, before any staff page has done anything
    const onServer = (await srv('clients')).find(x=>x.id === s.cid) || {};
    if(!onServer.cifSubmittedAt) throw new Error('the server did not mark the CIF received (stage ' + onServer.cmsStage + ')');
    const back = await t.eval(async cid=>{
      await liveRefresh(['clients', 'docLinks', 'docSubmissions']);
      await cifHealStage();
      await new Promise(z=>setTimeout(z, 400));
      const c = DB.clients.find(x=>x.id === cid);
      return {submitted: c.cifSubmittedAt || '', stage: c.cmsStage};
    }, s.cid);
    if(back.stage !== 'docsVerification') throw new Error('the client is at ' + back.stage + ' — ' + JSON.stringify(back));
    return 'marked on the server; now at Documents Verification';
  });

  await t.step('a CIF that is in but was never marked on the client: not On hold, and it moves on', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Unmarked Cif', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifReceived'; DB.clients.push(c); await save('clients');
      const token = await createDocLink(null, 'CUSTOM:ZZKYF7', {recordModule: 'CMS', recordId: c.id});
      c.cifDocToken = token; await save('clients');
      // the form came back, as the old server left it: the link says so, the client does not
      const link = DB.docLinks.find(l=>l.token === token);
      link.status = 'Submitted'; link.submittedAt = new Date(Date.now() - 3600e3).toISOString();
      const id = c.id;
      const panelBefore = {awaiting: true};
      navigate('cms', id);
      await new Promise(z=>setTimeout(z, 600));
      const text = document.body.innerText;
      return {id, returned: panelBefore.awaiting, onHold: /Waiting for the client's CIF/.test(text) && /On hold/.test(text),
        badge: /CIF submitted on/.test(text), stage: DB.clients.find(y=>y.id === id).cmsStage};
    });

    if(r.onHold) throw new Error('the client still reads "Waiting for the client\'s CIF — On hold"');
    if(!r.badge && r.stage === 'cifReceived') throw new Error('the stage does not say the CIF is in');
    const moved = await t.eval(async id=>{ await cifHealStage(); await new Promise(z=>setTimeout(z, 400));
      const c = DB.clients.find(x=>x.id === id); return {stage: c.cmsStage, at: c.cifSubmittedAt || ''}; }, r.id);
    if(moved.stage !== 'docsVerification' || !moved.at) throw new Error(JSON.stringify(moved));
    return 'reads "CIF submitted", marked and moved to Documents Verification';
  });

  await t.step('a client with no CIF back is still On hold', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Waiting Cif', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifReceived'; DB.clients.push(c); await save('clients');
      c.cifDocToken = await createDocLink(null, 'CUSTOM:ZZKYF7', {recordModule: 'CMS', recordId: c.id}); await save('clients');
      await cifHealStage();
      navigate('cms', c.id);
      await new Promise(z=>setTimeout(z, 600));
      const text = document.body.innerText;
      return {stage: DB.clients.find(x=>x.id === c.id).cmsStage, onHold: /Waiting for the client's CIF/.test(text)};
    });
    if(r.stage !== 'cifReceived' || !r.onHold) throw new Error(JSON.stringify(r));
    return 'still waiting, as it should';
  });
});
