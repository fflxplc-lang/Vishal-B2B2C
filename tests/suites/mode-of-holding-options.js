// Reported (18-12-2026): Bulk Field Update offered only "Single" and "Joint" for Mode of Holding, while
// the CIF offers "Single", "Joint" and "Anyone or Survivor". The client and lead fields carried their
// own fixed two-item list; the CIF reads the firm's list in Setup (CMS › CIF › Modes of Holding), and a
// CIF answer is written back onto client.modeOfHolding. The fields now read that same list.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('1. client and lead Mode of Holding offer what the CIF offers', async () => {
    const r = await t.eval(()=>{
      const cif = cfgLabels('cms.cifModesOfHolding');
      const cms = (bulkFieldsFor('CMS').find(f=>f.k === 'modeOfHolding') || {}).opts || [];
      const lms = (bulkFieldsFor('LMS').find(f=>f.k === 'modeOfHolding') || {}).opts || [];
      return {cif, cms, lms};
    });
    if(r.cif.indexOf('Anyone or Survivor') < 0) throw new Error('the CIF list itself: ' + JSON.stringify(r.cif));
    if(JSON.stringify(r.cms) !== JSON.stringify(r.cif)) throw new Error('client field ' + JSON.stringify(r.cms) + ' vs CIF ' + JSON.stringify(r.cif));
    if(JSON.stringify(r.lms) !== JSON.stringify(r.cif)) throw new Error('lead field ' + JSON.stringify(r.lms) + ' vs CIF ' + JSON.stringify(r.cif));
  });
  await t.step('2. the Bulk Field Update dropdown shows all three', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Moh Client', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      const f = bulkFieldsFor('CMS').find(x=>x.k === 'modeOfHolding');
      bulkValueControl('CMS', {k: 'modeOfHolding', value: '', clear: false}, 0);
      // the searchable dropdown's own list — what the person sees when they open it
      const html = (window._pickRows['f_modeOfHolding'] || []).map(r=>r.label).join(' | ');
      return {html, opts: f.opts};
    });
    ['Single', 'Joint', 'Anyone or Survivor'].forEach(o=>{ if(r.html.indexOf(o) < 0) throw new Error('missing "' + o + '" in the bulk row: ' + r.html.slice(0, 600)); });
  });
  await t.step('3. a mode added in Setup appears on the client field too', async () => {
    const r = await t.eval(async ()=>{
      const was = JSON.parse(JSON.stringify(cfgList('cms.cifModesOfHolding')));
      DB.settings['cms.cifModesOfHolding'] = {value: was.concat([listItem('ZZ Either or Survivor')])};
      const cms = (bulkFieldsFor('CMS').find(f=>f.k === 'modeOfHolding') || {}).opts || [];
      delete DB.settings['cms.cifModesOfHolding'];
      return cms;
    });
    if(r.indexOf('ZZ Either or Survivor') < 0) throw new Error(JSON.stringify(r));
  });
});
