/* A SCREEN DOES NOT STAMP TASKS IT DID NOT TOUCH (19-11-2026).

   Reported: "1 change clashed" on a task nobody here worked on — field
   completedMarkedBy, two different people. Every save of the task list
   stamped "completed by" on every completed task that lacked it, so a
   colleague's freshly completed task got this person's name the next time
   they saved any task. Now only this screen's own changes are stamped, the
   server fills a completion itself, and write-once fields never clash. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;
  const srvTask = id => t.eval(async id=>JSON.parse((await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json()).value).find(x=>x.id === id), id);

  await t.step('two tasks: "Share CIF Forms" (a colleague\'s) and one of this person\'s', async () => {
    ids = await t.eval(async ()=>{
      const today = new Date().toISOString().slice(0, 10);
      const other = DB.team.find(x=>x.id !== currentUser && !x.deletedAt) || {id: 'USR-ZZOTHER'};
      const mk = (title, to)=>({id: uid('DST'), taskType: title, assignTo: to, assignedBy: currentUser, createdBy: currentUser, assignedDate: today, dueDate: today, urgencyLevel: 'Medium', overallStatus: 'Assigned'});
      const a = mk('ZZ Share CIF Forms to PRADEEP PATEKAR', other.id), b = mk('ZZ My Own Task', currentUser);
      DB.tasks.push(a, b); await save('tasks');
      window._zzLive = window.liveFlush; window.liveFlush = ()=>{};
      return {a: a.id, b: b.id, other: other.id};
    });
    return 'made';
  });

  await t.step('the colleague completes theirs (their save says nothing of who); this screen hears it, then saves its own task', async () => {
    await t.eval(async ids=>{
      await fetch('/api/storage/tasks', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.a, set: {overallStatus: 'Completed'}, unset: [], base: {overallStatus: 'Assigned'}, baseHas: ['overallStatus']}]}})});
    }, ids);
    const r = await t.eval(async ids=>{
      await liveRefresh(['tasks']);
      const puts = [];
      const real = window.fetch;
      window.fetch = function(u, o){ if(o && o.method === 'PUT' && /\/api\/storage\/tasks$/.test(String(u))) puts.push(String(o.body)); return real.apply(this, arguments); };
      try { DB.tasks.find(x=>x.id === ids.b).description = 'zz my note'; await save('tasks'); } finally { window.fetch = real; }
      await new Promise(z=>setTimeout(z, 300));
      return {touched: puts.some(b=>b.indexOf(ids.a) >= 0), clashes: sync.conflicts.length, mine: !!DB.tasks.find(x=>x.id === ids.b)};
    }, ids);
    const a = await srvTask(ids.a), b = await srvTask(ids.b);
    const bad = [];
    if(r.touched) bad.push('this screen sent the colleague\'s task');
    if(r.clashes) bad.push(r.clashes + ' clash(es)');
    if(!a.completedBy || !a.completedAt) bad.push('the completion was not filled in: ' + JSON.stringify({by: a.completedBy, at: a.completedAt}));
    if(b.description !== 'zz my note') bad.push('this person\'s change was not saved');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'own task saved; the colleague\'s task not sent; its completion filled in by the server; no clash';
  });

  await t.step('a colleague reassigns their task: this screen does not write the hand-over in its own name', async () => {
    await t.eval(async ids=>{
      const now = JSON.parse((await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json()).value).find(x=>x.id === ids.a);
      const h = (now.assignHistory || []).concat([{at: new Date().toISOString(), by: 'USR-ZZCOLLEAGUE', from: now.assignTo, to: 'USR-ZZNEWOWNER'}]);
      await fetch('/api/storage/tasks', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: ids.a, set: {assignTo: 'USR-ZZNEWOWNER'}, unset: [], base: {assignTo: now.assignTo}, baseHas: ['assignTo']}]}})});
      /* this screen hears only the owner change, not the history (a read caught in between) */
      await liveRefresh(['tasks']);
      const L = DB.tasks.find(x=>x.id === ids.a);
      storeBaseSet('tasks', JSON.stringify(DB.tasks));
      DB.tasks.find(x=>x.id === ids.b).description = 'zz my second note';
      await save('tasks');
    }, ids);
    const a = await srvTask(ids.a);
    const mineInHistory = (a.assignHistory || []).some(h=>h.to === 'USR-ZZNEWOWNER' && h.by && h.by !== 'USR-ZZCOLLEAGUE');
    if(mineInHistory) throw new Error('the hand-over was written in this person\'s name: ' + JSON.stringify(a.assignHistory));
    return 'the hand-over is not credited to this screen';
  });

  await t.step('write-once fields and field order never clash', async () => {
    const r = await t.eval(()=>{
      const res = syncAutoResolve([{id: 'T', field: 'completedMarkedBy', base: undefined, mine: 'USR-LZLVE0758', theirs: 'USR-BAGFA5776'}], 'tasks');
      return {ask: res.ask.length, told: res.auto.some(a=>a.told), v: (res.auto[0] || {}).value, same: syncSame({a: 1, b: {c: 2, d: 3}}, {b: {d: 3, c: 2}, a: 1})};
    });
    if(r.ask || r.told || r.v !== 'USR-BAGFA5776' || !r.same) throw new Error(JSON.stringify(r));
    return 'completedMarkedBy keeps the first; the same record in another field order is the same';
  });

  await t.step('a colleague\'s new record does not run the firm\'s automation rules a second time from this screen', async () => {
    const r = await t.eval(async ()=>{
      openAutomationBuilder();
      Object.assign(window._autoDraft, {name: 'ZZ task on a big entry', description: 'test', active: true, module: 'Business', trigger: {type: 'Record Created', stage: '', field: ''},
        conditions: [{field: 'amount', op: 'greater_than', value: '100'}], logic: 'AND',
        actions: [{type: 'task', taskType: (cfgLabels('dst.taskTypes')[0] || 'Other'), assignTo: 'owner', dueDays: '1', description: 'ZZ raised by the rule', onFail: 'stop'}]});
      await saveAutomationRule(); closeModal();
      const count = () => DB.tasks.filter(x=>x.description === 'ZZ raised by the rule').length;
      /* the colleague's entry, made on their screen */
      await fetch('/api/storage/businessEntries', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders(), {'X-Client-Id': 'zz-colleague'}),
        body: JSON.stringify({patch: {kind: 'rows', adds: [{id: 'ZZBIZ-COLL', amount: 5000, remarks: 'theirs'}], changes: [], removed: []}})});
      await liveRefresh(['businessEntries']);
      const before = count();
      DB.businessEntries.push({id: 'ZZBIZ-MINE', amount: 7000, remarks: 'mine'});
      await save('businessEntries');
      await new Promise(z=>setTimeout(z, 300));
      const tasks = DB.tasks.filter(x=>x.description === 'ZZ raised by the rule').map(x=>x.businessEntryId || x.recordId || x.sourceId || '');
      return {before, after: count(), tasks};
    });
    if(r.after - r.before !== 1) throw new Error('the rule ran ' + (r.after - r.before) + ' time(s) for one new entry here: ' + JSON.stringify(r));
    return 'one task, for this screen\'s own entry; none for the colleague\'s';
  });

  await t.step('nothing went wrong on the page', async () => {
    await t.eval(()=>{ if(window._zzLive) window.liveFlush = window._zzLive; });
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
