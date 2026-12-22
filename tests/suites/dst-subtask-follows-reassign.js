/* A SUB-TASK FOLLOWS ITS TASK WHEN THE TASK IS REASSIGNED (05-12-2026). Synthetic data only.
   Reported: a DST task reassigned to Shubham Seth, a sub-task on it, and the DJT showed the sub-task on
   Akash Seth's day. A sub-task copied the main task's Assign To when it was made and kept it.
   - reassigning a task moves its open sub-tasks to the new person; done ones stay with whoever did them
   - the DJT shows an open sub-task to the main task's current holder, even one saved before this fix
     with the earlier person on it (the data as it stands on the live server)
   - the server sends that sub-task to the new holder signed in as themselves (record scope "own") */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const ids = await t.eval(async ()=>{
    const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
    const now = new Date().toISOString(), today = hrToday(), y = addInterval(today, -1, 'Days');
    const mk = async (name) => {
      const m = {id: uid('USR'), name, email: name.toLowerCase().replace(/\W+/g, '.') + '@finowise.test', role, status: 'Active', designation: 'RM',
        department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'own',
        perms: {DST: {view: 1, create: 1, edit: 1}}, adminFlags: {}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team'); const r = await syncMemberAccount(m, {}); return {id: m.id, email: m.email, password: r.password};
    };
    const a = await mk('ZZ Akash Sub'), b = await mk('ZZ Shubham Sub');
    const base = {taskType: 'Check PAN Card', urgencyLevel: 'High', createdBy: currentUser, createdAt: now};
    const p1 = Object.assign({id: uid('DST'), assignTo: a.id, assignedDate: y, dueDate: addInterval(today, 4, 'Days'), overallStatus: 'In Progress', description: 'ZZ main one'}, base);
    const open1 = Object.assign({id: uid('DST'), parentTaskId: p1.id, assignTo: a.id, assignedDate: today, dueDate: today, overallStatus: 'In Progress', description: 'ZZ Need to apply PAN', taskTime: '13:00', taskEndTime: '13:30'}, base);
    const done1 = Object.assign({id: uid('DST'), parentTaskId: p1.id, assignTo: a.id, assignedDate: y, dueDate: y, overallStatus: 'Completed', completedAt: now, description: 'ZZ Collected documents'}, base);
    /* the live server's shape: the main task already with B, its sub-task still carrying A — and made by somebody else */
    const p2 = Object.assign({id: uid('DST'), assignTo: b.id, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ main two'}, base);
    const stale = Object.assign({id: uid('DST'), parentTaskId: p2.id, assignTo: a.id, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ Stale sub-task', taskTime: '15:00', taskEndTime: '15:30'}, base);
    DB.tasks.push(p1, open1, done1, p2, stale); await save('tasks');
    return {a, b, p1: p1.id, open1: open1.id, done1: done1.id, stale: stale.id, today, y};
  });
  const djt = (userId, date) => t.eval(async ({userId, date})=>djtWork(date, userId).filter(w=>w.source === 'DST').map(w=>w.title), {userId, date});

  await t.step('a sub-task saved with the earlier person shows on the main task\'s holder\'s DJT', async () => {
    const forB = await djt(ids.b.id, ids.today), forA = await djt(ids.a.id, ids.today);
    if(!forB.includes('ZZ Stale sub-task')) throw new Error('not on the holder\'s DJT: ' + JSON.stringify(forB));
    if(forA.includes('ZZ Stale sub-task')) throw new Error('still on the earlier person\'s DJT');
    return 'on ZZ Shubham Sub\'s day, not on ZZ Akash Sub\'s';
  });

  await t.step('reassigning the task moves its open sub-tasks, and leaves the done one with who did it', async () => {
    const r = await t.eval(async ({p1, b, open1, done1})=>{
      /* Since 22-12-2026 a task given to somebody else waits for them to approve it (task-approvals.js, its own
         suite). This step is about the sub-tasks following the hand-over, so it is made as it was before:
         the approval is switched off in this page's memory only, for this one save. */
      DB.config.taskAcceptanceOff = true;
      navigate('dst', 'edit:' + p1); await new Promise(z=>setTimeout(z, 250));
      document.getElementById('f_assignTo').value = b;
      try { await saveTaskForm('edit:' + p1, false); await new Promise(z=>setTimeout(z, 300)); } finally { delete DB.config.taskAcceptanceOff; }
      const srv = await sget('tasks', []);
      const s = id => srv.find(x=>x.id === id) || {};
      const audit = (DB.auditLog || []).some(x=>x.recordId === p1 && x.action === 'Sub-Tasks Reassigned');
      return {main: s(p1).assignTo, open: s(open1).assignTo, done: s(done1).assignTo, hist: (s(open1).assignHistory || []).map(h=>h.to), audit};
    }, {p1: ids.p1, b: ids.b.id, open1: ids.open1, done1: ids.done1});
    if(r.main !== ids.b.id) throw new Error('the main task was not reassigned: ' + JSON.stringify(r));
    if(r.open !== ids.b.id) throw new Error('the open sub-task stayed with ' + r.open);
    if(r.done !== ids.a.id) throw new Error('the done sub-task moved to ' + r.done);
    if(!r.audit) throw new Error('no audit line');
    const forB = await djt(ids.b.id, ids.today), doneA = await djt(ids.a.id, ids.y);
    if(!forB.includes('ZZ Need to apply PAN')) throw new Error('not on the new holder\'s DJT');
    if(!doneA.includes('ZZ Collected documents')) throw new Error('the done sub-task left the earlier person\'s day');
    return 'open → new holder (on their DJT) · done stays on the earlier person\'s day · audited';
  });

  await t.step('signed in as the new holder (scope own), the server sends them the stale sub-task', async () => {
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
    await p.fill('#email', ids.b.email); await p.fill('#password', ids.b.password);
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    if(new URL(p.url()).pathname === '/set-password'){
      await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
      await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    }
    await p.waitForTimeout(3000);
    const r = await p.evaluate(async (stale)=>{
      const j = await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json();
      const rows = JSON.parse(j.value);
      return {has: rows.some(x=>x.id === stale), n: rows.length, djt: djtWork(hrToday(), currentUser).map(w=>w.title)};
    }, ids.stale);
    await ctx.close();
    if(!r.has) throw new Error('the server did not send it (' + r.n + ' tasks sent)');
    if(!r.djt.includes('ZZ Stale sub-task')) throw new Error('not on their own DJT: ' + JSON.stringify(r.djt));
    return 'sent (' + r.n + ' tasks) and on their own DJT';
  });
});
