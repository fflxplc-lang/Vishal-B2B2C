/* A REMOVED UPLOAD LEAVES NO "IMPORTED" LINE ON THE CLIENT'S PAGE (24-11-2026).
   Reported: the upload was deleted in Setup › Platform Import Mapping, but the client's
   "Client-wise imports" list still showed it, which confused the team. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('two client-wise imports listed; one upload removed in Setup; an older one already gone', async () => {
    const r = await t.eval(async ()=>{
      window.confirm = ()=>true;
      const c = {id: uid('CMS'), cmsName: 'ZZ Hemant Tambe', pan: 'ZZHTA1234T', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const up = async (file, kind) => (await maCreateUpload({uploadType: 'client', clientName: c.cmsName, clientId: c.id, platform: 'NJ', product: 'MF', kind, batchId: uid('CWI'),
        file, status: 'Processed', rows: [{client_name: c.cmsName, cid: c.id, security_name: 'ZZ Fund', current_value: 1000, invested: 900, sip_amount: 500, monthly_amount: 500, live: true}]})).upload.id;
      const aum = await up('MF_VAL_RPT_ZZ_aum.xls', 'aum'), sip = await up('SIP_VAL_RPT_ZZ_sip.xls', 'sip');
      const entry = (file, kind, uploadId) => ({id: uid('IMH'), module: 'Client-Wise Import', clientId: c.id, clientName: c.cmsName, platform: 'NJ', product: 'MF', kind, file,
        total: 1, imported: 1, failed: 0, skipped: 0, date: new Date().toISOString(), by: currentUser, uploadId});
      DB.importHistory = (DB.importHistory || []).concat([entry('MF_VAL_RPT_ZZ_aum.xls', 'aum', aum), entry('SIP_VAL_RPT_ZZ_sip.xls', 'sip', sip),
        entry('MF_VAL_RPT_ZZ_old.xls', 'aum', 'MAU-ZZGONE')]);       // its upload was deleted before this fix
      await save('importHistory');
      window._clientTab = 'portfolio'; navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300));
      const listed = () => ((document.getElementById('cwiHistory') || {}).innerText || '');
      const before = listed();
      await maRemoveUpload(aum); await new Promise(z=>setTimeout(z, 200));
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300));
      const after = listed();
      const kept = DB.importHistory.find(h=>h.uploadId === aum);
      navigate('settings', 'importhistory'); await new Promise(z=>setTimeout(z, 300));
      return {before, after, kept: !!(kept && kept.uploadRemovedAt), setup: document.getElementById('content').innerText};
    });
    const bad = [];
    if(!/sip\.xls/.test(r.before) || !/aum\.xls/.test(r.before) || /old\.xls/.test(r.before)) bad.push('before: ' + r.before.slice(0, 300));
    if(/aum\.xls/.test(r.after) || !/sip\.xls/.test(r.after)) bad.push('after: ' + r.after.slice(0, 300));
    if(!r.kept) bad.push('the history line was not kept and marked');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'listed: AUM + SIP (the already-deleted one hidden); after removing the AUM upload only the SIP import is listed; the history line is kept, marked removed';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
