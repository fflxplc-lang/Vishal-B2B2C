/* PUNCH-OUT: AT LEAST ONE ENTRY IN ANY CATEGORY (08-12-2026). Synthetic data only.
   - Learning, Breakthrough and Breakdown are three categories; none is required on its own
   - all three empty → "Please add at least one entry in Learning, Breakthrough, or Breakdown to proceed with
     Punch-Out." on the form, nothing saved, not punched out
   - one entry in any one of them (here: only a Breakdown) → saved and punched out; the share's remark is that entry
   - the server holds the same rule: all three empty is refused with the same words; a share with only a
     Breakthrough is accepted; its remark must be the first entry of the first category that has one;
     an older page's remark-only share is still accepted */
const {suite} = require('../lib/harness');
const MSG = 'Please add at least one entry — Learning, Break Through or Break Down — to proceed with Punch-Out.';

suite(async t => {
  t.expectConsole(/status of 422/);
  await t.home();

  await t.step('Punch Out with all three categories empty is refused with the message; not saved, not punched out', async () => {
    const r = await t.eval(async ()=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      DB.hrAttendance = []; await save('hrConfig'); await save('hrAttendance');
      DB.hrLearning = hrLearningAll().filter(x=>!(x.userId === me().id && x.date === hrToday())); await save('hrLearning');
      await hrPunchIn();
      document.getElementById('piDone') && document.getElementById('piDone').remove();
      await hrPunchOut(); await new Promise(z=>setTimeout(z, 200));
      await hrLearningSubmit(); await new Promise(z=>setTimeout(z, 100));
      return {err: (document.getElementById('lgCatsErr') || {}).textContent || '', open: !!document.getElementById('lgAsk'),
        saved: !!hrLearningOf(me().id, hrToday()), out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out)};
    });
    if(r.err !== MSG || !r.open || r.saved || r.out) throw new Error(JSON.stringify(r));
    return r.err;
  });

  await t.step('only a Breakdown entry → saved and punched out; Learning and Breakthrough left empty; the remark is the breakdown', async () => {
    await t.page.click('#lgAsk .lg-pick[data-type="breakdown"]');
    await t.page.click('#lgAsk .lg-star[data-n="2"]');
    await t.page.fill('#lgF_remarks', 'ZZAny missed sending the review deck on time');
    await t.page.fill('#lgF_why', 'ZZAny the deck was not started early');
    await t.page.fill('#lgF_learning', 'ZZAny start decks a day ahead');
    await t.page.fill('#lgF_action', 'ZZAny block an hour the day before each review');
    await t.page.click('#lgSaveEntry');
    await t.page.click('#lgSubmit');
    await t.page.waitForSelector('#poDone', {timeout: 15000});
    const r = await t.eval(async ()=>{
      const mine = hrLearningOf(me().id, hrToday());
      const srv = (await sget('hrLearning', [])).find(x=>mine && x.id === mine.id) || {};
      return {srv: {remark: srv.remark, learnings: srv.learnings, breakthroughs: srv.breakthroughs, breakdowns: srv.breakdowns, impact: srv.impact, source: srv.source, entries: srv.entries},
        out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out), err: (document.getElementById('lgCatsErr') || {}).textContent || ''};
    });
    const s = r.srv;
    if(!r.out) throw new Error('not punched out');
    if(s.learnings.length || s.breakthroughs.length || JSON.stringify(s.breakdowns) !== JSON.stringify(['ZZAny missed sending the review deck on time'])) throw new Error(JSON.stringify(s));
    if(s.remark !== s.breakdowns[0]) throw new Error('remark: ' + s.remark);
    if(s.impact !== 0 || s.source !== '' || s.entries.length !== 1 || s.entries[0].impact !== 2) throw new Error('a Break Down alone earns nothing — day impact ' + s.impact + ' ' + JSON.stringify(s.entries));
    return 'breakdown only (rated 2★ itself) — saved, punched out; day impact 0, so 0 points';
  });

  await t.step('the server: all three empty refused with the message; only a Breakthrough accepted; remark must be the first entry; remark-only (older page) accepted', async () => {
    const r = await t.eval(async ()=>{
      const u = me();
      const put = async row => { const list = (await sget('hrLearning', [])).filter(x=>x.id !== row.id).concat([row]);
        const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return res.status + ' ' + ((await res.json()).error || ''); };
      const mk = (days, o) => Object.assign({id: uid('HRL'), userId: u.id, name: u.name, branch: u.branch || '', date: addInterval(hrToday(), -days, 'Days'),
        source: 'Self', impact: 3, at: new Date().toISOString()}, o);
      return {
        empty: await put(mk(50, {remark: '', learnings: [], breakthroughs: [], breakdowns: []})),
        noRemark: await put(mk(51, {})),
        wrongRemark: await put(mk(52, {remark: 'ZZAny something else', learnings: [], breakthroughs: ['ZZAny won the Mehta account']})),
        onlyBreakthrough: await put(mk(53, {remark: 'ZZAny won the Mehta account', learnings: [], breakthroughs: ['ZZAny won the Mehta account'], breakdowns: []})),
        legacy: await put(mk(54, {remark: 'ZZAny an older page\'s learning'})),
      };
    });
    if(!r.empty.startsWith('422') || r.empty.indexOf(MSG) < 0) throw new Error('empty: ' + r.empty);
    if(!r.noRemark.startsWith('422') || r.noRemark.indexOf(MSG) < 0) throw new Error('no remark: ' + r.noRemark);
    if(!r.wrongRemark.startsWith('422')) throw new Error('wrong remark accepted: ' + r.wrongRemark);
    if(!r.onlyBreakthrough.startsWith('200')) throw new Error('only breakthrough: ' + r.onlyBreakthrough);
    if(!r.legacy.startsWith('200')) throw new Error('legacy: ' + r.legacy);
    return 'empty 422 · remark mismatch 422 · breakthrough only 200 · remark-only 200';
  });

  await t.step('the server: each kind\'s fields are mandatory, a Break Down is left out of the day\'s impact, and a day of Break Downs earns 0 points', async () => {
    const r = await t.eval(async ()=>{
      const u = me();
      const put = async row => { const list = (await sget('hrLearning', [])).filter(x=>x.id !== row.id).concat([row]);
        const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return res.status + ' ' + ((await res.json()).error || ''); };
      const L = {type: 'learning', source: 'Client', impact: 4, text: 'ZZAny learned X'};
      const BT = {type: 'breakthrough', impact: 2, remarks: 'ZZAny won Y', why: 'ZZAny prepared'};
      const BD = {type: 'breakdown', impact: 5, remarks: 'ZZAny lost Z', why: 'ZZAny late', learning: 'ZZAny be early', action: 'ZZAny reminders'};
      const mk = (days, entries, o) => { const d = hrLgDerive(entries); return Object.assign({id: uid('HRL'), userId: u.id, name: u.name, branch: u.branch || '', date: addInterval(hrToday(), -days, 'Days'),
        source: d.source, impact: d.impact, remark: d.remark, learnings: d.lists.learnings, breakthroughs: d.lists.breakthroughs, breakdowns: d.lists.breakdowns, entries, at: new Date().toISOString()}, o || {}); };
      const good = mk(60, [L, BT, BD]);
      return {
        good: await put(good), impact: good.impact,
        noWhy: await put(mk(61, [Object.assign({}, BT, {why: ' '})])),
        noAction: await put(mk(62, [Object.assign({}, BD, {action: ''})])),
        breakdownCounted: await put(mk(63, [L, BD], {impact: 5})),
        breakdownOnly: await put(mk(64, [BD])),
        badKind: await put(mk(65, [Object.assign({}, L, {type: 'mistake'})])),
        listsDiffer: await put(mk(66, [L], {learnings: ['ZZAny something else'], remark: 'ZZAny something else'})),
      };
    });
    if(!r.good.startsWith('200') || r.impact !== 3) throw new Error('Learning 4 + Break Through 2 + Break Down 5 → day impact 3: ' + r.good + ' / ' + r.impact);
    ['noWhy', 'noAction', 'breakdownCounted', 'badKind', 'listsDiffer'].forEach(k=>{ if(!r[k].startsWith('422')) throw new Error(k + ' accepted: ' + r[k]); });
    if(!r.breakdownOnly.startsWith('200')) throw new Error('breakdown only: ' + r.breakdownOnly);
    /* the management rating of a Break-Down-only day: 0 points, and a page claiming more is refused */
    const pts = await t.eval(async ()=>{
      const all = await sget('hrLearning', []);
      const row = all.find(x=>Array.isArray(x.entries) && x.entries.length === 1 && x.entries[0].type === 'breakdown' && /ZZAny lost Z/.test(x.remark || ''));
      const w = {selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20};
      DB.config.appreciation = w; await save('config');
      const rate = async points => { const review = {rating: 5, note: '', by: 'zz-rater', at: new Date().toISOString(), selfRating: 0, selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20, score: points ? 3.5 : 0, points};
        const list = all.map(x=>x.id === row.id ? Object.assign({}, x, {review}) : x);
        const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return res.status; };
      return {seventy: await rate(70), zero: await rate(0)};
    });
    if(pts.seventy !== 422 || pts.zero !== 200) throw new Error('rating a Break-Down-only day: 70 points → ' + pts.seventy + ', 0 points → ' + pts.zero);
    return 'Learning 4★ + Break Through 2★ + Break Down 5★ → day impact 3 · missing Why / Action point, a Break Down counted, an unknown kind, lists not matching: 422 · Break-Down-only day rated 5★: 0 points accepted, 70 refused';
  });

  await t.step('clean up', async () => {
    await t.eval(async ()=>{
      const back = await sget('hrLearning', []);
      DB.hrLearning = back.filter(x=>!/^ZZAny/.test(x.remark || '')); await save('hrLearning');
    });
  });
});
