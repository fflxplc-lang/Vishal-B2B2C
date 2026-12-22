/* DWT: EVERYBODY SEES THE WHOLE TEAM'S AVAILABILITY (18-11-2026).

   Team availability lists every active member, whoever is looking — the
   hours each is busy, day by day. What they are doing is not shown there,
   and opening somebody's week stays with the people one could open before. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('as an RM with "own" scope: every active member is listed with their busy hours; anyone opens to view', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      const mk = (name, branch)=>({id: uid('USR'), name, email: name.toLowerCase().replace(/\s+/g, '.') + '@finowise.test', role, status: 'Active', scope: 'own', branch,
        perms: {}, adminFlags: {}, createdAt: now, documents: [], notes: []});
      const rm = mk('ZZ Avail Ravi', 'Varanasi'), other = mk('ZZ Avail Mohan', 'Mumbai'), gone = Object.assign(mk('ZZ Avail Left', 'Pune'), {status: 'Inactive'});
      DB.team.push(rm, other, gone); await save('team');
      const day = weekDates(dwtState().weekStart).find(d=>isWorkingDay(d));
      DB.workActivities.push({id: uid('WA'), userId: other.id, date: day, days: [new Date(day + 'T00:00:00').getDay()], repeatWeekly: false, activityType: 'Client meeting',
        title: 'ZZ private client meeting', plannedStart: '10:00', plannedEnd: '12:00', durationMin: 120, status: 'Planned', sourceType: 'manual', createdAt: now, createdBy: other.id});
      await save('workActivities');
      const was = currentUser; currentUser = rm.id;
      try {
        window._dwt = window._dwt || {}; window._dwt.panel = 'availability';
        const html = dwtAvailabilityPanel();
        const box = document.createElement('div'); box.innerHTML = html;
        const row = id => box.querySelector(`tr[data-avail="${id}"]`);
        return {seesOther: !!row(other.id), seesSelf: !!row(rm.id), seesGone: !!row(gone.id),
          otherHours: row(other.id) ? row(other.id).innerText : '', otherOpens: row(other.id) ? !!row(other.id).getAttribute('onclick') : null,
          selfOpens: row(rm.id) ? !!row(rm.id).getAttribute('onclick') : null, leaksTitle: /ZZ private client meeting/.test(html),
          everyone: DB.team.filter(x=>!x.deletedAt && isMemberActive(x)).length, listed: box.querySelectorAll('tr[data-avail]').length};
      } finally { currentUser = was; }
    });
    const bad = [];
    if(!r.seesOther || !r.seesSelf || r.seesGone) bad.push('who is listed: ' + JSON.stringify(r));
    if(r.listed !== r.everyone) bad.push(r.listed + ' listed of ' + r.everyone + ' active');
    if(!/2\.0h/.test(r.otherHours)) bad.push('busy hours not shown: ' + r.otherHours);
    if(!r.otherOpens || !r.selfOpens) bad.push('opening: other ' + r.otherOpens + ', self ' + r.selfOpens);
    if(r.leaksTitle) bad.push('what the colleague is doing is shown');
    if(bad.length) throw new Error(bad.join(' | '));
    return r.listed + ' active members listed (the inactive one not); Mohan in Mumbai shows 2.0h busy, not what; every name opens (19-11-2026: to view)';
  });

  await t.step('a colleague\'s week opens view only: nothing that writes is offered, and nothing writes even if called', async () => {
    const r = await t.eval(async ()=>{
      const rm = DB.team.find(x=>x.name === 'ZZ Avail Ravi'), other = DB.team.find(x=>x.name === 'ZZ Avail Mohan');
      const day = weekDates(dwtState().weekStart).find(d=>isWorkingDay(d));
      const mine = {id: uid('WA'), userId: rm.id, date: day, days: [new Date(day + 'T00:00:00').getDay()], repeatWeekly: false, activityType: 'Client meeting',
        title: 'ZZ Ravi own slot', plannedStart: '15:00', plannedEnd: '16:00', durationMin: 60, status: 'Planned', sourceType: 'manual', createdAt: new Date().toISOString(), createdBy: rm.id};
      DB.workActivities.push(mine); await save('workActivities');
      rm.perms = {DST: {view: 1, create: 1, edit: 1}, Meetings: {view: 1, create: 1, edit: 1}};    // an RM's ordinary DWT access
      const was = currentUser; currentUser = rm.id;
      const puts = [];
      const real = window.fetch;
      window.fetch = function(u, o){ if(o && o.method === 'PUT') puts.push(String(u).split('/').pop()); return real.apply(this, arguments); };
      const alerts = []; const ra = window.alert; window.alert = m=>alerts.push(String(m));
      try {
        window._dwt = window._dwt || {}; window._dwt.panel = 'week'; window._dwt.userId = other.id; window._dwt.mode = 'planned';
        navigate('dwt'); await new Promise(z=>setTimeout(z, 300));
        const c = document.getElementById('content');
        const theirs = DB.workActivities.find(x=>x.userId === other.id && /private client meeting/.test(x.title));
        const out = {banner: !!document.getElementById('dwtViewOnly'), add: /\+ Add activity/.test(c.innerText),
          clickableSlots: c.querySelectorAll('.dwt-slot[onclick*="openDwtSlotEditor"]').length,
          /* (08-12-2026) an empty slot on a colleague's week offers "Block a slot" for them — nothing of theirs is edited */
          blockSlots: c.querySelectorAll('.dwt-slot[onclick*="openDwtBlockFor"]').length, draggable: c.querySelectorAll('.dwt-block[draggable="true"]').length,
          blocks: c.querySelectorAll('.dwt-block').length};
        const blk = c.querySelector('.dwt-block'); if(blk) blk.click();
        await new Promise(z=>setTimeout(z, 200));
        const modal = document.querySelector('.modal'); out.card = modal ? modal.innerText : '';
        out.cardSave = !!(modal && [...modal.querySelectorAll('button')].some(b=>/Save|Completed/.test(b.textContent)));
        closeModal();
        /* the writers, called straight */
        openDwtSlotEditor(day, '10:00'); out.blockForm = !!document.getElementById('f_blkUser'); closeModal(); await dwtDrop({preventDefault(){}}, day); await dwtSaveActual(true); await dwtClearSlot(theirs.id, day, 'one');
        await new Promise(z=>setTimeout(z, 300));
        out.puts = puts.slice();
        /* back on My week: editable */
        window._dwt.userId = rm.id; render(); await new Promise(z=>setTimeout(z, 200));
        out.ownAdd = /\+ Add activity/.test(document.getElementById('content').innerText);
        /* the DJT opening one's own activity, with the DWT last on a colleague */
        window._dwt.userId = other.id; navigate('djt'); await new Promise(z=>setTimeout(z, 200));
        openDwtActualEditor(mine.id, day); await new Promise(z=>setTimeout(z, 200));
        out.ownEditor = !!document.querySelector('.modal') && [...document.querySelectorAll('.modal button')].some(b=>/Mark Completed|Save Outcome/.test(b.textContent));
        closeModal();
        out.alerts = alerts.length;
        return out;
      } finally { window.fetch = real; window.alert = ra; currentUser = was; }
    });
    const bad = [];
    if(!r.banner || r.add || r.clickableSlots || r.draggable) bad.push('offered: ' + JSON.stringify({banner: r.banner, add: r.add, slots: r.clickableSlots, drag: r.draggable}));
    if(!r.blockSlots || !r.blockForm) bad.push('an empty slot does not offer to block it for them: ' + JSON.stringify({blockSlots: r.blockSlots, form: r.blockForm}));
    if(!r.blocks || !/view only/.test(r.card) || r.cardSave) bad.push('block card: ' + JSON.stringify({blocks: r.blocks, card: r.card.slice(0, 120), save: r.cardSave}));
    if(r.puts.length) bad.push('wrote: ' + r.puts.join(', '));
    if(!r.ownAdd || !r.ownEditor) bad.push('own week not editable: ' + JSON.stringify({add: r.ownAdd, editor: r.ownEditor}));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'view-only banner; no Add, editing or drag (empty slots offer Block a slot); the block opens a card with nothing to save; the writers called straight wrote nothing; own week and own DJT item still editable';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
