/* DWT — PLANNED AND ACTUAL IN ONE (03-12-2026). Asked for, from the "Wed · 11:00" dialog of a repeating
   "meeting" block:
   1 planned and actual together, not in different tabs, smooth and organised;
   2 "Outcome" becomes "Actual Work";
   3 what is written in Actual Work replaces the planned work on the week — "meeting" → "development".
   The plan itself is kept (every other day still reads "meeting"). Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let act;

  await t.step('a repeating "ZZ meeting" block, Mon–Fri at 11:00', async () => {
    act = await t.eval(async ()=>{
      const st = dwtState();
      const dates = weekDates(st.weekStart);
      const dow = d => new Date(d + 'T00:00:00').getDay();
      const wed = dates.find(d=>dow(d) === 3), thu = dates.find(d=>dow(d) === 4), fri = dates.find(d=>dow(d) === 5);
      const a = {id: uid('WA'), userId: st.userId, date: dates.find(d=>dow(d) === 1), activityType: 'Blocked / recurring', title: 'ZZ meeting',
        plannedStart: '11:00', plannedEnd: '12:00', days: [1, 2, 3, 4, 5], repeatWeekly: true, status: 'Planned', sourceType: 'manual',
        createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id;
      DB.workActivities.push(a); await save('workActivities');
      return {id: a.id, wed, thu, fri};
    });
    return 'Wed ' + act.wed;
  });

  await t.step('no Planned / Actual tabs: one week, and a block opens plan and actual together', async () => {
    const r = await t.eval(async (act)=>{
      navigate('dwt'); await new Promise(z=>setTimeout(z, 200));
      const tabs = [...document.querySelectorAll('#content .pill-tabs button')].map(b=>b.textContent.trim());
      const chip = [...document.querySelectorAll('#content .dwt-block')].find(b=>(b.getAttribute('onclick') || '').indexOf("'" + act.id + "','" + act.wed + "'") >= 0);
      if(!chip) return {tabs, chip: false};
      chip.click(); await new Promise(z=>setTimeout(z, 150));
      const m = document.querySelector('.modal');
      const labels = [...m.querySelectorAll('label')].map(l=>l.textContent.trim());
      const heads = [...m.querySelectorAll('.dwt-pa h4')].map(h=>h.textContent.trim());
      const pa = m.querySelector('.dwt-pa').children;
      const side = pa.length === 2 && pa[0].getBoundingClientRect().top === pa[1].getBoundingClientRect().top;
      const buttons = [...m.querySelectorAll('button')].map(b=>b.textContent.trim());
      return {tabs, chip: true, title: m.querySelector('.modal-head h3').textContent, labels, heads, side, buttons, text: m.innerText};
    }, act);
    if(r.tabs.some(x=>/^(Planned|Actual)$/.test(x))) throw new Error('the tabs are still there: ' + r.tabs.join(', '));
    if(!r.chip) throw new Error('the block is not on the week');
    if(!/planned & actual/.test(r.title)) throw new Error('dialog: ' + r.title);
    if(r.heads.join('|') !== 'Planned|Actual' || !r.side) throw new Error('plan and actual not side by side: ' + JSON.stringify(r.heads) + ' ' + r.side);
    if(r.labels.indexOf('Actual Work') < 0 || r.labels.some(l=>/Outcome/.test(l))) throw new Error('labels: ' + r.labels.join(', '));
    if(!r.buttons.some(b=>/Change plan/.test(b)) || !r.buttons.some(b=>/Mark Completed/.test(b)) || !r.buttons.includes('Save')) throw new Error('buttons: ' + r.buttons.join(', '));
    return 'one week; the block opens Planned | Actual side by side, "Actual Work", Change plan · Save · Mark Completed';
  });

  await t.step('writing "Development" as Actual Work shows Development on Wednesday, the plan kept', async () => {
    const r = await t.eval(async (act)=>{
      const w = document.getElementById('f_acNotes'); w.value = 'ZZ Development'; w.dispatchEvent(new Event('input', {bubbles: true}));
      const live = document.getElementById('dwtPaTitle').textContent;
      [...document.querySelectorAll('.modal button')].find(b=>b.textContent.trim() === 'Save').click();
      await new Promise(z=>setTimeout(z, 300));
      const a = DB.workActivities.find(x=>x.id === act.id);
      const onServer = (await sget('workActivities', [])).find(x=>x.id === act.id) || {};
      const chipFor = d => { const c = [...document.querySelectorAll('#content .dwt-block')].find(b=>(b.getAttribute('onclick') || '').indexOf("'" + act.id + "','" + d + "'") >= 0); return c ? c.querySelector('.dwt-block-title').textContent : ''; };
      const st = dwtState();
      const wedBlock = dwtBlocks(st.userId, weekDates(st.weekStart)).find(b=>b.id === act.id && b.occurrenceDate === act.wed);
      return {live, title: a.title, server: ((onServer.actualOn || {})[act.wed] || {}).actualNotes, wed: chipFor(act.wed), thu: chipFor(act.thu),
        status: wedBlock.status, audit: DB.auditLog.some(x=>x.recordId === act.id && (x.details || []).some(d=>d.field === 'Actual Work' && d.newValue === 'ZZ Development'))};
    }, act);
    if(r.live !== 'ZZ Development') throw new Error('the dialog title did not follow: ' + r.live);
    if(r.title !== 'ZZ meeting') throw new Error('the plan itself was renamed: ' + r.title);
    if(r.server !== 'ZZ Development') throw new Error('not saved on the server: ' + r.server);
    if(!/^ZZ Development/.test(r.wed) || !/planned: ZZ meeting/.test(r.wed)) throw new Error('Wednesday shows ' + r.wed);
    if(!/^ZZ meeting/.test(r.thu) || /Development/.test(r.thu)) throw new Error('Thursday changed too: ' + r.thu);
    if(r.status === 'Completed') throw new Error('Save alone completed it');
    if(!r.audit) throw new Error('not in the history');
    return 'Wed: "' + r.wed + '" · Thu: "' + r.thu + '" · still ' + r.status + ' · audited';
  });

  await t.step('marking it completed keeps the actual work; reopening keeps it too', async () => {
    const r = await t.eval(async (act)=>{
      openDwtActualEditor(act.id, act.wed); await new Promise(z=>setTimeout(z, 100));
      const kept = document.getElementById('f_acNotes').value;
      await dwtSaveActual(true); await new Promise(z=>setTimeout(z, 200));
      const st = dwtState();
      const blk = () => dwtBlocks(st.userId, weekDates(st.weekStart)).find(b=>b.id === act.id && b.occurrenceDate === act.wed);
      const done = blk();
      openDwtActualEditor(act.id, act.wed); await new Promise(z=>setTimeout(z, 100));
      await dwtReopenBlock(); await new Promise(z=>setTimeout(z, 200));
      const re = blk();
      return {kept, doneStatus: done.status, doneWork: done.actualNotes, reStatus: re.status, reWork: re.actualNotes, shown: dwtShownTitle(re)};
    }, act);
    if(r.kept !== 'ZZ Development') throw new Error('the dialog lost the actual work: ' + r.kept);
    if(r.doneStatus !== 'Completed' || r.doneWork !== 'ZZ Development') throw new Error('completed: ' + JSON.stringify(r));
    if(r.reStatus === 'Completed' || r.reWork !== 'ZZ Development' || r.shown !== 'ZZ Development') throw new Error('reopened: ' + JSON.stringify(r));
    return 'completed with "ZZ Development"; reopened, still shows ZZ Development';
  });

  await t.step('a one-day block takes its actual work the same way', async () => {
    const r = await t.eval(async (act)=>{
      const a = {id: uid('WA'), userId: currentUser, date: act.thu, activityType: 'Admin', title: 'ZZ call prep', plannedStart: '15:00', plannedEnd: '15:30',
        status: 'Planned', sourceType: 'manual', createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id; DB.workActivities.push(a); await save('workActivities');
      openDwtActualEditor(a.id, act.thu); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('f_acNotes').value = 'ZZ Client escalation';
      await dwtSaveActual(true); await new Promise(z=>setTimeout(z, 200));
      const b = dwtBlocks(currentUser, weekDates(dwtState().weekStart)).find(x=>x.id === a.id);
      return {title: a.title, status: b.status, shown: dwtShownTitle(b)};
    }, act);
    if(r.title !== 'ZZ call prep' || r.status !== 'Completed' || r.shown !== 'ZZ Client escalation') throw new Error(JSON.stringify(r));
    return 'shown as "' + r.shown + '", plan "' + r.title + '" kept, Completed';
  });

  await t.step('held later than planned: actual 11:30–12:30 puts the block at 11:30 on that day only (04-12-2026)', async () => {
    const r = await t.eval(async (act)=>{
      navigate('dwt'); await new Promise(z=>setTimeout(z, 150));
      openDwtActualEditor(act.id, act.thu); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('f_acStart').value = '11:30'; document.getElementById('f_acEnd').value = '12:30';
      await dwtSaveActual(false); await new Promise(z=>setTimeout(z, 250));
      const chip = d => [...document.querySelectorAll('#content .dwt-block')].find(b=>(b.getAttribute('onclick') || '').indexOf("'" + act.id + "','" + d + "'") >= 0);
      const at = c => { const td = c && c.closest('td'); const box = c && c.closest('.dwtg-runbox');
        return td ? Number(td.getAttribute('data-min')) + Math.round((parseFloat(c.style.top) || 0) / 40) * 30 : null; };
      const thu = chip(act.thu), fri = chip(act.fri);
      return {thuTime: thu ? thu.querySelector('.dwtg-time').textContent : '', thuAt: at(thu), friTime: fri ? fri.querySelector('.dwtg-time').textContent : '', friAt: at(fri),
        stored: ((DB.workActivities.find(x=>x.id === act.id).actualOn || {})[act.thu] || {}).actualStart};
    }, act);
    if(r.stored !== '11:30') throw new Error('not saved: ' + r.stored);
    if(!/^11:30–12:30/.test(r.thuTime) || !/planned 11:00–12:00/.test(r.thuTime)) throw new Error('Thursday reads ' + r.thuTime);
    if(r.thuAt !== 690) throw new Error('Thursday drawn at minute ' + r.thuAt + ', not 11:30');
    if(!/^11:00–12:00$/.test(r.friTime.trim()) || r.friAt !== 660) throw new Error('Friday moved too: ' + r.friTime + ' @' + r.friAt);
    return 'Thursday at 11:30: "' + r.thuTime + '" · Friday still "' + r.friTime.trim() + '"';
  });

  await t.step('a recurring block completed early: actual 13:30–13:51 reads 13:30–13:51, not 13:30–14:00 (08-12-2026)', async () => {
    const r = await t.eval(async (act)=>{
      const a = {id: uid('WA'), userId: currentUser, date: act.wed, days: [0,1,2,3,4,5,6], repeatWeekly: true, activityType: 'Blocked / recurring', title: 'ZZ Lunch',
        plannedStart: '13:30', plannedEnd: '14:00', durationMin: 30, status: 'Planned', sourceType: 'manual', createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id; DB.workActivities.push(a); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 150));
      openDwtActualEditor(a.id, act.thu); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('f_acStart').value = '13:30'; document.getElementById('f_acEnd').value = '13:51';
      await dwtSaveActual(true); await new Promise(z=>setTimeout(z, 250));
      const chip = d => [...document.querySelectorAll('#content .dwt-block')].find(b=>(b.getAttribute('onclick') || '').indexOf("'" + a.id + "','" + d + "'") >= 0);
      const thu = chip(act.thu), fri = chip(act.fri);
      return {thu: thu ? thu.querySelector('.dwtg-time').textContent : '', tip: thu ? thu.getAttribute('title') : '', fri: fri ? fri.querySelector('.dwtg-time').textContent.trim() : '',
        stored: ((DB.workActivities.find(x=>x.id === a.id).doneOn || {})[act.thu] || {}).actualEnd};
    }, act);
    if(r.stored !== '13:51') throw new Error('not saved: ' + r.stored);
    if(!/^13:30–13:51/.test(r.thu) || !/planned 13:30–14:00/.test(r.thu) || !/13:30–13:51/.test(r.tip)) throw new Error('Thursday reads ' + JSON.stringify(r));
    if(r.fri !== '13:30–14:00') throw new Error('Friday changed: ' + r.fri);
    return 'Thursday "' + r.thu + '" · Friday still "' + r.fri + '"';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    const bad = t.dialogs.filter(m=>/error|undefined|not a function/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'no page errors';
  });
});
