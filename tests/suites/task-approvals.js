// Asked 22-12-2026: a task given to another team member waits in their Task Approval Queue (top bar, left of
// Approvals) until they Approve (it becomes theirs; the hand-over is in the task's history) or Reject with a
// reason (it stays with — goes back to — the assigner, with the reason). Every request and decision is kept.
// Two people signed in as themselves; the recipient has record scope "own", so the server must send them
// what waits on them and let them take it. Synthetic data only.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const ids = await t.eval(async () => {
    const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
    const now = new Date().toISOString(), today = hrToday();
    const m = {id: uid('USR'), name: 'ZZ Taker Approval', email: 'zz.taker.approval@finowise.test', role, status: 'Active', designation: 'RM',
      department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'own',
      perms: {DST: {view: 1, create: 1, edit: 1}}, adminFlags: {}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
    DB.team.push(m); await save('team'); const acct = await syncMemberAccount(m, {});
    const mk = (desc) => ({id: uid('DST'), taskType: 'Check PAN Card', urgencyLevel: 'High', assignTo: currentUser, assignedDate: today,
      dueDate: addInterval(today, 3, 'Days'), overallStatus: 'Not Started', description: desc, createdBy: currentUser, createdAt: now});
    const t1 = mk('ZZ approve me'), t2 = mk('ZZ reject me'), t3 = mk('ZZ withdraw me');
    const s1 = {id: uid('DST'), parentTaskId: t1.id, taskType: 'Check PAN Card', assignTo: currentUser, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ sub one', createdBy: currentUser, createdAt: now};
    DB.tasks.push(t1, t2, t3, s1); await save('tasks');
    window.alert = x => { (window._zzAlerts = window._zzAlerts || []).push(String(x)); };
    window.confirm = () => true;
    return {me: currentUser, b: {id: m.id, email: m.email, password: acct.password}, t1: t1.id, t2: t2.id, t3: t3.id, s1: s1.id};
  });
  const srv = (key, id) => t.eval(async ([k, id]) => (await sget(k, [])).find(x => x.id === id) || null, [key, id]);
  const reqFor = taskId => t.eval(async id => (await sget('taskApprovals', [])).filter(x => x.taskId === id), taskId);

  await t.step('reassigning a task through the Edit Task form sends it for approval; it stays with the assigner meanwhile', async () => {
    await t.eval(async ({t1, b}) => {
      navigate('dst', 'edit:' + t1); await new Promise(z => setTimeout(z, 250));
      document.getElementById('f_assignTo').value = b;
      await saveTaskForm('edit:' + t1, false); await new Promise(z => setTimeout(z, 400));
    }, {t1: ids.t1, b: ids.b.id});
    const task = await srv('tasks', ids.t1), sub = await srv('tasks', ids.s1), reqs = await reqFor(ids.t1);
    if(task.assignTo !== ids.me || !task.pendingAssign || task.pendingAssign.to !== ids.b.id) throw new Error('task ' + JSON.stringify({assignTo: task.assignTo, p: task.pendingAssign}));
    if(sub.assignTo !== ids.me || !sub.pendingAssign) throw new Error('sub-task did not wait with it: ' + sub.assignTo);
    if(reqs.length !== 1 || reqs[0].status !== 'Pending' || reqs[0].from !== ids.me || reqs[0].to !== ids.b.id || reqs[0].description !== 'ZZ approve me') throw new Error('request ' + JSON.stringify(reqs));
    const note = await t.eval(async b => (await sget('notifications', [])).some(n => n.userId === b && n.kind === 'task-approval'), ids.b.id);
    if(!note) throw new Error('the recipient was not told');
    const badge = await t.eval(id => { navigate('dst'); return document.getElementById('content').innerText.indexOf('Waiting for ZZ Taker Approval to approve') >= 0; }, ids.t1);
    if(!badge) throw new Error('the DST list does not say it is waiting');
    return 'held with the assigner, sub-task with it, request Pending, recipient notified';
  });

  await t.step('a new task given straight away is held too; one given to yourself, or made by BOSS itself, is not', async () => {
    const r = await t.eval(async b => {
      const today = hrToday(), now = new Date().toISOString();
      const nw = {id: uid('DST'), taskType: 'Check PAN Card', assignTo: b, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ new via form', createdBy: currentUser, createdAt: now};
      const self = {id: uid('DST'), taskType: 'Check PAN Card', assignTo: currentUser, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ to myself', createdBy: currentUser, createdAt: now};
      DB.tasks.push(nw, self); ssetFormHeader = 'dst'; try { await save('tasks'); } finally { ssetFormHeader = ''; }
      const auto = {id: uid('DST'), taskType: 'Check PAN Card', assignTo: b, assignedDate: today, dueDate: today, overallStatus: 'Not Started', description: 'ZZ made by an automation', createdAt: now};
      DB.tasks.push(auto); await save('tasks');
      const s = await sget('tasks', []), q = await sget('taskApprovals', []);
      const g = id => s.find(x => x.id === id) || {};
      return {nw: g(nw.id).assignTo, nwReq: q.filter(x => x.taskId === nw.id).length, self: g(self.id).assignTo, selfReq: q.filter(x => x.taskId === self.id).length,
        auto: g(auto.id).assignTo, autoReq: q.filter(x => x.taskId === auto.id).length, me: currentUser, nwId: nw.id};
    }, ids.b.id);
    if(r.nw !== r.me || r.nwReq !== 1) throw new Error('new task: ' + JSON.stringify(r));
    if(r.self !== r.me || r.selfReq) throw new Error('to myself was held');
    if(r.auto !== ids.b.id || r.autoReq) throw new Error('an automation\'s task was held');
    ids.nw = r.nwId;
    return 'new → held; to myself and by BOSS itself → not held';
  });

  /* the recipient, signed in as themselves (scope own), in a browser of their own */
  const ctx = await t.page.context().browser().newContext({viewport: {width: 1500, height: 950}});
  const p = await ctx.newPage();
  p.on('dialog', d => d.accept());
  await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
  await p.fill('#email', ids.b.email); await p.fill('#password', ids.b.password);
  await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
  if(new URL(p.url()).pathname === '/set-password'){
    await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
  }
  await p.waitForFunction(() => typeof DB !== 'undefined' && DB.tasks && document.getElementById('taTopBtn'), null, {timeout: 60000});
  await p.waitForTimeout(800);

  await t.step('the recipient sees Task Approvals left of Approvals, with the count, and the queue lists both', async () => {
    const r = await p.evaluate(() => {
      const ta = document.getElementById('taTopBtn'), ap = document.getElementById('apTopBtn');
      const left = ta && ap && (ta.compareDocumentPosition(ap) & Node.DOCUMENT_POSITION_FOLLOWING) && ta.nextElementSibling === ap;
      navigate('taskapprovals');
      return {left: !!left, count: (ta.querySelector('.ap-top-n') || {}).textContent, rows: [...document.querySelectorAll('#taTable tr[data-ta]')].length,
        txt: document.getElementById('content').innerText};
    });
    if(!r.left) throw new Error('not just left of Approvals');
    if(r.count !== '2' || r.rows !== 2 || r.txt.indexOf('ZZ approve me') < 0) throw new Error(JSON.stringify(r).slice(0, 300));
    return 'button left of Approvals, 2 waiting';
  });

  await t.step('Approve: the task and its waiting sub-task become the recipient\'s; the hand-over is in its history as given by the assigner', async () => {
    const rid = (await reqFor(ids.t1))[0].id;
    await p.click('[data-ta-approve="' + rid + '"]');
    await p.waitForTimeout(800);
    const task = await srv('tasks', ids.t1), sub = await srv('tasks', ids.s1), req = (await reqFor(ids.t1))[0];
    if(task.assignTo !== ids.b.id || task.pendingAssign) throw new Error('task ' + JSON.stringify({a: task.assignTo, p: task.pendingAssign}));
    if(sub.assignTo !== ids.b.id || sub.pendingAssign) throw new Error('sub-task ' + sub.assignTo);
    const last = task.assignHistory[task.assignHistory.length - 1];
    if(!last.accepted || last.by !== ids.me || last.to !== ids.b.id) throw new Error('history ' + JSON.stringify(last));
    if(req.status !== 'Approved' || req.decidedBy !== ids.b.id || !req.decidedAt) throw new Error('request ' + JSON.stringify(req));
    const told = await t.eval(async me => (await sget('notifications', [])).some(n => n.userId === me && /Task accepted/.test(n.title)), ids.me);
    if(!told) throw new Error('the assigner was not told');
    return 'theirs now, sub-task too; history says given by the assigner; assigner told';
  });

  await t.step('Reject needs a reason; with one, the task stays with the assigner carrying it', async () => {
    const rid = (await reqFor(ids.nw))[0].id;
    await p.click('[data-ta-reject="' + rid + '"]');
    await p.waitForSelector('#taRejectGo');
    await p.click('#taRejectGo');
    await p.waitForTimeout(300);
    const still = (await reqFor(ids.nw))[0].status;
    if(still !== 'Pending') throw new Error('rejected without a reason');
    await p.fill('#f_taReason', 'ZZ on leave that week');
    await p.click('#taRejectGo');
    await p.waitForTimeout(800);
    const task = await srv('tasks', ids.nw), req = (await reqFor(ids.nw))[0];
    if(task.assignTo !== ids.me || task.pendingAssign || !task.lastRejection || task.lastRejection.reason !== 'ZZ on leave that week') throw new Error('task ' + JSON.stringify(task).slice(0, 300));
    if(req.status !== 'Rejected' || req.reason !== 'ZZ on leave that week') throw new Error('request ' + JSON.stringify(req));
    const r = await t.eval(async id => { await liveRefresh(['tasks', 'taskApprovals', 'notifications']); navigate('dst');
      const list = document.getElementById('content').innerText; window._ta = {tab: 'sent'}; navigate('taskapprovals');
      return {list: list.indexOf('Rejected by ZZ Taker Approval') >= 0, sent: document.getElementById('content').innerText.indexOf('ZZ on leave that week') >= 0,
        told: DB.notifications.some(n => n.userId === currentUser && /Task rejected/.test(n.title) && /on leave/.test(n.body))}; }, ids.nw);
    if(!r.list || !r.sent || !r.told) throw new Error(JSON.stringify(r));
    return 'refused without a reason; with one: back with the assigner, reason on the task, in Sent by me, assigner told';
  });

  await t.step('the assigner withdraws a request still waiting; assigning again replaces an earlier one', async () => {
    await t.eval(async ({t3, b}) => {
      const x = DB.tasks.find(z => z.id === t3); x.assignTo = b; ssetFormHeader = 'dst:' + t3; try { await save('tasks'); } finally { ssetFormHeader = ''; }
    }, {t3: ids.t3, b: ids.b.id});
    const first = (await reqFor(ids.t3))[0];
    await t.eval(async ({t3, b}) => {         // given again (say, after changing the due date) while it waits
      const x = DB.tasks.find(z => z.id === t3); x.pendingAssign = null; delete x.pendingAssign; x.assignTo = b; ssetFormHeader = 'dst:' + t3; try { await save('tasks'); } finally { ssetFormHeader = ''; }
    }, {t3: ids.t3, b: ids.b.id});
    const two = await reqFor(ids.t3);
    const old = two.find(x => x.id === first.id), cur = two.find(x => x.id !== first.id);
    if(!old || old.status !== 'Superseded' || !cur || cur.status !== 'Pending') throw new Error(JSON.stringify(two.map(x => x.status)));
    await t.eval(async id => { await taWithdraw(id); }, cur.id);
    const task = await srv('tasks', ids.t3), after = (await reqFor(ids.t3)).find(x => x.id === cur.id);
    if(after.status !== 'Withdrawn' || task.pendingAssign || task.assignTo !== ids.me) throw new Error(JSON.stringify({s: after.status, t: task.assignTo, p: task.pendingAssign}));
    return 'Superseded, then Withdrawn; the task stays with the assigner';
  });

  await t.step('the history keeps every request: task, assigner, recipient, status, reason and times', async () => {
    const r = await p.evaluate(async () => { await liveRefresh(['taskApprovals']); window._ta = {tab: 'history'}; navigate('taskapprovals');
      return {rows: [...document.querySelectorAll('#taTable tr[data-ta]')].map(tr => tr.innerText.replace(/\s+/g, ' '))}; });
    const txt = r.rows.join(' | ');
    for(const w of ['Approved', 'Rejected', 'ZZ on leave that week', 'Withdrawn', 'Superseded']) if(txt.indexOf(w) < 0) throw new Error('history lacks ' + w + ': ' + txt.slice(0, 500));
    const page = await t.eval(id => { navigate('dst', id); return document.getElementById('content').innerText; }, ids.t1);
    if(!/approval history/i.test(page)) throw new Error('the task page has no approval history');
    return r.rows.length + ' rows for the recipient; the task page shows its own';
  });
  await ctx.close();
});
