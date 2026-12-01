/* CHANGES 17-11-2026.

   1. One SIP written two ways on the same folio is one SIP.
   2. A lead converted twice is still one client.
   4. A next review scheduled twice is still one review.
   5. A CIF that came back moves the client off "Waiting for the client's CIF".
   3/6. Operations, under a department name that is not letter-for-letter
        "Operations", gets every record of a branch client — even one whose
        own branch copy is blank — and every action on it.
   8. NJ's Scheme Wise Valuation Report is read as one client's holdings. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('1 · the same SIP from two files, spelt differently on one folio, counts once', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Twice Sip', pan: 'ZZTWS1234T', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      await maCreateUpload({uploadType: 'client', clientName: c.cmsName, clientId: c.id, platform: 'Finowise', product: 'MF', kind: 'sip', file: 'a.xlsx', rows: [
        {client_name: c.cmsName, cid: c.id, security_name: 'Nippon India Multi - Asset Omni FoF - Regular Plan - Growth Option', isin: 'INF204KB13Y1', identifier: '477425118692', sip_amount: 5000, frequency: 'Monthly', start_date: '2025-08-02', status: 'Active'}]});
      await maCreateUpload({uploadType: 'client', clientName: c.cmsName, clientId: c.id, platform: 'Finowise', product: 'MF', kind: 'sip', file: 'b.xlsx', rows: [
        {client_name: c.cmsName, cid: c.id, security_name: 'Nippon India Multi Asset Omni FoF Reg Plan Gr', identifier: '477425118692', sip_amount: 5000, frequency: 'Monthly', start_date: '2025-08-02', status: 'Active'}]});
      maInvalidate();
      return maState().sips.filter(x=>x._c.ck === 'c:' + c.id).map(x=>x.security_name);
    });
    if(r.length !== 1) throw new Error('shown ' + r.length + ' times: ' + r.join(' / '));
    return 'one SIP: ' + r[0];
  });

  await t.step('2 · converting the same lead twice gives one client', async () => {
    const r = await t.eval(async ()=>{
      const l = {id: uid('LMS'), firstName: 'ZZ Once', lastName: 'Convert', mobile: '9811177701', assignedTo: currentUser, createdAt: new Date().toISOString()}; initState('LMS', l); DB.leads.push(l); await save('leads');
      const [a, b] = await Promise.all([convertLeadIntoClient(l), convertLeadIntoClient(l)]);
      const again = await convertLeadIntoClient(l);
      return {n: DB.clients.filter(c=>!c.deletedAt && c.cmsName === 'ZZ Once Convert').length, same: !!a && (!b || b.id === a.id) && again && again.id === a.id};
    });
    if(r.n !== 1 || !r.same) throw new Error(JSON.stringify(r));
    return 'one client, however many times it is pressed';
  });

  await t.step('4 · the next review scheduled twice is one review', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ One Review', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const a = await scheduleReviewOnce(c.id, 'Portfolio Review', '2027-02-17');
      const b = await scheduleReviewOnce(c.id, 'Portfolio Review', '2027-02-17');
      return {n: DB.reviews.filter(x=>!x.deletedAt && x.clientId === c.id).length, made: [a.made, b.made]};
    });
    if(r.n !== 1 || r.made.join() !== 'true,false') throw new Error(JSON.stringify(r));
    return 'one review for 17 Feb 2027';
  });

  await t.step('5 · a CIF that came back moves the client on to Documents Verification', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Cif Back', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); c.cmsStage = 'cifReceived'; DB.clients.push(c); await save('clients');
      const token = await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
      const link = DB.docLinks.find(x=>x.token === token); link.submittedAt = new Date().toISOString(); link.status = 'Submitted'; await save('docLinks');
      const before = stateOf('CMS', c);
      await cifHealStage();
      const after = DB.clients.find(x=>x.id === c.id);
      return {before, after: stateOf('CMS', after), at: !!after.cifSubmittedAt};
    });
    if(r.before !== 'cifReceived' || r.after === 'cifReceived' || !r.at) throw new Error(JSON.stringify(r));
    return r.before + ' → ' + r.after;
  });

  await t.step('3/6 · Operations under "Operation Department": branch clients\' records, even with no branch copy, and every action', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      DB.config.departments = (DB.config.departments || []).concat([{id: 'DEP-ZZ-OPD', name: 'Operation Department', active: true}]); await save('config');
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      const ops = {id: uid('USR'), name: 'ZZ Ops Two', email: 'zz.ops2@finowise.test', role, status: 'Active', scope: 'own', branch: 'Pune', departments: ['DEP-ZZ-OPD'], perms: {}, adminFlags: {}, createdAt: now, documents: [], notes: []};
      const rm = {id: uid('USR'), name: 'ZZ Pune RM', email: 'zz.punerm@finowise.test', role, status: 'Active', scope: 'own', branch: 'Pune', perms: {}, adminFlags: {}, createdAt: now, documents: [], notes: []};
      DB.team.push(ops, rm); await save('team');
      const c = {id: uid('CMS'), cmsName: 'ZZ Pune Client', rmName: rm.id, branch: 'Pune', createdAt: now}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const rv = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', assignTo: rm.id, branch: '', meetingDate: '2027-01-01'}; initState('RMS', rv); DB.reviews.push(rv); await save('reviews');
      const was = currentUser; currentUser = ops.id;
      try {
        return {ops: isOpsBranchUser(), review: recordOpenToMe('RMS', rv.id), del: can('RMS', 'delete'), exp: can('CMS', 'export'), assign: can('CMS', 'assign'), approve: can('CMS', 'approve'), setup: canAdmin('manageFields')};
      } finally { currentUser = was; }
    });
    // 18-11-2026: approving and reassigning are not operational work — they stay with the person's own permissions.
    if(!r.ops || !r.review || !r.del || !r.exp || r.assign || r.approve || r.setup) throw new Error(JSON.stringify(r));
    return 'recognised as Operations; the review opens; delete, export allowed; no assign or approve; Setup closed';
  });

  await t.step('8 · NJ\'s Scheme Wise Valuation Report reads as the client\'s holdings, with every figure', async () => {
    const r = await t.eval(async ()=>{
      const p = maPlatforms().find(x=>x.id === 'mf-nj');
      const b = maClientTemplateBook(p, 'aum', {asOn: '2026-11-17'});
      const res = await maReadFile(new File([xlsxWrite(b.sheets)], 'MF_VAL_RPT_Sample.xlsx'), 'aum', '', false);
      return {layout: res.layout, n: res.rows.length, name: (res.rows[0] || {}).client_name, inv: res.rows.reduce((n, x)=>n + (x.invested || 0), 0),
        cur: res.rows.reduce((n, x)=>n + (x.current_value || 0), 0), units: (res.rows[0] || {}).quantity, asOf: (res.rows[0] || {}).as_of, mob: ((res.rows[0] || {}).cd || {}).mobile, b: b.layout,
        sums: (()=>{ const t = maSums(res.rows.map(x=>Object.assign({}, x, {_u: {id: 'U1'}, _c: {ck: 'c:x'}, platform_key: 'nj'})), []); return {gain: t.gain_loss, xirr: t.xirr}; })()};
    });
    if(r.layout !== 'nj_valuation' || r.b !== 'nj_valuation' || r.n !== 3 || r.name !== 'Sample Client One' || r.inv !== 210000 || r.cur !== 249309 || !r.units || r.asOf !== '2026-11-17' || r.mob !== '9876543210') throw new Error(JSON.stringify(r));
    if(r.sums.gain !== 39309 || r.sums.xirr !== 13.6) throw new Error('gain / XIRR not the report\'s: ' + JSON.stringify(r.sums));
    return '3 schemes, ₹2,10,000 invested, ₹2,49,309 current, gain ₹39,309, XIRR 13.6% (the report\'s own), units, as on 17 Nov, investor and mobile read';
  });

  await t.step('8 · the same NJ file again, for a client imported before BOSS read its return, brings the return in', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'Sample Client One', mobile: '9876543210', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const p = maPlatforms().find(x=>x.id === 'mf-nj');
      const file = new File([xlsxWrite(maClientTemplateBook(p, 'aum', {asOn: '2026-11-17'}).sheets)], 'MF_VAL_RPT_Again.xlsx');
      const run = async ()=>{ cwiOpen(c.id); cwi.platformId = 'mf-nj'; cwi.kind = 'aum'; cwi.file = file;
        document.getElementById('cwiPlatform').value = 'mf-nj'; document.getElementById('cwiKind').value = 'aum';
        await cwiRead(); if(cwi.needsChoice) cwi.confirm = true; const can = cwiCanImport(); can.st = (cwi.rows || []).map(x=>x.status + ':' + x.note).join(' ; ') + ' | err ' + cwi.err; if(can.ok) await cwiImport(); await new Promise(z=>setTimeout(z, 300)); cwiClose(); return can; };
      await run();
      // as an import made before the return was read would have left it
      maInvalidate();
      maState().holdings.filter(x=>x._c.ck === 'c:' + c.id).forEach(x=>{ delete x.portfolio_xirr; });
      const keys = Object.keys(DB).filter(k=>/^assetRows\./.test(k));
      for(const k of keys){ if((DB[k] || []).some(x=>x.cid === c.id || x.client_name === 'Sample Client One')){ DB[k] = DB[k].map(x=>{ const o = Object.assign({}, x); delete o.portfolio_xirr; return o; }); await sset(k, DB[k]); } }
      maInvalidate();
      const before = maSums(maState().holdings.filter(x=>x._c.ck === 'c:' + c.id), []).xirr;
      const can = await run();
      maInvalidate();
      const t = maSums(maState().holdings.filter(x=>x._c.ck === 'c:' + c.id), []);
      return {before, after: t.xirr, gain: t.gain_loss, can};
    });
    if(!r.can.ok || r.after !== 13.6 || r.gain !== 39309) throw new Error(JSON.stringify(r) + ' dialogs: ' + t.dialogs.slice(-3).join(' || '));
    return 'XIRR ' + (Math.round(r.before * 100) / 100) + '% → 13.6% (the report\'s); gain ₹39,309';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
