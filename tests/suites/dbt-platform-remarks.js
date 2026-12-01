/* DBT (Business) list — Platform and Remarks columns (30-11-2026). Each entry's platform and its
   remarks are shown in the list; a long remark is cut short with the whole of it on hover; an entry
   without them shows a dash. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('the DBT list has Platform and Remarks columns, filled from each entry', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString(), today = now.slice(0, 10);
      const c = {id: 'CMS-ZZDBT1', cmsName: 'ZZ Dbt Client', rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const long = 'ZZ remark — switch from the liquid fund once the cheque clears; client wants the folio under the joint holding as discussed on the call';
      DB.businessEntries.push({id: 'BIZ-ZZ1', dbtType: 'Investment', clientId: c.id, sourceOfBusiness: 'CMS', productCategory: 'Mutual Fund', platform: 'NJ',
        transactionType: 'Purchase', amount: '300000', status: 'Completed', loggedDate: today, executionDate: today, remarks: long, createdAt: now, entryMode: 'User'});
      DB.businessEntries.push({id: 'BIZ-ZZ2', dbtType: 'Investment', clientId: c.id, sourceOfBusiness: 'CMS', productCategory: 'Mutual Fund',
        transactionType: 'Redemption', amount: '84000', status: 'Completed', loggedDate: today, createdAt: now, entryMode: 'User'});
      await save('businessEntries');
      window._dbtDate = null; navigate('business'); await new Promise(z=>setTimeout(z, 300));
      const head = [...document.querySelectorAll('#bizTable thead th')].map(th=>th.textContent.trim());
      const row = id => [...document.querySelectorAll('#bizTable tbody tr')].find(tr=>(tr.getAttribute('onclick') || '').indexOf(id) >= 0);
      const cell = (tr, k) => tr && tr.querySelector('td[data-col="' + k + '"]');
      const r1 = row('BIZ-ZZ1'), r2 = row('BIZ-ZZ2');
      const rem = cell(r1, 'remarks') && cell(r1, 'remarks').querySelector('span');
      return {head, p1: cell(r1, 'platform') && cell(r1, 'platform').textContent.trim(), rem: rem && rem.textContent, title: rem && rem.getAttribute('title'), cut: rem && getComputedStyle(rem).textOverflow,
        p2: cell(r2, 'platform') && cell(r2, 'platform').textContent.trim(), rem2: cell(r2, 'remarks') && cell(r2, 'remarks').textContent.trim(), long};
    });
    const iCat = r.head.indexOf('Category'), iPlat = r.head.indexOf('Platform'), iExec = r.head.indexOf('Execution'), iRem = r.head.indexOf('Remarks');
    if(iPlat !== iCat + 1 || iRem !== iExec + 1) throw new Error('columns: ' + r.head.join(' | '));
    if(r.p1 !== 'NJ' || r.rem !== r.long || r.title !== r.long || r.cut !== 'ellipsis') throw new Error(JSON.stringify(r));
    if(r.p2 !== '—' || r.rem2 !== '—') throw new Error('empty entry: ' + JSON.stringify(r));
    return 'Platform after Category, Remarks after Execution; NJ and the remark shown (whole on hover); dashes when empty';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
