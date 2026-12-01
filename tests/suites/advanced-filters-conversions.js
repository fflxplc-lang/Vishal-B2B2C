/* CHANGES 23-11 · ADVANCED FILTERS AND CMS → RMS CONVERSIONS (23-11-2026).
   Several filters at once on RMS, CMS and LMS, each removable, Clear all; and on RMS the conversions
   in a date range, day by day and client by client, counted on the day the stage history says the
   client reached Converted to RMS — and only clients the person may see. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let ids;
  await t.step('four clients converted to RMS on 10, 10, 12 and 20 Nov (one created months earlier), each with a review; two RMs, two branches', async () => {
    ids = await t.eval(async ()=>{
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      const rm2 = {id: uid('USR'), name: 'ZZ Conv Other RM', email: 'zz.conv.rm@finowise.test', role, status: 'Active', scope: 'own', branch: 'Mumbai', perms: {CMS: {view: 1}, RMS: {view: 1}}, adminFlags: {}, createdAt: new Date().toISOString()};
      DB.team.push(rm2); await save('team');
      const mk = (name, rm, branch, convDay, created)=>{
        const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch, clientCategory: 'Alpha', productCategory: 'Investment', createdAt: created || '2026-11-01T09:00:00.000Z'};
        initState('CMS', c); c.cmsStage = 'convertedToRMS';
        c.blueprintHistory = [{state: 'clientCreated', at: c.createdAt, by: rm}, {state: 'readyForRMS', at: convDay + 'T09:00:00.000Z', by: rm}, {state: 'convertedToRMS', at: convDay + 'T10:30:00.000Z', by: rm}];
        DB.clients.push(c);
        const r = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', meetingDate: '2026-12-01', assignTo: rm, createdAt: convDay + 'T10:31:00.000Z'};
        initState('RMS', r); DB.reviews.push(r);
        return c;
      };
      const a = mk('ZZ Conv Asha', currentUser, 'Varanasi', '2026-11-10'), b = mk('ZZ Conv Bimal', currentUser, 'Varanasi', '2026-11-10'),
        c = mk('ZZ Conv Chetan', rm2.id, 'Mumbai', '2026-11-12', '2026-06-01T09:00:00.000Z'), d = mk('ZZ Conv Divya', currentUser, 'Mumbai', '2026-11-20');
      await save('clients'); await save('reviews');
      return {a: a.id, b: b.id, c: c.id, d: d.id, rm2: rm2.id};
    });
    return 'made';
  });

  await t.step('RMS advanced filters: RM, then branch with it, then a converted-date range; chips; Clear all', async () => {
    const r = await t.eval(async (ids)=>{
      window._adv_RMS = null; window._rmsSearch = 'ZZ Conv';
      navigate('rms'); await new Promise(z=>setTimeout(z, 300));
      const names = () => [...document.querySelectorAll('#rmsTable tbody tr')].map(tr=>tr.innerText).filter(x=>/ZZ Conv/.test(x)).map(x=>x.match(/ZZ Conv \w+/)[0]).sort();
      const out = {start: names()};
      advToggle('RMS'); await new Promise(z=>setTimeout(z, 100));
      out.panel = !!document.querySelector('#adv_RMS .adv-panel');
      advSet('RMS', 'rm', currentUser); out.rm = names();
      advSet('RMS', 'branch', 'Varanasi'); out.rmBranch = names();
      advSet('RMS', 'branch', ''); advSet('RMS', 'rm', '');
      advSet('RMS', 'dateBy', 'converted'); advSet('RMS', 'from', '2026-11-11'); advSet('RMS', 'to', '2026-11-30'); out.range = names();
      out.chips = [...document.querySelectorAll('#adv_RMS .adv-chip')].map(b=>b.textContent.trim());
      [...document.querySelectorAll('#adv_RMS .adv-chip')].find(b=>/from/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 100));
      out.oneOff = names();
      advClear('RMS'); out.cleared = names();
      window._rmsSearch = '';
      return out;
    }, ids);
    const want = s => JSON.stringify(s);
    const bad = [];
    if(r.start.length !== 4 || !r.panel) bad.push('start ' + want(r));
    if(want(r.rm) !== want(['ZZ Conv Asha', 'ZZ Conv Bimal', 'ZZ Conv Divya'])) bad.push('RM ' + r.rm);
    if(want(r.rmBranch) !== want(['ZZ Conv Asha', 'ZZ Conv Bimal'])) bad.push('RM + branch ' + r.rmBranch);
    if(want(r.range) !== want(['ZZ Conv Chetan', 'ZZ Conv Divya'])) bad.push('converted 11–30 Nov ' + r.range);
    if(r.chips.length !== 2 || want(r.oneOff) !== want(['ZZ Conv Asha', 'ZZ Conv Bimal', 'ZZ Conv Chetan', 'ZZ Conv Divya'])) bad.push('chips ' + want(r.chips) + ' → ' + r.oneOff);
    if(r.cleared.length !== 4) bad.push('cleared ' + r.cleared);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'RM → 3; + Varanasi → 2; converted 11–30 Nov → Chetan, Divya (Chetan created in June: the conversion date counts, not creation); chips removable; Clear all → 4';
  });

  await t.step('CMS and LMS have the same panel; CMS filters on the conversion date too', async () => {
    const r = await t.eval(async ()=>{
      window._adv_CMS = null; window._cmsSearch = 'ZZ Conv';
      navigate('cms'); await new Promise(z=>setTimeout(z, 300));
      advSet('CMS', 'dateBy', 'converted'); advSet('CMS', 'from', '2026-11-10'); advSet('CMS', 'to', '2026-11-10');
      const cms = [...document.querySelectorAll('#cmsTable tbody tr')].map(tr=>tr.innerText).filter(x=>/ZZ Conv/.test(x)).length;
      advClear('CMS'); window._cmsSearch = '';
      navigate('lms'); await new Promise(z=>setTimeout(z, 200));
      return {cms, lms: !!document.getElementById('advBtn_LMS')};
    });
    if(r.cms !== 2 || !r.lms) throw new Error(JSON.stringify(r));
    return 'CMS converted on 10 Nov → 2 clients; LMS shows the panel';
  });

  await t.step('the conversion tracker: 1–30 Nov → 4, by day 10 Nov 2 · 12 Nov 1 · 20 Nov 1, client by client; a narrower range and an RM filter count right', async () => {
    const r = await t.eval(async (ids)=>{
      window._adv_RMS = null; window._conv = null;
      navigate('rms'); await new Promise(z=>setTimeout(z, 200));
      convToggle(); convSet('from', '2026-11-01'); convSet('to', '2026-11-30'); await new Promise(z=>setTimeout(z, 100));
      const mine = () => [...document.querySelectorAll('#convClients tr[data-conv]')].map(tr=>tr.dataset.conv).filter(id=>Object.values(ids).includes(id));
      const days = () => Object.fromEntries([...document.querySelectorAll('#convDays tr[data-day]')].map(tr=>[tr.dataset.day, Number(tr.querySelector('b').textContent)]));
      const out = {all: mine().length, days: days(), row: (document.querySelector(`#convClients tr[data-conv="${ids.c}"]`) || {}).innerText || ''};
      convSet('from', '2026-11-11'); out.narrow = mine().length;
      convSet('from', '2026-11-01'); advSet('RMS', 'rm', currentUser); out.rm = mine().length;
      advClear('RMS');
      return out;
    }, ids);
    const bad = [];
    if(r.all !== 4) bad.push('total ' + r.all);
    if(r.days['2026-11-10'] < 2 || r.days['2026-11-12'] < 1 || r.days['2026-11-20'] < 1) bad.push('by day ' + JSON.stringify(r.days));
    if(!/ZZ Conv Chetan/.test(r.row) || !/ZZ Conv Other RM/.test(r.row) || !/12 Nov 2026/.test(r.row) || !/Mumbai/.test(r.row)) bad.push('row ' + r.row);
    if(r.narrow !== 2 || r.rm !== 3) bad.push('narrow ' + r.narrow + ', RM ' + r.rm);
    if(bad.length) throw new Error(bad.join(' | '));
    return '4 in Nov; 10 Nov ×2, 12 Nov, 20 Nov; Chetan · ZZ Conv Other RM · Mumbai · 12 Nov 2026; 11–30 Nov → 2; with the RM filter → 3';
  });

  await t.step('an RM on "own" scope counts only their own client\'s conversion', async () => {
    const r = await t.eval(async (ids)=>{
      const was = currentUser; currentUser = ids.rm2;
      try { window._conv = {open: true, from: '2026-11-01', to: '2026-11-30'}; return convRows().rows.map(x=>x.c.cmsName); }
      finally { currentUser = was; }
    }, ids);
    if(JSON.stringify(r.filter(n=>/ZZ Conv/.test(n))) !== JSON.stringify(['ZZ Conv Chetan'])) throw new Error(JSON.stringify(r));
    return 'only ZZ Conv Chetan';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
