/* THE DWT WEEK AS A TABLE (02-12-2026).

   A row per time slot and a column per day; it opens on the focus hours
   (9 AM–6 PM by default) with the rest a scroll away under a date row that
   stays put; work sharing a slot is listed one under another, not drawn on
   top; empty working-hour slots read "Available" in that category's colour;
   dropping a block on a slot moves it there. Synthetic data. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('a week with a clash at 11:00 on Wednesday and an item with no fixed time', async () => {
    ids = await t.eval(async ()=>{
      const st = dwtState(); const dates = weekDates(st.weekStart);
      const dow = d => new Date(d + 'T00:00:00').getDay();
      const wed = dates.find(d=>dow(d) === 3), thu = dates.find(d=>dow(d) === 4);
      const mk = (o)=>Object.assign({id: uid('WA'), userId: st.userId, status: 'Planned', sourceType: 'manual', activityType: 'Blocked / recurring', createdAt: new Date().toISOString(), createdBy: currentUser}, o);
      const a = mk({date: wed, title: 'ZZ Team huddle', plannedStart: '11:00', plannedEnd: '12:00'});
      const b = mk({date: wed, title: 'ZZ Client call', plannedStart: '11:00', plannedEnd: '11:30'});
      const c = mk({date: wed, title: 'ZZ Loose end'});
      DB.workActivities = (DB.workActivities || []).concat([a, b, c]); await save('workActivities');
      return {a: a.id, b: b.id, c: c.id, wed, thu};
    });
    return ids.wed;
  });

  await t.step('it is a table that opens on 9 AM, with the date row fixed above the hours', async () => {
    const r = await t.eval(async ()=>{
      window._dwtScroll = null; navigate('dwt'); await new Promise(z=>setTimeout(z, 400));
      const box = document.getElementById('dwtgScroll');
      const head = box.querySelector('thead'), focus = document.getElementById('dwtgFocusRow');
      const visibleFirst = [...box.querySelectorAll('tbody tr')].find(tr=>tr.getBoundingClientRect().bottom > head.getBoundingClientRect().bottom + 2);
      const before = head.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.scrollTop += 150; await new Promise(z=>setTimeout(z, 50));
      const after = head.getBoundingClientRect().top - box.getBoundingClientRect().top;
      const days = [...head.querySelectorAll('tr:first-child th')].slice(1).map(th=>th.querySelector('b').textContent);
      return {table: !!box.querySelector('table.dwtg'), focusTime: focus && focus.querySelector('.dwtg-tcol').textContent, firstShown: visibleFirst && visibleFirst.querySelector('.dwtg-tcol').textContent,
        stuck: Math.abs(before) < 3 && Math.abs(after) < 3, days, scrolled: box.scrollTop > 0};
    });
    if(!r.table || r.focusTime !== '9:00 am' || r.firstShown !== '9:00 am' || !r.scrolled) throw new Error('focus: ' + JSON.stringify(r));
    if(!r.stuck) throw new Error('the date row moved with the hours: ' + JSON.stringify(r));
    if(r.days.length !== 7) throw new Error('days: ' + JSON.stringify(r.days));
    return 'opens on ' + r.firstShown + '; date row stays put while scrolling; ' + r.days.join(' ');
  });

  await t.step('two things at 11:00 sit side by side in that slot, rows stay level; the item with no time is in the strip above the week, not in the header', async () => {
    const r = await t.eval(async (ids)=>{
      const cell = document.querySelector(`.dwtg td[data-date="${ids.wed}"][data-min="660"]`);
      const chips = [...cell.querySelectorAll('.dwt-block')];
      const r0 = chips[0].getBoundingClientRect(), r1 = chips[1] ? chips[1].getBoundingClientRect() : null;
      const inHead = document.querySelectorAll('.dwtg thead .dwt-flexchip, .dwtg thead .dwtg-flexrow').length;
      const strip = document.getElementById('dwtUntimed'); const closed = strip && !strip.querySelector('.dwt-flexchip');
      window._dwtFlexOpen = true; render(); await new Promise(z=>setTimeout(z, 150));
      const flex = [...document.querySelectorAll('#dwtUntimed .dwt-flexchip')].map(x=>x.textContent.trim());
      window._dwtFlexOpen = false; render(); await new Promise(z=>setTimeout(z, 150));
      const half = document.querySelector(`.dwtg td[data-date="${ids.wed}"][data-min="690"]`);
      const all = [...document.querySelectorAll(`.dwtg td[data-date="${ids.wed}"] .dwt-block`)].map(c=>c.querySelector('.dwt-block-title').textContent.trim()).filter(x=>/ZZ Team huddle|ZZ Client call/.test(x));
      return {n: chips.length, titles: chips.map(c=>c.querySelector('.dwt-block-title').textContent.trim()), stacked: !!r1 && (r1.left >= r0.right - 1 || r0.left >= r1.right - 1), level: new Set([...document.querySelectorAll('.dwtg tbody tr')].map(tr=>Math.round(tr.getBoundingClientRect().height))).size === 1, flex, inHead, closed,
        span: cell.getAttribute('rowspan'), halfCell: !!half, drawn: all.length};
    }, ids);
    if(r.n !== 2 || !r.stacked || !r.level) throw new Error('clash: ' + JSON.stringify(r));
    if(!r.flex.some(x=>/ZZ Loose end/.test(x)) || r.inHead || !r.closed) throw new Error('no time set: ' + JSON.stringify(r));
    if(r.span !== '2' || r.halfCell || r.drawn !== 2) throw new Error('11:00–12:00 should be one cell spanning two rows, each item drawn once: ' + JSON.stringify(r));
    return r.titles.join(' / ') + ' side by side in one cell spanning 11:00–12:00, every row the same height; each drawn once; "ZZ Loose end" in the closed strip above the week, header clear';
  });

  await t.step('empty 9–6 slots on a working day read Available and open the add form; others are blank', async () => {
    const r = await t.eval(async (ids)=>{
      const at = m => document.querySelector(`.dwtg td[data-date="${ids.thu}"][data-min="${m}"]`);
      const nine = at(540), seven = at(1140);
      const working = isWorkingDay(ids.thu);
      nine.querySelector('.dwt-slot').click(); await new Promise(z=>setTimeout(z, 150));
      const editor = (document.querySelector('.modal-head h3') || {}).textContent || '';
      closeModal();
      return {working, nine: nine.textContent.trim(), seven: seven.textContent.trim(), colour: getComputedStyle(nine.querySelector('.dwtg-avail')).backgroundColor, editor};
    }, ids);
    if(r.working && r.nine !== 'Available') throw new Error('9:00: ' + JSON.stringify(r));
    if(r.seven !== '') throw new Error('19:00 should be blank: ' + JSON.stringify(r));
    if(!/09:00/.test(r.editor) || !/planned/.test(r.editor)) throw new Error('add form: ' + r.editor);
    return '9:00 Available (' + r.colour + ') → ' + r.editor.replace(/\s+/g, ' ') + '; 19:00 blank';
  });

  await t.step('a 10:00–11:00 item is one block spanning both half-hours, not two', async () => {
    const r = await t.eval(async (ids)=>{
      const st = dwtState();
      const a = {id: uid('WA'), userId: st.userId, date: ids.thu, title: 'ZZ Branch Meeting', activityType: 'Blocked / recurring', plannedStart: '10:00', plannedEnd: '11:00', status: 'Planned', sourceType: 'manual', createdAt: new Date().toISOString(), createdBy: currentUser};
      a.sourceId = a.id; DB.workActivities.push(a); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 300));
      const cell = document.querySelector(`.dwtg td[data-date="${ids.thu}"][data-min="600"]`);
      const chips = [...document.querySelectorAll(`.dwtg td[data-date="${ids.thu}"] .dwt-block`)].filter(c=>/ZZ Branch Meeting/.test(c.textContent));
      const h = chips[0] ? chips[0].getBoundingClientRect().height : 0, row = document.querySelector('.dwtg tbody tr[data-min="600"]').getBoundingClientRect().height;
      return {span: cell && cell.getAttribute('rowspan'), n: chips.length, text: chips[0] ? chips[0].textContent.replace(/\s+/g, ' ').trim() : '', tall: h > row,
        cell1030: !!document.querySelector(`.dwtg td[data-date="${ids.thu}"][data-min="630"]`)};
    }, ids);
    if(r.span !== '2' || r.n !== 1 || r.cell1030 || !/10:00–11:00/.test(r.text) || !r.tall) throw new Error(JSON.stringify(r));
    return 'one block "' + r.text + '" spanning 10:00–11:00';
  });

  await t.step('dropping a block on another slot moves it to that time', async () => {
    const r = await t.eval(async (ids)=>{
      window._dwtDrag = {id: ids.b, occurrenceDate: ids.wed, grabOffset: 0};
      await dwtDrop({preventDefault(){}, currentTarget: document.body}, ids.thu, '14:00');
      const a = DB.workActivities.find(x=>x.id === ids.b);
      return a.date + ' ' + a.plannedStart + '–' + a.plannedEnd;
    }, ids);
    if(r !== ids.thu + ' 14:00–14:30') throw new Error(r);
    return 'moved to ' + r;
  });

  await t.step('a slot added twice shows once (done if either is), is named above the week, and nothing is removed by itself', async () => {
    const r = await t.eval(async (ids)=>{
      const st = dwtState(); const dates = weekDates(st.weekStart);
      const dow = d => new Date(d + 'T00:00:00').getDay();
      const mon = dates.find(d=>dow(d) === 1), wed = ids.wed;
      const mk = (o)=>Object.assign({id: uid('WA'), userId: st.userId, status: 'Planned', sourceType: 'manual', activityType: 'Blocked / recurring', createdBy: currentUser}, o);
      /* the first, Monday to Saturday every week, done on Wednesday; the same added again on Wednesday */
      const a = mk({date: mon, title: 'ZZ DD Meeting', plannedStart: '09:00', plannedEnd: '09:30', days: [1,2,3,4,5,6], repeatWeekly: true, createdAt: '2026-11-01T00:00:00.000Z', doneOn: {[wed]: {at: new Date().toISOString(), by: currentUser}}});
      const b = mk({date: wed, fromDate: wed, title: 'ZZ DD Meeting', plannedStart: '09:00', plannedEnd: '09:30', days: [1,2,3,4,5,6], repeatWeekly: true, createdAt: new Date().toISOString()});
      a.sourceId = a.id; b.sourceId = b.id;
      DB.workActivities.push(a, b); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 300));
      const cell = document.querySelector(`.dwtg td[data-date="${wed}"][data-min="540"]`);
      const chips = [...cell.querySelectorAll('.dwt-block')].filter(c=>/ZZ DD Meeting/.test(c.textContent)).map(c=>c.textContent.replace(/\s+/g, ' ').trim());
      const note = (document.getElementById('dwtDupes') || {}).innerText || '';
      const button = [...document.querySelectorAll('#dwtDupes button')].some(x=>/Remove the extra/.test(x.textContent));
      const fresh = await sget('workActivities', []);
      const fb = fresh.find(x=>x.id === b.id);
      return {chips, note, button, bKept: !!fb && !fb.deletedAt};
    }, ids);
    if(r.chips.length !== 1 || !/✓/.test(r.chips[0]) || !/2×/.test(r.chips[0])) throw new Error('shown: ' + JSON.stringify(r.chips));
    if(!/on the week twice/.test(r.note) || !/ZZ DD Meeting/.test(r.note)) throw new Error('note: ' + r.note);
    if(r.button || !r.bKept) throw new Error('removed: ' + JSON.stringify(r));
    return 'one chip "' + r.chips[0] + '"; note shown; no Remove the extra, both kept';
  });

  await t.step('the slot editor has no "No fixed time"; saving without a time is refused', async () => {
    const r = await t.eval(async (ids)=>{
      openDwtSlotEditor(ids.wed, '09:00'); await new Promise(z=>setTimeout(z, 150));
      const btn = [...document.querySelectorAll('button')].some(b=>/No fixed time/.test(b.textContent));
      document.getElementById('f_slotLabel').value = 'ZZ Untimed try';
      document.getElementById('f_slotFrom').value = ''; document.getElementById('f_slotTo').value = '';
      let said = ''; const oa = window.alert; window.alert = m=>{ said = String(m); };
      const before = DB.workActivities.length;
      await dwtSaveSlotNow(); await new Promise(z=>setTimeout(z, 200));
      window.alert = oa; closeModal();
      return {btn, said, added: DB.workActivities.length - before};
    }, ids);
    if(r.btn || !/time/i.test(r.said) || r.added) throw new Error(JSON.stringify(r));
    return 'no "No fixed time" button; "' + r.said + '"; nothing saved';
  });

  await t.step('adding a slot that is already there at that time asks first', async () => {
    const r = await t.eval(async (ids)=>{
      openDwtSlotEditor(ids.wed, '09:00'); await new Promise(z=>setTimeout(z, 150));
      document.getElementById('f_slotLabel').value = 'ZZ DD Meeting';
      const to = document.getElementById('f_slotTo'); if([...to.options].some(o=>o.value === '09:30')) to.value = '09:30';
      let asked = ''; const oc = window.confirm; window.confirm = m=>{ asked = m; return false; };
      const before = DB.workActivities.filter(a=>!a.deletedAt && a.title === 'ZZ DD Meeting').length;
      await dwtSaveSlot(); await new Promise(z=>setTimeout(z, 200));
      window.confirm = oc; closeModal();
      return {asked, added: DB.workActivities.filter(a=>!a.deletedAt && a.title === 'ZZ DD Meeting').length - before};
    }, ids);
    if(!/already on your DWT/.test(r.asked) || r.added !== 0) throw new Error(JSON.stringify(r));
    return 'asked: "' + r.asked.split('\n')[0] + '" — declined, nothing added';
  });

  await t.step('a long title in a tall block wraps to show every word; a half-hour block still fits its line', async () => {
    const r = await t.eval(async (ids)=>{
      const st = dwtState();
      const mk = (o)=>Object.assign({id: uid('WA'), userId: st.userId, status: 'Planned', sourceType: 'manual', activityType: 'Blocked / recurring', createdAt: new Date().toISOString(), createdBy: currentUser}, o);
      const long = 'ZZ With the Branch Head - Branch Review and Quarterly Planning';
      const tall = mk({date: ids.thu, title: long, plannedStart: '18:00', plannedEnd: '20:30'});
      const small = mk({date: ids.thu, title: long + ' again', plannedStart: '16:00', plannedEnd: '16:30'});
      DB.workActivities = DB.workActivities.concat([tall, small]); await save('workActivities');
      render(); await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('dwtgScroll'); box.scrollTop = box.scrollHeight; await new Promise(z=>setTimeout(z, 50));
      const look = id => { const c = [...document.querySelectorAll('.dwtg .dwt-block')].find(x=>x.getAttribute('onclick').includes(id));
        const t = c.querySelector('.dwt-block-title'), cr = c.getBoundingClientRect(), tr = t.getBoundingClientRect();
        return {lines: Math.round(tr.height / parseFloat(getComputedStyle(t).lineHeight)), whole: t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth + 1,
          inside: tr.bottom <= cr.bottom + 1, timeInside: (()=>{ const tm = c.querySelector('.dwtg-time'); return !tm || getComputedStyle(tm).display === 'none' || tm.getBoundingClientRect().bottom <= cr.bottom + 1; })()}; };
      return {tall: look(tall.id), small: look(small.id)};
    }, ids);
    if(r.tall.lines < 2 || !r.tall.whole || !r.tall.inside || !r.tall.timeInside) throw new Error('the tall block still cuts its title: ' + JSON.stringify(r.tall));
    if(!r.small.inside || !r.small.timeInside) throw new Error('the short block spills: ' + JSON.stringify(r.small));
    return 'the 18:00–20:30 block shows its whole title over ' + r.tall.lines + ' lines; the 30-minute block keeps ' + r.small.lines + ' line(s) inside it';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
  /* Reported 09-12-2026 with a screenshot: actuals 13:00–13:15, 13:16–13:40, 13:41–14:00 and 14:02–14:30 (none
     clashing) drawn in two columns, boxes overlapping, because a short block was laid out as a whole slot. */
  await t.step('back-to-back actual times that do not clash stay in one column and do not overlap', async () => {
    const r = await t.eval(async (ids)=>{
      const st = dwtState();
      const fri = weekDates(st.weekStart).find(d=>new Date(d + 'T00:00:00').getDay() === 5);
      const mk = (title, ps, pe, as, ae)=>({id: uid('WA'), userId: st.userId, date: fri, title, plannedStart: ps, plannedEnd: pe,
        actualStart: as, actualEnd: ae, status: 'Completed', sourceType: 'manual', activityType: 'Blocked / recurring', createdAt: new Date().toISOString(), createdBy: currentUser});
      const list = [mk('ZZ Back A', '13:00', '13:30', '13:00', '13:15'), mk('ZZ Back B', '13:00', '13:30', '13:16', '13:40'),
        mk('ZZ Back C', '13:00', '14:00', '13:41', '14:00'), mk('ZZ Back D', '14:00', '14:30', '14:02', '14:30')];
      DB.workActivities = (DB.workActivities || []).concat(list); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 400));
      const box = [...document.querySelectorAll('.dwtg-chip')].filter(el=>/ZZ Back [A-D]/.test(el.textContent))
        .map(el=>{ const b = el.getBoundingClientRect(); return {t: el.textContent.match(/ZZ Back ([A-D])/)[1], left: Math.round(b.left), w: Math.round(b.width), top: Math.round(b.top), bottom: Math.round(b.bottom)}; })
        .sort((a, b)=>a.top - b.top);
      return box;
    }, ids);
    if(r.length !== 4) throw new Error('found ' + r.length + ' of the 4 blocks');
    if(new Set(r.map(x=>x.left)).size !== 1) throw new Error('not one column: ' + JSON.stringify(r));
    for(let i = 1; i < r.length; i++) if(r[i].top < r[i - 1].bottom) throw new Error(r[i - 1].t + ' overlaps ' + r[i].t + ': ' + JSON.stringify(r));
    return 'one column, ' + r.map(x=>x.t + ' ' + (x.bottom - x.top) + 'px').join(' · ');
  });
  /* Reported 19-12-2026 with a screenshot: "Connect with…" (a short actual, about 09:39–09:50), "Freedomlifex…"
     09:50–10:20 and "Branch Meeting" 10:22–11:00 — none clashing — drawn in two columns. A block shorter than the
     smallest drawn height was counted as that height when columns were shared out, so it "clashed" with 09:50. */
  await t.step('a short actual followed straight on by the next stays in the same column', async () => {
    const r = await t.eval(async ()=>{
      const st = dwtState();
      const thu = weekDates(st.weekStart).find(d=>new Date(d + 'T00:00:00').getDay() === 4);
      const mk = (title, ps, pe, as, ae)=>({id: uid('WA'), userId: st.userId, date: thu, title, plannedStart: ps, plannedEnd: pe,
        actualStart: as, actualEnd: ae, status: 'Completed', sourceType: 'manual', activityType: 'Blocked / recurring', createdAt: new Date().toISOString(), createdBy: currentUser});
      const list = [mk('ZZ Inline Connect', '09:30', '10:00', '09:39', '09:50'), mk('ZZ Inline Review', '09:30', '10:00', '09:50', '10:20'),
        mk('ZZ Inline Branch', '10:00', '11:00', '10:22', '11:00')];
      DB.workActivities = (DB.workActivities || []).concat(list); await save('workActivities');
      navigate('dwt'); await new Promise(z=>setTimeout(z, 400));
      return [...document.querySelectorAll('.dwtg-chip')].filter(el=>/ZZ Inline /.test(el.textContent))
        .map(el=>{ const b = el.getBoundingClientRect(); return {t: el.textContent.match(/ZZ Inline (\w+)/)[1], left: Math.round(b.left), w: Math.round(b.width), top: Math.round(b.top), bottom: Math.round(b.bottom)}; })
        .sort((a, b)=>a.top - b.top);
    });
    if(r.length !== 3) throw new Error('found ' + r.length + ' of the 3 blocks');
    if(new Set(r.map(x=>x.left)).size !== 1) throw new Error('not one column: ' + JSON.stringify(r));
    for(let i = 1; i < r.length; i++) if(r[i].top < r[i - 1].bottom) throw new Error(r[i - 1].t + ' overlaps ' + r[i].t + ': ' + JSON.stringify(r));
    return 'one column, ' + r.map(x=>x.t + ' ' + (x.bottom - x.top) + 'px').join(' · ');
  });
});
