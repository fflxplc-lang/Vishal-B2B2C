/* CHANGES 16-11-2026.

   1. Skip on every CMS step, for every client.
   2. A client sheet updates the clients already in BOSS instead of doubling
      them: matched on Client ID, then PAN, then the registered mobile; only
      the fields the sheet fills and that differ are changed; blank cells
      change nothing; the journey stage, FQ and history are untouched; a
      match that is not certain is held back as a conflict; the preview says
      which rows are new, which update which fields, and which conflict; and
      each client's history records every old and new value with its source. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('1 · a client on any CMS step can skip to the next, and it is recorded', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Skip Client', mobile: '9000066666', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser, createdVia: 'Converted from lead'};
      initState('CMS', c); c.cmsStage = 'mandateStatus'; DB.clients.push(c); await save('clients');
      window._clientTab = 'overview'; navigate('cms', c.id); await new Promise(z=>setTimeout(z, 250));
      const btn = !!document.getElementById('cmsSkipBtn');
      await cmsSkipAny(c.id);
      const after = DB.clients.find(x=>x.id === c.id);
      return {btn, stage: after.cmsStage, skipped: (after.cmsSkipped || []).map(x=>x.state), hist: (after.blueprintHistory || []).slice(-1)[0],
        audit: DB.auditLog.some(a=>a.recordId === c.id && a.action === 'Stage Skipped')};
    });
    if(!r.btn) throw new Error('no Skip on the Mandate Status step');
    if(r.stage !== 'initiateTransaction' || r.skipped[0] !== 'mandateStatus' || !r.hist.skipped || !r.audit) throw new Error(JSON.stringify(r));
    return 'Mandate Status → Place Order, recorded';
  });

  let ids;
  await t.step('2 · clients on file, and a sheet that touches them', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = o=>{ const c = Object.assign({id: uid('CMS'), rmName: currentUser, createdAt: now, createdBy: currentUser}, o); initState('CMS', c); DB.clients.push(c); return c; };
      const a = mk({cmsName: 'ZZ Import Asha', pan: 'ZZIMA1111A', mobile: '9811100001', email: 'asha.old@finowise.test', profession: 'Teacher', city: 'Varanasi', fqScore: 77});
      a.cmsStage = 'kycStage';
      const b = mk({cmsName: 'ZZ Import Bharat', pan: 'ZZIMB2222B', mobile: '9811100002'});
      const c1 = mk({cmsName: 'ZZ Import Twin One', pan: 'ZZIMT3333T', mobile: '9811100003'});
      const c2 = mk({cmsName: 'ZZ Import Twin Two', pan: 'ZZIMT3333T', mobile: '9811100004'});
      const e = mk({cmsName: 'ZZ Import Esha', mobile: '9811100005', profession: 'Engineer'});
      await save('clients');
      return {a: a.id, b: b.id, c1: c1.id, c2: c2.id, e: e.id, total: DB.clients.filter(x=>!x.deletedAt).length};
    });
    return 'five clients';
  });

  let plan;
  await t.step('2 · the preview: new, updates with the fields that change, up to date, and conflicts', async () => {
    plan = await t.eval(async (ids)=>{
      const rows = [
        ['Client ID', 'CMS Name (Client Name)', 'PAN No.', 'Mobile', 'Email', 'Profession'],
        [ids.a, 'ZZ Import Asha', 'ZZIMA1111A', '9811100001', 'asha.new@finowise.test', ''],        // by Client ID; profession blank
        ['', 'ZZ Import Bharat', 'ZZIMB2222B', '', '', 'Doctor'],                                     // by PAN
        ['', 'ZZ Import Twin', 'ZZIMT3333T', '', '', 'Lawyer'],                                       // two clients share the PAN
        ['', 'ZZ Import Esha', '', '9811100005', '', 'Architect'],                                    // by mobile
        ['', 'ZZ Import Newcomer', 'ZZIMN9999N', '9811100009', 'new@finowise.test', 'Banker'],         // nobody: new
        ['CMS-ZZNOPE', 'ZZ Import Ghost', '', '', '', ''],                                            // an ID BOSS never issued
        ['', 'ZZ Import Asha', '', '', '', 'Pilot'],                                                  // the name, and nothing else
        ['', 'ZZ Import Bharat', 'ZZIMB2222B', '9811100002', '', ''],                                  // the same client again
      ];
      const bytes = xlsxWrite([{name: 'Clients', rows}]);
      const file = new File([bytes], 'ZZ_client_update.xlsx', {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      await mapImpLoad(file, 'clients');
      const p = mapImpBuild();
      return {key: mapImp.keyField, mode: mapImp.mode, add: p.add, update: p.update, same: p.same, conflict: p.conflict, skip: p.skip,
        rows: p.rows.map(r=>({n: r.n, v: r.verdict, note: r.note, changes: (r.rec.__changes || []).map(c=>c.k + ':' + c.from + '>' + c.to)}))};
    }, ids);
    const v = n => plan.rows.find(r=>r.n === n) || {};
    const bad = [];
    if(plan.key !== '__auto' || plan.mode !== 'update') bad.push('not matching clients by default: ' + plan.key + '/' + plan.mode);
    if(v(2).v !== 'update' || v(2).changes.join() !== 'email:asha.old@finowise.test>asha.new@finowise.test') bad.push('row 2: ' + JSON.stringify(v(2)));
    if(v(3).v !== 'update' || !/profession:>Doctor/.test(v(3).changes.join())) bad.push('row 3: ' + JSON.stringify(v(3)));
    if(v(4).v !== 'conflict') bad.push('row 4 (shared PAN) was not a conflict: ' + v(4).v);
    if(v(5).v !== 'update' || !/registered mobile/.test(v(5).note)) bad.push('row 5 (mobile): ' + JSON.stringify(v(5)));
    if(v(6).v !== 'add') bad.push('row 6 (new) is ' + v(6).v);
    if(v(7).v !== 'conflict') bad.push('row 7 (unknown Client ID) is ' + v(7).v);
    if(v(8).v !== 'conflict') bad.push('row 8 (name only) is ' + v(8).v);
    if(v(9).v !== 'skip' && v(9).v !== 'same') bad.push('row 9 (same client twice) is ' + v(9).v);
    if(bad.length) throw new Error(bad.join(' | '));
    return plan.add + ' new, ' + plan.update + ' updates, ' + plan.conflict + ' conflicts, ' + plan.skip + ' skipped';
  });

  await t.step('2 · importing changes only those fields — no duplicate, nothing else touched', async () => {
    const r = await t.eval(async (ids)=>{
      await mapImpApply();
      await new Promise(z=>setTimeout(z, 400));
      const live = DB.clients.filter(x=>!x.deletedAt);
      const g = id => live.find(x=>x.id === id) || {};
      return {total: live.length, a: g(ids.a), b: g(ids.b), c1: g(ids.c1), c2: g(ids.c2), e: g(ids.e),
        newcomer: live.filter(x=>x.cmsName === 'ZZ Import Newcomer').length, ghost: live.some(x=>x.cmsName === 'ZZ Import Ghost'),
        asha: live.filter(x=>x.cmsName === 'ZZ Import Asha').length,
        audit: DB.auditLog.filter(a=>a.recordId === ids.a && a.action === 'Client Updated from Import').map(a=>a.details)};
    }, ids);
    const bad = [];
    if(r.total !== ids.total + 1) bad.push('client count ' + r.total + ', expected ' + (ids.total + 1));
    if(r.a.email !== 'asha.new@finowise.test') bad.push('Asha\'s email was not updated');
    if(r.a.profession !== 'Teacher') bad.push('a blank cell cleared Asha\'s profession: ' + r.a.profession);
    if(r.a.city !== 'Varanasi' || r.a.mobile !== '9811100001') bad.push('fields not in the sheet changed');
    if(r.a.cmsStage !== 'kycStage' || r.a.fqScore !== 77) bad.push('the journey was reset: ' + r.a.cmsStage + ' / ' + r.a.fqScore);
    if(r.b.profession !== 'Doctor') bad.push('Bharat not updated by PAN');
    if(r.c1.profession || r.c2.profession) bad.push('a conflicting row was written');
    if(r.e.profession !== 'Architect') bad.push('Esha not updated by mobile');
    if(r.newcomer !== 1) bad.push('the new client was not created once: ' + r.newcomer);
    if(r.ghost) bad.push('an unknown Client ID made a client');
    if(r.asha !== 1) bad.push('Asha was doubled');
    const det = (r.audit[0] || []);
    if(!det.some(d=>d.field === 'Email' && d.oldValue === 'asha.old@finowise.test' && d.newValue === 'asha.new@finowise.test')) bad.push('no old → new in Asha\'s history: ' + JSON.stringify(det));
    if(!det.some(d=>d.field === 'Source' && /ZZ_client_update\.xlsx/.test(d.newValue))) bad.push('the source is not recorded');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'updated in place, one new client, conflicts untouched, stage and FQ kept, history written';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
