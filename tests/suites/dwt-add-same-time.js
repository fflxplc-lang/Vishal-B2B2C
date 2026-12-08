/* DWT — MORE THAN ONE TASK IN THE SAME TIME (04-12-2026). Synthetic data only.
   Asked from the "Fri · 09:00 (planned & actual)" dialog: "add an option to add more tasks in the same time
   frame". The dialog has "＋ Add task at this time"; it opens the new-slot editor on the same day, start and
   end, and the new task sits beside the first in that time on the week. The first is untouched. */
const {suite} = require('../lib/harness');
const SHOT = process.env.ZZ_SHOTS || '';   // set to a folder to keep screenshots
const shot = async (t, name, el) => { if(!SHOT) return; const loc = el ? t.page.locator(el).first() : t.page; await loc.screenshot({path: SHOT + '/' + name + '.png'}); };

suite(async t => {
  await t.home();
  let ctx;

  await t.step('a "ZZ DD meeting" block 09:00–09:30, opened from the week', async () => {
    ctx = await t.eval(async ()=>{
      const st = dwtState();
      const day = weekDates(st.weekStart).find(d=>isWorkingDay(d)) || weekDates(st.weekStart)[0];
      const a = {id: uid('WA'), userId: st.userId, date: day, activityType: (cfgList('dwt.activityTypes')[0] || {}).label || 'Admin', title: 'ZZ DD meeting',
        plannedStart: '09:00', plannedEnd: '09:30', days: [new Date(day + 'T00:00:00').getDay()], status: 'Planned', sourceType: 'manual',
        createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id; DB.workActivities.push(a); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 200));
      openDwtActualEditor(a.id, day); await new Promise(z=>setTimeout(z, 150));
      const btn = document.getElementById('dwtAddSameTime');
      return {id: a.id, day, btn: btn ? btn.textContent.trim() : ''};
    });
    if(!/Add task at this time/.test(ctx.btn)) throw new Error('no button: ' + ctx.btn);
    await shot(t, '1-dialog-with-button', '.modal');
    return 'dialog has "' + ctx.btn + '"';
  });

  await t.step('the button opens a new slot at 09:00–09:30 on the same day', async () => {
    await t.page.click('#dwtAddSameTime');
    await t.wait(250);
    const r = await t.eval(()=>({from: document.getElementById('f_slotFrom').value, to: document.getElementById('f_slotTo').value,
      label: document.getElementById('f_slotLabel').value, editing: (window._dwtSlot || {}).id, date: (window._dwtSlot || {}).date,
      title: (document.querySelector('.modal-head h3') || {}).textContent || ''}));
    if(r.from !== '09:00' || r.to !== '09:30' || r.label || r.editing || r.date !== ctx.day) throw new Error(JSON.stringify(r));
    return r.title.replace(/\s+/g, ' ') + ' — From 09:00 to 09:30, empty, a new slot';
  });

  await t.step('saving it keeps both; the week shows them side by side at 09:00', async () => {
    await t.page.fill('#f_slotLabel', 'ZZ Client follow-up calls');
    await shot(t, '2-new-task-same-time', '.modal');
    await t.eval(()=>dwtSaveSlot());
    await t.wait(400);
    const r = await t.eval((c)=>{
      const mine = DB.workActivities.filter(x=>x.userId === dwtState().userId && x.plannedStart === '09:00' && /^ZZ /.test(x.title) && (x.date === c.day || (x.days || []).length));
      const first = DB.workActivities.find(x=>x.id === c.id);
      const chips = [...document.querySelectorAll('#content .dwt-block')].filter(b=>(b.getAttribute('onclick') || '').indexOf("'" + c.day + "'") >= 0 && /^ZZ /.test(b.textContent.trim().replace(/^✓\s*/, '')));
      const rects = chips.map(b=>b.getBoundingClientRect());
      return {titles: mine.map(x=>x.title).sort(), first: first.title + ' ' + first.plannedStart + '–' + first.plannedEnd,
        chips: chips.length, sideBySide: rects.length === 2 && Math.abs(rects[0].top - rects[1].top) < 2 && Math.abs(rects[0].left - rects[1].left) > 10};
    }, ctx);
    if(r.titles.join('|') !== 'ZZ Client follow-up calls|ZZ DD meeting') throw new Error('saved: ' + r.titles.join(', '));
    if(r.first !== 'ZZ DD meeting 09:00–09:30') throw new Error('the first changed: ' + r.first);
    if(r.chips !== 2 || !r.sideBySide) throw new Error('week: ' + JSON.stringify(r));
    await t.page.mouse.move(5, 5);
    await t.eval(()=>{ const sc = document.getElementById('dwtgScroll'), row = document.querySelector('#dwtgScroll tr[data-min="510"]');
      if(sc && row) sc.scrollTop = row.offsetTop - 40; });
    await t.wait(200);
    await shot(t, '3-week-side-by-side', '#dwtgScroll');
    return 'both saved; the first unchanged; two blocks side by side at 09:00';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
