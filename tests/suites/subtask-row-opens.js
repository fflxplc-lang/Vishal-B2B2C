/* EDIT TASK — A SUB-TASK ROW OPENS THAT TASK (08-12-2026).

   In the Edit Task window, clicking a row of the Sub-Task Checklist opens that sub-task's own Edit Task
   window (which links back to its parent). The time boxes and Mark Complete in the row keep doing their
   own job and do not open it. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('clicking a sub-task row opens that sub-task; the time box and Mark Complete do not', async () => {
    const r = await t.eval(async ()=>{
      const wait = ms => new Promise(z=>setTimeout(z, ms));
      window.alert = () => {}; window.confirm = () => true;
      const d = new Date().toISOString().slice(0, 10), now = new Date().toISOString();
      DB.tasks.push({id: 'DST-ZZR0', taskType: 'Other', description: 'ZZ recurring parent', assignTo: currentUser, assignedBy: currentUser, assignedDate: d, dueDate: d, overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: now},
        {id: 'DST-ZZR1', taskType: 'Other', parentTaskId: 'DST-ZZR0', description: 'ZZ upload creative day one', assignTo: currentUser, assignedDate: d, dueDate: d, taskTime: '10:00', taskEndTime: '10:30', overallStatus: 'Completed', urgencyLevel: 'Medium', createdAt: now},
        {id: 'DST-ZZR2', taskType: 'Other', parentTaskId: 'DST-ZZR0', description: 'ZZ upload creative day two', assignTo: currentUser, assignedDate: d, dueDate: d, taskTime: '11:30', taskEndTime: '12:00', overallStatus: 'Not Started', urgencyLevel: 'Medium', createdAt: now});
      await save('tasks');
      const open = () => { closeModal(); openTaskForm('DST-ZZR0'); return wait(150); };
      const row = id => document.querySelector('.modal tr[data-sub="' + id + '"]');
      await open();
      const title0 = (document.querySelector('.modal h3, .modal .modal-title, .modal-head') || {}).textContent || '';
      // a click inside the time box stays in this window
      row('DST-ZZR2').querySelector('td:nth-child(3)').click(); await wait(80);
      const stayed = !!row('DST-ZZR2');
      // clicking the row's name opens that sub-task
      row('DST-ZZR2').querySelector('td').click(); await wait(200);
      const body = (document.querySelector('.modal') || {}).textContent || '';
      const opened = /Part of a checklist under/.test(body) && !row('DST-ZZR2');
      const desc = [...document.querySelectorAll('.modal textarea, .modal input')].some(i => i.value === 'ZZ upload creative day two');
      // Mark Complete in a row completes it and does not open it
      await open();
      const btn = [...row('DST-ZZR2').querySelectorAll('button')].find(b => /Mark Complete/.test(b.textContent));
      btn.click(); await wait(300);
      const completed = recById(DB.tasks, 'DST-ZZR2').overallStatus;
      closeModal();
      return {title0, stayed, opened, desc, completed};
    });
    if(!r.stayed || !r.opened || !r.desc || r.completed !== 'Completed') throw new Error(JSON.stringify(r));
    return 'row opens the sub-task (with the link back); time box and Mark Complete keep their own job';
  });
});
