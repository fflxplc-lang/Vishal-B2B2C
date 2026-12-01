/* THE "COLLEAGUES SAVED CHANGES" NOTICE ONLY WHEN IT MEANS SOMETHING (17-11-2026).

   While somebody fills a form, colleagues' attendance heartbeats,
   notifications and audit lines arrive all day; they used to put the notice
   up every couple of minutes, in the middle of the screen, over the form's
   own fields. Now they wait quietly (the bell still counts), a real change —
   a colleague's task — still puts it up, as a small card in the corner that
   covers no field and can be dismissed. */
const {suite} = require('../lib/harness');

suite(async t => {
  const colleague = (key, row) => t.eval(async ([key, row])=>{
    const cur = JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]');
    cur.push(Object.assign({id: 'ZZ-QUIET-' + key + Date.now()}, row));
    await fetch('/api/storage/' + key, {method: 'PUT', headers: Object.assign({}, apiHeaders(), {'Content-Type': 'application/json', 'X-Client-Id': 'colleague'}),
      body: JSON.stringify({value: JSON.stringify(cur)})});
  }, [key, row]);

  await t.step('typing in a task: colleagues\' notifications and audit lines put nothing up', async () => {
    await t.eval(()=>{ window._pendingSubTasks = []; window._pendingTaskFields = {}; navigate('dst', 'new'); });
    await t.wait(300);
    await t.page.fill('#f_description', 'ZZ half-typed');
    await t.eval(()=>{ if(document.activeElement) document.activeElement.blur(); });
    const now = new Date().toISOString();
    await colleague('auditLog', {at: now, by: 'colleague', module: 'CMS', action: 'Viewed'});
    await colleague('notifications', {at: now, userId: await t.eval(()=>currentUser), title: 'ZZ for you', body: '', kind: 'general', by: 'colleague'});
    await t.wait(2000);
    const r = await t.eval(()=>({notice: !!document.getElementById('liveHeld'), value: document.getElementById('f_description').value,
      bell: (document.querySelector('.notif-badge .count') || {}).textContent || ''}));
    if(r.notice) throw new Error('the notice came up for background saves');
    if(r.value !== 'ZZ half-typed') throw new Error('typing was lost');
    if(!r.bell) throw new Error('the bell did not count the new notification');
    return 'no notice; typing kept; bell shows ' + r.bell;
  });

  await t.step('a colleague\'s task does put it up — in the corner, over no field — and ✕ dismisses it', async () => {
    const today = new Date().toISOString().slice(0, 10);
    await colleague('tasks', {taskType: 'Follow-up Call', description: 'ZZ colleague task', overallStatus: 'Not Started', assignTo: await t.eval(()=>currentUser), createdAt: new Date().toISOString(), assignedDate: today, dueDate: today});
    await t.wait(2000);
    const r = await t.eval(()=>{
      const bar = document.getElementById('liveHeld');
      if(!bar) return {err: 'no notice'};
      const b = bar.getBoundingClientRect();
      const covered = [...document.querySelectorAll('#content input, #content select, #content textarea')].filter(el=>{
        const e = el.getBoundingClientRect(); if(!e.width || !e.height) return false;
        return !(e.right < b.left || e.left > b.right || e.bottom < b.top || e.top > b.bottom);
      }).map(el=>el.id || el.name || el.tagName);
      const right = window.innerWidth - b.right;
      bar.querySelector('[aria-label="Dismiss"]').click();
      return {covered, right, gone: !document.getElementById('liveHeld'), value: document.getElementById('f_description').value};
    });
    if(r.err) throw new Error(r.err);
    if(r.right > 40) throw new Error('not in the corner: ' + r.right + 'px from the right');
    if(r.covered.length) throw new Error('it covers fields: ' + r.covered.join(', '));
    if(!r.gone) throw new Error('✕ did not dismiss it');
    if(r.value !== 'ZZ half-typed') throw new Error('typing was lost');
    return 'bottom-right, covering no field; dismissed; typing kept';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
