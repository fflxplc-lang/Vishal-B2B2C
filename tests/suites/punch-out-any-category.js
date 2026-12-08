/* PUNCH-OUT: AT LEAST ONE ENTRY IN ANY CATEGORY (08-12-2026). Synthetic data only.
   - Learning, Breakthrough and Breakdown are three categories; none is required on its own
   - all three empty → "Please add at least one entry in Learning, Breakthrough, or Breakdown to proceed with
     Punch-Out." on the form, nothing saved, not punched out
   - one entry in any one of them (here: only a Breakdown) → saved and punched out; the share's remark is that entry
   - the server holds the same rule: all three empty is refused with the same words; a share with only a
     Breakthrough is accepted; its remark must be the first entry of the first category that has one;
     an older page's remark-only share is still accepted */
const {suite} = require('../lib/harness');
const MSG = 'Please add at least one entry in Learning, Breakthrough, or Breakdown to proceed with Punch-Out.';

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
      hrLearningRate(3);
      const sel = document.getElementById('lgSource'); sel.value = 'Self';
      await hrLearningSubmit(); await new Promise(z=>setTimeout(z, 100));
      return {err: (document.getElementById('lgCatsErr') || {}).textContent || '', open: !!document.getElementById('lgAsk'),
        saved: !!hrLearningOf(me().id, hrToday()), out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out)};
    });
    if(r.err !== MSG || !r.open || r.saved || r.out) throw new Error(JSON.stringify(r));
    return r.err;
  });

  await t.step('only a Breakdown entry → saved and punched out; Learning and Breakthrough left empty; the remark is the breakdown', async () => {
    await t.page.fill('#lgCat_breakdowns .lg-entry:nth-child(1) textarea', 'ZZAny missed sending the review deck on time');
    await t.page.click('#lgSubmit');
    await t.page.waitForSelector('#poDone', {timeout: 15000});
    const r = await t.eval(async ()=>{
      const mine = hrLearningOf(me().id, hrToday());
      const srv = (await sget('hrLearning', [])).find(x=>mine && x.id === mine.id) || {};
      return {srv: {remark: srv.remark, learnings: srv.learnings, breakthroughs: srv.breakthroughs, breakdowns: srv.breakdowns},
        out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out), err: (document.getElementById('lgCatsErr') || {}).textContent || ''};
    });
    const s = r.srv;
    if(!r.out) throw new Error('not punched out');
    if(s.learnings.length || s.breakthroughs.length || JSON.stringify(s.breakdowns) !== JSON.stringify(['ZZAny missed sending the review deck on time'])) throw new Error(JSON.stringify(s));
    if(s.remark !== s.breakdowns[0]) throw new Error('remark: ' + s.remark);
    return 'breakdown only — saved, punched out';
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

  await t.step('clean up', async () => {
    await t.eval(async ()=>{
      const back = await sget('hrLearning', []);
      DB.hrLearning = back.filter(x=>!/^ZZAny/.test(x.remark || '')); await save('hrLearning');
    });
  });
});
