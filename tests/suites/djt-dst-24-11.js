/* CHANGES 24-11-2026 — DJT CARRY ALL FORWARD, DST SUB-TASK SLOTS, NO DOUBLE ENTRIES.

   1. "7 jobs did not get finished → Carry all forward" did nothing: the count took in DWT slots,
      which could not be carried. Every open job it counts now moves, and the person is told so.
   2. A sub-task has a start and an end time, and with a start time it is booked in DWT and DJT
      on its Date of Action.
   3. A DWT slot that raised a DST task showed twice in DJT and DWT; a double click on Save wrote
      a task (or sub-task, or slot) twice. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const setup = await t.eval(async ()=>{
    window._alerts = []; window.alert = m => window._alerts.push(String(m)); window.confirm = () => true;
    const today = new Date().toISOString().slice(0, 10);
    const y = addInterval(today, -1, 'Days');
    const now = new Date(Date.now() - 86400000 * 3).toISOString();
    DB.workActivities.push(
      {id: 'WA-ZZ1', userId: currentUser, date: y, days: [new Date(y + 'T00:00:00').getDay()], repeatWeekly: false, title: 'ZZ one-off slot', activityType: 'Admin', plannedStart: '10:00', plannedEnd: '11:00', addToDjt: true, status: 'Planned', createdAt: now, sourceType: 'manual'},
      {id: 'WA-ZZ2', userId: currentUser, date: addInterval(y, -14, 'Days'), days: [0,1,2,3,4,5,6], repeatWeekly: true, title: 'ZZ daily slot', activityType: 'Admin', plannedStart: '09:00', plannedEnd: '09:30', addToDjt: true, status: 'Planned', createdAt: now, sourceType: 'manual'});
    await save('workActivities');
    /* 03-12-2026: only sub-tasks are on the DJT, so the open job is a sub-task of yesterday */
    DB.tasks.push({id: 'DST-ZZC0', taskType: 'Other', description: 'ZZ parent of yesterday', assignTo: currentUser, assignedBy: currentUser, assignedDate: y, dueDate: y, overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: now},
      {id: 'DST-ZZC1', taskType: 'Other', parentTaskId: 'DST-ZZC0', description: 'ZZ task due yesterday', assignTo: currentUser, assignedDate: y, dueDate: y, taskTime: '14:00', taskEndTime: '14:30', overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: now});
    await save('tasks');
    window._djt = {date: today, userId: currentUser};
    navigate('djt');
    await new Promise(z=>setTimeout(z, 200));
    const bar = (document.querySelector('.djt-carryall') || {}).textContent || '';
    return {today, y, bar};
  });

  await t.step('the carry bar counts what can move — the DST task and both DWT slots', async () => {
    if(!/3 jobs did not get finished/.test(setup.bar)) throw new Error('bar: ' + setup.bar);
    return setup.bar.replace(/\s+/g, ' ').trim();
  });

  await t.step('Carry all forward moves all three, keeps the daily slot repeating, and says so', async () => {
    const r = await t.eval(async ({today, y})=>{
      await djtCarryAll(y, today);
      const ys = djtWork(y, currentUser).filter(w=>!w.done && !w.cancelled).map(w=>w.title);
      const ts = djtWork(today, currentUser).map(w=>w.title);
      const daily = DB.workActivities.find(a=>a.id === 'WA-ZZ2');
      const dayBefore = addInterval(y, -1, 'Days');
      return {ys, ts, msg: window._alerts.slice(-1)[0] || '', task: DB.tasks.find(x=>x.id === 'DST-ZZC1').dueDate,
        skip: daily.skipDates, stillBefore: dwtOccursOn(daily, dayBefore) && !(daily.skipDates || []).includes(dayBefore)};
    }, setup);
    if(r.ys.some(x=>/^ZZ/.test(x))) throw new Error('still open yesterday: ' + r.ys.join(', '));
    const todayZZ = r.ts.filter(x=>/^ZZ/.test(x));
    if(r.task !== setup.today) throw new Error('task due ' + r.task);
    if(todayZZ.filter(x=>x === 'ZZ one-off slot').length !== 1) throw new Error('one-off slot today: ' + todayZZ.join(', '));
    if(todayZZ.filter(x=>x === 'ZZ daily slot').length !== 1) throw new Error('daily slot today should be there once, not copied onto a day it repeats on: ' + todayZZ.join(', '));
    if(!/3 jobs carried forward/.test(r.msg)) throw new Error('message: ' + r.msg);
    if(!r.stillBefore) throw new Error('the daily slot stopped repeating');
    return r.msg.split('\n')[0] + ' · today: ' + todayZZ.join(', ');
  });

  await t.step('a second click on Carry all while it runs does nothing twice', async () => {
    const r = await t.eval(async ({today, y})=>{
      const before = DB.workActivities.length;
      DB.workActivities.push({id: 'WA-ZZ3', userId: currentUser, date: y, days: [new Date(y + 'T00:00:00').getDay()], repeatWeekly: false, title: 'ZZ twice slot', activityType: 'Admin', addToDjt: true, status: 'Planned', createdAt: new Date().toISOString(), sourceType: 'manual'});
      await save('workActivities');
      await Promise.all([djtCarryAll(y, today), djtCarryAll(y, today)]);
      return DB.workActivities.filter(a=>a.title === 'ZZ twice slot' && a.date === today).length;
    }, setup);
    if(r !== 1) throw new Error(r + ' copies');
    return 'one copy';
  });

  await t.step('a sub-task saved with 10:00–11:30 is booked in DWT and DJT on its date', async () => {
    const r = await t.eval(async ({today})=>{
      DB.tasks.push({id: 'DST-ZZP1', taskType: 'Other', description: 'ZZ parent', assignTo: currentUser, assignedBy: currentUser, assignedDate: today, dueDate: addInterval(today, 5, 'Days'), overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: new Date().toISOString()});
      await save('tasks');
      openSubTaskModal('DST-ZZP1');
      const labels = [...document.querySelectorAll('#modalBody label, .modal label')].map(l=>l.textContent.trim());
      document.getElementById('f_subDate').value = today;
      document.getElementById('f_subDesc').value = 'ZZ call the CA';
      document.getElementById('f_subTime').value = '11:30';
      document.getElementById('f_subEnd').value = '10:00';
      window._alerts = [];
      await saveSubTaskRow('DST-ZZP1');
      const refused = window._alerts.slice(-1)[0] || '';
      document.getElementById('f_subTime').value = '10:00';
      document.getElementById('f_subEnd').value = '11:30';
      await Promise.all([saveSubTaskRow('DST-ZZP1'), saveSubTaskRow('DST-ZZP1')]);
      const subs = DB.tasks.filter(x=>x.parentTaskId === 'DST-ZZP1' && !x.deletedAt);
      const blk = dwtBlocks(currentUser, weekDates(today)).filter(b=>b.id === 'src-dsts-' + (subs[0] || {}).id);
      const dj = djtWork(today, currentUser).filter(w=>w.title === 'ZZ call the CA');
      return {labels, refused, n: subs.length, sub: subs[0], blk, dj};
    }, setup);
    if(!r.labels.includes('Start Time*') || !r.labels.includes('End Time*')) throw new Error('labels: ' + r.labels.join(', '));
    if(!/end time must be after/.test(r.refused)) throw new Error('end before start was not refused: ' + r.refused);
    if(r.n !== 1) throw new Error(r.n + ' sub-tasks from a double click');
    if(r.sub.taskTime !== '10:00' || r.sub.taskEndTime !== '11:30') throw new Error('saved ' + r.sub.taskTime + '–' + r.sub.taskEndTime);
    if(r.blk.length !== 1 || r.blk[0].durationMin !== 90 || r.blk[0].plannedStart !== '10:00') throw new Error('DWT: ' + JSON.stringify(r.blk));
    if(r.dj.length !== 1 || r.dj[0].time !== '10:00–11:30') throw new Error('DJT: ' + JSON.stringify(r.dj));
    return 'DWT block 10:00 for 90 min · DJT ' + r.dj[0].time + ' · one sub-task from a double click';
  });

  await t.step('the sub-task table shows Start – End with both pickers', async () => {
    const r = await t.eval(async ()=>{
      navigate('dst', 'DST-ZZP1'); await new Promise(z=>setTimeout(z, 250));
      const sub = DB.tasks.find(x=>x.parentTaskId === 'DST-ZZP1');
      return {head: [...document.querySelectorAll('th')].some(th=>/Start – End/.test(th.textContent)),
        s: (document.getElementById('tt_' + sub.id) || {}).value, e: (document.getElementById('te_' + sub.id) || {}).value};
    });
    if(!r.head || r.s !== '10:00' || r.e !== '11:30') throw new Error(JSON.stringify(r));
    return 'Start – End · ' + r.s + ' – ' + r.e;
  });

  await t.step('a DWT slot that raised a DST task shows once in DJT and once in DWT', async () => {
    const r = await t.eval(async ({today})=>{
      const act = {id: 'WA-ZZD', userId: currentUser, date: today, days: [new Date(today + 'T00:00:00').getDay()], repeatWeekly: false, title: 'ZZ slot with task', activityType: 'Admin', plannedStart: '15:00', plannedEnd: '16:00', addToDjt: true, status: 'Planned', createdAt: new Date().toISOString(), sourceType: 'manual'};
      DB.workActivities.push(act);
      await save('workActivities');
      await dwtCreateServiceTask(act);
      const dj = djtWork(today, currentUser).filter(w=>w.title === 'ZZ slot with task').length;
      const dw = dwtBlocks(currentUser, weekDates(today)).filter(b=>b.title === 'ZZ slot with task' || (b.sourceId === act.dstTaskId)).length;
      return {dj, dw, task: !!act.dstTaskId};
    }, setup);
    if(!r.task) throw new Error('no task raised');
    if(r.dj !== 1 || r.dw !== 1) throw new Error('DJT ' + r.dj + ', DWT ' + r.dw);
    return 'DJT 1 · DWT 1';
  });

  await t.step('LMS, CMS and RMS lists carry a PAN column', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (id, name, pan, extra)=>{ const c = Object.assign({id, cmsName: name, pan, mobile: '98' + id.slice(-1).repeat(8), email: id.toLowerCase() + '@x.test', rmName: currentUser, branch: 'Varanasi', clientCategory: 'Alpha', createdAt: now}, extra || {}); initState('CMS', c); DB.clients.push(c); return c; };
      mk('CMS-ZZS1', 'ZZ SUNITA VERMA', 'abcpv1234k', {familyOrIndividual: 'Family'});
      mk('CMS-ZZS2', 'ZZ SUNITA VERMA', 'BXQPV9876L', {familyOrIndividual: 'Family', familyHeadLookup: 'CMS-ZZH1'});
      mk('CMS-ZZH1', 'ZZ RAKESH VERMA', 'AAAPV1111A', {familyOrIndividual: 'Family'});
      await save('clients');
      const l = {id: 'LMS-ZZS1', firstName: 'ZZ Sunita', lastName: 'Verma', pan: 'CQRPV5555M', mobile: '9811111111', assignedTo: currentUser, createdAt: now};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      const rv = {id: 'RMS-ZZS1', clientId: 'CMS-ZZS2', reviewType: 'Portfolio Review', meetingDate: '2026-12-01', assignTo: currentUser, createdAt: now}; initState('RMS', rv); DB.reviews.push(rv); await save('reviews');
      const wait = ms => new Promise(z=>setTimeout(z, ms));
      const read = async (view, table, needle) => {
        navigate(view); await wait(250);
        /* the first header row: CMS has a row of filter boxes under it (05-12-2026) */
        const heads = [...document.querySelectorAll('#' + table + ' thead tr:first-child th')].map(th=>th.textContent.replace(/[↕▲▼]/g, '').trim());
        const i = heads.findIndex(h=>/^PAN\b/.test(h));
        const row = [...document.querySelectorAll('#' + table + ' tbody tr')].find(tr=>tr.textContent.includes(needle));
        return {i, cell: row && i >= 0 ? row.children[i].textContent.trim() : null, cols: heads.length, cells: row ? row.children.length : 0};
      };
      return {lms: await read('lms', 'lmsTable', 'ZZ Sunita'), cms: await read('cms', 'cmsTable', 'CMS-ZZS1'), rms: await read('rms', 'rmsTable', 'RMS-ZZS1')};
    });
    for(const [k, want] of [['lms', 'CQRPV5555M'], ['cms', 'ABCPV1234K'], ['rms', 'BXQPV9876L']]){
      const x = r[k];
      if(x.i < 0 || x.cell !== want || x.cols !== x.cells) throw new Error(k + ': ' + JSON.stringify(x));
    }
    return 'LMS ' + r.lms.cell + ' · CMS ' + r.cms.cell + ' · RMS ' + r.rms.cell;
  });

  await t.step('the eye on a client in the Create DST picker shows PAN, mobile, email and family', async () => {
    const r = await t.eval(async ()=>{
      const wait = ms => new Promise(z=>setTimeout(z, ms));
      openTaskForm(); await wait(350);
      const box = [...document.querySelectorAll('.pick-input')].find(b=>/client/i.test(b.getAttribute('aria-label') || '') || /clientId/.test(b.id));
      if(!box) return {err: 'no client picker: ' + [...document.querySelectorAll('.pick-input')].map(b=>b.id).join(',')};
      const id = box.id.replace(/^pickbox_/, '');
      box.focus(); box.value = 'ZZ SUNITA'; pickType(id, 'ZZ SUNITA'); await wait(50);
      const rows = [...document.querySelectorAll('#picklist_' + id + ' .pick-row')];
      const eyes = rows.map(rw=>!!rw.querySelector('.pick-eye'));
      const second = rows.find(rw=>rw.dataset.value === 'CMS-ZZS2');
      second.querySelector('.pick-eye').dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}));
      await wait(30);
      const peek = second.nextElementSibling;
      const text = peek && peek.classList.contains('pick-peek') ? peek.textContent.replace(/\s+/g, ' ').trim() : '';
      const hidden = document.getElementById(id).value;
      const listOpen = document.getElementById('picklist_' + id).classList.contains('open');
      return {n: rows.length, eyes, text, hidden, listOpen};
    });
    if(r.err) throw new Error(r.err);
    if(r.n < 2 || r.eyes.some(x=>!x)) throw new Error('eyes: ' + JSON.stringify(r));
    for(const want of ['BXQPV9876L', '9822222222', 'cms-zzs2@x.test', 'ZZ RAKESH VERMA family']) if(!r.text.includes(want)) throw new Error('missing ' + want + ' in: ' + r.text);
    if(r.hidden) throw new Error('the eye picked the client');
    if(!r.listOpen) throw new Error('the list closed');
    return r.text;
  });

  await t.step('03-12: a main task is not in DWT or DJT, its sub-task is; a sub-task needs a start and an end time', async () => {
    const r = await t.eval(async ({today})=>{
      DB.tasks.push({id: 'DST-ZZM1', taskType: 'Query Resolution', description: 'ZZ main only', assignTo: currentUser, assignedDate: today, dueDate: today, taskTime: '15:00', overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: new Date().toISOString()},
        {id: 'DST-ZZM1-S', taskType: 'Query Resolution', parentTaskId: 'DST-ZZM1', description: 'ZZ the sub-task', assignTo: currentUser, assignedDate: today, dueDate: today, taskTime: '15:00', taskEndTime: '15:30', overallStatus: 'Not Started', createdAt: new Date().toISOString()});
      await save('tasks');
      const dwt = dwtBlocks(currentUser, weekDates(today)).map(b=>b.id);
      const djt = djtWork(today, currentUser).map(w=>w.sourceId);
      openSubTaskModal('DST-ZZM1');
      document.getElementById('f_subDate').value = today;
      document.getElementById('f_subDesc').value = 'ZZ no end';
      document.getElementById('f_subTime').value = '16:00'; document.getElementById('f_subEnd').value = '';
      window._alerts = [];
      await saveSubTaskRow('DST-ZZM1');
      const noEnd = window._alerts.slice(-1)[0] || '';
      document.getElementById('f_subTime').value = ''; document.getElementById('f_subEnd').value = '';
      await saveSubTaskRow('DST-ZZM1');
      const noTimes = window._alerts.slice(-1)[0] || '';
      closeModal();
      await dstSetSubTaskTime('DST-ZZM1-S', '', 'end');
      const cleared = window._alerts.slice(-1)[0] || '';
      const sub = DB.tasks.find(x=>x.id === 'DST-ZZM1-S');
      return {mainDwt: dwt.includes('src-dst-DST-ZZM1'), subDwt: dwt.includes('src-dsts-DST-ZZM1-S'), mainDjt: djt.includes('DST-ZZM1'), subDjt: djt.includes('DST-ZZM1-S'),
        noEnd, noTimes, cleared, end: sub.taskEndTime, added: DB.tasks.filter(x=>x.parentTaskId === 'DST-ZZM1' && !x.deletedAt).length};
    }, setup);
    if(r.mainDwt || r.mainDjt || !r.subDwt || !r.subDjt) throw new Error(JSON.stringify(r));
    if(!/required/.test(r.noEnd) || !/required/.test(r.noTimes) || !/required/.test(r.cleared) || r.end !== '15:30' || r.added !== 1) throw new Error(JSON.stringify(r));
    return 'main task in neither; sub-task in both; no end / no times / clearing the end all refused';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
