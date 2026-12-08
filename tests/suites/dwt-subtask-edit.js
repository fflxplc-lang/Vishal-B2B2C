/* DWT → DST SUB-TASK (03-12-2026). Asked: "the sub-task present in my DWT — when we click the
   sub-task we can modify the time and it is changed in DST as well".

   A sub-task in DWT is the DST record itself, read into the week. Clicking it opens the sub-task's
   own editor; saving changes that record, so DST shows the new time and you stay on DWT. Dragging it
   to another slot moves it in DST too, keeping its length. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  let ids;
  const today = await t.eval(()=>new Date().toISOString().slice(0, 10));

  await t.step('a sub-task with a time is in the week', async () => {
    ids = await t.eval(async (day)=>{
      const p = {id: uid('DST'), taskType:'Other', description:'ZZ main task', overallStatus:'Not Started',
        assignTo: currentUser, assignedDate: day, dueDate: day, createdBy: currentUser, createdAt: new Date().toISOString()};
      const s = {id: uid('DST'), taskType:'Other', parentTaskId: p.id, description:'ZZ sub-task to move',
        overallStatus:'Not Started', assignTo: currentUser, assignedDate: day, dueDate: day,
        taskTime:'10:00', taskEndTime:'10:30', createdBy: currentUser, createdAt: new Date().toISOString()};
      DB.tasks.push(p, s); await save('tasks');
      navigate('dwt');
      await new Promise(z=>setTimeout(z, 250));
      const chip = document.querySelector('[onclick*="src-dsts-' + s.id + '"]');
      return {p: p.id, s: s.id, chip: !!chip};
    }, today);
    if(!ids.chip) throw new Error('the sub-task is not on the DWT week');
    return 'on the week at 10:00–10:30';
  });

  await t.step('clicking it opens the sub-task editor; a new time saves to DST and stays on DWT', async () => {
    const r = await t.eval(async (ids)=>{
      document.querySelector('[onclick*="src-dsts-' + ids.s + '"]').click();
      await new Promise(z=>setTimeout(z, 150));
      const title = (document.querySelector('.modal-head, .modal h3, #modalTitle') || {}).textContent || '';
      const start = document.getElementById('f_subTime'), end = document.getElementById('f_subEnd');
      if(!start || !end) return {title, opened: false};
      start.value = '15:00'; end.value = '16:15';
      const btn = [...document.querySelectorAll('button')].find(b=>b.textContent.trim() === 'Save' && /saveSubTaskRow/.test(b.getAttribute('onclick') || ''));
      btn.click();
      for(let i = 0; i < 30; i++){ await new Promise(z=>setTimeout(z, 100)); if(recById(DB.tasks, ids.s).taskTime === '15:00') break; }
      await new Promise(z=>setTimeout(z, 200));
      const sub = recById(DB.tasks, ids.s);
      const onServer = (await sget('tasks', [])).find(x=>x.id === ids.s) || {};
      const chip = document.querySelector('[onclick*="src-dsts-' + ids.s + '"]');
      const audit = DB.auditLog.some(a=>a.recordId === ids.p && (a.details||[]).some(d=>d.field === 'Start – End' && /15:00/.test(d.newValue)));
      return {title, opened: true, start: sub.taskTime, end: sub.taskEndTime, server: onServer.taskTime + '–' + onServer.taskEndTime,
        view: currentView, chipTime: chip ? chip.innerText : '', audit};
    }, ids);
    if(!r.opened) throw new Error('the sub-task editor did not open (' + r.title + ')');
    if(r.start !== '15:00' || r.end !== '16:15') throw new Error('saved ' + r.start + '–' + r.end);
    if(r.server !== '15:00–16:15') throw new Error('on the server: ' + r.server);
    if(r.view !== 'dwt') throw new Error('saving moved to ' + r.view);
    if(!/15:00/.test(r.chipTime)) throw new Error('DWT still shows ' + r.chipTime);
    if(!r.audit) throw new Error('the change is not in the DST history');
    return 'saved 15:00–16:15 in DST (and on the server), still on DWT, block moved, audited';
  });

  await t.step('DST shows the new time', async () => {
    const r = await t.eval(async (ids)=>{
      navigate('dst', ids.p);
      await new Promise(z=>setTimeout(z, 200));
      const el = document.getElementById('tt_' + ids.s), en = document.getElementById('te_' + ids.s);
      return {start: el ? el.value : '', end: en ? en.value : ''};
    }, ids);
    if(r.start !== '15:00' || r.end !== '16:15') throw new Error('DST row shows ' + r.start + '–' + r.end);
    return 'the DST row reads 15:00–16:15';
  });

  await t.step('dragging it to another slot moves it in DST, same length', async () => {
    const r = await t.eval(async (ids)=>{
      navigate('dwt');
      await new Promise(z=>setTimeout(z, 150));
      const sub = recById(DB.tasks, ids.s);
      window._dwtDrag = {id: 'src-dsts-' + ids.s, occurrenceDate: sub.assignedDate, grabOffset: 0};
      await dwtDrop({preventDefault(){}, currentTarget: document.body, clientY: 0}, sub.assignedDate, '11:00');
      return {t: sub.taskTime, e: sub.taskEndTime, view: currentView};
    }, ids);
    if(r.t !== '11:00' || r.e !== '12:15') throw new Error('after the drag: ' + r.t + '–' + r.e);
    return 'dropped at 11:00 → 11:00–12:15 in DST';
  });

  await t.step('DJT opens the same sub-task editor', async () => {
    const r = await t.eval(async (ids)=>{
      navigate('djt');
      await new Promise(z=>setTimeout(z, 200));
      const body = document.querySelector('.djt-body[onclick*="' + ids.s + '"]');
      if(!body) return {found: false};
      body.click();
      await new Promise(z=>setTimeout(z, 150));
      const ok = !!document.getElementById('f_subEnd');
      closeModal();
      return {found: true, ok};
    }, ids);
    if(!r.found) return 'not on today\'s DJT here (DJT lists by its own day) — skipped';
    if(!r.ok) throw new Error('DJT did not open the sub-task editor');
    return 'DJT opens the sub-task editor';
  });

  await t.step('nothing went wrong on the page', async () => {
    const bad = t.dialogs.filter(m=>/error|undefined|not a function|nothing behind/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return t.dialogs.length ? t.dialogs.length + ' message(s), none an error' : 'none';
  });
});
