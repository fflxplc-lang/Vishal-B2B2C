/* CIF, TAX STATUS = MINOR (04-12-2026). Synthetic data only.
   "When we select the minor make PAN non mandatory and remove the nominee field": for a Minor the PAN
   is optional (no asterisk, not asked for on Submit) and the Nomination section, the nominee flag and
   the nominee table are not on the form. Every other tax status is as before. The firm's own saved
   CIF gets the rule once, through the migration. */
const {suite} = require('../lib/harness');
const NOM = ['cif_sec4', 'cif_nomineeFlag', 'cif_nominees'];
suite(async t => {
  await t.home();

  await t.step('Minor: PAN optional, no nominee fields; Resident Individual unchanged', async () => {
    const r = await t.eval((NOM)=>{
      const f = formFields('CIF');
      const vis = tax => visibleFormFields(f, {cif_modeOfHolding: 'Single', cif_taxStatus: tax});
      const minor = vis('Minor'), ri = vis('Resident Individual'), none = visibleFormFields(f, {});
      const pan = l => (l.find(x=>x.k === 'cif_pan') || {}).req;
      const nom = l => NOM.filter(k=>l.some(x=>x.k === k));
      return {minorPan: pan(minor), riPan: pan(ri), nonePan: pan(none), minorNom: nom(minor), riNom: nom(ri), noneNom: nom(none),
        template: f.find(x=>x.k === 'cif_pan').req};
    }, NOM);
    if(r.minorPan) throw new Error('PAN still mandatory for a Minor');
    if(!r.riPan || !r.nonePan || !r.template) throw new Error('PAN no longer mandatory elsewhere: ' + JSON.stringify(r));
    if(r.minorNom.length) throw new Error('Minor still sees: ' + r.minorNom.join(', '));
    if(r.riNom.length !== 3 || r.noneNom.length !== 3) throw new Error('nominee fields gone for others: ' + JSON.stringify(r));
    return 'Minor: PAN optional, nominee section/flag/table hidden · Resident Individual and unanswered: as before';
  });

  await t.step('the firm\'s saved CIF without the rule gets it once from the migration', async () => {
    const r = await t.eval(async (NOM)=>{
      const saved = JSON.parse(JSON.stringify(DB.config.formTemplates.CIF || null));
      const mine = JSON.parse(JSON.stringify(formFields('CIF'))).map(x=>{ delete x.taxOptional; delete x.taxNot; return x; });
      DB.config.formTemplates.CIF = mine; delete DB.config.cifMinorAt;
      await migrateFormContent();
      const cif = DB.config.formTemplates.CIF;
      const out = {pan: (cif.find(x=>x.k === 'cif_pan').taxOptional || []).join(), nom: NOM.map(k=>(cif.find(x=>x.k === k) || {}).taxNot || []).map(a=>a.join()),
        flag: !!DB.config.cifMinorAt, summary: cifRuleSummary(cif.find(x=>x.k === 'cif_pan'))};
      DB.config.formTemplates.CIF = saved; await save('config');
      return out;
    }, NOM);
    if(r.pan !== 'Minor' || r.nom.some(x=>x !== 'Minor') || !r.flag) throw new Error(JSON.stringify(r));
    if(!/optional for Minor/.test(r.summary)) throw new Error('Setup does not show it: ' + r.summary);
    return 'PAN optional for Minor · nominee fields not for Minor · Setup shows "optional for Minor"';
  });

  await t.step('on the client\'s link: Minor hides the nominees and sends the form without a PAN', async () => {
    const tok = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ CIF MINOR', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      return await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
    });
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const alerts = [];
    p.on('dialog', d => { alerts.push(d.message()); d.dismiss().catch(()=>{}); });
    p.on('pageerror', e => t.errors.push('CLIENT PAGEERROR: ' + e.message));
    await p.goto(t.url('/?doc=' + encodeURIComponent(tok)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const set = async (id, v) => p.evaluate(([id, v])=>{ const s = document.getElementById(id); if(!s) return false;
      const o = [...s.options].find(o=>o.value === v || o.textContent.trim() === v); if(!o) return false;
      s.value = o.value; s.dispatchEvent(new Event('change', {bubbles: true})); return true; }, [id, v]);
    await set('f_cif_modeOfHolding', 'Single'); await p.waitForTimeout(300);
    const before = await p.evaluate(()=>({nom: !!document.getElementById('f_cif_nomineeFlag'), star: /\*/.test(((document.getElementById('f_cif_pan') || {}).closest ? document.getElementById('f_cif_pan').closest('.fg-cell') : {innerText: ''}).innerText)}));
    if(!(await set('f_cif_taxStatus', 'Minor'))) throw new Error('no Minor option');
    await p.waitForTimeout(400);
    const after = await p.evaluate(()=>{ const pan = document.getElementById('f_cif_pan'); const cell = pan && pan.closest('.fg-cell');
      return {nom: !!document.getElementById('f_cif_nomineeFlag'), table: /Nominees?\b/.test(document.body.innerText) && !!document.querySelector('[id^="f_cif_nominees"]'),
        nomination: /4\. Nomination/.test(document.body.innerText), pan: !!pan, star: cell ? /\*/.test(cell.innerText) : null}; });
    await p.evaluate(()=>{ const b = [...document.querySelectorAll('button')].find(x=>/submit|send/i.test(x.textContent)); b && b.click(); });
    await p.waitForTimeout(800);
    await ctx.close();
    if(!before.nom || !before.star) throw new Error('before Minor: ' + JSON.stringify(before));
    if(after.nom || after.nomination || after.table) throw new Error('nominee still shown for a Minor: ' + JSON.stringify(after));
    if(!after.pan || after.star) throw new Error('PAN: ' + JSON.stringify(after));
    const listed = alerts.join(' | ');
    if(/\n• PAN\b/.test(listed) || /Nominee/.test(listed)) throw new Error('still asked for: ' + listed);
    return 'nominee flag/section/table gone, PAN has no asterisk and is not in the Submit list' + (alerts.length ? ' (others asked: ' + alerts[0].split('\n').length + ' lines)' : '');
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
