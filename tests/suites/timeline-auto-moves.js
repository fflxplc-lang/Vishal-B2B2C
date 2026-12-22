/* A CLIENT'S TIMELINE SHOWS ONLY WHO WORKED ON IT (24-11-2026).

   Reported on a client's Activity Timeline: "CIF Received", "Stage Change" and "Stage: Documents
   Verification" twice, under two staff members who never worked on that client, plus one of them
   "Viewed (Operations branch access)". The cause: a CIF that came back moves its client on from
   whichever staff page is open, and the move was written under that page's person — from two pages
   at once, so twice — and the page was taken to the client. Now such a move is BOSS's own, made by
   one page (the RM's; an admin's after fifteen minutes), and nobody is taken anywhere.
   14-12-2026: any page that may move the client does it at once (teams working conversions saw the old
   stage until a reload); /api/claim gives the job to one page, so it is still made once, as BOSS. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const made = await t.eval(async ()=>{
    const now = new Date().toISOString();
    const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
    DB.team.push({id: 'USR-ZZRM', name: 'ZZ Other RM', email: 'zz.rm@finowise.test', role, status: 'Active', scope: 'own', branch: 'Pune', perms: {}, adminFlags: {}, createdAt: now});
    await save('team');
    const mk = (id, rm, submittedAgoMin) => {
      const c = {id, cmsName: 'ZZ ' + id, mobile: '9821071546', rmName: rm, branch: 'Pune', clientCategory: 'Alpha', createdAt: now};
      initState('CMS', c); c[RECORD_STATE_FIELD.CMS] = 'cifReceived';
      c.cifSubmittedAt = new Date(Date.now() - submittedAgoMin * 60000).toISOString();
      DB.clients.push(c); return c;
    };
    mk('CMS-ZZT1', 'USR-ZZRM', 1);       // someone else's client, CIF just in: this page may move it now
    mk('CMS-ZZT2', 'USR-ZZRM', 20);      // someone else's, CIF in 20 min ago: an admin's page may
    mk('CMS-ZZT3', currentUser, 1);      // my own client
    await save('clients');
    navigate('dst'); await new Promise(z=>setTimeout(z, 150));
    return {me: currentUser, admin: isAdmin(), myName: teamName(currentUser)};
  });

  await t.step('the CIF check moves what this page may move, once', async () => {
    const r = await t.eval(async ()=>{
      const n = await cifHealStage();
      await new Promise(z=>setTimeout(z, 300));
      await cifHealStage();          // a second pass (or a second page) does not move it again
      await new Promise(z=>setTimeout(z, 300));
      const st = id => stateOf('CMS', DB.clients.find(c=>c.id === id));
      const moves = (DB.clients.find(c=>c.id === 'CMS-ZZT1').blueprintHistory || []).filter(h=>h.to === 'docsVerification' || h.state === 'docsVerification').length;
      return {n, t1: st('CMS-ZZT1'), t2: st('CMS-ZZT2'), t3: st('CMS-ZZT3'), moves, view: currentView};
    });
    if(r.t1 === 'cifReceived') throw new Error('another RM\'s fresh client was not moved from this team page');
    if(r.moves !== 1) throw new Error('moved ' + r.moves + ' times');
    if(r.t3 === 'cifReceived') throw new Error('my own client was not moved');
    if(made.admin && r.t2 === 'cifReceived') throw new Error('the admin fallback did not move the 20-minute-old one');
    if(r.view !== 'dst') throw new Error('the page was taken to ' + r.view);
    return r.n + ' moved; stayed on DST';
  });

  await t.step('the move is BOSS\'s on the timeline — not this person\'s, not twice', async () => {
    const r = await t.eval(async ()=>{
      const id = 'CMS-ZZT3';
      const aud = DB.auditLog.filter(a=>a.recordId === id);
      const hist = DB.clients.find(c=>c.id === id).blueprintHistory || [];
      window._clientTab = 'overview'; navigate('cms', id); await new Promise(z=>setTimeout(z, 300));
      const tl = (document.querySelector('.prof-timeline') || {}).textContent || '';
      return {aud: aud.map(a=>a.action + '|' + a.by), last: hist[hist.length - 1], tl: tl.replace(/\s+/g, ' ')};
    });
    if(!r.aud.length || r.aud.some(x=>!/\|system$/.test(x))) throw new Error('audit: ' + r.aud.join(', '));
    if(r.aud.filter(x=>/^Stage Change/.test(x)).length !== 1) throw new Error('stage change lines: ' + r.aud.join(', '));
    if(!r.last || r.last.by !== 'system') throw new Error('history: ' + JSON.stringify(r.last));
    if(!/BOSS \(automatic\)/.test(r.tl)) throw new Error('timeline: ' + r.tl.slice(0, 300));
    return r.aud.join(', ');
  });

  await t.step('a step the person takes afterwards is still theirs', async () => {
    const r = await t.eval(async ()=>{
      await logAudit('CMS', 'CMS-ZZT3', 'ZZ manual note', []);
      return DB.auditLog.filter(a=>a.action === 'ZZ manual note').map(a=>a.by)[0];
    });
    if(r !== made.me) throw new Error('by ' + r);
    return 'by ' + made.myName;
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
