/* ONE REVIEW PER CLIENT, TYPE AND DATE; A FILTER UNDER EVERY DST HEADING (19-11-2026). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);
  let ids;

  t.section('RMS — the same review on file several times is one review');

  await t.step('three copies of one client\'s review (same type and meeting date), a task and a link naming the copies', async () => {
    ids = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ CASSANDRA FERNANDES', rmName: currentUser, branch: 'Mumbai', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      const mk = (id, extra)=>Object.assign({id, clientId: c.id, reviewType: 'Portfolio Review', meetingDate: '2027-05-17', rmsStatus: 'typeOfMeeting', createdAt: '2026-11-10T10:00:00.000Z'}, extra);
      const a = mk('RMS-ZZDUPA', {agenda: 'ZZ Discuss the SIP top-up', updatedAt: '2026-11-11T10:00:00.000Z'});
      const b = mk('RMS-ZZDUPB', {updatedAt: '2026-11-18T10:00:00.000Z', meetingMode: 'Video'});
      const d = mk('RMS-ZZDUPC', {updatedAt: '2026-11-12T10:00:00.000Z'});
      const all = JSON.parse((await (await fetch('/api/storage/reviews', {headers: apiHeaders()})).json()).value || '[]').concat([a, b, d]);
      const put = (key, list) => fetch('/api/storage/' + key, {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json', 'X-CRM-Replace': '1'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
      await put('reviews', all);
      const tasks = JSON.parse((await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json()).value || '[]');
      await put('tasks', tasks.concat([{id: 'DST-ZZREV', taskType: 'Review prep', reviewId: 'RMS-ZZDUPA', clientId: c.id, assignTo: currentUser, overallStatus: 'Assigned'}]));
      const links = JSON.parse((await (await fetch('/api/storage/docLinks', {headers: apiHeaders()})).json()).value || '[]');
      await put('docLinks', links.concat([{id: 'DL-ZZREV', token: 'DOC-ZZREVLINK', type: 'CT', recordModule: 'RMS', recordId: 'RMS-ZZDUPC', status: 'Active'}]));
      return {c: c.id};
    });
    const n = (await srv('reviews')).filter(r=>r.clientId === ids.c && !r.deletedAt).length;
    if(n !== 3) throw new Error(n + ' on file');
    return '3 copies on file';
  });

  await t.step('merged: the most recently worked one stays, with every detail the copies had; what named a copy names it', async () => {
    const m = await t.eval(async ()=>(await (await fetch('/api/admin/merge-duplicate-reviews', {method: 'POST', headers: apiHeaders()})).json()));
    const rev = (await srv('reviews')).filter(r=>r.clientId === ids.c);
    const live = rev.filter(r=>!r.deletedAt), gone = rev.filter(r=>r.deletedAt);
    const task = (await srv('tasks')).find(x=>x.id === 'DST-ZZREV'), link = (await srv('docLinks')).find(x=>x.id === 'DL-ZZREV');
    const bad = [];
    if(m.merged !== 2) bad.push('merged ' + m.merged);
    if(live.length !== 1 || live[0].id !== 'RMS-ZZDUPB') bad.push('kept: ' + live.map(r=>r.id));
    if(live[0] && (live[0].agenda !== 'ZZ Discuss the SIP top-up' || live[0].meetingMode !== 'Video')) bad.push('details lost: ' + JSON.stringify(live[0]));
    if(gone.length !== 2 || gone.some(r=>r.mergedInto !== 'RMS-ZZDUPB')) bad.push('copies: ' + JSON.stringify(gone.map(r=>[r.id, r.mergedInto])));
    if(task.reviewId !== 'RMS-ZZDUPB' || link.recordId !== 'RMS-ZZDUPB') bad.push('references: task ' + task.reviewId + ', link ' + link.recordId);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'RMS-ZZDUPB stays, with the agenda from a copy; the task and the link point at it; 2 copies in the Recycle Bin';
  });

  await t.step('the RMS list shows the client once', async () => {
    const n = await t.eval(async cid=>{ await liveRefresh(['reviews']); return visibleRecords(DB.reviews, r=>r.assignTo, r=>r.branch).filter(r=>r.clientId === cid).length; }, ids.c);
    if(n !== 1) throw new Error(n + ' rows');
    return 'one row';
  });

  await t.step('the same review made again on a page is not added; one on another date is', async () => {
    const r = await t.eval(async cid=>{
      const dup = {id: uid('RMS'), clientId: cid, reviewType: 'Portfolio Review', meetingDate: '2027-05-17'}; initState('RMS', dup);
      DB.reviews.push(dup); await save('reviews'); await new Promise(z=>setTimeout(z, 500));
      const other = {id: uid('RMS'), clientId: cid, reviewType: 'Portfolio Review', meetingDate: '2027-11-17'}; initState('RMS', other);
      DB.reviews.push(other); await save('reviews'); await new Promise(z=>setTimeout(z, 300));
      return {dupOnPage: DB.reviews.some(x=>x.id === dup.id), dup: dup.id, other: other.id};
    }, ids.c);
    const live = (await srv('reviews')).filter(x=>x.clientId === ids.c && !x.deletedAt);
    if(live.some(x=>x.id === r.dup) || r.dupOnPage) throw new Error('the duplicate was added');
    if(!live.some(x=>x.id === r.other)) throw new Error('the review on another date was refused');
    return 'duplicate refused (and gone from the page); 17 Nov 2027 added';
  });

  await t.step('a merged copy restored from the Recycle Bin on purpose stays restored', async () => {
    await t.eval(async ()=>{
      const r = await fetch('/api/storage/reviews', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: 'RMS-ZZDUPA', set: {}, unset: ['deletedAt', 'deletedBy']}]}})});
      await fetch('/api/admin/merge-duplicate-reviews', {method: 'POST', headers: apiHeaders()});
    });
    const a = (await srv('reviews')).find(x=>x.id === 'RMS-ZZDUPA');
    if(a.deletedAt) throw new Error('merged away again');
    return 'kept as restored';
  });

  t.section('DST — a filter under every heading');

  await t.step('tasks of every kind', async () => {
    await t.eval(async ()=>{
      const today = new Date().toISOString().slice(0, 10), past = '2026-01-05';
      const c = DB.clients[0];
      const mk = (o)=>Object.assign({id: uid('DST'), taskType: 'ZZ Task', assignTo: currentUser, assignedBy: currentUser, assignedDate: today, dueDate: today, urgencyLevel: 'Medium', overallStatus: 'Assigned'}, o);
      const other = DB.team.find(x=>x.id !== currentUser && !x.deletedAt) || {id: currentUser};
      DB.tasks.push(mk({taskType: 'ZZ Nominee Update', description: 'zz update nominee in icici', clientId: c && c.id, urgencyLevel: 'High', overallStatus: 'In Progress'}),
        mk({taskType: 'ZZ Redemption Request', description: 'zz redeem 3 lakh', dueDate: past, urgencyLevel: 'Critical'}),
        mk({taskType: 'ZZ Query Resolution', overallStatus: 'Completed', taskTime: '16:00', assignTo: other.id}),
        mk({taskType: 'ZZ Statement', dueDate: ''}));
      /* on screen only: the server's own task rules (no past or missing due
         date) are not what this is about, and the filters read the screen */
      window._dstCol = {}; window._dstScope = 'all'; window._dstStatus = ''; window._dstDate = null;
      navigate('dst'); await new Promise(z=>setTimeout(z, 300));
    });
    return 'four ZZ tasks';
  });

  const rows = () => t.eval(()=>[...document.querySelectorAll('#dstTable tbody tr')].map(r=>r.innerText).filter(x=>/ZZ /.test(x)).map(x=>x.split('\n')[0].trim()));

  await t.step('every heading has its filter', async () => {
    const n = await t.eval(()=>[...document.querySelectorAll('#dstTable .dst-colf-row th')].filter(th=>th.querySelector('select, input[type=search]')).length);
    if(n !== 9) throw new Error(n + ' columns with a filter');
    return '9 filters, one per column (Task Time left the list on 03-12-2026)';
  });

  await t.step('typing in Task filters as you type, and the box keeps its focus', async () => {
    await t.page.click('#dstCol_task');
    await t.page.keyboard.type('redeem', {delay: 30});
    await t.wait(600);
    const r = await rows(), focus = await t.eval(()=>document.activeElement && document.activeElement.id);
    if(r.length !== 1 || !/Redemption/.test(r[0]) || focus !== 'dstCol_task') throw new Error(JSON.stringify({r, focus}));
    await t.eval(()=>{ window._dstCol = {}; render(); });
    return 'one row: ' + r[0];
  });

  await t.step('Status, Urgency, Due and Sub-tasks each narrow the list; together they combine; Clear brings everything back', async () => {
    const pick = async (k, v) => { await t.page.selectOption('#dstCol_' + k, v); await t.page.keyboard.press('Escape'); await t.wait(250); return rows(); };
    const status = await pick('status', 'Completed');
    await t.eval(()=>{ window._dstCol = {}; render(); });
    const urg = await pick('urg', 'Critical');
    await t.eval(()=>{ window._dstCol = {}; render(); });
    const overdue = await pick('due', 'overdue');
    await t.eval(()=>{ window._dstCol = {}; render(); });
    const nodue = await pick('due', 'none');
    await t.eval(()=>{ window._dstCol = {}; render(); });
    const time = await pick('urg', 'Critical');
    const both = await pick('status', 'Completed');
    await t.eval(()=>document.getElementById('dstColClear').click()); await t.wait(250);
    const all = await rows();
    const bad = [];
    if(status.length !== 1 || !/Query/.test(status[0])) bad.push('status ' + status);
    if(urg.length !== 1 || !/Redemption/.test(urg[0])) bad.push('urgency ' + urg);
    if(overdue.length !== 1 || !/Redemption/.test(overdue[0])) bad.push('overdue ' + overdue);
    if(nodue.length !== 1 || !/Statement/.test(nodue[0])) bad.push('no due ' + nodue);
    if(time.length !== 1 || both.length !== 0) bad.push('time ' + time + ' / combined ' + both);
    if(all.length !== 4) bad.push('after clear ' + all.length);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Completed → Query; Critical → Redemption; Overdue → Redemption; No due date → Statement; Critical + Completed → none; cleared → all 4';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
