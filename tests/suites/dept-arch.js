/* DEPARTMENT-WISE (FUNCTION-WISE) ARCHITECTURE (08-12-2026).

   The firm's Work Track sheet: every module belongs to a department's
   function (public/dept-arch.js, read by the page and the server). Synthetic
   people only:

     Sana  — Sales, "Everyone" scope: LMS and RMS, not CMS
     Omkar — Operations, "Everyone" scope: CMS
     Nobu  — no department, "Everyone" scope: the common modules only

   The server holds each to their functions (a review's client still opens
   for Sales); the page draws only their modules, with the sheet's planned
   modules as "Coming soon"; Setup › Department Architecture shares a module
   with a department; switching it off puts everything back. Nothing is
   removed: every module stays in the map. */
const {suite} = require('../lib/harness');

suite({departments: true}, async t => {
  const base = t.base;
  let ids, build;

  await t.step('the sheet\'s departments are added beside the firm\'s own, none removed', async () => {
    const r = await t.eval(async ()=>{
      await seedSheetDepartmentsOnce();
      const names = deptAll().map(d=>d.name);
      const map = DeptArch.FUNCTIONS.length;
      return {names, map, on: DeptArch.enforced(DB.config)};
    });
    const want = ['Marketing', 'Legal & Compliance', 'Research', 'HR', 'Finance', 'Partner'];
    const missing = want.filter(n=>r.names.indexOf(n) < 0);
    if(missing.length || !r.on || r.names.indexOf('IT') < 0 || r.names.indexOf('Technology') >= 0) throw new Error(JSON.stringify(r));
    return r.names.join(', ');
  });

  await t.step('every module the app has maps to a department function', async () => {
    const r = await t.eval(()=>{
      const views = [].concat(...NAV_GROUPS.map(g=>g.items)).concat(['portfolio', 'mailbox', 'planforms']);
      const loose = views.filter(v=>DeptArch.PERSONAL_VIEWS.indexOf(v) < 0 && !deptViewFns(v).length);
      return {n: views.length, loose};
    });
    if(r.loose.length) throw new Error('not mapped: ' + r.loose.join(', '));
    return r.n + ' screens, all mapped';
  });

  await t.step('three people, two clients, one review; accounts for each', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const dep = n=>deptIdByName(n);
      const P = {LMS: {view: 1, edit: 1, create: 1}, CMS: {view: 1, edit: 1, create: 1}, RMS: {view: 1, edit: 1, create: 1}};
      const mk = (name, depts)=>{ const m = {id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzdept@finowise.test', role, status: 'Active',
        scope: 'all', adminFlags: {}, perms: JSON.parse(JSON.stringify(P)), createdAt: now}; setUserDepartments(m, depts.map(dep)); return m; };
      const sana = mk('Sana ZZ', ['Sales']), omkar = mk('Omkar ZZ', ['Operations']), nobu = mk('Nobu ZZ', []);
      DB.team.push(sana, omkar, nobu); await save('team');
      const cl = name=>{ const c = {id: uid('CMS'), cmsName: name, rmName: omkar.id, createdAt: now, createdBy: omkar.id}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const c1 = cl('ZZ Dept Client One'), c2 = cl('ZZ Dept Client Two');
      await save('clients');
      DB.reviews.push({id: uid('RMS'), clientId: c1, assignedTo: sana.id, createdAt: now}); await save('reviews');
      DB.campaigns = DB.campaigns || []; DB.campaigns.push({id: uid('CMP'), name: 'ZZ Dept Campaign', createdAt: now}); await save('campaigns');
      const pw = {};
      for(const m of [sana, omkar, nobu]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password;
      }
      return {sana: sana.id, omkar: omkar.id, nobu: nobu.id, emails: {[sana.id]: sana.email, [omkar.id]: omkar.email, [nobu.id]: nobu.email}, pw, c1, c2, build: window.CRM_BUILD};
    });
    build = ids.build;
    return 'Sana (Sales) · Omkar (Operations) · Nobu (no department)';
  });

  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const email = ids.emails[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(email) + '&password=' + encodeURIComponent(ids.pw[who])});
    let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in as ' + email + ' (' + r.status + ')');
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    if(!ch.ok) throw new Error('could not set a password for ' + email + ': ' + await ch.text());
    cookie = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;
    const api = async (method, path, body) => {
      const res = await fetch(base + path, {method, headers: Object.assign({'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}), body: body ? JSON.stringify(body) : undefined});
      let j = null; try { j = await res.json(); } catch(e){}
      return {status: res.status, body: j};
    };
    const list = async key => { const g = await api('GET', '/api/storage/' + key); return g.status === 404 ? null : JSON.parse((g.body || {}).value || '[]'); };
    sessions[who] = {api, list, cookie};
    return sessions[who];
  }
  const zz = rows => rows === null ? 'none (closed)' : rows.filter(c=>/^ZZ Dept Client/.test(c.cmsName || '')).map(c=>c.cmsName.replace('ZZ Dept Client ', '')).sort().join(', ') || 'nothing';

  await t.step('the server: Sales sees the client on its own review only; Operations all; no department nothing', async () => {
    const s = zz(await (await as(ids.sana)).list('clients'));
    const o = zz(await (await as(ids.omkar)).list('clients'));
    const n = zz(await (await as(ids.nobu)).list('clients'));
    if(s !== 'One' || o !== 'One, Two' || n !== 'nothing') throw new Error(JSON.stringify({sana: s, omkar: o, nobu: n}));
    return 'Sana: ' + s + ' · Omkar: ' + o + ' · Nobu: ' + n;
  });

  await t.step('the server: a module of another department is closed, for reading and for writing', async () => {
    const sana = await as(ids.sana);
    const read = await sana.list('campaigns');
    const w = await sana.api('PUT', '/api/storage/campaigns', {value: JSON.stringify([{id: 'ZZCAMP', name: 'x'}])});
    const other = await sana.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', changes: [{id: ids.c2, set: {city: 'Nowhere'}}]}});
    const mine = await sana.api('PUT', '/api/storage/clients', {patch: {kind: 'rows', changes: [{id: ids.c1, set: {city: 'Varanasi'}}]}});
    const sum = (await sana.api('GET', '/api/me/access')).body || {};
    const omkarReads = await (await as(ids.omkar)).list('campaigns');
    if(read !== null || omkarReads !== null || w.status !== 403 || other.status !== 403 || mine.status !== 200) throw new Error(JSON.stringify({read, w: w.status, other: other.status, mine: mine.status, mineBody: mine.body}));
    return 'campaigns closed; another department\'s client refused; the review\'s client updated' + (sum.dept ? ' · summary carries the department' : '');
  });

  async function pageAs(who){
    const s = await as(who);
    const ctx = await t.page.context().browser().newContext({viewport: {width: 1400, height: 900}});
    const [name, value] = s.cookie.split('=');
    await ctx.addCookies([{name, value: value, url: base}]);
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e=>errs.push(e.message));
    await pg.goto(base + '/', {waitUntil: 'domcontentloaded'});
    await require('../lib/ready')(pg);
    await pg.waitForTimeout(800);
    return {pg, ctx, errs};
  }

  await t.step('the page: Sales\' rail holds its own modules and the planned ones as "Coming soon"; CMS does not open from the rail or its route', async () => {
    const {pg, ctx, errs} = await pageAs(ids.sana);
    try {
      const r = await pg.evaluate(()=>{
        const rail = Array.from(document.querySelectorAll('.nav-item')).map(x=>x.getAttribute('onclick') || '');
        const has = v=>rail.some(o=>o.indexOf("navigate('" + v + "'") >= 0);
        navigate('cms'); const cmsOpened = currentView === 'cms';
        const label = deptRailLabel();
        return {lms: has('lms'), rms: has('rms'), cms: has('cms'), dst: has('dst'), report: has('deptreport'), label, cmsOpened,
          canEditCms: can('CMS', 'edit'), canViewCms: can('CMS', 'view')};
      });
      const linked = await pg.evaluate(id=>{ navigate('cms', id); const v = currentView; navigate('dashboard'); return v; }, ids.c1);
      if(errs.length || !r.lms || !r.rms || r.cms || !r.dst || !r.report || r.label !== 'Sales' || r.cmsOpened || r.canEditCms || linked !== 'cms')
        throw new Error(JSON.stringify({r, linked, errs}));
      return 'LMS, RMS, DST, Department Report in the rail; CMS closed; the review\'s client opens read-only';
    } finally { await ctx.close(); }
  });

  await t.step('the page: somebody in no department reaches the common modules only', async () => {
    const {pg, ctx, errs} = await pageAs(ids.nobu);
    try {
      const r = await pg.evaluate(()=>({lms: deptPageOpen('lms'), cms: deptPageOpen('cms'), dst: deptPageOpen('dst'), dwt: deptPageOpen('dwt'), djt: deptPageOpen('djt'),
        dbt: deptPageOpen('business'), report: deptPageOpen('deptreport'), fns: Object.keys(deptReach().fns).sort().join(',')}));
      if(errs.length || r.lms || r.cms || !r.dst || !r.dwt || !r.djt || !r.dbt || !r.report) throw new Error(JSON.stringify({r, errs}));
      return r.fns;
    } finally { await ctx.close(); }
  });

  await t.step('a planned module opens as "Coming soon"; the Department Report draws', async () => {
    const r = await t.eval(()=>{ navigate('deptfn', 'webinar'); const soon = !!document.getElementById('deptSoon');
      navigate('deptreport'); const cards = document.querySelectorAll('.dept-report-card').length; navigate('dashboard'); return {soon, cards}; });
    if(!r.soon || !r.cards) throw new Error(JSON.stringify(r));
    return 'Webinar: coming soon · ' + r.cards + ' department cards';
  });

  await t.step('Setup › Department Architecture shares CMS with Sales (view), and the server follows', async () => {
    const r = await t.eval(async ()=>{
      navigate('settings', 'deptarch');
      const drawn = !!document.getElementById('daEnforceCard') && document.querySelectorAll('.da-dept').length > 0;
      document.getElementById('daCrossDept').value = deptIdByName('Sales');
      document.getElementById('daCrossFn').value = 'cms';
      await daAddCross();
      return {drawn, cross: DB.config.deptArch.cross};
    });
    const s = zz(await (await as(ids.sana)).list('clients'));
    if(!r.drawn || !r.cross || r.cross.length !== 1 || s !== 'One, Two') throw new Error(JSON.stringify({r, s}));
    return 'shared; Sana now sees ' + s;
  });

  await t.step('switched off, nobody is limited by department; nothing was removed', async () => {
    await t.eval(async ()=>{ DB.config.deptArch.enforce = false; deptInvalidate(); await save('config'); });
    const n = zz(await (await as(ids.nobu)).list('clients'));
    const camp = await (await as(ids.sana)).list('campaigns');
    if(n !== 'One, Two' || camp === null) throw new Error(JSON.stringify({n, camp}));
    return 'Nobu sees ' + n + '; campaigns open again';
  });
});
