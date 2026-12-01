/* WHO SEES AND CHANGES WHICH RECORDS — ENFORCED BY THE SERVER (16-11-2026).

   Real accounts, signed in, talking to the API directly the way anybody
   could with the browser's developer tools:

     Meera  — a manager, "team" scope, Varanasi
     Arjun  — reports to Meera, "own" scope, may view / edit / create clients
     Bela   — reports to Meera, "own" scope, may view / edit clients, not create
     Omar   — another branch, "own" scope

   Each sees only what the page would show them; a write to somebody else's
   record is refused and leaves it untouched; their own works; nobody can
   raise their own role or scope; an admin still sees and changes everything;
   nothing is permanently removed by any of this. */
const {suite} = require('../lib/harness');

suite(async t => {
  const base = t.base;
  let ids, build;

  await t.step('four people, three clients, accounts for each', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const P = (o)=>Object.assign({LMS: {view: 1, edit: 1, create: 1}}, o);
      const mk = (name, extra)=>Object.assign({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzacc@finowise.test', role, status: 'Active',
        adminFlags: {}, createdAt: now, documents: [{name: 'offer-letter.pdf'}], notes: [], annualCtc: 600000, panNumber: 'ZZPAN1234Z'}, extra);
      const meera = mk('Meera ZZ', {scope: 'team', branch: 'Varanasi', perms: P({CMS: {view: 1, edit: 1, create: 1, delete: 1}})});
      const arjun = mk('Arjun ZZ', {scope: 'own', branch: 'Varanasi', parentUserId: meera.id, managerIds: [meera.id], perms: P({CMS: {view: 1, edit: 1, create: 1, delete: 1}})});
      const bela = mk('Bela ZZ', {scope: 'own', branch: 'Varanasi', parentUserId: meera.id, managerIds: [meera.id], perms: P({CMS: {view: 1, edit: 1}})});
      const omar = mk('Omar ZZ', {scope: 'own', branch: 'Mumbai', perms: P({CMS: {view: 1, edit: 1, create: 1}})});
      DB.team.push(meera, arjun, bela, omar); await save('team');
      const cl = (name, rm, branch)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch, createdAt: now, createdBy: rm, city: 'Varanasi'}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const cA = cl('ZZ Client of Arjun', arjun.id, 'Varanasi'), cB = cl('ZZ Client of Bela', bela.id, 'Varanasi'), cO = cl('ZZ Client of Omar', omar.id, 'Mumbai');
      await save('clients');
      await logAudit('CMS', cB, 'Client Updated', [{field: 'city', oldValue: 'A', newValue: 'B'}]);
      const pw = {};
      for(const m of [meera, arjun, bela, omar]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password;
      }
      return {meera: meera.id, arjun: arjun.id, bela: bela.id, omar: omar.id, emails: {[meera.id]: meera.email, [arjun.id]: arjun.email, [bela.id]: bela.email, [omar.id]: omar.email}, pw, cA, cB, cO,
        build: window.CRM_BUILD};
    });
    build = ids.build;
    return 'Meera (manager) · Arjun, Bela (report to her) · Omar (Mumbai)';
  });

  /* A session of one's own, as a person would have — no browser. */
  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const email = ids.emails[who], issued = ids.pw[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(email) + '&password=' + encodeURIComponent(issued)});
    let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in as ' + email + ' (' + r.status + ')');
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    if(!ch.ok) throw new Error('could not set a password for ' + email + ': ' + await ch.text());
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
  const names = rows => rows.filter(c=>/^ZZ Client of/.test(c.cmsName)).map(c=>c.cmsName.replace('ZZ Client of ', '')).sort().join(', ');

  await t.step('each person reads only the clients their scope reaches', async () => {
    const a = names(await (await as(ids.arjun)).list('clients'));
    const b = names(await (await as(ids.bela)).list('clients'));
    const m = names(await (await as(ids.meera)).list('clients'));
    const o = names(await (await as(ids.omar)).list('clients'));
    const admin = names(await adminList('clients'));
    if(a !== 'Arjun' || b !== 'Bela' || o !== 'Omar') throw new Error('own scope leaked: ' + JSON.stringify({a, b, o}));
    if(m !== 'Arjun, Bela') throw new Error('manager should see her team only: ' + m);
    if(admin !== 'Arjun, Bela, Omar') throw new Error('admin lost records: ' + admin);
    return 'Arjun: ' + a + ' · Bela: ' + b + ' · Omar: ' + o + ' · Meera: ' + m + ' · Admin: ' + admin;
  });

  await t.step('the one-request read at opening is narrowed exactly as single reads are (18-11-2026)', async () => {
    const out = [];
    for(const who of [ids.arjun, ids.omar, ids.meera]){
      const S = await as(who);
      const b = await S.api('POST', '/api/storage-batch', {keys: ['clients', 'team', 'auditLog']});
      for(const k of ['clients', 'team', 'auditLog']){
        const one = ((await S.api('GET', '/api/storage/' + k)).body || {}).value;
        if(b.status !== 200 || b.body.values[k] !== one) throw new Error(k + ' differs for ' + who + ' (' + b.status + ')');
      }
      out.push(names(JSON.parse(b.body.values.clients)));
    }
    return 'Arjun: ' + out[0] + ' · Omar: ' + out[1] + ' · Meera: ' + out[2] + ' — the same as a single read, for clients, team and audit';
  });

  await t.step('changing somebody else\'s client by its id is refused, and it stays as it was', async () => {
    const A = await as(ids.arjun);
    const r1 = await A.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], changes: [{id: ids.cB, set: {city: 'ZZ Hacked'}}], removed: [], force: true}});
    const r2 = await A.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], changes: [{id: ids.cO, set: {rmName: ids.arjun}}], removed: [], force: true}});
    const all = await adminList('clients');
    const b = all.find(c=>c.id === ids.cB), o = all.find(c=>c.id === ids.cO);
    if(b.city === 'ZZ Hacked' || o.rmName === ids.arjun) throw new Error('a write to another person\'s client went through');
    /* Said either way: the save refused outright ({refused, error}, this project's
       access policy) or the change listed as denied (FINOWISE's). */
    const said = b => b.refused ? b.error : ((b.denied || [])[0] || {}).why;
    if(!said(r1.body) || !said(r2.body)) throw new Error('nothing said it was refused: ' + JSON.stringify([r1.body, r2.body]));
    return 'both refused ("' + said(r1.body) + '"); Bela\'s and Omar\'s clients untouched';
  });

  await t.step('a whole-list write cannot drop or overwrite records the writer never saw', async () => {
    const A = await as(ids.arjun);
    const mine = await A.list('clients');
    const r = await A.api('PUT', '/api/storage/clients', {value: JSON.stringify(mine.map(c=>Object.assign({}, c, {notes: 'ZZ whole write'}))), removed: [ids.cB, ids.cO]});
    const all = await adminList('clients');
    if(!all.some(c=>c.id === ids.cB && !c.deletedAt) || !all.some(c=>c.id === ids.cO && !c.deletedAt)) throw new Error('records outside the writer\'s scope were removed');
    if(all.find(c=>c.id === ids.cA).notes !== 'ZZ whole write') throw new Error('their own change did not go through');
    return 'own client changed; Bela\'s and Omar\'s still there (' + (r.body.denied || []).length + ' removal(s) refused)';
  });

  await t.step('their own client: update works; adding needs Create; a delete still needs the manager', async () => {
    const A = await as(ids.arjun), B = await as(ids.bela);
    const up = await A.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], changes: [{id: ids.cA, set: {city: 'ZZ Lucknow'}}], removed: []}});
    const now = new Date().toISOString();
    const addA = await A.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [{id: 'CMS-ZZNEWA', cmsName: 'ZZ Client of Arjun New', rmName: ids.arjun, branch: 'Varanasi', createdAt: now}], changes: [], removed: []}});
    // Bela has no Create: adding a client of somebody outside her scope is refused; her own is hers to add (17-11-2026)
    const addB = await B.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [{id: 'CMS-ZZNEWB', cmsName: 'ZZ Client of Bela New', rmName: ids.omar, branch: 'Mumbai', createdAt: now}], changes: [], removed: []}});
    const addBown = await B.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [{id: 'CMS-ZZOWNB', cmsName: 'ZZ Own Client of Bela', rmName: ids.bela, branch: 'Varanasi', createdAt: now}], changes: [], removed: []}});
    const link = await B.api('PUT', '/api/storage/docLinks', {patch: {kind: 'rows', adds: [{id: 'DL-ZZB', token: 'DOC-ZZBELA', type: 'CIF', recordModule: 'CMS', recordId: ids.cB, createdAt: now, createdBy: ids.bela}], changes: [], removed: []}});
    const del = await A.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], changes: [{id: ids.cA, set: {deletedAt: now}}], removed: []}});
    const all = await adminList('clients');
    const cA = all.find(c=>c.id === ids.cA);
    const bad = [];
    if(cA.city !== 'ZZ Lucknow') bad.push('own update refused: ' + JSON.stringify(up.body));
    if(!all.some(c=>c.id === 'CMS-ZZNEWA')) bad.push('Arjun could not add');
    if(all.some(c=>c.id === 'CMS-ZZNEWB')) bad.push('Bela added a client outside her scope without Create permission');
    if(!all.some(c=>c.id === 'CMS-ZZOWNB')) bad.push('Bela could not add her own client: ' + JSON.stringify(addBown.body.denied));
    const links = await adminList('docLinks');
    if(!links.some(l=>l.token === 'DOC-ZZBELA')) bad.push('the CIF link Bela sent for her own client was refused: ' + JSON.stringify(link.body.denied));
    if(cA.deletedAt) bad.push('a delete went through without the manager');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'updated; Arjun added one; Bela (no Create) refused for a client outside her scope, allowed her own and her CIF link; direct delete refused — "' + ((del.body.denied || [])[0] || {}).why + '"';
  });

  await t.step('the manager approves the delete she was asked for, and it goes through', async () => {
    const A = await as(ids.arjun), M = await as(ids.meera);
    const now = new Date().toISOString();
    const q = {id: 'DRQ-ZZACC', module: 'CMS', dbKey: 'clients', recordId: 'CMS-ZZNEWA', label: 'ZZ Client of Arjun New', kind: 'record', requestedBy: ids.arjun, at: now,
      approvers: [ids.meera], status: 'Pending', reason: 'duplicate'};
    await A.api('PUT', '/api/storage/deleteRequests', {patch: {kind: 'rows', adds: [q], changes: [], removed: []}});
    await M.api('PUT', '/api/storage/deleteRequests', {patch: {kind: 'rows', adds: [], changes: [{id: q.id, set: {status: 'Approved', decidedBy: ids.meera, decidedAt: now}}], removed: []}});
    const r = await M.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', adds: [], changes: [{id: 'CMS-ZZNEWA', set: {deletedAt: now, deletedBy: ids.arjun, deleteApprovedBy: ids.meera}}], removed: []}});
    const c = (await adminList('clients')).find(x=>x.id === 'CMS-ZZNEWA');
    if(!c || !c.deletedAt) throw new Error('the approved delete did not go through: ' + JSON.stringify(r.body));
    return 'moved to the Recycle Bin on her approval — still on file, restorable';
  });

  await t.step('nobody raises their own role or scope, or changes a colleague\'s account', async () => {
    const A = await as(ids.arjun);
    await A.api('PUT', '/api/storage/team', {patch: {kind: 'rows', adds: [], changes: [{id: ids.arjun, set: {role: 'Admin', scope: 'all', perms: {CMS: {view: 1, edit: 1, create: 1, delete: 1, export: 1}}, phone: '9000000001'}}], removed: []}});
    await A.api('PUT', '/api/storage/team', {patch: {kind: 'rows', adds: [], changes: [{id: ids.bela, set: {scope: 'all'}}], removed: []}});
    const team = await adminList('team');
    const a = team.find(x=>x.id === ids.arjun), b = team.find(x=>x.id === ids.bela);
    if(a.role === 'Admin' || a.scope === 'all' || (a.perms.CMS || {}).export) throw new Error('raised their own access: ' + JSON.stringify({role: a.role, scope: a.scope}));
    if(a.phone !== '9000000001') throw new Error('their own phone number did not save');
    if(b.scope === 'all') throw new Error('changed a colleague\'s scope');
    const seen = await A.list('team');
    const sb = seen.find(x=>x.id === ids.bela) || {};
    if(sb.annualCtc || sb.panNumber || (sb.documents || []).length) throw new Error('a colleague\'s salary / PAN / documents were readable');
    return 'role, scope, permissions held; phone saved; Bela\'s account untouched; her CTC, PAN and documents not readable';
  });

  await t.step('the audit trail of somebody else\'s client is not readable; whole lists cannot be removed', async () => {
    const A = await as(ids.arjun);
    const audit = await A.list('auditLog');
    const del = await A.api('DELETE', '/api/storage/clients');
    const anon = await fetch(base + '/api/storage/clients');
    if(audit.some(a=>a.recordId === ids.cB)) throw new Error('Bela\'s client\'s history leaked');
    if(del.status !== 403) throw new Error('removing the client list was not refused: ' + del.status);
    if(anon.status !== 401) throw new Error('an unsigned request was answered: ' + anon.status);
    return 'no history of Bela\'s client; DELETE clients → 403; no session → 401';
  });

  await t.step('Arjun\'s own browser: BOSS opens, shows only his clients, saves his edit, says nothing alarming', async () => {
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const errors = [], dialogs = [];
    p.on('pageerror', e=>errors.push(e.message));
    p.on('console', m=>{ if(m.type() === 'error' && !/favicon|push|Registration failed|409|403|404/i.test(m.text())) errors.push(m.text()); });
    p.on('dialog', d=>{ dialogs.push(d.message()); d.accept().catch(()=>{}); });
    await p.goto(base + '/login', {waitUntil: 'domcontentloaded'});
    await p.fill('#email', ids.emails[ids.arjun]);
    await p.fill('#password', 'Zz-' + ids.arjun.slice(-6) + '-passw0rd!');
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    await p.waitForFunction(()=>typeof appBooted !== 'undefined' && appBooted, null, {timeout: 30000});
    await p.waitForTimeout(1500);
    const r = await p.evaluate(async (ids)=>{
      navigate('cms'); await new Promise(z=>setTimeout(z, 400));
      const listed = DB.clients.filter(c=>/^ZZ Client of/.test(c.cmsName) && !c.deletedAt).map(c=>c.cmsName);
      const c = DB.clients.find(x=>x.id === ids.cA); c.occupation = 'ZZ Teacher'; await save('clients');
      return {me: currentUser, listed, text: document.getElementById('content').innerText.slice(0, 2000)};
    }, ids);
    await ctx.close();
    const saved = (await adminList('clients')).find(c=>c.id === ids.cA);
    const bad = [];
    if(r.me !== ids.arjun) bad.push('signed in as the wrong member');
    if(r.listed.join() !== 'ZZ Client of Arjun') bad.push('his browser holds: ' + r.listed.join(', '));
    if(saved.occupation !== 'ZZ Teacher') bad.push('his own edit did not save');
    if(errors.length) bad.push('page errors: ' + errors.slice(0, 3).join(' | '));
    if(dialogs.some(d=>/not saved/i.test(d))) bad.push('he was told something was not saved: ' + dialogs.join(' | '));
    if(bad.length) throw new Error(bad.join(' || '));
    return 'his browser holds only his client; his edit saved; no errors, no warnings';
  });

  await t.step('the admin\'s page still sees and changes everything', async () => {
    const r = await t.eval(async (ids)=>{
      await liveRefresh(['clients']);
      const c = DB.clients.find(x=>x.id === ids.cO); c.city = 'ZZ Admin Edit'; await save('clients');
      return {n: DB.clients.filter(x=>/^ZZ Client of/.test(x.cmsName)).length};
    }, ids);
    const o = (await adminList('clients')).find(c=>c.id === ids.cO);
    if(o.city !== 'ZZ Admin Edit' || r.n < 3) throw new Error(JSON.stringify(r));
    return r.n + ' ZZ clients visible; edit to Omar\'s client saved';
  });

  await t.step('more than one scope (01-12-2026): team + branch add up — on the server and in the page', async () => {
    /* a Varanasi client whose RM is outside Meera's team (Omar, Mumbai), and Omar's own Mumbai client */
    const r = await t.eval(async (ids)=>{
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Client of Varanasi Walk-in', rmName: ids.omar, branch: 'Varanasi', createdAt: now, createdBy: ids.omar};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      const meera = DB.team.find(x=>x.id === ids.meera); meera.scope = 'team,branch'; await save('team');
      DB.clients = await sget('clients', []);   // clients made through the others' own sessions, as the server holds them
      /* the page's own rule, as Meera */
      const realMe = window.me; window.me = () => meera;
      let page;
      try { page = visibleRecords(DB.clients, x=>x.rmName, x=>x.branch).filter(x=>/^ZZ Client of/.test(x.cmsName)).map(x=>x.cmsName.replace('ZZ Client of ', '')).sort().join(', '); }
      finally { window.me = realMe; }
      return {page, label: scopeLabelOf('team,branch'), parts: scopeParts('own,team,branch').join(','), allWins: scopeParts('team,all').join(',')};
    }, ids);
    /* deleted records stay in the stored list, marked; the page leaves them out, so they are left out here too */
    const m = names((await (await as(ids.meera)).list('clients')).filter(c=>!c.deletedAt));
    const has = (list, n) => list.split(', ').includes(n);
    if(!has(m, 'Arjun') || !has(m, 'Bela') || !has(m, 'Varanasi Walk-in') || has(m, 'Omar')) throw new Error('server, team + branch: ' + m);
    if(r.page !== m) throw new Error('page and server differ: page ' + r.page + ' · server ' + m);
    if(r.label !== 'Their team, down the reporting line + Their whole branch' || r.parts !== 'team,branch' || r.allWins !== 'all') throw new Error(JSON.stringify(r));
    /* the picker: ticking adds, ticking again takes away; own and everything stand alone */
    const pick = await t.eval(()=>{
      const d = {scope: 'own'}; const realDraft = window.subDraft, realRedraw = window.subRedraw;
      window.subDraft = () => d; window.subRedraw = () => {};
      const out = [];
      try {
        subSetScope('team'); out.push(d.scope); subSetScope('branch'); out.push(d.scope); subSetScope('team'); out.push(d.scope);
        subSetScope('all'); out.push(d.scope); subSetScope('team'); out.push(d.scope); subSetScope('own'); out.push(d.scope);
      } finally { window.subDraft = realDraft; window.subRedraw = realRedraw; }
      return out.join(' | ');
    });
    if(pick !== 'team | team,branch | branch | all | team | own') throw new Error('picker ' + pick);
    return 'Meera (team + branch) sees ' + m + ' — Omar\'s Mumbai client still not; picker: ' + pick;
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
