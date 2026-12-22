/* NATIONAL BRANCH: EVERY BRANCH'S RECORDS (11-12-2026).

   Asked: "add National in branch, and if any user has the National branch they have access of all
   branches and see all branches' data".

     Nisha — branch National, scope "own", may view / edit clients and leads
     Omar  — branch Mumbai, scope "own" (unchanged: his own only)

   On the page and from the server, Nisha sees the clients and leads of every branch; she may edit one
   in another branch with her edit permission; Omar still sees only his own; nobody can make themselves
   National. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  const base = t.base;
  let ids, build;

  await t.step('the team member form offers National as a branch', async () => {
    const r = await t.eval(() => {
      fieldInput({k: 'branch', l: 'Work Location / Branch', t: 'branch', national: true}, '');
      const member = (window._pickRows['f_branch'] || []).map(x => x.value);
      fieldInput({k: 'branch', l: 'Branch', t: 'branch'}, '');
      const client = (window._pickRows['f_branch'] || []).map(x => x.value);
      return {member, client, html: member.includes('National')};
    });
    if(!r.html || (r.member.length && !r.member.includes('National'))) throw new Error('no National on the member form: ' + JSON.stringify(r));
    if(r.client.includes('National')) throw new Error('National offered for a client or lead branch: ' + JSON.stringify(r.client));
    return 'member form: ' + (r.member.length ? r.member.join(', ') : 'National listed') + ' · client/lead branch unchanged';
  });

  await t.step('Nisha (National, own) and Omar (Mumbai, own); clients and leads in three branches', async () => {
    ids = await t.eval(async () => {
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r => r.name || r).find(r => r && r !== ADMIN_ROLE) || 'Executive';
      const P = {CMS: {view: 1, edit: 1}, LMS: {view: 1, edit: 1}};
      const mk = (name, extra) => Object.assign({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zznat@finowise.test', role, status: 'Active',
        adminFlags: {}, perms: JSON.parse(JSON.stringify(P)), createdAt: now}, extra);
      const nisha = mk('Nisha ZZ', {scope: 'own', branch: 'National'});
      const omar = mk('Omar ZZ', {scope: 'own', branch: 'Mumbai'});
      const other = mk('Ravi ZZ', {scope: 'own', branch: 'Pune'});
      DB.team.push(nisha, omar, other); await save('team');
      const cl = (name, rm, branch) => { const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch, createdAt: now, createdBy: rm}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const cV = cl('ZZ Nat Varanasi Client', other.id, 'Varanasi'), cM = cl('ZZ Nat Mumbai Client', omar.id, 'Mumbai'), cP = cl('ZZ Nat Pune Client', other.id, 'Pune');
      await save('clients');
      const ld = {id: uid('LMS'), firstName: 'ZZ Nat', lastName: 'Pune Lead', assignedTo: other.id, branch: 'Pune', createdAt: now, createdBy: other.id};
      initState('LMS', ld); DB.leads.push(ld); await save('leads');
      const pw = {};
      for(const m of [nisha, omar]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password;
      }
      return {nisha: nisha.id, omar: omar.id, emails: {[nisha.id]: nisha.email, [omar.id]: omar.email}, pw, cV, cM, cP, lead: ld.id, build: window.CRM_BUILD};
    });
    build = ids.build;
    return 'clients in Varanasi, Mumbai and Pune; a Pune lead';
  });

  await t.step('on the page: National sees every branch\'s clients and leads; Mumbai sees only his own', async () => {
    const r = await t.eval((ids) => {
      const was = currentUser, out = {};
      const zz = list => list.filter(x => /^ZZ Nat/.test(x.cmsName || x.firstName || '')).length;
      currentUser = ids.nisha;
      out.nisha = {clients: zz(visibleRecords(DB.clients, c => c.rmName, c => c.branch)), leads: zz(visibleRecords(DB.leads, l => l.assignedTo, l => l.branch)),
        door: recordOpenToMe('CMS', recById(DB.clients, ids.cP))};
      currentUser = ids.omar;
      out.omar = {clients: zz(visibleRecords(DB.clients, c => c.rmName, c => c.branch)), leads: zz(visibleRecords(DB.leads, l => l.assignedTo, l => l.branch)),
        door: recordOpenToMe('CMS', recById(DB.clients, ids.cP))};
      currentUser = was;
      return out;
    }, ids);
    if(r.nisha.clients !== 3 || r.nisha.leads !== 1 || !r.nisha.door) throw new Error('National: ' + JSON.stringify(r.nisha));
    if(r.omar.clients !== 1 || r.omar.leads !== 0 || r.omar.door) throw new Error('Mumbai own: ' + JSON.stringify(r.omar));
    return 'Nisha 3 clients / 1 lead, Pune client opens · Omar 1 client / 0 leads, Pune client closed';
  });

  /* signed in as the person, talking to the server directly */
  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
    let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in (' + r.status + ')');
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    if(!ch.ok) throw new Error('could not set a password: ' + await ch.text());
    cookie = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;     // a password change renews the session here
    const api = async (method, path, body) => {
      const res = await fetch(base + path, {method, headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who},
        body: body ? JSON.stringify(body) : undefined});
      let j = null; try { j = await res.json(); } catch(e){}
      return {status: res.status, body: j};
    };
    const list = async key => JSON.parse(((await api('GET', '/api/storage/' + key)).body || {}).value || '[]');
    sessions[who] = {api, list};
    return sessions[who];
  }

  await t.step('from the server: National is sent every branch\'s clients and leads; Mumbai only his own', async () => {
    const n = await as(ids.nisha), o = await as(ids.omar);
    const zz = l => l.filter(x => /^ZZ Nat/.test(x.cmsName || x.firstName || '')).map(x => x.branch).sort();
    const nc = zz(await n.list('clients')), nl = zz(await n.list('leads')), oc = zz(await o.list('clients')), ol = zz(await o.list('leads'));
    if(nc.join() !== 'Mumbai,Pune,Varanasi' || nl.join() !== 'Pune') throw new Error('National was sent ' + JSON.stringify({nc, nl}));
    if(oc.join() !== 'Mumbai' || ol.length) throw new Error('Mumbai was sent ' + JSON.stringify({oc, ol}));
    return 'National: ' + nc.join(', ') + ' + a Pune lead · Mumbai: ' + oc.join(', ');
  });

  await t.step('National edits a client in another branch with her edit permission; Mumbai cannot', async () => {
    const n = await as(ids.nisha), o = await as(ids.omar);
    const w1 = await n.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.cP, set: {city: 'Pune City'}, unset: [], base: {}, baseHas: []}]}});
    const w2 = await o.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.cV, set: {city: 'Changed by Omar'}, unset: [], base: {}, baseHas: []}]}});
    const all = await t.eval(async () => JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value || '[]'));
    const cP = all.find(c => c.id === ids.cP) || {}, cV = all.find(c => c.id === ids.cV) || {};
    if(w1.status !== 200 || cP.city !== 'Pune City') throw new Error('National edit: ' + w1.status + ' ' + JSON.stringify(w1.body && w1.body.denied) + ' city ' + cP.city);
    if(cV.city === 'Changed by Omar') throw new Error('Omar changed another branch\'s client');
    return 'Pune client edited by National · Omar\'s write to a Varanasi client refused (' + ((w2.body && w2.body.denied) || []).length + ' denied)';
  });

  await t.step('nobody makes themselves National', async () => {
    const o = await as(ids.omar);
    await o.api('PUT', '/api/storage/team', {patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.omar, set: {branch: 'National'}, unset: [], base: {}, baseHas: []}]}});
    const team = await t.eval(async () => JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value || '[]'));
    const me = team.find(x => x.id === ids.omar) || {};
    if(me.branch !== 'Mumbai') throw new Error('Omar set his own branch to ' + me.branch);
    const oc = (await o.list('clients')).filter(x => /^ZZ Nat/.test(x.cmsName || '')).length;
    if(oc !== 1) throw new Error('Omar now sees ' + oc + ' clients');
    return 'Omar is still Mumbai and still sees 1 client';
  });
});
