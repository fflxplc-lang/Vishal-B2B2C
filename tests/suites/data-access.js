// Asked 22-12-2026: Setup › Team Member Data Access & Visibility. The admin picks a team member and grants
// them sight of chosen colleagues' DJT and performance data; those colleagues then appear in their reports
// and filters; nobody else's; revocable at any time. Two people signed in as themselves (scope "own").
// Synthetic data only.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const ids = await t.eval(async () => {
    const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
    const now = new Date().toISOString(), today = hrToday();
    const mk = async (name) => {
      const m = {id: uid('USR'), name, email: name.toLowerCase().replace(/\W+/g, '.') + '@finowise.test', role, status: 'Active', designation: 'RM',
        department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'own',
        perms: {DST: {view: 1, create: 1, edit: 1}, Reports: {view: 1}}, adminFlags: {}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team'); const r = await syncMemberAccount(m, {}); return {id: m.id, email: m.email, password: r.password};
    };
    const a = await mk('ZZ Viewer Access'), b = await mk('ZZ Seen Access'), c = await mk('ZZ Unseen Access');
    const task = (who, d) => ({id: uid('DST'), taskType: 'Check PAN Card', urgencyLevel: 'High', assignTo: who, assignedDate: today, dueDate: today,
      overallStatus: 'In Progress', description: d, createdBy: who, createdAt: now});
    const tb = task(b.id, 'ZZ task of the seen one'), tc = task(c.id, 'ZZ task of the unseen one');
    const sub = Object.assign(task(b.id, 'ZZ seen sub-task'), {parentTaskId: tb.id, taskTime: '11:00', taskEndTime: '11:30'});
    DB.tasks.push(tb, tc, sub); await save('tasks');
    return {a, b, c, tb: tb.id, tc: tc.id, today};
  });

  /* ZZ Viewer Access, signed in as themselves */
  const ctx = await t.page.context().browser().newContext({viewport: {width: 1500, height: 950}});
  const p = await ctx.newPage();
  p.on('dialog', d => d.accept());
  await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
  await p.fill('#email', ids.a.email); await p.fill('#password', ids.a.password);
  await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
  if(new URL(p.url()).pathname === '/set-password'){
    await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
  }
  await p.waitForFunction(() => typeof DB !== 'undefined' && DB.tasks && typeof daGrantedIds === 'function', null, {timeout: 60000});
  await p.waitForTimeout(800);
  const asViewer = () => p.evaluate(async ({b, c, tb, tc, today}) => {
    const srv = JSON.parse((await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json()).value);
    const djt = await fetch('/api/djt/rows?user=' + encodeURIComponent(b) + '&from=' + today + '&to=' + today, {headers: apiHeaders()});
    const djtC = await fetch('/api/djt/rows?user=' + encodeURIComponent(c) + '&from=' + today + '&to=' + today, {headers: apiHeaders()});
    const grants = JSON.parse((await (await fetch('/api/storage/dataAccess', {headers: apiHeaders()})).json()).value || '[]');
    navigate('reports'); const rep = visibleRecords(DB.tasks, x=>x.assignTo, x=>x.branch || '').map(x=>x.id);
    navigate('dst'); const dst = visibleRecords(DB.tasks, x=>x.assignTo, x=>x.branch || '').map(x=>x.id);
    navigate('djt');
    return {srvB: srv.some(x=>x.id === tb), srvC: srv.some(x=>x.id === tc), djt: djt.status, djtC: djtC.status,
      people: djtPeople().map(x=>x.id), repB: rep.includes(tb), dstB: dst.includes(tb), grants: grants.map(g=>g.viewerId)};
  }, {b: ids.b.id, c: ids.c.id, tb: ids.tb, tc: ids.tc, today: ids.today});

  await t.step('before any grant: only their own data — the server sends neither colleague\'s task, nor their DJT', async () => {
    const r = await asViewer();
    if(r.srvB || r.srvC) throw new Error('sent a colleague\'s task ' + JSON.stringify(r));
    if(r.djt !== 403 || r.djtC !== 403) throw new Error('DJT ' + r.djt + '/' + r.djtC);
    if(r.people.includes(ids.b.id)) throw new Error('colleague in the DJT picker');
    return 'nothing of ZZ Seen Access or ZZ Unseen Access; DJT refused';
  });

  await t.step('they cannot grant themselves access: the server refuses the write', async () => {
    const r = await p.evaluate(async b => {
      DB.dataAccess.push({id: uid('DAC'), viewerId: currentUser, memberIds: [b], grantedBy: currentUser, grantedAt: new Date().toISOString()});
      await save('dataAccess').catch(()=>{});
      return JSON.parse((await (await fetch('/api/storage/dataAccess', {headers: apiHeaders()})).json()).value || '[]').length;
    }, ids.b.id);
    const stored = await t.eval(async () => (await sget('dataAccess', [])).length);
    if(r || stored) throw new Error('a grant was stored: ' + r + '/' + stored);
    await p.evaluate(() => { DB.dataAccess = []; });
    return 'refused';
  });

  await t.step('the admin grants ZZ Viewer Access sight of ZZ Seen Access in Setup', async () => {
    const r = await t.eval(async ({a, b}) => {
      navigate('settings', 'dataaccess'); await new Promise(z=>setTimeout(z, 200));
      const sel = document.getElementById('daViewer'); sel.value = a; sel.dispatchEvent(new Event('change'));
      await new Promise(z=>setTimeout(z, 200));
      const box = document.querySelector('#daMembers input[data-da-m="' + b + '"]'); box.click();
      await daSaveCurrent(); await new Promise(z=>setTimeout(z, 300));
      const list = await sget('dataAccess', []);
      return {rows: list.map(g=>({v: g.viewerId, m: g.memberIds, h: (g.history || []).length})), table: (document.getElementById('daGrants') || {}).innerText || ''};
    }, {a: ids.a.id, b: ids.b.id});
    if(r.rows.length !== 1 || r.rows[0].v !== ids.a.id || r.rows[0].m.join() !== ids.b.id || r.rows[0].h !== 1) throw new Error(JSON.stringify(r.rows));
    if(r.table.indexOf('ZZ Seen Access') < 0) throw new Error('not in Access given');
    return 'saved, with its history; listed under Access given';
  });

  await t.step('without a reload: the granted colleague\'s data is theirs to read — DJT, picker, reports; the other\'s is not', async () => {
    await p.waitForFunction(b => daGrantedIds(currentUser).has(b), ids.b.id, {timeout: 30000}).catch(()=>{});
    await p.evaluate(async () => { await liveRefresh(['dataAccess']); await daCheckChanged(); });
    const r = await asViewer();
    if(!r.srvB || r.srvC) throw new Error('server ' + JSON.stringify(r));
    if(r.djt !== 200 || r.djtC !== 403) throw new Error('DJT ' + r.djt + '/' + r.djtC);
    if(!r.people.includes(ids.b.id) || r.people.includes(ids.c.id)) throw new Error('picker ' + JSON.stringify(r.people));
    if(!r.repB) throw new Error('not in the reports');
    if(r.dstB) throw new Error('it spilled into their own DST list');
    if(r.grants.join() !== ids.a.id) throw new Error('grants sent ' + JSON.stringify(r.grants));
    const day = await p.evaluate(async b => { djtPick(b); await new Promise(z=>setTimeout(z, 1500)); return document.getElementById('content').innerText; }, ids.b.id);
    if(day.indexOf('ZZ seen sub-task') < 0) throw new Error('the colleague\'s DJT day is empty');
    return 'sent, DJT 200 (other 403), in the picker, in Reports, not in their DST list; their own grant only';
  });

  await t.step('the access is to read only: a change to the colleague\'s task is refused', async () => {
    const r = await p.evaluate(async tb => {
      const x = DB.tasks.find(z=>z.id === tb); x.description = 'ZZ changed by the viewer'; await save('tasks').catch(()=>{});
      return 1; }, ids.tb);
    const srv = await t.eval(async id => (await sget('tasks', [])).find(x=>x.id === id).description, ids.tb);
    if(srv !== 'ZZ task of the seen one') throw new Error('changed: ' + srv);
    return 'unchanged on the server';
  });

  await t.step('revoked: back to only their own data', async () => {
    await t.eval(async a => { navigate('settings', 'dataaccess'); await daSave(a, [], true); }, ids.a.id);
    await p.evaluate(async () => { await liveRefresh(['dataAccess']); await daCheckChanged(); });
    const r = await asViewer();
    if(r.srvB || r.djt !== 403 || r.people.includes(ids.b.id) || r.repB) throw new Error(JSON.stringify(r));
    return 'nothing of the colleague again';
  });
  await ctx.close();
});
