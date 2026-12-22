/* MEETING ATTENDEES — AUTOMATIC DWT / DJT (10-12-2026).

   Asked: "a single meeting scheduled anywhere in BOSS should automatically reflect in the organizer's and
   all internal attendees' respective DWT and DJT." Every scheduling form takes attendees by email; a BOSS
   person's registered email makes them an internal attendee (on their DWT and DJT, told in BOSS), any other
   address is an external guest (invitation only). Reschedule and cancel follow on everybody's week and day,
   with no duplicates; a clash on anybody's DWT is flagged before booking; the server's DJT and access rule
   read the same attendees. Synthetic data only. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  const base = t.base;
  await t.home();
  const today = await t.eval(() => new Date().toISOString().slice(0, 10));
  let ids;

  await t.step('three colleagues with registered emails (two departments) and accounts', async () => {
    ids = await t.eval(async () => {
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r => r.name || r).find(r => r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, email, dept) => ({id: uid('USR'), name, email, department: dept, role, status: 'Active', scope: 'own', branch: 'Varanasi',
        perms: {Meetings: {view: 1, edit: 1, create: 1}, DST: {view: 1, edit: 1, create: 1}}, adminFlags: {}, documents: [], notes: [], createdAt: now});
      const a = mk('ZZ Asha Attendee', 'zz.asha@firm.test', 'Sales');
      const b = mk('ZZ Bhanu Attendee', 'ZZ.Bhanu@Firm.test', 'Operations');
      const c = mk('ZZ Chetan Outsider', 'zz.chetan@firm.test', 'Sales');
      DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([a, b, c]);
      await save('team');
      const pw = {};
      for(const m of [a, c]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password;
      }
      const cl = {id: uid('CMS'), cmsName: 'ZZ Review Client', rmName: currentUser, branch: 'Varanasi', clientCategory: '', createdAt: now, createdBy: currentUser};
      initState('CMS', cl); DB.clients.push(cl); await save('clients');
      window.confirm = () => true;
      return {a: a.id, b: b.id, c: c.id, me: currentUser, emails: {[a.id]: a.email, [c.id]: c.email}, pw, client: cl.id, build: window.CRM_BUILD};
    });
    return 'Asha (Sales), Bhanu (Operations), Chetan (not invited)';
  });

  const day = n => t.eval(n => addInterval(new Date().toISOString().slice(0, 10), n, 'Days'), n);
  const d1 = await day(3), d2 = await day(5);
  const weekOf = (who, date) => t.eval(([who, date]) => dwtBlocks(who, weekDates(weekStartOf(date))).filter(b => b.sourceType === 'meeting' && /ZZ /.test(b.title))
    .map(b => ({id: b.sourceId, date: b.date, start: b.plannedStart, end: b.plannedEnd, status: b.status, sub: b.subtitle})), [who, date]);
  const djt = (who, date) => t.eval(([who, date]) => djtWork(date, who).filter(w => w.source === 'Meeting' || w.source === 'ARC').filter(w => /ZZ /.test(w.title))
    .map(w => ({id: w.sourceId, title: w.title, time: w.time, detail: w.detail, status: w.status, cancelled: w.cancelled, movable: w.movable})), [who, date]);
  const notes = who => t.eval(who => DB.notifications.filter(n => n.userId === who && n.kind === 'meeting').map(n => n.title), who);
  let mid;

  t.section('the Meetings form');

  if(process.env.BOSS_SHOTS){
    await t.eval(async () => { openMeetingForm(); await new Promise(z => setTimeout(z, 200));
      const box = document.getElementById('f_mtgAttendees'); box.value = 'zz.asha@firm.test, ZZ.Bhanu@Firm.test, guest@outside.test'; box.dispatchEvent(new Event('input'));
      document.getElementById('f_mtgAttendees_preview').scrollIntoView({block: 'end'}); });
    await t.page.screenshot({path: require('path').join(process.env.BOSS_SHOTS, 'meeting-attendees.png')});
    await t.eval(() => closeModal());
  }
  await t.step('attendees are taken by email: a colleague\'s registered email is internal (with department), anyone else external', async () => {
    const r = await t.eval(async ([d1, ids]) => {
      openMeetingForm();
      await new Promise(z => setTimeout(z, 200));
      document.getElementById('f_subject').value = 'ZZ Quarterly Plan';
      document.getElementById('f_meetingType').value = cfgLabels('arc.meetingTypes')[0];
      document.getElementById('f_scheduledDate').value = d1;
      document.getElementById('f_scheduledTime').value = '11:00';
      document.getElementById('f_mtgDuration').value = '90';
      document.getElementById('f_mtgAgenda').value = 'ZZ Review the plan\nsecond line';
      const box = document.getElementById('f_mtgAttendees');
      box.value = 'zz.asha@firm.test, guest@outside.test'; box.dispatchEvent(new Event('input'));
      const pick = document.getElementById('f_mtgAttendees_pick');
      pick.value = [...pick.options].find(o => /ZZ Bhanu/.test(o.textContent)).value; pick.dispatchEvent(new Event('change'));
      const preview = document.getElementById('f_mtgAttendees_preview').innerText;
      const btn = [...document.querySelectorAll('#overlay .modal button.primary')].pop(); btn._pressedAt = 0; btn.click();
      await new Promise(z => setTimeout(z, 900));
      const m = DB.meetings.find(x => x.subject === 'ZZ Quarterly Plan');
      return {preview, box: box.value, m: m && {id: m.id, int: m.attendeesInternal, ext: m.attendeesExternal, dur: m.durationMin, org: m.assignTo || m.createdBy}};
    }, [d1, ids]);
    if(!r.m) throw new Error('not saved; box=' + r.box);
    if(!/Internal[\s\S]*ZZ Asha Attendee \(Sales\)[\s\S]*ZZ Bhanu Attendee \(Operations\)/.test(r.preview) || !/External[\s\S]*guest@outside\.test/.test(r.preview))
      throw new Error('preview: ' + r.preview);
    if(JSON.stringify(r.m.int.slice().sort()) !== JSON.stringify([ids.a, ids.b].sort()) || JSON.stringify(r.m.ext) !== '["guest@outside.test"]')
      throw new Error('split: ' + JSON.stringify(r.m));
    mid = r.m.id;
    return 'internal: Asha, Bhanu (Bhanu’s email matched whatever its capitals) · external: guest@outside.test';
  });

  await t.step('the meeting is on the DWT of the organizer and of each internal attendee — one record, blocking 11:00–12:30', async () => {
    for(const who of [ids.me, ids.a, ids.b]){
      const w = (await weekOf(who, d1)).filter(b => b.id === mid);
      if(w.length !== 1 || w[0].date !== d1 || w[0].start !== '11:00' || w[0].end !== '12:30') throw new Error(who + ': ' + JSON.stringify(w));
    }
    const sub = (await weekOf(ids.a, d1)).find(b => b.id === mid).sub;
    if(!/Organizer: /.test(sub)) throw new Error('attendee block does not name the organizer: ' + sub);
    if((await weekOf(ids.c, d1)).some(b => b.id === mid)) throw new Error('on a colleague who was not invited');
    const copies = await t.eval(mid => DB.meetings.filter(m => m.id === mid).length + DB.workActivities.filter(a => a.sourceId === mid).length, mid);
    if(copies !== 1) throw new Error('copies: ' + copies);
    return 'organizer, Asha, Bhanu: ' + d1 + ' 11:00–12:30 · not on Chetan · one meeting record';
  });

  await t.step('each internal attendee\'s DJT has it: title, start and end, agenda, organizer, attendees, status', async () => {
    const w = (await djt(ids.a, d1)).find(x => x.id === mid);
    if(!w) throw new Error('not on Asha’s DJT');
    if(w.title !== 'ZZ Quarterly Plan' || w.time !== '11:00 AM–12:30 PM' || w.status !== 'Scheduled') throw new Error(JSON.stringify(w));
    if(!/Organizer: /.test(w.detail) || !/Attendees: .*ZZ Bhanu Attendee.*guest@outside\.test/.test(w.detail) || !/Agenda: ZZ Review the plan/.test(w.detail))
      throw new Error('detail: ' + w.detail);
    if(w.movable) throw new Error('an attendee could carry the organizer’s meeting forward');
    const o = (await djt(ids.me, d1)).find(x => x.id === mid);
    if(!o || !o.movable || !/Attendees: .*ZZ Asha Attendee/.test(o.detail)) throw new Error('organizer: ' + JSON.stringify(o));
    return w.time + ' · ' + w.detail;
  });

  await t.step('internal attendees are told in BOSS; the outside guest gets the invitation email', async () => {
    const na = await notes(ids.a), nb = await notes(ids.b);
    if(!na.some(x => /added you to a meeting/.test(x)) || !nb.some(x => /added you to a meeting/.test(x))) throw new Error(JSON.stringify({na, nb}));
    await t.wait(800);
    const to = t.mail.received.map(m => m.to.join(','));
    if(!to.some(x => /guest@outside\.test/.test(x))) throw new Error('no invitation to the guest: ' + JSON.stringify(to));
    if(to.some(x => /zz\.asha@|bhanu@/i.test(x))) throw new Error('an internal attendee was mailed the guest invitation');
    return 'Asha, Bhanu notified · invitation to guest@outside.test';
  });

  await t.step('rescheduling moves it on everybody\'s DWT and DJT at once — still one meeting', async () => {
    t.mail.clear();
    await t.eval(async ([mid, d2]) => {
      openMeetingForm(mid); await new Promise(z => setTimeout(z, 200));
      document.getElementById('f_scheduledDate').value = d2;
      document.getElementById('f_scheduledTime').value = '15:00';
      const btn = [...document.querySelectorAll('#overlay .modal button.primary')].pop(); btn._pressedAt = 0; btn.click();
      await new Promise(z => setTimeout(z, 900));
    }, [mid, d2]);
    for(const who of [ids.me, ids.a, ids.b]){
      if((await djt(who, d1)).some(x => x.id === mid)) throw new Error('still on the old day for ' + who);
      const w = (await djt(who, d2)).find(x => x.id === mid);
      if(!w || w.time !== '3:00 PM–4:30 PM') throw new Error('new day for ' + who + ': ' + JSON.stringify(w));
      const b = (await weekOf(who, d2)).filter(x => x.id === mid);
      if(b.length !== 1 || b[0].date !== d2 || b[0].start !== '15:00') throw new Error('DWT for ' + who + ': ' + JSON.stringify(b));
    }
    if(!(await notes(ids.a)).some(x => /rescheduled/i.test(x))) throw new Error('Asha not told of the move');
    const n = await t.eval(() => DB.meetings.filter(m => m.subject === 'ZZ Quarterly Plan').length);
    if(n !== 1) throw new Error('duplicates: ' + n);
    await t.wait(800);
    if(!t.mail.received.some(m => m.to.join(',').includes('guest@outside.test'))) throw new Error('the guest was not sent the new time');
    return d2 + ' 3:00 PM–4:30 PM on all three · Asha told · guest re-invited · one record';
  });

  await t.step('cancelling cancels it on everybody\'s DWT and DJT', async () => {
    await t.eval(async mid => {
      openMeetingForm(mid); await new Promise(z => setTimeout(z, 200));
      document.getElementById('f_status').value = cfgLabels('arc.meetingStatuses').find(o => /cancel/i.test(o));
      const btn = [...document.querySelectorAll('#overlay .modal button.primary')].pop(); btn._pressedAt = 0; btn.click();
      await new Promise(z => setTimeout(z, 900));
    }, mid);
    for(const who of [ids.me, ids.a, ids.b]){
      const w = (await djt(who, d2)).find(x => x.id === mid);
      if(!w || !w.cancelled) throw new Error('DJT for ' + who + ': ' + JSON.stringify(w));
      const b = (await weekOf(who, d2)).find(x => x.id === mid);
      if(!b || b.status !== 'Cancelled') throw new Error('DWT for ' + who + ': ' + JSON.stringify(b));
    }
    if(!(await notes(ids.b)).some(x => /cancelled/i.test(x))) throw new Error('Bhanu not told');
    return 'cancelled for the organizer, Asha and Bhanu';
  });

  t.section('a clash on anybody\'s DWT');

  await t.step('a meeting over an attendee\'s booked DWT slot is flagged before booking; declined books nothing', async () => {
    const r = await t.eval(async ([ids, d1]) => {
      const a = {id: uid('WA'), userId: ids.b, date: d1, days: [new Date(d1 + 'T00:00:00').getDay()], repeatWeekly: false, activityType: 'Admin', title: 'ZZ Bhanu Busy',
        plannedStart: '10:00', plannedEnd: '11:00', status: 'Planned', sourceType: 'manual', createdAt: new Date().toISOString(), createdBy: ids.b};
      a.sourceId = a.id; DB.workActivities.push(a); await save('workActivities');
      let asked = '';
      window.confirm = msg => { asked = msg; return false; };
      openMeetingForm(); await new Promise(z => setTimeout(z, 200));
      document.getElementById('f_subject').value = 'ZZ Clashing Meeting';
      document.getElementById('f_meetingType').value = cfgLabels('arc.meetingTypes')[0];
      document.getElementById('f_scheduledDate').value = d1;
      document.getElementById('f_scheduledTime').value = '10:30';
      document.getElementById('f_mtgAttendees').value = 'zz.bhanu@firm.test';
      const btn = [...document.querySelectorAll('#overlay .modal button.primary')].pop(); btn._pressedAt = 0; btn.click();
      await new Promise(z => setTimeout(z, 700));
      const declined = DB.meetings.filter(m => m.subject === 'ZZ Clashing Meeting').length;
      window.confirm = () => true;
      btn._pressedAt = 0; btn.click();
      await new Promise(z => setTimeout(z, 900));
      const m = DB.meetings.find(x => x.subject === 'ZZ Clashing Meeting');
      return {asked, declined, flagged: m && m.clashFlagged};
    }, [ids, d1]);
    if(!/Time clash/.test(r.asked) || !/ZZ Bhanu Attendee \(Operations\): “ZZ Bhanu Busy” 10:00–11:00/.test(r.asked)) throw new Error('asked: ' + r.asked);
    if(r.declined !== 0) throw new Error('booked although declined');
    if(!r.flagged || r.flagged[0].userId !== ids.b) throw new Error('not flagged on the meeting: ' + JSON.stringify(r.flagged));
    return r.asked.split('\n').slice(0, 2).join(' / ');
  });

  t.section('every other scheduling form');

  await t.step('the stage scheduler (LMS): a colleague among the attendees gets it on their DWT and DJT', async () => {
    const r = await t.eval(async ([ids, d1]) => {
      const l = {id: uid('LEAD'), firstName: 'ZZ', lastName: 'Stage Lead', mobile: '9800022222', email: 'zz.stagelead@example.com',
        assignedTo: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('LMS', l); l.status = 'qualified'; DB.leads.push(l); await save('leads');
      const tr = availableTransitions('LMS', 'qualified', 'forward', l).find(x => MEETING_SCHEDULE_TRANSITIONS.has(x.id));
      openScheduleMeetingModal('LMS', l.id, tr.id);
      await new Promise(z => setTimeout(z, 300));
      const sel = document.getElementById('f_schedPlatform'); sel.value = [...sel.options].find(o => /offline|person|office/i.test(o.value)) ? [...sel.options].find(o => /offline|person|office/i.test(o.value)).value : sel.value;
      await meetingPlatformChosen();
      if(!document.getElementById('f_schedLink').value) document.getElementById('f_schedLink').value = 'https://meet.example.com/zz';
      document.getElementById('f_schedWhen').value = d1 + 'T16:00';
      document.getElementById('f_schedDuration').value = '45';
      document.getElementById('f_schedAttendee').value = 'zz.asha@firm.test';
      document.getElementById('f_sendEmail').checked = false;
      await submitScheduleMeeting('LMS', l.id, tr.id);
      const m = DB.meetings.filter(x => x.linkedRecordId === l.id).pop();
      return m && {id: m.id, int: m.attendeesInternal, dur: m.durationMin};
    }, [ids, d1]);
    if(!r || JSON.stringify(r.int) !== JSON.stringify([ids.a]) || r.dur !== 45) throw new Error(JSON.stringify(r));
    const w = (await t.eval(([who, date, id]) => djtWork(date, who).find(x => x.sourceId === id), [ids.a, d1, r.id]));
    if(!w || w.time !== '4:00 PM–4:45 PM') throw new Error('not on Asha’s DJT: ' + JSON.stringify(w));
    const b = await t.eval(([who, date, id]) => dwtBlocks(who, weekDates(weekStartOf(date))).find(x => x.sourceId === id), [ids.a, d1, r.id]);
    if(!b || b.plannedStart !== '16:00' || b.plannedEnd !== '16:45') throw new Error('not on Asha’s DWT: ' + JSON.stringify(b));
    return 'Asha: ' + w.time;
  });

  await t.step('the ARC review form: attendees are on it, and on their DWT and DJT', async () => {
    const r = await t.eval(async ([ids, d1]) => {
      openArcScheduleForm(ids.client);
      await new Promise(z => setTimeout(z, 200));
      document.getElementById('f_arcDate').value = d1;
      document.getElementById('f_arcTime').value = '09:00';
      document.getElementById('f_arcSchedAttendees').value = 'ZZ.BHANU@firm.test, family@outside.test';
      await saveArcSchedule(ids.client, '');
      const m = DB.meetings.filter(x => x.isArc && x.clientId === ids.client).pop();
      return m && {id: m.id, int: m.attendeesInternal, ext: m.attendeesExternal};
    }, [ids, d1]);
    if(!r || JSON.stringify(r.int) !== JSON.stringify([ids.b]) || JSON.stringify(r.ext) !== '["family@outside.test"]') throw new Error(JSON.stringify(r));
    const w = await t.eval(([who, date, id]) => djtWork(date, who).find(x => x.sourceId === id), [ids.b, d1, r.id]);
    if(!w || w.source !== 'ARC' || w.time !== '9:00 AM–10:00 AM') throw new Error(JSON.stringify(w));
    return 'Bhanu has the review at ' + w.time;
  });

  t.section('the server');

  await t.step('an attendee reads the meeting they are on; a colleague not on it does not', async () => {
    const S = {};
    async function as(who){
      const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
      let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
      if(!cookie) throw new Error('could not sign in ' + r.status);
      const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
      const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
      cookie = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;     // a password change renews the session here
      const res = await fetch(base + '/api/storage/meetings', {headers: {Cookie: cookie, 'X-CRM-Build': ids.build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}});
      return JSON.parse(((await res.json()) || {}).value || '[]');
    }
    const a = (await as(ids.a)).filter(m => /^ZZ /.test(m.subject || '')).map(m => m.subject).sort();
    const c = (await as(ids.c)).filter(m => /^ZZ /.test(m.subject || '')).map(m => m.subject);
    if(!a.includes('ZZ Quarterly Plan') || a.includes('ZZ Clashing Meeting')) throw new Error('Asha reads: ' + a.join(', '));
    if(c.length) throw new Error('Chetan reads: ' + c.join(', '));
    return 'Asha: ' + a.join(', ') + ' · Chetan: none';
  });

  await t.step('the 9 o\'clock DJT letter of an attendee lists the meeting with its organizer and end time', async () => {
    await t.eval(async ([ids, today]) => {
      DB.config.general = Object.assign({}, DB.config.general, {djtDailyEmail: true}); await save('config');
      DB.meetings.push({id: uid('MTG'), subject: 'ZZ Today Standup', meetingType: 'Internal', scheduledDate: today, scheduledTime: '12:00', durationMin: 30,
        assignTo: currentUser, createdBy: currentUser, status: 'Scheduled', attendee: 'zz.asha@firm.test', attendeesInternal: [ids.a], attendeesExternal: [], createdAt: new Date().toISOString()});
      await save('meetings');
    }, [ids, today]);
    t.mail.clear();
    await t.eval(async when => { await fetch('/api/reminders/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({at: when})}); }, today + 'T09:00:00Z');
    await t.wait(900);
    const m = t.mail.received.find(x => x.to.join(',').includes('zz.asha@') && /Your day/.test(x.subject));
    if(!m) throw new Error('no letter for Asha: ' + JSON.stringify(t.mail.received.map(x => x.to.join(',') + ' ' + x.subject)));
    const txt = m.text || m.body;
    if(!/ZZ Today Standup/.test(txt) || !/12:00–12:30/.test(txt) || !/Organizer: /.test(txt)) throw new Error('letter:\n' + txt.slice(0, 1500));
    return 'letter lists "ZZ Today Standup" 12:00–12:30 with the organizer';
  });
});
