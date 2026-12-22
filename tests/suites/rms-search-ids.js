// "Converted to RMS but the entry is not in RMS" (15-12-2026): the review was on file, but the RMS search
// matched only the client's name — a name spelt another way found nothing, and its review ID, PAN or UCC
// (shown on the CMS page) could not be searched at all.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('a review is found by its ID, the client ID, PAN, UCC and mobile, as well as the name', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZSR1', cmsName: 'ZZ Shraddha Sholay', pan: 'ZZPAN1234Z', uccNo: 'ZZUCC77', mobile: '9821071559', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'convertedToRMS'; DB.clients.push(c); await save('clients');
      DB.reviews.push({id: 'RMS-ZZSR8G4', clientId: c.id, reviewType: 'Portfolio Review', meetingDate: '2027-01-15', rmsStatus: 'scheduled', createdAt: new Date().toISOString()});
      await save('reviews');
      const found = q => { window._rmsSearch = q; navigate('rms'); return [...document.querySelectorAll('tbody tr')].some(tr=>/ZZ Shraddha Sholay/.test(tr.textContent)); };
      const out = {};
      ['zz shraddha sholay', 'rms-zzsr8g4', 'cms-zzsr1', 'zzpan1234z', 'zzucc77', '9821071559', 'zz sholey'].forEach(q=>{ out[q] = found(q); });
      window._rmsSearch = ''; return out;
    });
    const want = {'zz shraddha sholay': true, 'rms-zzsr8g4': true, 'cms-zzsr1': true, 'zzpan1234z': true, 'zzucc77': true, '9821071559': true, 'zz sholey': false};
    const bad = Object.keys(want).filter(k=>r[k] !== want[k]);
    if(bad.length) throw new Error(JSON.stringify(r));
    return 'name, review ID, client ID, PAN, UCC and mobile all find it';
  });
  await t.step('her CMS page gives the review as her next review, linked to it', async () => {
    const r = await t.eval(async ()=>{
      clientDetailId = 'CMS-ZZSR1'; navigate('cms', 'CMS-ZZSR1'); await new Promise(z=>setTimeout(z, 300));
      const a = document.querySelector('[data-next-review]');
      return a ? {id: a.getAttribute('data-next-review'), text: a.textContent} : null;
    });
    if(!r || r.id !== 'RMS-ZZSR8G4') throw new Error(JSON.stringify(r));
    return r.text;
  });
});
