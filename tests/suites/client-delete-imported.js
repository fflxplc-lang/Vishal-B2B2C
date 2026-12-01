/* DELETING A CLIENT'S IMPORTED INVESTMENT DATA (24-11-2026).
   From the Portfolio tab: everything imported for the client, by platform; delete all, one platform,
   or the ones ticked. Only this client's rows go — a platform-wise file keeps the other clients'. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let ids;
  await t.step('Hemant: a client-wise NJ AUM import, an NJ SIP import, rows in a Finowise platform-wise file shared with Priya, and an older platform-import holding', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (name, pan)=>{ const c = {id: uid('CMS'), cmsName: name, pan, rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); return c; };
      const h = mk('ZZ Hemant Tambe', 'ZZHTA1234T'), p = mk('ZZ Priya Shah', 'ZZPSH1234P');
      await save('clients');
      const cw = async (kind, file, rows) => (await maCreateUpload({uploadType: 'client', clientName: h.cmsName, clientId: h.id, platform: 'NJ', product: 'MF', kind, batchId: uid('CWI'), file, status: 'Processed', rows})).upload.id;
      const aum = await cw('aum', 'MF_VAL_RPT_ZZ.xls', [{client_name: h.cmsName, cid: h.id, security_name: 'ZZ Flexi Cap', invested: 100000, current_value: 150000}]);
      const sip = await cw('sip', 'SIP_VAL_RPT_ZZ.xls', [{client_name: h.cmsName, cid: h.id, security_name: 'ZZ Flexi Cap', sip_amount: 5000, monthly_amount: 5000, live: true, status: 'Active'}]);
      const pw = (await maCreateUpload({uploadType: 'platform', platform: 'Finowise', product: 'MF', kind: 'aum', batchId: uid('PW'), file: 'FINOWISE_ALL.xlsx', status: 'Processed',
        rows: [{client_name: h.cmsName, pan: h.pan, cid: h.id, security_name: 'ZZ Midcap', invested: 50000, current_value: 60000},
               {client_name: p.cmsName, pan: p.pan, cid: p.id, security_name: 'ZZ Bluechip', invested: 70000, current_value: 80000}]})).upload.id;
      DB.platformHoldings.push({id: uid('PHD'), clientId: h.id, platform: 'anandrathi', product: 'MF', current: 40000, invested: 30000, asOf: now, source: 'wizard'});
      await save('platformHoldings');
      maInvalidate(); await maSyncCrm();
      return {h: h.id, p: p.id, aum, sip, pw};
    });
    return 'made';
  });

  await t.step('the list shows every source by platform; "All on NJ" ticks the two NJ imports only', async () => {
    const r = await t.eval(async (ids)=>{
      window._clientTab = 'portfolio'; navigate('cms', ids.h); await new Promise(z=>setTimeout(z, 300));
      document.getElementById('cwdOpen').click(); await new Promise(z=>setTimeout(z, 200));
      const rows = [...document.querySelectorAll('#cwdTable tr[data-cwd]')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      document.querySelector('[data-cwd-platform="NJ"]').click(); await new Promise(z=>setTimeout(z, 100));
      const ticked = [...document.querySelectorAll('#cwdTable tr[data-cwd]')].filter(tr=>tr.querySelector('input').checked).map(tr=>tr.dataset.cwd);
      return {rows, ticked, btn: document.getElementById('cwdGo').textContent};
    }, ids);
    const bad = [];
    if(r.rows.length !== 4) bad.push(r.rows.length + ' rows: ' + r.rows.join(' / '));
    if(!r.rows.some(x=>/Finowise/.test(x) && /1 other client row/.test(x))) bad.push('platform-wise row does not say other rows are kept');
    if(JSON.stringify(r.ticked.sort()) !== JSON.stringify(['u:' + ids.aum, 'u:' + ids.sip].sort())) bad.push('ticked ' + r.ticked);
    if(!/Delete 2 selected/.test(r.btn)) bad.push(r.btn);
    if(bad.length) throw new Error(bad.join(' | '));
    return '4 sources (NJ AUM, NJ SIP, Finowise platform-wise with 1 other client row kept, older import); All on NJ → 2';
  });

  await t.step('delete everything ticked plus the Finowise rows and the older import: Hemant has nothing left; Priya\'s Finowise row stays — on the server too', async () => {
    const r = await t.eval(async (ids)=>{
      window.confirm = ()=>true;
      cwdPick('all'); await new Promise(z=>setTimeout(z, 50));
      await cwdDelete(); await new Promise(z=>setTimeout(z, 400));
      const get = async k => JSON.parse((await (await fetch('/api/storage/' + encodeURIComponent(k), {headers: apiHeaders()})).json()).value || 'null');
      const ups = await get('assetUploads') || [];
      const pwRows = await get('assetRows.' + ids.pw) || [];
      const ph = (await get('platformHoldings') || []).filter(x=>x.clientId === ids.h && !x.deletedAt);
      maInvalidate();
      const st = maState();
      return {aumGone: !ups.some(u=>u.id === ids.aum), sipGone: !ups.some(u=>u.id === ids.sip), pwKept: ups.some(u=>u.id === ids.pw),
        pwRows: pwRows.map(x=>x.client_name), hemantLeft: st.all.filter(x=>x._c && x._c.clientId === ids.h).length,
        priyaLeft: st.holdings.filter(x=>x._c && x._c.clientId === ids.p).length, legacy: ph.length,
        audit: (DB.auditLog || []).some(a=>a.recordId === ids.h && a.action === 'Imported investment data deleted'),
        hist: (DB.importHistory || []).length};
    }, ids);
    const bad = [];
    if(!r.aumGone || !r.sipGone) bad.push('client-wise uploads not removed');
    if(!r.pwKept || JSON.stringify(r.pwRows) !== JSON.stringify(['ZZ Priya Shah'])) bad.push('platform-wise file: ' + JSON.stringify(r.pwRows));
    if(r.hemantLeft || r.legacy) bad.push('Hemant still has ' + r.hemantLeft + ' row(s), ' + r.legacy + ' older');
    if(r.priyaLeft !== 1) bad.push('Priya lost her row');
    if(!r.audit) bad.push('no audit line');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'NJ uploads removed; the Finowise file keeps only Priya\'s row (server copy); the older holding gone; Hemant has nothing left; audit written';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
