/* DJT SHOWS THE ACTUAL WORK (09-12-2026). Reported: a DWT block's Actual Work was changed ("Working on
   webinar Website" → "Working on B2C Development"); the week showed the new work but the DJT still
   listed the planned name as Completed. The DJT (page and the 9 o'clock letter) now names a DWT job by
   the day's Actual Work, as the week does, with the planned name kept beside it. Synthetic data only. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();
  const today = await t.eval(() => new Date().toISOString().slice(0, 10));
  const ids = await t.eval(async () => {
    const m = {id: uid('USR'), name: 'ZZ Dev Person', email: 'zz.dev@example.com', role: 'Relationship Manager', status: 'Active',
      perms: fullPerms(true), adminFlags: fullAdminFlags(false), documents: [], notes: [], createdAt: new Date().toISOString()};
    DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([m]);
    await save('team');
    const d = new Date().toISOString().slice(0, 10);
    const dow = new Date(d + 'T00:00:00').getDay();
    const mk = (title, extra) => { const a = Object.assign({id: uid('WA'), userId: m.id, date: d, activityType: 'Blocked / recurring', title,
      plannedStart: '16:00', plannedEnd: '17:00', status: 'Planned', sourceType: 'manual', addToDjt: true,
      createdAt: new Date().toISOString(), createdBy: m.id}, extra); a.sourceId = a.id; return a; };
    const rec = mk('ZZ Working on webinar Website', {days: [0, 1, 2, 3, 4, 5, 6].filter(x => x !== dow).concat([dow]), repeatWeekly: true});
    const one = mk('ZZ One-day plan', {plannedStart: '18:00', plannedEnd: '18:30'});
    DB.workActivities.push(rec, one);
    dwtMarkDone(rec, d, {actualStart: '16:00', actualEnd: '17:00', actualNotes: 'ZZ Working on webinar Website'});
    await save('workActivities');
    return {m: m.id, rec: rec.id, one: one.id, d};
  });
  const djt = () => t.eval(ids => djtWork(ids.d, ids.m).filter(w => w.source === 'DWT')
    .map(w => ({id: w.sourceId, title: w.title, detail: w.detail, done: w.done})), ids);

  await t.step('a completed repeating block whose Actual Work is then changed: the DJT shows the new work', async () => {
    await t.eval(async ids => {
      const a = DB.workActivities.find(x => x.id === ids.rec);
      dwtMarkDone(a, ids.d, {actualNotes: 'ZZ Working on B2C Development'});   // what Save does on a completed day
      await save('workActivities');
    }, ids);
    const w = (await djt()).find(x => x.id === ids.rec);
    if(!w || w.title !== 'ZZ Working on B2C Development') throw new Error('DJT title: ' + JSON.stringify(w));
    if(!w.done || !/Planned: ZZ Working on webinar Website/.test(w.detail)) throw new Error('detail/done: ' + JSON.stringify(w));
    return '"' + w.title + '" — ' + w.detail;
  });

  await t.step('a one-day block takes its Actual Work too; no actual work keeps the planned name', async () => {
    let w = (await djt()).find(x => x.id === ids.one);
    if(w.title !== 'ZZ One-day plan' || /Planned:/.test(w.detail)) throw new Error('before: ' + JSON.stringify(w));
    await t.eval(async ids => { Object.assign(DB.workActivities.find(x => x.id === ids.one), {actualNotes: 'ZZ Client call instead\nmore notes'});
      await save('workActivities'); }, ids);
    w = (await djt()).find(x => x.id === ids.one);
    if(w.title !== 'ZZ Client call instead') throw new Error('after: ' + JSON.stringify(w));
    return 'planned name until actual work is written, then "' + w.title + '"';
  });

  await t.step('the DJT page itself lists the actual work', async () => {
    const txt = await t.eval(async ids => { const prev = currentUser; currentUser = ids.m;
      try { navigate('djt'); await new Promise(z => setTimeout(z, 300)); return document.getElementById('content').innerText; }
      finally { currentUser = prev; } }, ids);
    if(!/ZZ Working on B2C Development/.test(txt)) throw new Error('not on the page:\n' + txt.slice(0, 800));
    return 'on the page';
  });

  await t.step('the 9 o\'clock DJT letter names the job by its actual work', async () => {
    await t.eval(async () => { DB.config.general = Object.assign({}, DB.config.general, {djtDailyEmail: true}); await save('config'); });
    t.mail.clear();
    await t.eval(async when => { await fetch('/api/reminders/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({at: when})}); },
      today + 'T09:00:00Z');
    await t.wait(800);
    const m = t.mail.received.find(x => x.to.join(',').includes('zz.dev@'));
    if(!m) throw new Error('no letter');
    const txt = m.text || m.body;
    if(!/ZZ Working on B2C Development/.test(txt) || !/Planned: ZZ Working on webinar Website/.test(txt) || !/ZZ Client call instead/.test(txt))
      throw new Error('letter:\n' + txt.slice(0, 1200));
    return 'letter lists "ZZ Working on B2C Development — Planned: ZZ Working on webinar Website"';
  });
});
