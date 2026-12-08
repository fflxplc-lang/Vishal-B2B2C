/* CHANGE A PLANNED BLOCK FROM ITS ACTUAL DIALOG (02-12-2026).

   Asked for from the Actual dialog of a "DD Meeting" block, which could
   only be marked done there. ✎ Change opens the Planned editor for that
   day of the block; a repeating block changes that day only unless every
   day is ticked; a block from another module opens that record. Synthetic. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let act;

  await t.step('a DD Meeting block Monday to Friday, every week', async () => {
    act = await t.eval(async ()=>{
      const st = dwtState();
      const dates = weekDates(st.weekStart);
      const dow = d => new Date(d + 'T00:00:00').getDay();
      const mon = dates.find(d=>dow(d) === 1), wed = dates.find(d=>dow(d) === 3), thu = dates.find(d=>dow(d) === 4);
      const a = {id: uid('WA'), userId: st.userId, date: mon, activityType: 'Blocked / recurring', title: 'ZZ DD Meeting',
        plannedStart: '09:00', plannedEnd: '09:30', days: [1, 2, 3, 4, 5], repeatWeekly: true, status: 'Planned', sourceType: 'manual',
        createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id;
      DB.workActivities.push(a); await save('workActivities');
      return {id: a.id, mon, wed, thu};
    });
    return 'Mon ' + act.mon + ', Wed ' + act.wed;
  });

  await t.step('the Actual dialog offers ✎ Change, which opens the Planned editor for that block and day', async () => {
    const r = await t.eval(async (act)=>{
      window._dwt.mode = 'actual'; navigate('dwt'); await new Promise(z=>setTimeout(z, 200));
      openDwtActualEditor(act.id, act.wed); await new Promise(z=>setTimeout(z, 100));
      const btn = document.getElementById('dwtChangeBlock');
      const title1 = (document.querySelector('.modal-head h3') || {}).textContent || '';
      if(!btn) return {err: 'no Change button', title1};
      btn.click(); await new Promise(z=>setTimeout(z, 150));
      return {title1, title2: (document.querySelector('.modal-head h3') || {}).textContent || '',
        label: (document.getElementById('f_slotLabel') || {}).value, from: (document.getElementById('f_slotFrom') || {}).value,
        occ: (window._dwtSlot || {}).occDate, allDays: !!document.getElementById('f_slotAllDays')};
    }, act);
    if(r.err) throw new Error(r.err + ' ' + r.title1);
    if(!/actual/.test(r.title1) || !/planned/.test(r.title2)) throw new Error('editor: ' + JSON.stringify(r));
    if(r.label !== 'ZZ DD Meeting' || r.from !== '09:00' || r.occ !== act.wed || !r.allDays) throw new Error('not this block and day: ' + JSON.stringify(r));
    return 'Actual → Planned editor for ' + r.occ + ', label and time filled, this-day / every-day choice offered';
  });

  await t.step('changing the name and time for that day changes Wednesday only, and Actual shows it', async () => {
    const r = await t.eval(async (act)=>{
      document.getElementById('f_slotLabel').value = 'ZZ DD Meeting (moved)';
      document.getElementById('f_slotLabel').dispatchEvent(new Event('input', {bubbles: true}));
      const from = document.getElementById('f_slotFrom'); from.value = '10:00'; from.dispatchEvent(new Event('change', {bubbles: true}));
      const to = document.getElementById('f_slotTo'); if([...to.options].some(o=>o.value === '10:30')) to.value = '10:30';
      await dwtSaveSlot(); await new Promise(z=>setTimeout(z, 300));
      const st = dwtState();
      const bs = dwtBlocks(st.userId, weekDates(st.weekStart));
      const on = d => bs.filter(b=>(b.occurrenceDate || b.date) === d && /ZZ DD Meeting/.test(b.title)).map(b=>b.title + '@' + b.plannedStart);
      return {wed: on(act.wed), thu: on(act.thu)};
    }, act);
    if(!r.wed.some(x=>x === 'ZZ DD Meeting (moved)@10:00')) throw new Error('Wednesday not changed: ' + JSON.stringify(r));
    if(!r.thu.some(x=>x === 'ZZ DD Meeting@09:00') || r.thu.some(x=>/moved/.test(x))) throw new Error('Thursday changed too: ' + JSON.stringify(r));
    return 'Wed ' + r.wed.join(', ') + ' · Thu ' + r.thu.join(', ');
  });

  await t.step('a block from a meeting opens that meeting', async () => {
    const r = await t.eval(async (act)=>{
      const m = {id: uid('MTG'), subject: 'ZZ Block Meeting', meetingType: 'Client Meeting', scheduledDate: act.thu, scheduledTime: '15:00', assignTo: currentUser, status: 'Scheduled', createdAt: new Date().toISOString()};
      DB.meetings.push(m); await save('meetings');
      window._dwt.mode = 'actual'; navigate('dwt'); await new Promise(z=>setTimeout(z, 200));
      const st = dwtState();
      const b = dwtBlocks(st.userId, weekDates(st.weekStart)).find(x=>x.sourceType === 'meeting' && x.sourceId === m.id);
      if(!b) return {err: 'the meeting is not on the week'};
      openDwtActualEditor(b.id, act.thu); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('dwtChangeBlock').click(); await new Promise(z=>setTimeout(z, 200));
      const body = (document.getElementById('modalBody') || {}).innerText || '';
      const title = (document.querySelector('.modal-head h3') || {}).textContent || '';
      closeModal();
      return {title, opened: /ZZ Block Meeting/.test(body + title) || (document.getElementById('f_subject') || {}).value === 'ZZ Block Meeting'};
    }, act);
    if(r.err) throw new Error(r.err);
    if(!r.opened) throw new Error('the meeting did not open: ' + JSON.stringify(r));
    return 'opened: ' + r.title;
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
