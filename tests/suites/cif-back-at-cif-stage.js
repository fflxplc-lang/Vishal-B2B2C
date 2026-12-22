// "CIF is submitted but it is on the same step" (15-12-2026): the client at CIF Stage, the step before Awaiting
// for CIF, with the form in. Only a client at Awaiting for CIF was moved on when the CIF came back.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('a CIF that came back moves a client at CIF Stage on, once, as BOSS', async () => {
    const r = await t.eval(async ()=>{
      const ago = m => new Date(Date.now() - m * 60000).toISOString();
      const mk = (id, extra) => { const c = Object.assign({id, cmsName: 'ZZ ' + id, mobile: '9821071551', rmName: currentUser, branch: 'Varanasi', createdAt: ago(120)}, extra || {});
        initState('CMS', c); c.cmsStage = 'cifStage'; c.blueprintHistory.push({state: 'cifStage', at: ago(100), by: currentUser, via: 'ZZ'}); DB.clients.push(c); return c; };
      mk('CMS-ZZCS1');                                       // CIF sent from Forms, came back 30 min ago
      const c2 = mk('CMS-ZZCS2');                            // came back, then taken back to CIF Stage on purpose
      c2.blueprintHistory.push({state: 'cifReceived', at: ago(25), by: currentUser, via: 'Send to the Client'});
      c2.blueprintHistory.push({state: 'cifStage', at: ago(10), by: currentUser, via: 'Back', back: true}); c2.cmsStage = 'cifStage';
      mk('CMS-ZZCS3');                                       // nothing came back
      await save('clients');
      DB.docLinks.push({id: 'DL-ZZCS1', token: 'zzcs1tok', type: 'CIF', recordModule: 'CMS', recordId: 'CMS-ZZCS1', status: 'Submitted', submittedAt: ago(30), createdAt: ago(60)});
      DB.docLinks.push({id: 'DL-ZZCS2', token: 'zzcs2tok', type: 'CIF', recordModule: 'CMS', recordId: 'CMS-ZZCS2', status: 'Submitted', submittedAt: ago(30), createdAt: ago(60)});
      DB.docLinks.push({id: 'DL-ZZCS3', token: 'zzcs3tok', type: 'CIF', recordModule: 'CMS', recordId: 'CMS-ZZCS3', status: 'Sent', createdAt: ago(60)});
      await save('docLinks');
      const n1 = await cifHealStage(); await new Promise(z=>setTimeout(z, 500));
      const n2 = await cifHealStage(); await new Promise(z=>setTimeout(z, 300));
      const srv = await sget('clients', null);
      const st = id => (srv.find(x=>x.id === id) || {}).cmsStage;
      const c1 = srv.find(x=>x.id === 'CMS-ZZCS1');
      return {n1, n2, s1: st('CMS-ZZCS1'), s2: st('CMS-ZZCS2'), s3: st('CMS-ZZCS3'),
        hist: (c1.blueprintHistory || []).slice(-2).map(e=>e.state + '|' + e.by), submitted: c1.cifSubmittedAt,
        share: (DB.tasks || []).filter(x=>x.clientId === 'CMS-ZZCS1' && /Share CIF/i.test(x.taskType || '') && x.overallStatus !== 'Completed').length,
        aud: DB.auditLog.filter(a=>a.recordId === 'CMS-ZZCS1' && a.action === 'Stage Change').map(a=>a.by)};
    });
    if(r.s1 !== 'docsVerification') throw new Error('not moved: ' + JSON.stringify(r));
    if(r.hist.join() !== 'cifReceived|system,docsVerification|system') throw new Error('history: ' + JSON.stringify(r.hist));
    if(!r.submitted) throw new Error('cifSubmittedAt not set');
    if(r.share) throw new Error('an open Share CIF Forms task was raised');
    if(r.aud.length !== 2 || r.aud.some(b=>b !== 'system')) throw new Error('audit: ' + JSON.stringify(r.aud));
    if(r.s2 !== 'cifStage') throw new Error('a client taken back on purpose was moved: ' + r.s2);
    if(r.s3 !== 'cifStage') throw new Error('a client with no CIF back was moved: ' + r.s3);
  });
  await t.step('one put back at Client Created after the CIF went out moves on too; a client never sent it, or taken back by hand, stays', async () => {
    const r = await t.eval(async ()=>{
      const ago = m => new Date(Date.now() - m * 60000).toISOString();
      const mk = (id, extra) => { const c = Object.assign({id, cmsName: 'ZZ ' + id, mobile: '9821071553', rmName: currentUser, branch: 'Varanasi', createdAt: ago(120)}, extra || {});
        initState('CMS', c); c.blueprintHistory[0].at = ago(120); DB.clients.push(c); return c; };
      mk('CMS-ZZCC1', {productCategory: 'Investment', cifSentAt: ago(40), cifDocToken: 'zzcc1tok'});   // put back by an old copy
      mk('CMS-ZZCC2', {productCategory: 'Investment'});                                               // never sent the CIF
      const c3 = mk('CMS-ZZCC3', {productCategory: 'Investment', cifSentAt: ago(40), cifDocToken: 'zzcc3tok'});
      c3.blueprintHistory.push({state: 'clientCreated', at: ago(5), by: currentUser, via: 'Back — from CIF Stage', back: true});
      await save('clients');
      ['1', '2', '3'].forEach(n=>DB.docLinks.push({id: 'DL-ZZCC' + n, token: 'zzcc' + n + 'tok', type: 'CIF', recordModule: 'CMS', recordId: 'CMS-ZZCC' + n, status: 'Submitted', submittedAt: ago(20), createdAt: ago(40)}));
      await save('docLinks');
      await cifHealStage(); await new Promise(z=>setTimeout(z, 500)); await cifHealStage(); await new Promise(z=>setTimeout(z, 300));
      const srv = await sget('clients', null);
      const st = id => (srv.find(x=>x.id === id) || {}).cmsStage;
      return {s1: st('CMS-ZZCC1'), s2: st('CMS-ZZCC2'), s3: st('CMS-ZZCC3'),
        aud: DB.auditLog.filter(a=>a.recordId === 'CMS-ZZCC1' && a.action === 'Stage Change').map(a=>a.details[0].oldValue + '>' + a.details[0].newValue)};
    });
    if(r.s1 !== 'docsVerification') throw new Error('not moved: ' + JSON.stringify(r));
    if(r.aud[0] !== 'Client Created (from LMS)>Awaiting for CIF') throw new Error('audit: ' + JSON.stringify(r.aud));
    if(r.s2 !== 'clientCreated') throw new Error('a client never sent the CIF was moved: ' + r.s2);
    if(r.s3 !== 'clientCreated') throw new Error('a client taken back by hand was moved: ' + r.s3);
    return 'moved once; the other two stay';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
