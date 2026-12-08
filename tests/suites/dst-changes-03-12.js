/* DST changes from changes_03-12.docx. Synthetic data only.
   1 Assigned Date filled in automatically · 2 "Due Date (Do Date)" · 3 no Task Time on the main task ·
   4 sub-tasks never complete the main task · 5 Remarks under Overall Status ·
   6 "Days in which task completed" beside Total Days to Complete. */
const {suite} = require('../lib/harness');

suite(async t => {
  const today = await t.eval(()=>new Date().toISOString().slice(0, 10));

  await t.step('Create DST: Assigned Date is today already, Due Date reads "Due Date (Do Date)", no Task Time, Remarks under Overall Status, both day counts', async () => {
    const r = await t.eval(async ()=>{
      openDSTCreateForm();
      await new Promise(z=>setTimeout(z, 200));
      const c = document.getElementById('content');
      const label = id => { const el = document.getElementById(id); const f = el && el.closest('.field'); return f ? f.querySelector('label').textContent.replace(/\*/g, '').trim() : ''; };
      const order = [...c.querySelectorAll('[id^="f_"]')].map(x=>x.id);
      const dd = document.getElementById('f_dueDate');
      dd.value = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
      dd.dispatchEvent(new Event('change', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 50));
      const liveTotal = document.getElementById('dstTotalDays').value;
      const side = document.getElementById('dstTotalDays').getBoundingClientRect().top === document.getElementById('dstDaysTaken').getBoundingClientRect().top;
      return {assigned: (document.getElementById('f_assignedDate') || {}).value, due: label('f_dueDate'),
        time: !!document.getElementById('f_taskTime'), remarks: label('f_statusRemarks'),
        remarksAfterStatus: order.indexOf('f_statusRemarks') === order.indexOf('f_overallStatus') + 1,
        total: !!document.getElementById('dstTotalDays'), taken: label('dstDaysTaken'), liveTotal, side};
    });
    if(r.assigned !== today) throw new Error('Assigned Date is "' + r.assigned + '"');
    if(r.due !== 'Due Date (Do Date)') throw new Error('due label: ' + r.due);
    if(r.time) throw new Error('Task Time is still on the form');
    if(r.remarks !== 'Remarks' || !r.remarksAfterStatus) throw new Error('remarks: ' + JSON.stringify(r));
    if(!r.total || r.taken !== 'Days in which task completed') throw new Error('day counts: ' + JSON.stringify(r));
    if(r.liveTotal !== '3 days') throw new Error('Total Days does not follow the dates: ' + r.liveTotal);
    if(!r.side) throw new Error('the two day counts are not side by side');
    return 'Assigned ' + r.assigned + ' · "Due Date (Do Date)" · no Task Time · Remarks right under Overall Status · both day counts';
  });

  let ids;
  await t.step('a task saved from the form keeps its Remarks', async () => {
    ids = await t.eval(async (day)=>{
      openDSTCreateForm();
      await new Promise(z=>setTimeout(z, 200));
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', {bubbles: true})); };
      set('f_assignTo', currentUser);
      set('f_taskType', cfgLabels('dst.taskTypes')[0]);
      const due = new Date(Date.parse(day) + 4 * 86400000).toISOString().slice(0, 10);
      set('f_dueDate', due);
      set('f_overallStatus', cfgLabels('dst.taskStatuses').find(v=>v && v !== 'Completed'));
      set('f_description', 'ZZ remarks task');
      set('f_statusRemarks', 'ZZ waiting for the client\'s signature');
      await saveTaskForm('new', false);
      await new Promise(z=>setTimeout(z, 300));
      const task = DB.tasks.find(x=>x.description === 'ZZ remarks task' && !x.parentTaskId);
      const onServer = (await sget('tasks', [])).find(x=>task && x.id === task.id) || {};
      const info = document.getElementById('content').innerText;
      return {id: task && task.id, remarks: task && task.statusRemarks, server: onServer.statusRemarks,
        shown: /Remarks\s+ZZ waiting for the client/.test(info), total: (info.match(/Total Days to Complete\s+([^\n]+)/) || [])[1]};
    }, today);
    if(!ids.id) throw new Error('the task was not saved');
    if(ids.remarks !== "ZZ waiting for the client's signature" || ids.server !== ids.remarks) throw new Error(JSON.stringify(ids));
    if(!ids.shown) throw new Error('Remarks not shown on the task');
    if(ids.total !== '4 days') throw new Error('Total Days to Complete: ' + ids.total);
    return 'remarks saved (and on the server), shown under Overall Status; Total Days to Complete 4 days (assigned → due)';
  });

  await t.step('completing every sub-task leaves the main task as it was', async () => {
    const r = await t.eval(async (pid)=>{
      const p = recById(DB.tasks, pid);
      const before = p.overallStatus;
      for(const d of ['ZZ step 1', 'ZZ step 2']){
        DB.tasks.push({id: uid('DST'), taskType: p.taskType, parentTaskId: pid, description: d, assignTo: currentUser,
          assignedDate: p.assignedDate, dueDate: p.assignedDate, taskTime: '10:00', taskEndTime: '10:30', overallStatus: 'Not Started'});
      }
      await save('tasks');
      for(const s of subTasksOf(pid)) await completeSubTask(s.id);
      await new Promise(z=>setTimeout(z, 200));
      const subsDone = subTasksOf(pid).every(s=>s.overallStatus === 'Completed');
      const onServer = (await sget('tasks', [])).find(x=>x.id === pid) || {};
      navigate('dst', pid); await new Promise(z=>setTimeout(z, 150));
      const taken = ((document.getElementById('content').innerText.match(/Days in which task completed\s+([^\n]+)/) || [])[1]);
      return {before, after: recById(DB.tasks, pid).overallStatus, server: onServer.overallStatus, subsDone, completedAt: !!recById(DB.tasks, pid).completedAt, taken};
    }, ids.id);
    if(!r.subsDone) throw new Error('the sub-tasks did not complete');
    if(r.after !== r.before || r.server !== r.before) throw new Error('main task went ' + r.before + ' → ' + r.after + ' (server ' + r.server + ')');
    if(r.completedAt) throw new Error('the main task was stamped completed');
    if(!/Pending/.test(r.taken)) throw new Error('days taken: ' + r.taken);
    return 'both sub-tasks Completed; main task still "' + r.after + '"; days taken still Pending';
  });

  await t.step('the main task completes only when its status is set to Completed by hand', async () => {
    const r = await t.eval(async (pid)=>{
      navigate('dst', 'edit:' + pid); await new Promise(z=>setTimeout(z, 200));
      const st = document.getElementById('f_overallStatus'); st.value = 'Completed';
      await saveTaskForm('edit:' + pid, false);
      await new Promise(z=>setTimeout(z, 300));
      const p = recById(DB.tasks, pid);
      const info = document.getElementById('content').innerText;
      return {status: p.overallStatus, completedAt: !!p.completedAt, taken: ((info.match(/Days in which task completed\s+([^\n]+)/) || [])[1])};
    }, ids.id);
    if(r.status !== 'Completed' || !r.completedAt) throw new Error(JSON.stringify(r));
    if(r.taken !== '0 (same day)') throw new Error('days taken: ' + r.taken);
    return 'set by hand → Completed; days in which completed: ' + r.taken;
  });

  await t.step('nothing went wrong on the page', async () => {
    const bad = t.dialogs.filter(m=>/error|undefined|not a function/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return t.dialogs.length ? t.dialogs.length + ' message(s): ' + t.dialogs.join(' | ') : 'none';
  });
});
