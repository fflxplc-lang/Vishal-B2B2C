/* NOMINEE RELATION, NOMINEE DATE OF BIRTH AND FAMILY OR INDIVIDUAL ARE OPTIONAL (19-11-2026).
   The Edit Client form saves with them blank; a nominee date that is filled
   in still has to be a real one. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('a client with a nominee name only and Family or Individual blank saves', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Pournima Prajapati', mobile: '9876543210', productCategory: 'Investment', investmentsStatus: 'Active', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      openClientForm(c.id); await new Promise(z=>setTimeout(z, 300));
      const set = (k, v)=>{ const el = document.getElementById('f_' + k); if(el){ el.value = v; el.dispatchEvent(new Event('change', {bubbles: true})); } return !!el; };
      set('numberOfNominee', '1'); await new Promise(z=>setTimeout(z, 150));
      set('firstNomineeName', 'KALPESH PRAJAPATI');
      const req = cmsFieldsFlatVisible().filter(f=>['firstNomineeRelation', 'firstNomineeDob', 'familyOrIndividual'].includes(f.k)).map(f=>f.k + ':' + !!(f.req || f.reqShown));
      await saveClient(c.id); await new Promise(z=>setTimeout(z, 400));
      const srv = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(x=>x.id === c.id);
      const errs = [...document.querySelectorAll('.field-error, .err-msg')].map(e=>e.textContent.trim()).filter(Boolean);
      closeModal();
      return {req, name: srv.firstNomineeName, errs};
    });
    if(r.name !== 'KALPESH PRAJAPATI' || r.req.some(x=>/true$/.test(x))) throw new Error(JSON.stringify(r));
    return 'saved with the relation, date of birth and Family or Individual blank; none of them required';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
