/* DST — Previous / Next, Clone and Add, and sub-tasks in DJT without a time (30-11-2026, b2b2c.docx).
   1. A DST's page moves to the previous / next DST in the list's own order, the ends disabled,
      nothing changed by moving.  2. "Clone and Add" beside Add row copies a sub-task into a new row,
      editable, the original untouched; on Create DST it copies a pending row.  3. A sub-task with a
      Date of Action and no time is on its person's DJT that day. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const today = await t.eval(()=>hrToday());
  await t.eval(async (today)=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    const now = new Date().toISOString();
    ['A', 'B', 'C'].forEach((k, i)=>DB.tasks.push({id: 'DST-ZZN' + k, taskType: 'Other', description: 'ZZ nav task ' + k, assignTo: currentUser, assignedBy: currentUser,
      assignedDate: today, dueDate: addInterval(today, 3, 'Days'), overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: now, createdBy: currentUser}));
    DB.tasks.push({id: 'DST-ZZNA-S1', parentTaskId: 'DST-ZZNA', taskType: 'Other', description: 'ZZ share valuation report', assignTo: currentUser,
      assignedDate: today, dueDate: today, taskTime: '', overallStatus: 'In Progress', urgencyLevel: 'Medium', createdAt: now, createdBy: currentUser});
    await save('tasks');
  }, today);

  await t.step('Previous / Next DST follow the list\'s order; the first has no Previous, the last no Next; nothing changes', async () => {
    const r = await t.eval(async ()=>{
      window._dstSearch = 'ZZ nav task'; window._dstStatus = ''; window._dstScope = 'all'; window._dstDate = null;
      navigate('dst'); await new Promise(z=>setTimeout(z, 250));
      const seq = window._dstSeq.slice();
      const before = JSON.stringify(DB.tasks.filter(x=>/^DST-ZZN/.test(x.id)));
      navigate('dst', seq[0]); await new Promise(z=>setTimeout(z, 150));
      const first = {prev: document.getElementById('dstPrev').disabled, next: document.getElementById('dstNext').disabled, at: document.getElementById('dstNav').textContent.replace(/\s+/g, ' ')};
      document.getElementById('dstNext').click(); await new Promise(z=>setTimeout(z, 150));
      const second = window._navArg;
      document.getElementById('dstNext').click(); await new Promise(z=>setTimeout(z, 150));
      const last = {arg: window._navArg, next: document.getElementById('dstNext').disabled, prev: document.getElementById('dstPrev').disabled};
      document.getElementById('dstPrev').click(); await new Promise(z=>setTimeout(z, 150));
      const back = window._navArg;
      const after = JSON.stringify(DB.tasks.filter(x=>/^DST-ZZN/.test(x.id)));
      window._dstSearch = '';
      return {seq, first, second, last, back, same: before === after};
    });
    if(r.seq.length !== 3) throw new Error('list ' + r.seq.join(','));
    if(!r.first.prev || r.first.next || !/1 of 3/.test(r.first.at)) throw new Error('first ' + JSON.stringify(r.first));
    if(r.second !== r.seq[1] || r.last.arg !== r.seq[2] || !r.last.next || r.last.prev || r.back !== r.seq[1]) throw new Error(JSON.stringify(r));
    if(!r.same) throw new Error('moving changed a record');
    return r.seq.join(' → ') + ': ends disabled, 1 of 3, records unchanged';
  });

  await t.step('Clone and Add on a sub-task: a new row with every value, changeable, the original untouched', async () => {
    const r = await t.eval(async ()=>{
      navigate('dst', 'DST-ZZNA'); await new Promise(z=>setTimeout(z, 150));
      const btn = document.querySelector('button[data-clone="DST-ZZNA-S1"]');
      btn.click(); await new Promise(z=>setTimeout(z, 100));
      const pre = {desc: document.getElementById('f_subDesc').value, date: document.getElementById('f_subDate').value, status: document.getElementById('f_subStatus').value,
        note: !!document.getElementById('subCloneNote'), title: document.querySelector('#modalBody .modal-head h3').textContent};
      document.getElementById('f_subDesc').value = 'ZZ share valuation report — December';
      document.getElementById('f_subTime').value = '11:00'; document.getElementById('f_subEnd').value = '11:30';
      await saveSubTaskRow('DST-ZZNA'); await new Promise(z=>setTimeout(z, 200));
      const subs = DB.tasks.filter(x=>x.parentTaskId === 'DST-ZZNA' && !x.deletedAt);
      const orig = subs.find(x=>x.id === 'DST-ZZNA-S1'), copy = subs.find(x=>x.id !== 'DST-ZZNA-S1');
      return {pre, n: subs.length, orig: orig && [orig.description, orig.taskTime || '', orig.overallStatus].join('|'), copy: copy && [copy.description, copy.taskTime, copy.overallStatus, dstActionDay(copy)].join('|'),
        addRow: [...document.querySelectorAll('#content button')].some(b=>/^\+?\s*Add row$/.test(b.textContent.trim()))};
    });
    if(r.pre.desc !== 'ZZ share valuation report' || r.pre.status !== 'In Progress' || !r.pre.note || !/Clone and Add/.test(r.pre.title)) throw new Error('prefill ' + JSON.stringify(r.pre));
    if(r.n !== 2 || r.orig !== 'ZZ share valuation report||In Progress' || !/^ZZ share valuation report — December\|11:00\|In Progress\|/.test(r.copy)) throw new Error(JSON.stringify(r));
    if(!r.addRow) throw new Error('Add row is gone');
    return 'copy changed to "— December" at 11:00; original unchanged; Add row still there';
  });

  await t.step('Clone and Add on Create DST copies a pending row just below it', async () => {
    const r = await t.eval(async ()=>{
      openDSTCreateForm(); await new Promise(z=>setTimeout(z, 150));
      addPendingSubTaskRow(); await new Promise(z=>setTimeout(z, 150));
      document.getElementById('pend_desc_0').value = 'ZZ pending row'; document.getElementById('pend_time_0').value = '09:30';
      document.querySelector('button[data-clone-pending="0"]').click(); await new Promise(z=>setTimeout(z, 150));
      const rows = window._pendingSubTasks.map(x=>x.desc + '|' + x.time);
      document.getElementById('pend_desc_1').value = 'ZZ pending row changed';
      syncPendingSubTasksFromDOM();
      const after = window._pendingSubTasks.map(x=>x.desc);
      window._pendingSubTasks = []; navigate('dst');
      return {rows, after};
    });
    if(r.rows.join() !== 'ZZ pending row|09:30,ZZ pending row|09:30' || r.after.join() !== 'ZZ pending row,ZZ pending row changed') throw new Error(JSON.stringify(r));
    return 'two rows, the copy changed on its own';
  });

  await t.step('a sub-task with no time is on its person\'s DJT on its Date of Action (and one with a time still is)', async () => {
    const r = await t.eval((today)=>{
      const work = djtWork(today, currentUser).filter(w=>w.source === 'DST').map(w=>w.title + '|' + (w.time || ''));
      return work;
    }, today);
    if(!r.includes('ZZ share valuation report|')) throw new Error('untimed sub-task missing: ' + r.join(' / '));
    if(!r.some(x=>/^ZZ share valuation report — December\|11:00/.test(x))) throw new Error('timed sub-task missing: ' + r.join(' / '));
    return 'both sub-tasks on today\'s DJT (one with no time, one at 11:00)';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
