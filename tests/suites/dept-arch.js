/* DEPARTMENT-WISE (FUNCTION-WISE) ARCHITECTURE (08-12-2026).

   The firm's Work Track sheet: every module belongs to a department's
   function (public/dept-arch.js, read by the page and the server). Synthetic
   people only:

     Sana  — Sales, "Everyone" scope: LMS and RMS, not CMS
     Omkar — Operations, "Everyone" scope: CMS
     Nobu  — no department, "Everyone" scope: the common modules only

   The server holds each to their functions (a review's client still opens
   for Sales); the page draws only their modules, with the sheet's planned
   modules as "Coming soon"; each department's modules hold their submodules
   inside them, and only the common and HR sections sit outside.
   Setup › Department & Module Management changes it as a draft and nothing
   moves until it is published: sharing a module, moving a module to another
   department by drag and drop, switching a submodule off for one department;
   somebody without Manage Permissions cannot change it at all; every
   published version is kept. Switching it off puts everything back. Nothing
   is removed: every module stays in the map. */
const {suite} = require('../lib/harness');

suite({departments: true}, async t => {
  const base = t.base;
  let ids, build;

  await t.step('the sheet\'s departments are added beside the firm\'s own, none removed', async () => {
    const r = await t.eval(async ()=>{
      await seedSheetDepartmentsOnce();
      await migrateDeptArchOnce();
      const names = deptAll().map(d=>d.name);
      const map = DeptArch.FUNCTIONS.length;
      const da = DB.config.deptArch || {};
      const sales = DeptArch.departmentEntries(deptById(deptIdByName('Sales')), DB.config).map(e=>e.fn);
      return {names, map, on: DeptArch.enforced(DB.config), v: da.v, version: da.version, sales};
    });
    const want = ['Marketing', 'Legal & Compliance', 'Research', 'HR', 'Finance', 'Partner'];
    const missing = want.filter(n=>r.names.indexOf(n) < 0);
    if(missing.length || !r.on || r.names.indexOf('IT') < 0 || r.names.indexOf('Technology') >= 0 || r.v !== 2 || r.version !== 1
      || r.sales.join(',') !== 'lms,rms') throw new Error(JSON.stringify(r));
    return r.names.join(', ') + ' · configuration written down (version 1)';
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

  /* The side menu as drawn: each group, and in it each module with the screens inside it. */
  const railOf = pg => pg.evaluate(()=>{
    const groups = Array.from(document.querySelectorAll('#navGroups .nav-group[data-group], .nav-group[data-group]'));
    const seen = new Set();
    return groups.filter(g=>{ const id = g.getAttribute('data-group'); if(seen.has(id)) return false; seen.add(id); return true; }).map(g=>({
      id: g.getAttribute('data-group'), label: (g.querySelector('.nav-group-name') || {}).textContent || '',
      fns: Array.from(g.querySelectorAll('.nav-fn')).map(f=>({key: f.getAttribute('data-fnkey'), label: (f.querySelector('.nav-fn-head') || {}).textContent.replace('▾', '').trim(),
        subs: Array.from(f.querySelectorAll('.nav-sub2')).map(x=>((x.getAttribute('onclick') || '').match(/'([^']+)'\)$/) || [])[1])})),
      items: Array.from(g.querySelectorAll('.nav-item')).map(x=>x.getAttribute('onclick') || '')}));
  });

  await t.step('the page: Sales\' menu is its department with LMS and RMS, their submodules inside them; CMS does not open from the menu or its route', async () => {
    const {pg, ctx, errs} = await pageAs(ids.sana);
    try {
      const rail = await railOf(pg);
      const r = await pg.evaluate(()=>{ navigate('cms'); const cmsOpened = currentView === 'cms'; navigate('dashboard');
        return {cmsOpened, canEditCms: can('CMS', 'edit'), canViewCms: can('CMS', 'view')}; });
      const linked = await pg.evaluate(id=>{ navigate('cms', id); const v = currentView; navigate('dashboard'); return v; }, ids.c1);
      const sales = rail.find(g=>g.label.trim() === 'Sales');
      const lms = sales && sales.fns.find(f=>/LMS/.test(f.label));
      const rms = sales && sales.fns.find(f=>/RMS/.test(f.label));
      const anyCms = rail.some(g=>g.items.some(o=>/'cms'\)$/.test(o)));
      const common = rail.find(g=>g.id === 'sec:common');
      const outside = rail.filter(g=>!/^dep:/.test(g.id)).map(g=>g.id);
      const classic = rail.filter(g=>!/^(dep|sec):/.test(g.id)).map(g=>g.id);
      if(errs.length || !sales || !lms || !rms || lms.subs.indexOf('lms') < 0 || lms.subs.indexOf('lng') < 0 || rms.subs.indexOf('rms') < 0
        || anyCms || !common || !common.items.some(o=>/'dst'\)$/.test(o)) || !common.items.some(o=>/'deptreport'\)$/.test(o)) || classic.length
        || r.cmsOpened || r.canEditCms || linked !== 'cms')
        throw new Error(JSON.stringify({rail, r, linked, errs}));
      return 'Sales › LMS (' + lms.subs.join(', ') + ') · RMS (' + rms.subs.length + ' submodules); outside: ' + outside.join(', ') + '; CMS closed; the review\'s client opens read-only';
    } finally { await ctx.close(); }
  });

  await t.step('the page: Operations\' menu holds CMS with every submodule inside it, not CMS alone', async () => {
    const {pg, ctx, errs} = await pageAs(ids.omkar);
    try {
      const rail = await railOf(pg);
      const ops = rail.find(g=>g.label.trim() === 'Operations');
      const cms = ops && ops.fns.find(f=>/CMS/.test(f.label));
      const opened = await pg.evaluate(()=>{ const k = document.querySelector('.nav-fn[data-fnkey$="|cms"] .nav-sub2'); if(!k) return null; k.click(); const v = currentView; navigate('dashboard'); return v; });
      const classic = rail.filter(g=>!/^(dep|sec):/.test(g.id)).map(g=>g.id);
      if(errs.length || !cms || cms.subs.length < 3 || cms.subs.indexOf('cms') < 0 || cms.subs.indexOf('meetings') < 0 || !opened || classic.length)
        throw new Error(JSON.stringify({rail, opened, errs}));
      return 'Operations › CMS › ' + cms.subs.join(', ') + ' · ' + ops.fns.map(f=>f.label).join(', ');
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
    const r = await t.eval(()=>{ navigate('deptfn', 'socialmedia'); const soon = !!document.getElementById('deptSoon');
      navigate('deptreport'); const cards = document.querySelectorAll('.dept-report-card').length; navigate('dashboard'); return {soon, cards}; });
    if(!r.soon || !r.cards) throw new Error(JSON.stringify(r));
    return 'Social Media: coming soon · ' + r.cards + ' department cards';
  });

  await t.step('Setup › Department & Module Management draws every screen', async () => {
    const r = await t.eval(()=>{
      window.confirm = ()=>true; window.alert = ()=>{};
      const out = {};
      navigate('settings', 'deptarch'); out.alias = settingsTab;
      out.cols = document.querySelectorAll('.da-col[data-dept]').length; out.lib = document.querySelectorAll('.da-lib .da-card').length;
      out.sections = document.querySelectorAll('#daSections .da-sec').length;
      navigate('settings', 'deptmodules'); out.mod = !!document.getElementById('daModEditor');
      navigate('settings', 'deptperms'); out.perm = document.querySelectorAll('#daPermTable thead th').length;
      document.getElementById('daFeatures').click(); out.feat = document.querySelectorAll('#daPermTable thead th').length; window._daPermMode = 'simple';
      navigate('settings', 'deptmap'); out.map = document.querySelectorAll('#daMapTable input[data-fn]').length;
      navigate('settings', 'deptshare'); out.share = !!document.getElementById('daEnforceCard') && !!document.getElementById('daCrossCard');
      navigate('settings', 'deptpeople'); out.people = document.querySelectorAll('#daPeopleCard tr[data-member]').length;
      navigate('settings', 'depthistory'); out.hist = !!document.getElementById('daHistTable');
      out.cat = settingsVisibleCategories().some(c=>c.id === 'deptmodules' && c.tabs.length === 7);
      return out;
    });
    if(r.alias !== 'deptarrange' || r.cols < 8 || r.lib < 30 || r.sections < 4 || !r.mod || r.perm !== 11 || r.feat !== 17 || r.map < 100 || !r.share || r.people < 3 || !r.hist || !r.cat)
      throw new Error(JSON.stringify(r));
    return r.cols + ' departments, ' + r.lib + ' modules in the library, permissions 8 columns / 14 features';
  });

  await t.step('sharing CMS with Sales is a draft until published; then the server follows, and the old version is kept', async () => {
    const r = await t.eval(async ()=>{
      navigate('settings', 'deptshare');
      document.getElementById('daCrossDept').value = deptIdByName('Sales');
      document.getElementById('daCrossFn').value = 'cms';
      await daAddCross();
      return {draft: daHasDraft(), liveCross: (DB.config.deptArch.cross || []).length, banner: !!document.getElementById('daPublish')};
    });
    const before = zz(await (await as(ids.sana)).list('clients'));
    const p = await t.eval(async ()=>{ await daPublish(); const h = await sget('deptArchHistory', []);
      return {draft: daHasDraft(), cross: DB.config.deptArch.cross, version: DB.config.deptArch.version, hist: (h || []).length,
        audit: DB.auditLog.some(a=>a.recordId === 'deptArch' && /published/.test(a.action))}; });
    const after = zz(await (await as(ids.sana)).list('clients'));
    if(!r.draft || r.liveCross !== 0 || !r.banner || before !== 'One' || p.draft || !p.cross || p.cross.length !== 1 || p.version !== 2 || p.hist < 1 || !p.audit || after !== 'One, Two')
      throw new Error(JSON.stringify({r, before, p, after}));
    return 'draft: Sana still sees ' + before + ' · published (version ' + p.version + '): Sana sees ' + after;
  });

  await t.step('drag and drop: Campaign moved from Marketing to Sales; Sales reads campaigns, Marketing loses the module', async () => {
    const r = await t.eval(async ()=>{
      const mk = deptIdByName('Marketing'), sales = deptIdByName('Sales');
      navigate('settings', 'deptarrange');
      /* The same handler the board's drop calls, fed what a drag of the Campaign card carries. */
      window._daDrag = {type: 'mod', fn: 'campaign', from: mk};
      const ev = {preventDefault(){}, stopPropagation(){}, currentTarget: document.querySelector('.da-col[data-dept="' + sales + '"]'), ctrlKey: false, dataTransfer: {getData: ()=>''}};
      await daDropOnDept(ev, sales, 'lms');
      const w = daW();
      const order = DeptArch.departmentEntries(deptById(sales), daCfgOf(w)).map(e=>e.fn);
      const mkHas = DeptArch.departmentEntries(deptById(mk), daCfgOf(w)).some(e=>e.fn === 'campaign');
      await daPublish();
      return {order, mkHas};
    });
    const camp = await (await as(ids.sana)).list('campaigns');
    if(r.order.join(',') !== 'campaign,lms,rms' || r.mkHas || camp === null) throw new Error(JSON.stringify({r, camp: camp && camp.length}));
    return 'Sales: ' + r.order.join(' → ') + ' · campaigns open for Sana';
  });

  await t.step('a submodule switched off for Operations: Life Insurance stays shut on the page, CMS itself opens', async () => {
    await t.eval(async ()=>{ const ops = deptIdByName('Operations'); await daSubToggle(ops, 'cms', 'inslife', false); await daPublish(); });
    const {pg, ctx, errs} = await pageAs(ids.omkar);
    try {
      const r = await pg.evaluate(()=>({ins: deptPageOpen('inslife'), cms: deptPageOpen('cms'),
        inMenu: !!document.querySelector('.nav-fn[data-fnkey$="|cms"] .nav-sub2[onclick*="\'inslife\'"]')}));
      if(errs.length || r.ins || !r.cms || r.inMenu) throw new Error(JSON.stringify({r, errs}));
      return 'Life Insurance shut, not in the menu; CMS open';
    } finally { await ctx.close(); }
  });

  await t.step('somebody without Manage Permissions cannot change the configuration', async () => {
    const sana = await as(ids.sana);
    const w = await sana.api('PUT', '/api/storage/config', {patch: {kind: 'obj', set: {deptArch: {v: 2, enforce: false, modules: [], map: {}}}}});
    const h = await sana.api('PUT', '/api/storage/deptArchHistory', {value: '[]'});
    const r = await t.eval(async ()=>{ const c = await sget('config', {}); const hist = await sget('deptArchHistory', []);
      return {enforce: c.deptArch && c.deptArch.enforce, mods: c.deptArch && (c.deptArch.modules || []).length, hist: (hist || []).length}; });
    if(r.enforce !== true || !(r.mods > 30) || h.status !== 403 || r.hist < 1) throw new Error(JSON.stringify({w: w.status, h: h.status, r}));
    return 'config save ' + w.status + ' without the department configuration; history refused (' + h.status + ')';
  });

  await t.step('a published version restores into the draft', async () => {
    const r = await t.eval(async ()=>{ window._daHistory = null; navigate('settings', 'depthistory');
      window._daHistory = await sget('deptArchHistory', []); render();
      await daRestore(window._daHistory.length - 1);
      const restored = daHasDraft() && !(daW().cross || []).length; await daDiscard(); return {restored, draft: daHasDraft()}; });
    if(!r.restored || r.draft) throw new Error(JSON.stringify(r));
    return 'version 1 restored into the draft, then discarded';
  });

  await t.step('a department admin: Sana runs Sales\' setup — Sales only, and no other department\'s settings even with Manage Workflows', async () => {
    await t.eval(async (id)=>{
      const m = DB.team.find(x=>x.id === id); m.adminFlags = Object.assign({}, m.adminFlags, {manageWorkflows: true}); await save('team');
      await daSetDeptAdmin(deptIdByName('Sales'), id, true);
    }, ids.sana);
    const {pg, ctx, errs} = await pageAs(ids.sana);
    try {
      const r = await pg.evaluate(async ()=>{
        window.confirm = ()=>true; window.alert = ()=>{};
        const sales = deptIdByName('Sales'), ops = deptIdByName('Operations');
        const cat = (settingsVisibleCategories().find(c=>c.id === 'deptmodules') || {tabs: []}).tabs.map(x=>x[0]);
        const open = id=>{ const m = settingsTabMeta(id); return !!m && settingsTabOpenFor(m.id, m.flag); };
        const tabs = {lms: open('cfg_lms'), rms: open('cfg_rms'), cms: open('cfg_cms'), projects: open('cfg_projects'), company: open('company')};
        navigate('settings', 'deptarrange');
        const cols = Array.from(document.querySelectorAll('.da-col[data-dept]')).map(c=>c.getAttribute('data-dept'));
        const lib = !!document.querySelector('.da-lib');
        navigate('settings', 'cfg_cms'); const cmsTab = settingsTab;
        /* Switch RMS off for Sales, and try Operations too (refused on the page). */
        await daToggleModule(sales, 'rms');
        await daToggleModule(ops, 'cms');
        const mineBtn = (navigate('settings', 'deptarrange'), !!document.getElementById('daPublishMine'));
        await daPublishMine();
        return {cat, tabs, cols: cols.map(deptName), lib, cmsTab, mineBtn, sales, ops};
      });
      if(errs.length || r.cat.join(',') !== 'deptarrange,deptperms,deptpeople' || !r.tabs.lms || !r.tabs.rms || r.tabs.cms || r.tabs.projects || r.tabs.company
        || r.cols.join(',') !== 'Sales' || r.lib || r.cmsTab === 'cfg_cms' || !r.mineBtn) throw new Error(JSON.stringify({r, errs}));
      const live = await t.eval(async ()=>{ const c = await sget('config', {}); DB.config = c; const da = c.deptArch;
        const e = (d, f)=>((da.map[deptIdByName(d)] || {})[f]) || null;
        return {rmsOff: !!(e('Sales', 'rms') || {}).off, cmsOps: !!(e('Operations', 'cms') || {}).off, by: da.publishedBy, version: da.version}; });
      if(!live.rmsOff || live.cmsOps || live.by !== ids.sana) throw new Error(JSON.stringify(live));
      return 'Setup: Leads and Reviews settings, Arrangement/Permissions/People for Sales; Clients, Projects, Company shut; RMS switched off for Sales and published (version ' + live.version + ')';
    } finally { await ctx.close(); }
  });

  await t.step('the server holds a department admin to their own department', async () => {
    const before = await t.eval(async ()=>{ const c = await sget('config', {}); return c.deptArch; });
    const sales = before && Object.keys(before.map).find(d=>before.map[d].lms);
    const ops = Object.keys(before.map).find(d=>before.map[d].cms && d !== sales);
    const forged = JSON.parse(JSON.stringify(before));
    forged.map[sales].cms = {actions: ['view', 'edit']};            // a module Sales does not have
    forged.map[ops].cms = {actions: [], off: true};                 // another department
    forged.enforce = false; forged.deptAdmins = {}; forged.common = [];
    forged.map[sales].rms = {actions: ['view'], off: false};        // their own module: allowed
    forged.version = (before.version || 0) + 1;
    const w = await (await as(ids.sana)).api('PUT', '/api/storage/config', {patch: {kind: 'obj', set: {deptArch: forged}}});
    const after = await t.eval(async ()=>{ const c = await sget('config', {}); DB.config = c; deptInvalidate(); return c.deptArch; });
    const hist = await t.eval(async ()=>(await sget('deptArchHistory', [])).length);
    const ok = !after.map[sales].cms && !(after.map[ops].cms || {}).off && after.enforce === true && (after.deptAdmins[sales] || []).indexOf(ids.sana) >= 0
      && after.common.length && after.map[sales].rms.actions.join(',') === 'view' && !after.map[sales].rms.off;
    if(!ok) throw new Error(JSON.stringify({w: w.status, sales: after.map[sales], ops: after.map[ops].cms, enforce: after.enforce}));
    return 'own module narrowed to View; adding CMS, touching Operations, the switch, admins and common all dropped · ' + hist + ' versions in the history';
  });

  await t.step('switched off, nobody is limited by department; nothing was removed', async () => {
    await t.eval(async ()=>{ DB.config.deptArch = Object.assign({}, DB.config.deptArch, {enforce: false}); deptInvalidate(); await save('config'); });
    const n = zz(await (await as(ids.nobu)).list('clients'));
    const camp = await (await as(ids.sana)).list('campaigns');
    if(n !== 'One, Two' || camp === null) throw new Error(JSON.stringify({n, camp}));
    return 'Nobu sees ' + n + '; campaigns open again';
  });
});
