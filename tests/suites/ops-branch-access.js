/* OPERATIONS WORKS ON EVERY CLIENT OF ITS BRANCH (changes 16-11-2026).

   Somebody in the Operations department sees and works on every client of
   their own branch — and the leads, reviews and tasks of that branch — in
   every module, whoever manages the client; nothing of another branch; no
   delete or export; their opening a client that is not theirs is written
   down. Somebody in another department with the same settings sees only
   their own, as before, and the switch in Setup turns it all off. */
const {suite} = require('../lib/harness');

suite(async t => {
  let ids;

  await t.step('an Operations person and a Sales person, both in Varanasi, both "own" scope, no module access', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const deptId = (typeof deptIdByName === 'function' && deptIdByName('Operations')) || null;
      let ops = deptId;
      if(!ops){
        DB.config.departments = (DB.config.departments || []).concat([{id: 'DEPT-ZZOPS', name: 'Operations', active: true}]);
        await save('config'); ops = deptIdByName('Operations');
      }
      let sales = deptIdByName('Sales');
      if(!sales){ DB.config.departments = (DB.config.departments || []).concat([{id: 'DEPT-ZZSAL', name: 'Sales', active: true}]); await save('config'); sales = deptIdByName('Sales'); }
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, dept)=>({id: uid('USR'), name, email: name.toLowerCase().replace(/\s+/g, '.') + '@finowise.test', role, status: 'Active', scope: 'own',
        branch: 'Varanasi', departments: [dept], perms: {}, adminFlags: {}, createdAt: now, documents: [], notes: []});
      const o = mk('ZZ Ops Person', ops), s = mk('ZZ Sales Person', sales), rm = mk('ZZ Other RM', sales);
      DB.team.push(o, s, rm); await save('team');
      const cl = (name, branch)=>{ const c = {id: uid('CMS'), cmsName: name, branch, rmName: rm.id, mobile: '98111' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0'), createdAt: now, createdBy: rm.id}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const v = cl('ZZ Varanasi Client', 'Varanasi'), m = cl('ZZ Mumbai Client', 'Mumbai');
      const l = {id: uid('LMS'), firstName: 'ZZ Varanasi', lastName: 'Lead', branch: 'Varanasi', assignedTo: rm.id, createdAt: now}; initState('LMS', l);
      const lm = {id: uid('LMS'), firstName: 'ZZ Mumbai', lastName: 'Lead', branch: 'Mumbai', assignedTo: rm.id, createdAt: now}; initState('LMS', lm);
      DB.leads.push(l, lm);
      await save('clients'); await save('leads');
      return {ops: o.id, sales: s.id, v, m, l: l.id, lm: lm.id};
    });
    return 'set up';
  });

  await t.step('the rule, checked as each person', async () => {
    const run = who => t.eval(async ({who, ids})=>{
      const was = currentUser; currentUser = who;
      try {
        const clients = visibleRecords(DB.clients, c=>c.rmName, c=>c.branch).map(c=>c.id);
        const leads = visibleRecords(DB.leads, l=>l.assignedTo, l=>l.branch).map(l=>l.id);
        return {seesV: clients.includes(ids.v), seesM: clients.includes(ids.m), leadV: leads.includes(ids.l), leadM: leads.includes(ids.lm),
          openV: recordOpenToMe('CMS', ids.v), openM: recordOpenToMe('CMS', ids.m),
          viewEdit: ['CMS', 'LMS', 'RMS', 'DST', 'Transactions'].every(m=>can(m, 'view') && can(m, 'edit')),
          del: can('CMS', 'delete'), exp: can('CMS', 'export'), setup: canAdmin('manageFields'),
          team: visibleRecords(DB.team.filter(x=>!x.deletedAt), x=>x.id, x=>x.branch).length};
      } finally { currentUser = was; }
    }, {who, ids});
    const o = await run(ids.ops), s = await run(ids.sales);
    const bad = [];
    if(!o.seesV || !o.leadV || !o.openV) bad.push('Operations does not get the Varanasi client and lead: ' + JSON.stringify(o));
    if(o.seesM || o.leadM || o.openM) bad.push('Operations reaches Mumbai');
    if(!o.viewEdit) bad.push('Operations is shut out of a client module');
    // Changes 17-11-2026: the branch's clients without restriction — delete and export too; Setup stays closed.
    if(!o.del || !o.exp || o.setup) bad.push('Operations: delete ' + o.del + ', export ' + o.exp + ', Setup ' + o.setup);
    if(o.team > 1) bad.push('the team list was widened for Operations');
    if(s.seesV || s.leadV || s.openV || s.viewEdit) bad.push('Sales got the branch too: ' + JSON.stringify(s));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Operations: Varanasi client and lead, view and edit in CMS, LMS, RMS, DST, Transactions; delete and export too; no Mumbai, no Setup. Sales: unchanged';
  });

  await t.step('Operations opening a client that is not theirs is written down', async () => {
    const r = await t.eval(async (ids)=>{
      const was = currentUser; currentUser = ids.ops;
      try { recordOpenToMe('CMS', ids.v); recordOpenToMe('CMS', ids.v); } finally { currentUser = was; }
      await new Promise(z=>setTimeout(z, 300));
      return DB.auditLog.filter(a=>a.recordId === ids.v && a.action === 'Viewed (Operations branch access)').length;
    }, ids);
    if(r !== 1) throw new Error(r + ' view record(s), expected one');
    return 'one line, however many times it is opened that day';
  });

  await t.step('the switch in Setup turns it off', async () => {
    const r = await t.eval(async (ids)=>{
      DB.settings = DB.settings || {};
      const prev = DB.settings['access.opsBranchWide'];
      DB.settings['access.opsBranchWide'] = {value: false};
      const was = currentUser; currentUser = ids.ops;
      let seen;
      try { seen = visibleRecords(DB.clients, c=>c.rmName, c=>c.branch).some(c=>c.id === ids.v); }
      finally { currentUser = was; if(prev === undefined) delete DB.settings['access.opsBranchWide']; else DB.settings['access.opsBranchWide'] = prev; }
      return seen;
    }, ids).catch(e=>'ERR ' + e.message);
    if(r === true) throw new Error('still sees the branch with the switch off');
    if(String(r).startsWith('ERR')) throw new Error(r);
    return 'off: back to their own scope';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
