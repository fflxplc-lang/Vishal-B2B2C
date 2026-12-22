/* THE DJT EMAIL SENDS AT THE TIME SET IN SETUP.

   The "Your day" letter used to go out at a fixed 09:00 with no latest time,
   so a server that came up at 17:23 sent "Good morning" letters in the
   evening; and the Setup › Notifications DJT switches were saved where the
   server never looked. Now Setup › DJT: Send Time and DJT: Do Not Send After
   decide the window, the greeting follows the hour, and the on/off switch
   is the one Setup writes. Run through /api/reminders/run
   (CRM_REMINDERS=manual, CRM_BUSINESS_TZ=UTC). */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  const day = n => t.eval(n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10), n);
  const run = (date, hhmm) => t.eval(async when => {
    const r = await fetch('/api/reminders/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({at: when})});
    return (await r.json()).log;
  }, date + 'T' + hhmm + ':00Z');
  const letters = () => t.mail.received.filter(m => /Your day/.test(m.subject) && m.to.join(',').includes('zz.sendtime@'));

  // A job due every day for the next few days, so each test day has a letter to send.
  await t.eval(async () => {
    const a = {id: uid('USR'), name: 'ZZ Send Time', email: 'zz.sendtime@example.com', role: 'Relationship Manager', status: 'Active',
      perms: fullPerms(true), adminFlags: fullAdminFlags(false), documents: [], notes: [], createdAt: new Date().toISOString()};
    DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([a]);
    await save('team');
    const rows = [];
    for(let i = 0; i < 4; i++){
      const d = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
      rows.push({id: uid('DST'), taskType: 'ZZ Type', description: 'ZZ Job ' + i, assignTo: a.id, assignedDate: d, dueDate: d,
        overallStatus: 'Not Started', urgencyLevel: 'Medium', createdBy: a.id, createdAt: new Date().toISOString()});
    }
    DB.tasks = (DB.tasks || []).filter(x => !/^ZZ /.test(x.description || '')).concat(rows);
    await save('tasks');
  });

  await t.step('Setup offers the send time and the latest time', async () => {
    const r = await t.eval(() => ['general.djtDailyAt', 'general.djtSendUntil'].map(k => { const s = settingDefs().find(x => x.key === k); return s ? s.type + ':' + s.def : null; }));
    if(r[0] !== 'time:09:00' || r[1] !== 'time:12:00') throw new Error(JSON.stringify(r));
    const ok = await t.eval(async () => (await setCfg('general.djtDailyAt', '14:00')) !== false && (await setCfg('general.djtSendUntil', '16:00')) !== false);
    if(!ok) throw new Error('setCfg refused');
    return 'DJT: Send Time 09:00, DJT: Do Not Send After 12:00 by default; set to 14:00–16:00';
  });

  const d0 = await day(0), d1 = await day(1), d2 = await day(2);

  await t.step('nothing before the set time, then one letter with the right greeting', async () => {
    t.mail.clear();
    await run(d0, '09:05');
    await run(d0, '13:59');
    await t.wait(300);
    if(letters().length) throw new Error('sent before 14:00');
    await run(d0, '14:05');
    await t.wait(800);
    const l = letters();
    if(l.length !== 1) throw new Error('letters at 14:05: ' + l.length);
    const txt = (l[0].text || '') + (l[0].html || '');
    if(!/Good afternoon/.test(txt) || /Good morning/.test(txt)) throw new Error('greeting wrong:\n' + txt.slice(0, 400));
    return 'nothing at 09:05 or 13:59; one "Good afternoon" letter at 14:05';
  });

  await t.step('a server that first ticks after the latest time sends nothing that day', async () => {
    t.mail.clear();
    await run(d1, '17:00');
    await t.wait(400);
    if(letters().length) throw new Error('sent at 17:00, after the 16:00 limit');
    return 'first tick at 17:00 → no letter';
  });

  await t.step('the Setup switch turns it off', async () => {
    const ok = await t.eval(async () => (await setCfg('general.djtDailyEmail', false)) !== false);
    if(!ok) throw new Error('setCfg refused');
    t.mail.clear();
    await run(d2, '14:30');
    await t.wait(400);
    if(letters().length) throw new Error('sent although Setup › DJT: Daily Email is off');
    return 'Setup › DJT: Daily Email off → nothing at 14:30';
  });
});
