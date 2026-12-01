/* OPERATIONS WORKS ON EVERY CLIENT OF ITS BRANCH — ENFORCED BY THE SERVER (18-11-2026).

   Real accounts, signed in, talking to the API directly:

     Ravi, Sita   — RMs in Varanasi, each with their own client
     Kiran, Deepa — Operations, Varanasi, "own" scope, no module access ticked
     Mohan        — RM in Mumbai, with a Mumbai client

   Kiran and Deepa read and work on both Varanasi clients whoever their RM is,
   at the same time, without overwriting each other; they add CIF links, tasks
   and reviews for them; the RM, branch and commission mapping stay; Mumbai
   stays closed; no approval or reassigning rights come with it; and the
   history says who made each change. */
const {suite} = require('../lib/harness');

suite(async t => {
  const base = t.base;
  let ids, build;

  await t.step('two RMs and two Operations people in Varanasi, an RM in Mumbai, accounts for each', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      let ops = deptIdByName('Operations');
      if(!ops){ DB.config.departments = (DB.config.departments || []).concat([{id: 'DEPT-ZZOPS', name: 'Operations', active: true}]); await save('config'); ops = deptIdByName('Operations'); }
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, extra)=>Object.assign({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzops@finowise.test', role, status: 'Active',
        scope: 'own', adminFlags: {}, createdAt: now, documents: [], notes: []}, extra);
      const RM = {CMS: {view: 1, edit: 1, create: 1}, LMS: {view: 1, edit: 1, create: 1}};
      const ravi = mk('Ravi ZZ', {branch: 'Varanasi', perms: RM}), sita = mk('Sita ZZ', {branch: 'Varanasi', perms: RM});
      const kiran = mk('Kiran ZZ', {branch: 'Varanasi', departments: [ops], perms: {}}), deepa = mk('Deepa ZZ', {branch: 'Varanasi', departments: [ops], perms: {}});
      const mohan = mk('Mohan ZZ', {branch: 'Mumbai', perms: RM});
      DB.team.push(ravi, sita, kiran, deepa, mohan); await save('team');
      const cl = (name, rm, branch)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch, createdAt: now, createdBy: rm, city: 'Varanasi', commissionShare: '40'}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const cR = cl('ZZ Ops Client of Ravi', ravi.id, 'Varanasi'), cS = cl('ZZ Ops Client of Sita', sita.id, 'Varanasi'), cM = cl('ZZ Ops Client of Mohan', mohan.id, 'Mumbai');
      await save('clients');
      const all = [ravi, sita, kiran, deepa, mohan], pw = {}, emails = {};
      for(const m of all){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password; emails[m.id] = m.email;
      }
      return {ravi: ravi.id, sita: sita.id, kiran: kiran.id, deepa: deepa.id, mohan: mohan.id, cR, cS, cM, pw, emails, build: window.CRM_BUILD};
    });
    build = ids.build;
    return 'Ravi, Sita (RMs) · Kiran, Deepa (Operations) · Mohan (Mumbai)';
  });

  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
    let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in as ' + ids.emails[who]);
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    if(!ch.ok) throw new Error('could not set a password: ' + await ch.text());
    /* A changed password ends the sessions made with the old one; the answer carries the new session. */
    cookie = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;
    const api = async (method, path, body) => {
      const res = await fetch(base + path, {method, headers: Object.assign({'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}), body: body ? JSON.stringify(body) : undefined});
      let j = null; try { j = await res.json(); } catch(e){}
      return {status: res.status, body: j};
    };
    const list = async key => JSON.parse(((await api('GET', '/api/storage/' + key)).body || {}).value || '[]');
    sessions[who] = {api, list};
    return sessions[who];
  }
  const adminList = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);
  const names = rows => rows.filter(c=>/^ZZ Ops Client of/.test(c.cmsName)).map(c=>c.cmsName.replace('ZZ Ops Client of ', '')).sort().join(', ');
  const change = (id, set) => ({patch: {kind: 'rows', adds: [], changes: [{id, set}], removed: []}});

  await t.step('each Operations person reads every Varanasi client, whoever the RM; not Mumbai', async () => {
    const k = names(await (await as(ids.kiran)).list('clients')), d = names(await (await as(ids.deepa)).list('clients'));
    const r = names(await (await as(ids.ravi)).list('clients'));
    if(k !== 'Ravi, Sita' || d !== 'Ravi, Sita') throw new Error('Kiran: ' + k + ' · Deepa: ' + d);
    if(r !== 'Ravi') throw new Error('Ravi (an RM) now reads ' + r);
    return 'Kiran: ' + k + ' · Deepa: ' + d + ' · Ravi still only his own';
  });

  await t.step('Kiran and Deepa change the same client at the same moment — both changes stay, the RM stays', async () => {
    const K = await as(ids.kiran), D = await as(ids.deepa);
    const [a, b] = await Promise.all([
      K.api('PUT', '/api/storage/clients', change(ids.cR, {city: 'ZZ Sarnath'})),
      D.api('PUT', '/api/storage/clients', change(ids.cR, {mobile: '9811100011'})),
    ]);
    if(a.status !== 200 || b.status !== 200) throw new Error(a.status + ' / ' + b.status + ' ' + JSON.stringify([a.body, b.body]));
    const c = (await adminList('clients')).find(x=>x.id === ids.cR);
    if(c.city !== 'ZZ Sarnath' || c.mobile !== '9811100011') throw new Error('one change was lost: ' + JSON.stringify({city: c.city, mobile: c.mobile}));
    if(c.rmName !== ids.ravi || c.branch !== 'Varanasi') throw new Error('the mapping moved');
    return 'city and mobile both saved; still Ravi\'s client';
  });

  await t.step('the RM, branch and commission share are not Operations\' to change; the rest of the same save goes through', async () => {
    const K = await as(ids.kiran);
    const r = await K.api('PUT', '/api/storage/clients', change(ids.cS, {rmName: ids.kiran, branch: 'Mumbai', commissionShare: '90', pan: 'ZZOPS1234Z'}));
    const c = (await adminList('clients')).find(x=>x.id === ids.cS);
    if(c.rmName !== ids.sita || c.branch !== 'Varanasi' || c.commissionShare !== '40') throw new Error('mapping changed: ' + JSON.stringify({rm: c.rmName, branch: c.branch, share: c.commissionShare}));
    if(c.pan !== 'ZZOPS1234Z') throw new Error('the operational field was not saved: ' + JSON.stringify(r));
    return 'PAN saved; RM, branch and commission share kept (status ' + r.status + ')';
  });

  await t.step('they add a CIF link, a task and a review for clients that are not theirs', async () => {
    const K = await as(ids.kiran), D = await as(ids.deepa);
    const now = new Date().toISOString();
    const link = await K.api('PUT', '/api/storage/docLinks', {patch: {kind: 'rows', adds: [{id: 'DL-ZZOPS', token: 'DOC-ZZOPS', type: 'CIF', recordModule: 'CMS', recordId: ids.cS, createdAt: now, createdBy: ids.kiran}], changes: [], removed: []}});
    const task = await D.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [{id: 'TSK-ZZOPS', title: 'ZZ verify KYC', clientId: ids.cR, assignTo: ids.ravi, createdBy: ids.deepa, createdAt: now}], changes: [], removed: []}});
    const rev = await K.api('PUT', '/api/storage/reviews', {patch: {kind: 'rows', adds: [{id: 'RMS-ZZOPS', clientId: ids.cS, reviewType: 'Portfolio Review', assignTo: ids.sita, meetingDate: '2027-01-05', createdAt: now}], changes: [], removed: []}});
    const has = async (key, id) => (await adminList(key)).some(x=>x.id === id);
    const got = {link: await has('docLinks', 'DL-ZZOPS'), task: await has('tasks', 'TSK-ZZOPS'), review: await has('reviews', 'RMS-ZZOPS')};
    if(!got.link || !got.task || !got.review) throw new Error(JSON.stringify(got) + ' ' + JSON.stringify([link.body, task.body, rev.body]));
    return 'CIF link, task and review all saved';
  });

  await t.step('Mumbai\'s client stays closed to Varanasi Operations', async () => {
    const K = await as(ids.kiran);
    await K.api('PUT', '/api/storage/clients', change(ids.cM, {city: 'ZZ Hacked'}));
    const link = await K.api('PUT', '/api/storage/docLinks', {patch: {kind: 'rows', adds: [{id: 'DL-ZZOPSM', token: 'DOC-ZZOPSM', type: 'CIF', recordModule: 'CMS', recordId: ids.cM, createdAt: new Date().toISOString(), createdBy: ids.kiran}], changes: [], removed: []}});
    const c = (await adminList('clients')).find(x=>x.id === ids.cM);
    const l = (await adminList('docLinks')).some(x=>x.id === 'DL-ZZOPSM');
    if(c.city === 'ZZ Hacked' || l) throw new Error('reached Mumbai: city ' + c.city + ', link ' + l);
    return 'change refused, link refused';
  });

  await t.step('the history names who made each change', async () => {
    const e = await t.eval(async id=>(await (await fetch('/api/history?key=clients&id=' + encodeURIComponent(id), {headers: apiHeaders()})).json()).entries || [], ids.cR);
    const txt = JSON.stringify(e);
    const k = ids.kiran, d = ids.deepa;
    const byK = e.some(x=>String(x.by).indexOf(k) >= 0 || String(x.by).indexOf(ids.emails[k]) >= 0);
    const byD = e.some(x=>String(x.by).indexOf(d) >= 0 || String(x.by).indexOf(ids.emails[d]) >= 0);
    if(!byK || !byD) throw new Error('history does not name both: ' + txt.slice(0, 600));
    if(txt.indexOf('ZZ Sarnath') < 0) throw new Error('the new value is not in the history');
    return e.length + ' entries, Kiran\'s and Deepa\'s each under their own name, with old and new values';
  });

  await t.step('in the page: Operations edits, but no approving or reassigning, and the RM box is locked', async () => {
    const r = await t.eval(async ids=>{
      const was = currentUser; currentUser = ids.kiran;
      try {
        const out = {edit: can('CMS', 'edit') && can('LMS', 'edit') && can('RMS', 'edit') && can('DST', 'edit'),
          approve: can('CMS', 'approve'), assign: can('CMS', 'assign'), reassign: can('LMS', 'reassign'), setup: canAdmin('manageFields'),
          opsOnlyOther: opsOnlyAccess('CMS', DB.clients.find(c=>c.id === ids.cR))};
        openClientForm(ids.cR);
        await new Promise(z=>setTimeout(z, 200));
        const rm = document.getElementById('f_rmName'), box = document.getElementById('pickbox_f_rmName');
        out.rmLocked = !!(rm && rm.disabled && (!box || box.disabled));
        out.open = Array.from(document.querySelectorAll('#modalBody input[id^="f_"]:not([type=hidden]), #modalBody select[id^="f_"]')).filter(x=>!x.disabled).length;
        closeModal();
        return out;
      } finally { currentUser = was; }
    }, ids);
    const bad = [];
    if(!r.edit) bad.push('cannot edit a client module');
    if(r.approve || r.assign || r.reassign || r.setup) bad.push('got approve/assign/reassign/Setup');
    if(!r.opsOnlyOther || !r.rmLocked) bad.push('RM box not locked');
    if(!(r.open > 5)) bad.push('the rest of the form is locked too');
    if(bad.length) throw new Error(bad.join(' | ') + ' ' + JSON.stringify(r));
    return 'edits in CMS, LMS, RMS, DST; no approve, assign, reassign or Setup; RM box locked, other boxes open';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
