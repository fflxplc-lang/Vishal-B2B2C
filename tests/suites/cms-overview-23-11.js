/* CMS CHANGES 23-11 (23-11-2026).
   1. The Client Profile card shows every question — blanks as "Not provided", counted — and Edit
      updates them (what the record holds back to the record).
   2. The Overview is three cards: Basic Details, Client Profile, Plan Details; Plan Details is by
      blueprint, Goal Based first then FSL, each only with what is its own.
   3. On the Forms tab, Open goes to the module (a blueprint input form → that blueprint); a client's
      FSL sheet coming back is filed under FSL, not "Blueprint: null". */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let id;
  await t.step('a client with a little on their profile, a Goal Based and an FSL sheet', async () => {
    id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Rutuja Palkar', mobile: '9876512345', email: 'zz.rutuja@example.test', dob: '1990-04-12', city: 'Pune', gender: 'Female',
        rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString()};
      initState('CMS', c);
      c.formData = {CLIENT_PROFILE: {cp_hobbies: 'Trekking'},
        MULTIGOAL: {name: 'ZZ Rutuja Palkar', mobile: '9876512345', mg_income: '150000', mg_expense: '60000',
          mg_goals: [{goal: 'ZZ Home down payment', years: '5', currentValue: '2000000'}, {goal: 'ZZ World trip', years: '3', currentValue: '500000'}]},
        FSL: {personal: {name: 'ZZ Rutuja Palkar', mobile: '9876512345', city: 'Pune'}, years: 12, cash: {grossIncome: 150000, expense: 60000, liabilities: 10000},
          assets: fslAssetDefs().map((a, i)=>({name: a.name, current: i === 0 ? 800000 : '', monthly: i === 0 ? 25000 : '', ret: a.ret}))}};
      DB.clients.push(c); await save('clients');
      return c.id;
    });
    return id;
  });

  await t.step('1 · Client Profile: every question shown, blanks marked and counted, none of Basic Details repeated', async () => {
    const r = await t.eval(async (id)=>{
      window._clientTab = 'overview'; navigate('cms', id); await new Promise(z=>setTimeout(z, 300));
      const card = document.getElementById('clientProfileCard');
      const f = k => card.querySelector(`[data-cpf="${k}"]`);
      return {text: card.innerText, edit: !!document.getElementById('cpfEditBtn'), hobbies: f('cp_hobbies') && f('cp_hobbies').innerText,
        gender: f('cp_gender') && f('cp_gender').innerText, likesMissing: !!(f('cp_likes') && f('cp_likes').classList.contains('cpf-missing')),
        mobileShown: !!f('cp_mobile'), missing: card.querySelectorAll('.prof-field.cpf-missing').length,
        titles: [...document.querySelectorAll('#content .section-title')].map(x=>x.textContent.trim())};
    }, id);
    const bad = [];
    if(!r.edit) bad.push('no Edit');
    if(!/Trekking/.test(r.hobbies || '') || !/Female/.test(r.gender || '')) bad.push('values ' + JSON.stringify({h: r.hobbies, g: r.gender}));
    if(!r.likesMissing || !/Not provided/.test(r.text) || !/details not provided yet/.test(r.text) || r.missing < 10) bad.push('missing marks ' + r.missing);
    if(r.mobileShown) bad.push('repeats mobile from Basic Details');
    if(!r.titles.includes('Basic Details') || !r.titles.some(x=>/Client Profile/.test(x)) || !r.titles.some(x=>/Plan Details/.test(x))) bad.push('cards ' + r.titles.join(' / '));
    if(bad.length) throw new Error(bad.join(' | '));
    return r.missing + ' questions marked Not provided; Hobbies "Trekking", Gender "Female" (from the record); cards: Basic Details · Client Profile · Plan Details';
  });

  await t.step('1 · Edit: marital status goes to the record, Likes to the profile; both shown, and the change is in the audit trail', async () => {
    const r = await t.eval(async (id)=>{
      openClientProfileEdit(id); await new Promise(z=>setTimeout(z, 200));
      const marital = document.getElementById('cpf_cp_marital'), likes = document.getElementById('cpf_cp_likes');
      const markedBefore = !!likes.closest('.field').querySelector('.cpf-miss');
      marital.value = 'Married'; likes.value = 'ZZ Reading, music';
      await saveClientProfileEdit(id); await new Promise(z=>setTimeout(z, 300));
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === id);
      const card = document.getElementById('clientProfileCard').innerText;
      const audit = (DB.auditLog || []).some(a=>a.recordId === id && a.action === 'Client Profile edited');
      return {markedBefore, rec: srv.maritalStatus, likes: ((srv.formData || {}).CLIENT_PROFILE || {}).cp_likes, card: /ZZ Reading, music/.test(card) && /Married/.test(card), audit};
    }, id);
    if(!r.markedBefore || r.rec !== 'Married' || r.likes !== 'ZZ Reading, music' || !r.card || !r.audit) throw new Error(JSON.stringify(r));
    return 'Marital status → the client record; Likes → the profile; both on the card; audit line written';
  });

  await t.step('2 · Plan Details: Goal Based first, then FSL; each only its own fields; name and mobile not repeated; the others "No plan"', async () => {
    const r = await t.eval(async ()=>{
      const card = document.getElementById('planDetailsCard');
      const secs = [...card.querySelectorAll('.plan-sec')].map(d=>({type: d.dataset.plan, text: d.textContent.replace(/\s+/g, ' ')}));
      return {order: secs.map(s=>s.type), secs};
    });
    const mg = r.secs.find(s=>s.type === 'MULTIGOAL') || {text: ''}, fsl = r.secs.find(s=>s.type === 'FSL') || {text: ''};
    const bad = [];
    if(r.order.slice(0, 2).join() !== 'MULTIGOAL,FSL' || r.order.length < 4) bad.push('order ' + r.order);
    if(!/ZZ Home down payment/.test(mg.text) || !/ZZ World trip/.test(mg.text)) bad.push('Goal Based goals missing');
    if(!/8,00,000/.test(fsl.text) || !/12/.test(fsl.text) || (fsl.text.match(/<tr|₹|,000/g) || []).length > 12) bad.push('FSL assets / horizon missing: ' + fsl.text.slice(0, 200));
    if(/9876512345|ZZ Rutuja Palkar/.test(mg.text + fsl.text)) bad.push('repeats name / mobile');
    const others = r.secs.filter(s=>s.type !== 'MULTIGOAL' && s.type !== 'FSL');
    if(!others.every(s=>/No plan/.test(s.text))) bad.push('others ' + others.map(s=>s.type + ':' + s.text.slice(0, 40)));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'order ' + r.order.join(' › ') + '; Goal Based shows its goals; FSL its horizon and assets; name/mobile on neither';
  });

  await t.step('3 · a client\'s FSL sheet coming back is filed under FSL; a round filed under none reads as FSL', async () => {
    const r = await t.eval(async (id)=>{
      const c = DB.clients.find(x=>x.id === id);
      const before = planTypeOf(Object.assign({}, c, {formData: {}, planRounds: [], transformationForm: undefined}));
      await markPlanInputSubmitted(c, 'Client', 'FSL');
      const round = latestPlanRound(c);
      const audit = (DB.auditLog || []).filter(a=>a.recordId === id && a.action === 'Input Form Submitted').pop();
      const old = {formData: {FSL: {years: 5}}, planRounds: [{n: 1, type: null}]};
      return {before, round: round && round.type, approach: c.transformationForm, auditBp: audit ? (audit.details || []).find(d=>d.field === 'Blueprint').newValue : '', old: planTypeOf(old)};
    }, id);
    if(r.round !== 'FSL' || r.approach !== 'FSL' || !/Financial Success Ladder|FSL/.test(r.auditBp) || r.old !== 'FSL') throw new Error(JSON.stringify(r));
    return 'round filed under FSL; audit "Blueprint: ' + r.auditBp + '" (was empty: ' + JSON.stringify(r.before) + '); an old round with no type reads FSL';
  });

  await t.step('3 · Forms tab: "Open", not "View answers"; Open on the FSL input form goes to the FSL blueprint for this client', async () => {
    const r = await t.eval(async (id)=>{
      const tok = 'DOC-ZZFSL' + Date.now();
      DB.docLinks.push({id: uid('DL'), token: tok, type: 'FSL', recordModule: 'CMS', recordId: id, leadId: id, createdAt: new Date().toISOString()});
      DB.docSubmissions.push({id: uid('SUB'), token: tok, type: 'FSL', leadId: id, answers: {}, submittedAt: new Date().toISOString(), submittedBy: 'Client'});
      await save('docLinks'); await save('docSubmissions');
      window._clientTab = 'forms'; navigate('cms', id); await new Promise(z=>setTimeout(z, 300));
      const row = document.querySelector('#content tr[data-form="FSL"]');
      const txt = row ? row.innerText : '';
      const btn = row && row.querySelector('[data-open-form]');
      if(btn) btn.click();
      await new Promise(z=>setTimeout(z, 400));
      return {txt, view: currentView, bp: window._bpRec_FSL || window._fslLeadId, isFsl: currentView === blueprintModuleView('FSL') || currentView === 'fsl'};
    }, id);
    if(!/Open/.test(r.txt) || /View answers/.test(r.txt) || !r.isFsl || r.bp !== id) throw new Error(JSON.stringify(r));
    return 'Open → ' + r.view + ' on this client';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
