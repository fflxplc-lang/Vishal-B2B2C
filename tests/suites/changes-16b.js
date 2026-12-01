/* CHANGES 16-11-2026 (second sheet), items 1 and 4.

   1. A website lead who offered times to be called: the scheduler opens with
      their time filled in — from the card's own button and from the stage
      bar alike.
   4. The FQ questions and answers read correctly; a firm's stored form still
      carrying the old words is corrected, and an answer keeps its points. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('1 · the time they offered is filled in, whichever way the call is scheduled', async () => {
    const r = await t.eval(async ()=>{
      const later = new Date(Date.now() + 3 * 86400000);
      const slot = new Date(later.getTime() - later.getTimezoneOffset() * 60000).toISOString().slice(0, 10) + 'T18:24';
      const l = {id: uid('LMS'), firstName: 'ZZ Web', lastName: 'Caller', source: 'Website', mobile: '9811122299', createdAt: new Date().toISOString(), createdBy: 'Website'};
      initState('LMS', l); l.meetingRequest = {at: new Date().toISOString(), slots: [slot], status: 'Open', source: 'Website FQ Test'};
      DB.leads.push(l); await save('leads');
      navigate('lms', l.id); await new Promise(z=>setTimeout(z, 300));
      document.querySelector('#callRequestCard button.primary').click(); await new Promise(z=>setTimeout(z, 300));
      const fromCard = (document.getElementById('f_schedWhen') || {}).value; closeModal();
      openScheduleWarmCallModal('LMS', l.id, 'fwd_warmUpCallScheduled'); await new Promise(z=>setTimeout(z, 300));   // the stage bar's door
      const fromBar = (document.getElementById('f_schedWhen') || {}).value; closeModal();
      return {slot, fromCard, fromBar};
    });
    if(r.fromCard !== r.slot || r.fromBar !== r.slot) throw new Error(JSON.stringify(r));
    return 'card and stage bar both open at ' + r.slot.replace('T', ' ');
  });

  await t.step('4 · the questions read correctly, and a stored form with the old words is corrected, points kept', async () => {
    const r = await t.eval(async ()=>{
      const form = DB.config.formTemplates.FQ_YOUNG;
      const q = form.find(f=>f.opts && f.opts.some(o=>/investments \(like crypto/.test(o)));
      const fixed = q.opts.find(o=>/investments \(like crypto/.test(o));
      const pts = q.scores[fixed];
      // as a firm's database still carries it
      const i = q.opts.indexOf(fixed);
      q.opts[i] = 'High & Quick Returns on Invesmtents (Like Crypto/ stock Trading).';
      q.scores = {[q.opts[i]]: pts};
      const ques = form.find(f=>/real way to become rich/.test(f.l)); ques.l = 'According to you what is the real to become rich and wealthy?';
      const n = await migrateFqWording();
      const all = JSON.stringify(FQ_STAGES.map(s=>DB.config.formTemplates[s.key].map(f=>[f.l, f.opts])));
      return {n, opt: q.opts[i], pts, kept: q.scores[q.opts[i]], oldKept: q.scores['High & Quick Returns on Invesmtents (Like Crypto/ stock Trading).'], label: ques.l,
        typos: (all.match(/Invesmtents|commpounding|Indpendent|suddend|Accidnetal|increae|reapy|wihtin|tradiitonal|Don’t No why|I don’t how/g) || [])};
    });
    if(r.n < 2) throw new Error('nothing corrected: ' + r.n);
    if(r.opt !== 'High and quick returns on investments (like crypto or stock trading).' || r.kept !== r.pts || r.oldKept !== r.pts) throw new Error(JSON.stringify(r));
    if(!/real way to become rich/.test(r.label)) throw new Error('question not corrected: ' + r.label);
    if(r.typos.length) throw new Error('still misspelt: ' + r.typos.join(', '));
    return r.n + ' corrected; the answer keeps its ' + r.pts + ' points under both wordings; no misspellings left';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
