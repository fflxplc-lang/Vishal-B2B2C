/* CMS CHANGES 09-12-2026 (b2c_changes_09-12):
   1 a Back button on every step, and the client goes back only when it is pressed;
   2 Account Activation → Yes opens a box for the platforms and their client codes, as many as there are;
   3 Mandate Registration step by step: Registered / Not Registered / Not Required → E Mandate / Physical
     → Approved (Mandate ID + Amount required) / Rejected (back to the type).
   Clicks the real buttons on the stage. Synthetic data only. */
const {suite} = require('../lib/harness');

const SRV = `async (id) => JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id===id)`;

suite(async t => {
  await t.home();
  const mk = (name, stage) => t.eval(async a => {
    window.confirm = () => true;
    window._alerts = []; window.alert = m => window._alerts.push(String(m));
    const c = {id: uid('C'), cmsName: a.name, email: 'zz.' + Date.now() + '@example.com', rmName: currentUser, createdAt: new Date().toISOString()};
    initState('CMS', c); c.cmsStage = a.stage;
    c.blueprintHistory = [{state: a.stage, at: new Date(Date.now() - 60000).toISOString(), by: currentUser, via: 'set up'}];
    DB.clients.push(c); await save('clients');
    navigate('cms', c.id); await new Promise(z => setTimeout(z, 250));
    return c.id;
  }, {name, stage});
  const buttons = () => t.eval(() => [...document.querySelectorAll('#content .pill-row button')].map(b => b.textContent.trim()).filter(Boolean));
  const click = label => t.eval(async l => {
    const b = [...document.querySelectorAll('#content .pill-row button, .modal button')].find(x => x.textContent.trim() === l);
    if(!b) return false; b.click(); await new Promise(z => setTimeout(z, 400)); return true;
  }, label);
  const rec = id => t.eval(id => { const c = DB.clients.find(x => x.id === id); return {stage: c.cmsStage, reg: c.mandateRegistration, type: c.mandateType,
    status: c.mandateStatus, mid: c.mandateId, amt: c.mandateAmount, accounts: c.platformAccounts || [], live: c.platformActivation || {}}; }, id);

  let a;
  await t.step('Account Activation: Yes opens the platforms box; two platforms with their client codes are saved, and the client moves on', async () => {
    a = await mk('ZZ Activation Client', 'onboardingProcess');
    if(!await click('Yes')) throw new Error('no Yes: ' + (await buttons()).join(' | '));
    const box = await t.eval(() => document.getElementById('overlay').classList.contains('show') ? document.getElementById('overlay').innerText : '');
    if(!/platforms and client codes/.test(box)) throw new Error('box: ' + box);
    if((await rec(a)).stage !== 'onboardingProcess') throw new Error('moved before the box was filled');
    const r = await t.eval(async () => {
      document.getElementById('f_aaPf_0').value = 'ZZ Platform One';
      (document.getElementById('acctActSave')._pressedAt = 0, document.getElementById('acctActSave').click()); await new Promise(z => setTimeout(z, 200));
      const firstAlert = window._alerts.slice(-1)[0];
      document.getElementById('f_aaCode_0').value = 'ZZ-CODE-1';
      document.getElementById('acctActAdd').click();
      const i = window._acctActN;
      document.getElementById('f_aaPf_' + i).value = 'ZZ Platform Two';
      document.getElementById('f_aaCode_' + i).value = 'ZZ-CODE-2';
      (document.getElementById('acctActSave')._pressedAt = 0, document.getElementById('acctActSave').click());
      for(let k = 0; k < 30 && DB.clients.find(x => x.cmsName === 'ZZ Activation Client').cmsStage === 'onboardingProcess'; k++) await new Promise(z => setTimeout(z, 100));
      await new Promise(z => setTimeout(z, 300));
      return {firstAlert};
    });
    if(!/client code for ZZ Platform One/.test(r.firstAlert || '')) throw new Error('a platform without a code was let through: ' + r.firstAlert);
    const c = await rec(a);
    if(c.stage !== 'mandateRegistration') throw new Error('stage ' + c.stage);
    if(c.accounts.map(x => x.platform + '=' + x.clientCode).join(',') !== 'ZZ Platform One=ZZ-CODE-1,ZZ Platform Two=ZZ-CODE-2') throw new Error(JSON.stringify(c.accounts));
    if(c.live['ZZ Platform One'] !== 'Yes' || c.live['ZZ Platform Two'] !== 'Yes') throw new Error('not marked live');
    return 'ZZ Platform One · ZZ-CODE-1, ZZ Platform Two · ZZ-CODE-2 → Mandate Registration';
  });

  await t.step('Mandate Registration first asks Registered / Not Registered / Not Required — with a Back button', async () => {
    const b = await buttons();
    for(const l of ['Registered', 'Not Registered', 'Not Required', '← Back']) if(b.indexOf(l) < 0) throw new Error('missing ' + l + ': ' + b.join(' | '));
    if(b.indexOf('E Mandate') >= 0 || b.indexOf('Physical Mandate') >= 0) throw new Error('the types show before Registered: ' + b.join(' | '));
    return b.join(' · ');
  });

  await t.step('Registered → E Mandate / Physical Mandate; Back returns to the first question without moving the stage', async () => {
    await click('Registered');
    let b = await buttons();
    if(b.indexOf('E Mandate') < 0 || b.indexOf('Physical Mandate') < 0 || b.indexOf('Not Registered') >= 0) throw new Error('step 2: ' + b.join(' | '));
    await click('← Back');
    b = await buttons();
    const c = await rec(a);
    if(b.indexOf('Registered') < 0 || b.indexOf('E Mandate') >= 0 || c.stage !== 'mandateRegistration' || c.reg) throw new Error('back: ' + b.join(' | ') + ' ' + JSON.stringify(c));
    return 'step back inside the stage';
  });

  await t.step('Registered → E Mandate → Mandate Status; Approved will not go on without Mandate ID and Amount', async () => {
    await click('Registered'); await click('E Mandate');
    let c = await rec(a);
    if(c.stage !== 'mandateStatus' || c.type !== 'E-Mandate' || c.reg !== 'Registered') throw new Error(JSON.stringify(c));
    await click('Mandate Approved');
    const r = await t.eval(async () => {
      const head = document.getElementById('overlay').classList.contains('show') ? document.getElementById('overlay').innerText : '';
      (document.getElementById('mandateApprovedSave')._pressedAt = 0, document.getElementById('mandateApprovedSave').click()); await new Promise(z => setTimeout(z, 200));
      const a1 = window._alerts.slice(-1)[0];
      document.getElementById('f_mandateId').value = 'ZZMANDATE123';
      (document.getElementById('mandateApprovedSave')._pressedAt = 0, document.getElementById('mandateApprovedSave').click()); await new Promise(z => setTimeout(z, 200));
      const a2 = window._alerts.slice(-1)[0];
      document.getElementById('f_mandateAmount').value = '25000';
      (document.getElementById('mandateApprovedSave')._pressedAt = 0, document.getElementById('mandateApprovedSave').click());
      for(let k = 0; k < 30 && DB.clients.find(x => x.cmsName === 'ZZ Activation Client').cmsStage === 'mandateStatus'; k++) await new Promise(z => setTimeout(z, 100));
      await new Promise(z => setTimeout(z, 300));
      return {head, a1, a2};
    });
    if(!/Mandate Approved/.test(r.head) || !/Mandate ID/.test(r.a1) || !/Mandate Amount/.test(r.a2)) throw new Error(JSON.stringify(r));
    c = await rec(a);
    if(c.stage !== 'initiateTransaction' || c.status !== 'Approved' || c.mid !== 'ZZMANDATE123' || c.amt !== '25000') throw new Error(JSON.stringify(c));
    return 'E-Mandate approved, ZZMANDATE123 · ₹25000 → Place Order';
  });

  await t.step('Rejected returns to Mandate Registration at the type choice, and the type can be changed', async () => {
    const b = await mk('ZZ Rejected Client', 'mandateRegistration');
    await click('Registered'); await click('Physical Mandate'); await click('Mandate Rejected');
    let c = await rec(b);
    const shown = await buttons();
    if(c.stage !== 'mandateRegistration' || c.status !== 'Rejected') throw new Error(JSON.stringify(c));
    if(shown.indexOf('E Mandate') < 0 || shown.indexOf('Physical Mandate') < 0 || shown.indexOf('Not Registered') >= 0) throw new Error('after reject: ' + shown.join(' | '));
    await click('E Mandate');
    c = await rec(b);
    if(c.stage !== 'mandateStatus' || c.type !== 'E-Mandate' || c.status === 'Rejected') throw new Error('retry: ' + JSON.stringify(c));
    return 'Physical rejected → type choice again → E Mandate → Mandate Status';
  });

  await t.step('Not Registered and Not Required go straight to Place Order, asking for nothing', async () => {
    const n = await mk('ZZ NotReg Client', 'mandateRegistration');
    await click('Not Registered');
    const c1 = await rec(n);
    const r = await mk('ZZ NotReq Client', 'mandateRegistration');
    await click('Not Required');
    const c2 = await rec(r);
    const modal = await t.eval(() => document.getElementById('overlay').classList.contains('show'));
    if(c1.stage !== 'initiateTransaction' || c1.status !== 'Not Registered' || c1.reg !== 'Not Registered') throw new Error(JSON.stringify(c1));
    if(c2.stage !== 'initiateTransaction' || c2.status !== 'Not Required') throw new Error(JSON.stringify(c2));
    if(modal) throw new Error('a box was opened');
    return 'both → Place Order';
  });

  await t.step('Back on a step that had none moves exactly one step back, and the server keeps it there', async () => {
    const c = await mk('ZZ Back Client', 'mandateRegistration');
    await click('← Back');
    const r = await t.eval(async a => { await new Promise(z => setTimeout(z, 700)); const srv = eval('(' + a.SRV + ')'); const s = await srv(a.id);
      await liveRefresh(['clients']); return {server: s.cmsStage, page: DB.clients.find(x => x.id === a.id).cmsStage, last: s.blueprintHistory.slice(-1)[0]}; }, {SRV, id: c});
    if(r.server !== 'onboardingProcess' || r.page !== 'onboardingProcess' || !r.last.back) throw new Error(JSON.stringify(r));
    const first = await mk('ZZ First Client', 'clientCreated');
    const b = await buttons();
    if(b.indexOf('← Back') >= 0) throw new Error('a Back on the very first step');
    return 'Mandate Registration → Onboarding Process (server and page); none on the first step';
  });

  await t.step('nothing went wrong on the page', async () => {
    const e = await t.eval(() => (window.__errors || []).slice());
    if(e && e.length) throw new Error(e.join('\n'));
    return 'no errors';
  });
});
