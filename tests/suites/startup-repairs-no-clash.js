/* START-UP REPAIRS NEVER CLASH WITH ANYBODY (16-11-2026).

   Every signed-in browser runs the start-up repairs. The department one
   used to give a department it had to make a random id, so two browsers
   made two different "Operations" at once, each re-filed the whole team
   under its own, and every person on the team showed as a clash for
   everybody signed in ("26 changes clashed").

   Now: a department BOSS makes has an id from its name, so every browser
   makes the same one; a repair that meets somebody's newer save gives way
   without asking anybody; a missing master list re-files nobody. */
const {suite} = require('../lib/harness');

suite(async t => {
  const srvTeam = () => t.eval(async ()=>JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value || '[]'));

  await t.step('a department BOSS makes has the same id in every browser', async () => {
    const r = await t.eval(()=>({a: deptAutoId('Operations'), b: deptAutoId(' operations '), c: deptAutoId('Sales & IT')}));
    if(r.a !== 'DEP-OPERATIONS' || r.b !== r.a || r.c !== 'DEP-SALES-IT') throw new Error(JSON.stringify(r));
    return r.a + ', ' + r.c;
  });

  let ids;
  await t.step('people filed under a department the master list lost keep it: it is put back under their id, the same in every browser', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = name=>({id: uid('USR'), name, email: name.toLowerCase().replace(/\s+/g, '.') + '@finowise.test', role: DB.team[0].role, status: 'Active',
        departments: ['DEP-LOST-77'], department: 'ZZ Field Ops', perms: {}, adminFlags: {}, createdAt: now, documents: [], notes: []});
      const a = mk('ZZ Repair One'), b = mk('ZZ Repair Two');
      DB.team.push(a, b); await save('team');
      const snapT = JSON.stringify(DB.team), snapC = JSON.stringify(DB.config.departments || []);
      const run = async ()=>{ ssetQuiet = true; ssetYield = true; try { await healDepartments(); } finally { ssetQuiet = false; ssetYield = false; }
        return JSON.stringify({team: DB.team.filter(x=>x.id === a.id || x.id === b.id).map(x=>x.departments), master: deptAll().filter(d=>/Field Ops/.test(d.name)).map(d=>d.id)}); };
      const first = await run();
      DB.team = JSON.parse(snapT); DB.config.departments = JSON.parse(snapC);      // "another browser", same starting point
      const second = await run();
      return {a: a.id, b: b.id, first, second, conflicts: sync.conflicts.length, asked: !!document.getElementById('syncAsk')};
    });
    const f = JSON.parse(ids.first);
    if(ids.first !== ids.second) throw new Error('two browsers repaired differently: ' + ids.first + ' / ' + ids.second);
    if(f.team.some(d=>d.join() !== 'DEP-LOST-77') || f.master.join() !== 'DEP-LOST-77') throw new Error('not put back under their id: ' + ids.first);
    if(ids.conflicts || ids.asked) throw new Error('somebody was shown a clash');
    return 'ZZ Field Ops back on the list as DEP-LOST-77; both people still filed under it; identical twice';
  });

  await t.step('a repair that meets a colleague\'s newer save gives way — nothing asked, theirs kept', async () => {
    t.expectConsole(/409/);
    const r = await t.eval(async (ids)=>{
      window._zzBase = JSON.stringify(DB.team);
      // a colleague files ZZ Repair Two under Sales, a moment earlier
      const cur = JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value || '[]');
      const sales = deptIdByName('Sales') || deptAutoId('Sales');
      await fetch('/api/storage/team', {method: 'PUT', headers: Object.assign({}, apiHeaders(), {'Content-Type': 'application/json', 'X-Client-Id': 'colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id: ids.b, set: {departments: [sales]}}], removed: []}})});
      // this browser has not heard, and its start-up repair re-files the same person
      storeBaseSet('team', window._zzBase);
      DB.team.find(x=>x.id === ids.b).departments = ['DEP-REPAIR-GUESS'];
      ssetQuiet = true; ssetYield = true;
      try { await save('team'); } finally { ssetQuiet = false; ssetYield = false; }
      return {sales, local: DB.team.find(x=>x.id === ids.b).departments, conflicts: sync.conflicts.length, asked: !!document.getElementById('syncAsk')};
    }, ids);
    const s = (await srvTeam()).find(x=>x.id === ids.b);
    if(r.asked || r.conflicts) throw new Error('a person was asked about a repair');
    if(s.departments.join() !== r.sales) throw new Error('the repair overwrote the colleague: ' + s.departments);
    if(r.local.join() !== r.sales) throw new Error('this browser kept its guess: ' + r.local);
    return 'colleague\'s Sales kept on the server and on screen; nobody asked';
  });

  await t.step('a master list that did not arrive re-files nobody: it is rebuilt around the ids people carry', async () => {
    const r = await t.eval(async (ids)=>{
      const t0 = DB.team.find(x=>x.id === ids.a).departments.slice();
      const keep = DB.config.departments;
      DB.config.departments = [];
      try { await healDepartments(); } finally { DB.config.departments = keep; }
      return {before: t0, after: DB.team.find(x=>x.id === ids.a).departments};
    }, ids).catch(e=>({err: e.message}));
    if(r.err) throw new Error(r.err);
    if(r.after.join() !== r.before.join()) throw new Error('re-filed from an empty list: ' + r.before + ' → ' + r.after);
    return 'left as it was';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
