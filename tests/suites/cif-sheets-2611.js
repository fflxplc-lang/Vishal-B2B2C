/* CIF SHEETS 26-11-2026 — INDIVIDUAL, JOINT ACCOUNT AND NRI.
   What the firm's three CIF sheets ask and the CIF did not is on the CIF, none of it mandatory:
   father / mother / maiden name, place of birth, residential address, anniversary, Aadhaar,
   education, organisation, annual income, the mobile's Aadhaar link and owner, an alternate phone,
   the e-mail's owner, a nominee flag and the nominee's ID, contact and address — and the documents
   list of each category, shown only for it. The firm's own CIF gets them once. Synthetic data. */
const {suite} = require('../lib/harness');
const NEW = ['cif_fatherName', 'cif_motherName', 'cif_maidenName', 'cif_aadhaar', 'cif_placeOfBirth', 'cif_residentialAddress', 'cif_aadhaarLinked',
  'cif_contactNoOwner', 'cif_altContact', 'cif_mailIdOwner', 'cif_education', 'cif_organization', 'cif_annualIncome', 'cif_anniversary', 'cif_nomineeFlag',
  'cif_secDocs', 'cif_docsIndividual', 'cif_docsJoint', 'cif_docsNri'];
suite(async t => {
  await t.home();

  await t.step('the CIF carries every new field, none mandatory, each after the question it belongs with', async () => {
    const r = await t.eval((NEW)=>{
      const f = formFields('CIF'), ks = f.map(x=>x.k);
      const missing = NEW.filter(k=>ks.indexOf(k) < 0);
      const req = f.filter(x=>NEW.indexOf(x.k) >= 0 && x.req).map(x=>x.k);
      const after = (a, b) => ks.indexOf(a) === ks.indexOf(b) + 1;
      const nom = f.find(x=>x.k === 'cif_nominees');
      return {missing, req, order: after('cif_fatherName', 'cif_name') && after('cif_aadhaar', 'cif_pan') && after('cif_mailIdOwner', 'cif_email')
          && ks.indexOf('cif_secDocs') > ks.indexOf('cif_nominees') && ks.indexOf('cif_secDocs') < ks.indexOf('cif_sec5'),
        cols: (nom.cols || []).map(c=>c.k).join(','), cifReqStill: f.filter(x=>x.req).map(x=>x.k).indexOf('cif_pan') >= 0};
    }, NEW);
    if(r.missing.length) throw new Error('missing: ' + r.missing.join(', '));
    if(r.req.length) throw new Error('made mandatory: ' + r.req.join(', '));
    if(!r.order) throw new Error('not in place');
    if(!/idType,idNumber,email,mobile,address,city,pincode,country/.test(r.cols)) throw new Error('nominee cols: ' + r.cols);
    if(!r.cifReqStill) throw new Error('existing mandatory fields changed');
    return NEW.length + ' fields, none mandatory · nominee table: ' + r.cols;
  });

  await t.step('each category sees its own documents list; the personal details show for Individual, Joint and NRI, not for a company', async () => {
    const r = await t.eval(()=>{
      const f = formFields('CIF');
      const vis = (moh, tax) => visibleFormFields(f, {cif_modeOfHolding: moh, cif_taxStatus: tax}).map(x=>x.k);
      const pick = ks => ['cif_docsIndividual', 'cif_docsJoint', 'cif_docsNri', 'cif_fatherName'].filter(k=>ks.indexOf(k) >= 0).join(',');
      return {ind: pick(vis('Single', 'Resident Individual')), joint: pick(vis('Joint', 'Resident Individual')), aos: pick(vis('Anyone or Survivor', 'Resident Individual')),
        nri: pick(vis('Single', 'NRI')), corp: pick(vis('Single', 'Non-Individual / Corporate')),
        nriDocs: (f.find(x=>x.k === 'cif_docsNri').opts || []).length};
    });
    if(r.ind !== 'cif_docsIndividual,cif_fatherName') throw new Error('individual: ' + r.ind);
    if(r.joint !== 'cif_docsJoint,cif_fatherName' || r.aos !== 'cif_docsJoint,cif_fatherName') throw new Error('joint: ' + r.joint + ' / ' + r.aos);
    if(r.nri !== 'cif_docsNri,cif_fatherName' || r.nriDocs !== 13) throw new Error('nri: ' + r.nri + ' ' + r.nriDocs);
    if(r.corp !== '') throw new Error('corporate sees: ' + r.corp);
    return 'Individual · Joint · NRI (13 documents) each their own list · not shown to a company';
  });

  await t.step('the firm\'s own (edited) CIF gets the fields once; its own changes stay; a second run adds nothing', async () => {
    const r = await t.eval(async (NEW)=>{
      const saved = JSON.parse(JSON.stringify(DB.config.formTemplates.CIF));
      const mine = JSON.parse(JSON.stringify(formFields('CIF'))).filter(x=>NEW.indexOf(x.k) < 0);
      const n = mine.find(x=>x.k === 'cif_name'); n.l = 'ZZ Full name as on PAN';
      const nom = mine.find(x=>x.k === 'cif_nominees'); nom.cols = nom.cols.filter(c=>['name', 'relation', 'dob', 'share', 'guardian'].indexOf(c.k) >= 0);
      DB.config.formTemplates.CIF = mine; delete DB.config.cifSheets2611At;
      await migrateFormContent();
      const once = DB.config.formTemplates.CIF.map(x=>x.k);
      await migrateFormContent();
      const twice = DB.config.formTemplates.CIF.map(x=>x.k);
      const out = {missing: NEW.filter(k=>once.indexOf(k) < 0), label: DB.config.formTemplates.CIF.find(x=>x.k === 'cif_name').l,
        same: once.join() === twice.join(), flag: !!DB.config.cifSheets2611At, ids: DB.config.formTemplates.CIF.filter(x=>NEW.indexOf(x.k) >= 0).every(x=>x.id),
        cols: DB.config.formTemplates.CIF.find(x=>x.k === 'cif_nominees').cols.length};
      DB.config.formTemplates.CIF = saved; await save('config');
      return out;
    }, NEW);
    if(r.missing.length || r.label !== 'ZZ Full name as on PAN' || !r.same || !r.flag || !r.ids || r.cols !== 13) throw new Error(JSON.stringify(r));
    return 'added once with ids · "ZZ Full name as on PAN" kept · second run unchanged · nominee table 13 columns';
  });

  await t.step('on the client\'s link, choosing NRI shows the NRI documents and the new details, and they can be left blank', async () => {
    const tok = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ CIF SHEETS', fatherName: 'ZZ Senior', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      return await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
    });
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    p.on('pageerror', e => t.errors.push('CLIENT PAGEERROR: ' + e.message));
    await p.goto(t.url('/?doc=' + encodeURIComponent(tok)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const r = await p.evaluate(async ()=>{
      const sels = [...document.querySelectorAll('select')];
      const set = (want) => { const s = sels.find(x=>[...x.options].some(o=>o.value === want || o.textContent.trim() === want)); if(s){ s.value = [...s.options].find(o=>o.value === want || o.textContent.trim() === want).value; s.dispatchEvent(new Event('change', {bubbles: true})); } return !!s; };
      set('Single'); await new Promise(z=>setTimeout(z, 300));
      const s2 = [...document.querySelectorAll('select')].find(x=>[...x.options].some(o=>o.textContent.trim() === 'NRI'));
      if(s2){ s2.value = [...s2.options].find(o=>o.textContent.trim() === 'NRI').value; s2.dispatchEvent(new Event('change', {bubbles: true})); }
      await new Promise(z=>setTimeout(z, 400));
      const txt = document.body.innerText;
      window._zzDbg = [...document.querySelectorAll('input,textarea')].filter(i=>i.value).map(i=>(i.id || i.name) + '=' + i.value).slice(0, 30).join(' | ');
      const father = [...document.querySelectorAll('input')].find(i=>i.value === 'ZZ Senior');
      return {dbg: window._zzDbg, nri: /Documents — NRI/.test(txt), fema: /FEMA \/ NRI declaration/.test(txt), ind: /Documents — Individual/.test(txt), father: !!father, aadhaar: /Aadhaar Number/.test(txt)};
    });
    await ctx.close();
    if(!r.nri || !r.fema || r.ind || !r.aadhaar || !r.father) throw new Error(JSON.stringify(r));
    return 'NRI documents shown (FEMA declaration among them), not the Individual list · new details asked · Father Name pre-filled from the client';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
