// "Remarks have not come" (15-12-2026), on a printed Execution Tracker sheet: the Remark written on each
// scheme line in the plan form, and what the client said on the consent, were never on the document.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('a line\'s remark and the client\'s response are on the document', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZAR1', cmsName: 'ZZ Remark Client', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c);
      const rec = {id: 'REC-ZZAR1', clientId: c.id, productCategory: 'SIF', investmentMode: 'Lumpsum', status: 'Client Accepted', createdAt: new Date().toISOString(), createdBy: currentUser,
        clientDecision: 'Approved', clientRemarks: 'ZZ go ahead, but call me before the second tranche', acceptedAt: '2026-12-14T09:00:00.000Z',
        schemes: [{id: 'L1', schemeName: 'ZZ qSIF Hybrid Long-Short', fundCategory: 'Hybrid', plan: 'Regular Plan', amount: '1000000', mode: 'Lumpsum', remark: 'ZZ long-short strategy; 3-year lock-in suggested'},
                  {id: 'L2', schemeName: 'ZZ Ultra Short Term Fund', fundCategory: 'Debt', riskLevel: 'Moderate', plan: 'Regular Plan', amount: '500000', mode: 'Lumpsum'}]};
      const box = document.createElement('div'); box.innerHTML = allocationDocHtml(rec);
      const asked = document.createElement('div'); asked.innerHTML = allocationDocHtml(Object.assign({}, rec, {clientDecision: ''}), {askSchemeRemarks: true, noDisclaimer: true});
      return {txt: box.textContent.replace(/\s+/g, ' '), marks: box.querySelectorAll('[data-line-remark]').length,
        resp: !!box.querySelector('#allocDocClientResponse'), askedResp: !!asked.querySelector('#allocDocClientResponse')};
    });
    if(!/REMARKS ZZ long-short strategy; 3-year lock-in suggested/.test(r.txt) || r.marks !== 1) throw new Error('line remark: ' + r.txt.slice(0, 600));
    if(!r.resp || !/CLIENT’S RESPONSE Approved on 14 Dec 2026 — .ZZ go ahead, but call me before the second tranche/.test(r.txt)) throw new Error('client response: ' + r.txt.slice(-700));
    if(r.askedResp) throw new Error('the client response block shows on the page that asks for it');
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
