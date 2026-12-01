/* CHANGES SUGGESTED BY SWAMY SIR (15-11-2026).

   1. FQ: situation-based, not pain-based.
   2. FQ result: life and health insurance advice follows the answers, with
      no figures — advisory wording.
   3. FQ: "Book Your Appointment with our RM to Know How to Improve Your FQ Score".
   4. LMS: Skip on every stage but the compliance one, for everybody.
   5. FSL input: Expense → Expense + EMI.
   6. Input sheet: the DOB and occupation the RM entered reach the client's form.
   7. Client-facing pages: no red or alarm orange.
   8. DWT: seven days, "Just this day" keeps the day, nothing in the past, one
      day's edit or clear touches only that day.
   (9, the phone layout, is mobile-layout.) */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('1 · 3 · the FQ page speaks of situations, and offers the appointment in the firm\'s words', async () => {
    const html = await t.eval(async ()=>(await (await fetch('/')).text()));
    if(/pain-based/i.test(html)) throw new Error('"pain-based" is still on the page');
    if(!/Personalized situation-based questions/.test(html)) throw new Error('the situation-based strip is missing');
    if(!/Book Your Appointment with our RM to Know How to Improve Your FQ Score/.test(html)) throw new Error('the appointment wording is missing');
    const r = await t.eval(()=>{ const c = {stage: fqStageConfig('FQ_YOUNG'), lowest: {name: 'Clarity', percent: 30}, score: 40};
      return fqaAnalysisText(c); });
    if(/pain/i.test(r)) throw new Error('the analysis still says pain: ' + r);
    return 'situation-based; appointment wording in place';
  });

  await t.step('2 · insurance advice follows the answers, with no amounts', async () => {
    const r = await t.eval(()=>{
      const out = {};
      ['FQ_YOUNG', 'FQ_YOUNGMARRIED', 'FQ_MARRIEDCHILD', 'FQ_GOLDEN'].forEach(type=>{
        const {health, life} = fqInsuranceQuestions(type);
        const pick = (q, i)=>q ? {[q.k]: q.opts[i]} : {};
        out[type] = {
          health: !!health, life: !!life,
          good: fqActionsFor(type, Object.assign({}, pick(health, 0), pick(life, 0))),
          poor: fqActionsFor(type, Object.assign({}, pick(health, 3), pick(life, 3))),
          stageSteps: (fqStageConfig(type).actions || []),
        };
      });
      return out;
    });
    const bad = [];
    Object.entries(r).forEach(([type, x])=>{
      if(!x.health) bad.push(type + ': no health question found');
      const ins = l => /insurance|policy|cover/i.test(l);
      const insGood = x.good.filter(ins), insPoor = x.poor.filter(ins);
      [...insGood, ...insPoor].forEach(l=>{ if(/\d/.test(l) || /\b\d+\s*(L|lakh|Cr|crore|x)\b/i.test(l)) bad.push(type + ': a figure in "' + l + '"'); });
      if(!insGood.length || !insPoor.length) bad.push(type + ': no insurance advice');
      if(insGood.join() === insPoor.join()) bad.push(type + ': the same advice whatever the answer');
      if(x.good.concat(x.poor).some(l=>/20x|floater 10L|top-up 20L|1Cr term|25L health/i.test(l))) bad.push(type + ': an old figure-based step survives');
    });
    if(bad.length) throw new Error(bad.join(' | '));
    return 'every stage: advice changes with the answers, never a figure';
  });

  await t.step('4 · LMS: Skip on an ordinary stage, recorded; never on the compliance stage', async () => {
    const r = await t.eval(async ()=>{
      const mk = st=>{ const l = {id: uid('LMS'), firstName: 'ZZ Skip', lastName: st, mobile: '9000044444', assignedTo: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
        initState('LMS', l); l.status = st; DB.leads.push(l); return l; };
      const a = mk('created'), b = mk('onboardingExplained');
      await save('leads');
      navigate('lms', a.id); await new Promise(z=>setTimeout(z, 250));
      const btnA = !!document.getElementById('lmsSkipBtn');
      navigate('lms', b.id); await new Promise(z=>setTimeout(z, 250));
      const btnB = !!document.getElementById('lmsSkipBtn');
      await lmsSkipStep(a.id); await new Promise(z=>setTimeout(z, 200));
      const after = DB.leads.find(x=>x.id === a.id);
      return {btnA, btnB, state: after.status, skipped: (after.lmsSkipped || []).map(x=>x.state), hist: (after.blueprintHistory || []).slice(-1)[0],
        audit: DB.auditLog.some(x=>x.recordId === a.id && x.action === 'Stage Skipped')};
    });
    if(!r.btnA) throw new Error('no Skip on an ordinary LMS stage');
    if(r.btnB) throw new Error('Skip offered on the compliance stage');
    if(r.state !== 'warmUpCallScheduled' || r.skipped[0] !== 'created' || !r.hist.skipped || !r.audit) throw new Error('skip not recorded: ' + JSON.stringify(r));
    return 'skipped Lead Created → Warm Up Call Scheduled, recorded; no Skip on Onboarding Explained — CIF Sent';
  });

  await t.step('5 · the FSL input asks for Expense + EMI', async () => {
    const lbl = await t.eval(()=>(((FSL_FORM.find(s=>s.key === 'cashflow') || {}).fields || []).find(f=>f.k === 'cash.expense') || {}).label);
    if(lbl !== 'Expense + EMI') throw new Error('label is ' + lbl);
    return lbl;
  });

  await t.step('6 · the DOB and occupation the RM entered reach the client\'s form, and the record', async () => {
    const r = await t.eval(()=>{
      const l = {id: uid('LMS'), firstName: 'ZZ Sheet', lastName: 'Person', mobile: '9000055555', email: 'zz.sheet@finowise.test', assignedTo: currentUser, createdAt: new Date().toISOString()};
      initState('LMS', l); DB.leads.push(l);
      /* The RM's sheet, as saved. */
      fslWriteState(l, {personal: {dob: '1984-06-21', occupation: 'Business'}});
      const viaRecord = {dob: l.dob, occupation: l.occupation};
      const pre = unifiedBasicsPrefill({type: 'FSL', leadId: l.id});
      /* A lead whose record has neither, but whose sheet does. */
      const m = {id: uid('LMS'), firstName: 'ZZ Sheet', lastName: 'Only', assignedTo: currentUser, createdAt: new Date().toISOString(),
        formData: {FSL: {personal: {dob: '1990-01-15', occupation: 'Salaried'}}}};
      initState('LMS', m); DB.leads.push(m);
      const pre2 = unifiedBasicsPrefill({type: 'FSL', leadId: m.id});
      /* And an occupation already verified on the record is not overwritten. */
      const v = {id: uid('LMS'), firstName: 'ZZ Verified', lastName: 'Person', profession: 'Doctor', dob: '1970-01-01', assignedTo: currentUser, createdAt: new Date().toISOString()};
      initState('LMS', v); DB.leads.push(v);
      fslWriteState(v, {personal: {dob: '1999-09-09', occupation: 'Student'}});
      return {viaRecord, pre: {dob: pre.me_dob, occ: pre.me_occupation}, pre2: {dob: pre2.me_dob, occ: pre2.me_occupation}, kept: {dob: v.dob, occ: v.occupation || v.profession}};
    });
    if(r.viaRecord.dob !== '1984-06-21' || r.viaRecord.occupation !== 'Business') throw new Error('not written to the record: ' + JSON.stringify(r.viaRecord));
    if(r.pre.dob !== '1984-06-21' || r.pre.occ !== 'Business') throw new Error('not on the client\'s form: ' + JSON.stringify(r.pre));
    if(r.pre2.dob !== '1990-01-15' || r.pre2.occ !== 'Salaried') throw new Error('the sheet\'s values were not read: ' + JSON.stringify(r.pre2));
    if(r.kept.dob !== '1970-01-01' || r.kept.occ !== 'Doctor') throw new Error('verified details were overwritten: ' + JSON.stringify(r.kept));
    return 'on the record and the client\'s form; verified details untouched';
  });

  await t.step('7 · nothing on a client\'s page is red or alarm orange', async () => {
    const r = await t.eval(()=>{
      const bands = ['FQ_YOUNG', 'FQ_YOUNGMARRIED', 'FQ_MARRIEDCHILD', 'FQ_GOLDEN'].flatMap(k=>fqStageConfig(k).bands.map(b=>String(b.color).toLowerCase()));
      const el = document.createElement('div'); el.className = 'public-wrap'; document.body.appendChild(el);
      const cs = getComputedStyle(el); const vars = {danger: cs.getPropertyValue('--danger').trim(), warn: cs.getPropertyValue('--warn').trim(), deep: cs.getPropertyValue('--gold-deep').trim()};
      el.remove();
      return {bands, vars, pdfDeep: PDF_C.deep, pdfLight: PDF_C.light};
    });
    const reds = r.bands.filter(c=>['#d0342c', '#e8763f', '#b91c1c', '#dc2626'].includes(c));
    if(reds.length) throw new Error('alarm colours in the result bands: ' + reds.join(','));
    if(/^#(b91c1c|dc2626|c2410c)$/i.test(r.vars.danger) || /^#c2410c$/i.test(r.vars.deep)) throw new Error('client pages still use red: ' + JSON.stringify(r.vars));
    if(r.pdfDeep[0] > 0.5 && r.pdfDeep[1] < 0.35) throw new Error('the report still writes in deep orange');
    return 'bands, page colours and the report palette are calm';
  });

  await t.step('8 · DWT: seven named days, and "Just this day" keeps Saturday', async () => {
    const r = await t.eval(async ()=>{
      const st = dwtState(); const days = weekDates(st.weekStart);
      openDwtSlotEditor(days[0], '09:00'); await new Promise(z=>setTimeout(z, 150));
      const chips = [...document.querySelectorAll('#dwtDayChips button')].map(b=>b.textContent.trim());
      dwtToggleDay(1); dwtToggleDay(6);                     // Monday off, Saturday on
      document.getElementById('f_slotWeekly').checked = true;
      [...document.querySelectorAll('.dwt-daylink')].find(a=>/Just this day/.test(a.textContent)).click();
      const after = window._dwtSlot.days.slice(), weekly = document.getElementById('f_slotWeekly').checked;
      closeModal();
      return {chips, after, weekly};
    });
    if(r.chips.length !== 7 || r.chips.join(',') !== 'Mon,Tue,Wed,Thu,Fri,Sat,Sun') throw new Error('day buttons: ' + r.chips.join(','));
    if(r.after.join() !== '6') throw new Error('"Just this day" changed the day to ' + r.after.join());
    if(r.weekly) throw new Error('"Just this day" still repeats every week');
    return 'Mon…Sun; Saturday kept; not repeating';
  });

  await t.step('8 · a weekly slot across all days writes nothing before today', async () => {
    const r = await t.eval(async ()=>{
      const st = dwtState(); const days = weekDates(st.weekStart); const today = localDateKey();
      openDwtSlotEditor(days[0], '07:00'); await new Promise(z=>setTimeout(z, 150));
      document.getElementById('f_slotLabel').value = 'ZZ Bulk Standup';
      dwtQuickDays('0,1,2,3,4,5,6', 1);
      document.getElementById('f_slotWeekly').checked = true;
      await dwtSaveSlot();
      const a = DB.workActivities.filter(x=>x.title === 'ZZ Bulk Standup' && !x.deletedAt).pop();
      const yesterday = addInterval(today, -1, 'Days'), nextWeek = addInterval(today, 7, 'Days');
      return {id: a.id, fromDate: a.fromDate, today: dwtOccursOn(a, today), yesterday: dwtOccursOn(a, yesterday), nextWeek: dwtOccursOn(a, nextWeek), today_: today};
    });
    if(r.fromDate !== r.today_) throw new Error('no start date set: ' + r.fromDate);
    if(r.yesterday) throw new Error('an entry was written for yesterday');
    if(!r.today || !r.nextWeek) throw new Error('today or next week is missing');
    return 'from today on; yesterday empty';
  });

  await t.step('8 · editing or clearing one day changes only that day', async () => {
    const r = await t.eval(async ()=>{
      const today = localDateKey(), tomorrow = addInterval(today, 1, 'Days'), later = addInterval(today, 2, 'Days');
      const series = DB.workActivities.filter(x=>x.title === 'ZZ Bulk Standup' && !x.deletedAt && !x.seriesOf).pop();
      openDwtSlotEditor(today, null, series.id); await new Promise(z=>setTimeout(z, 150));
      const hasAllBox = !!document.getElementById('f_slotAllDays');
      document.getElementById('f_slotLabel').value = 'ZZ Standup — today moved';
      await dwtSaveSlot();
      const one = DB.workActivities.find(x=>x.seriesOf === series.id && !x.deletedAt);
      window.confirm = ()=>true;
      await dwtClearSlot(series.id, tomorrow, 'one');
      const s2 = DB.workActivities.find(x=>x.id === series.id);
      return {hasAllBox, seriesTitle: s2.title, seriesDeleted: !!s2.deletedAt, skip: s2.skipDates || [], one: one && {title: one.title, date: one.date, repeats: one.repeatWeekly},
        todaySeries: dwtOccursOn(s2, today) && !(s2.skipDates || []).includes(today), laterSeries: dwtOccursOn(s2, later) && !(s2.skipDates || []).includes(later)};
    });
    if(!r.hasAllBox) throw new Error('no choice to apply a change to every day');
    if(r.seriesTitle !== 'ZZ Bulk Standup') throw new Error('editing one day renamed the whole series: ' + r.seriesTitle);
    if(!r.one || r.one.title !== 'ZZ Standup — today moved' || r.one.repeats) throw new Error('the one day was not changed on its own: ' + JSON.stringify(r.one));
    if(r.todaySeries) throw new Error('the series still shows on the edited day as well');
    if(r.seriesDeleted || !r.laterSeries) throw new Error('clearing one day removed other days');
    if(r.skip.length !== 2) throw new Error('skip dates: ' + r.skip.join(','));
    return 'today changed on its own; tomorrow cleared on its own; every other day untouched';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
