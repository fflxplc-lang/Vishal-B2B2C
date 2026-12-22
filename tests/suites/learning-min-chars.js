/* LEARNING & GROWTH: AT LEAST 10 CHARACTERS IN EVERY WRITTEN FIELD (09-12-2026). Synthetic data only.
   Asked: "in the remarks of all minimum 10 character".
   - the form refuses an entry whose Learning / Remarks / Why / Learning / Action point is under 10 characters
     (spaces at the ends not counted), says how many so far, and adds nothing; a counter shows the length
   - exactly 10 characters is accepted
   - the server refuses a share with a field under 10 characters, so an older open page cannot get round it */
const {suite} = require('../lib/harness');

suite(async t => {
  t.expectConsole(/status of 422/);
  await t.home();

  await t.step('the form refuses a short Learning and short Break Down fields, with a count; 10 characters is enough', async () => {
    const r = await t.eval(async ()=>{
      window._lg = {entries: [], view: 'home', picking: true};
      const wrap = document.createElement('div'); wrap.id = 'lgAsk'; wrap.innerHTML = '<form id="lgForm"></form>'; document.body.appendChild(wrap);
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input')); };
      const err = id => (document.querySelector('#' + id + 'Wrap .lg-err') || {}).textContent || '';
      hrLgOpen('learning'); hrLearningRate(4); document.getElementById('lgSource').value = 'Self';
      set('lgRemark', '  short  ');
      const count = document.getElementById('lgRemarkCount').textContent;
      hrLgSaveEntry();
      const learnShort = {err: err('lgRemark'), n: window._lg.entries.length, view: window._lg.view};
      set('lgRemark', '1234567890'); hrLgSaveEntry();
      const learnTen = window._lg.entries.length;
      hrLgOpen('breakdown'); hrLearningRate(2);
      set('lgF_remarks', 'Missed the client call today'); set('lgF_why', 'late'); set('lgF_learning', 'Plan ahead every day'); set('lgF_action', 'ok');
      hrLgSaveEntry();
      const bd = {why: err('lgF_why'), action: err('lgF_action'), remarks: err('lgF_remarks'), n: window._lg.entries.length};
      const problem = hrLgEntryProblem({type: 'breakthrough', impact: 3, remarks: 'Won it', why: 'Prepared the deck well'});
      wrap.remove(); window._lg = null;
      return {count, learnShort, learnTen, bd, problem};
    });
    if(!/5 \/ 10/.test(r.count)) throw new Error('counter: ' + r.count);
    if(!/at least 10 characters/.test(r.learnShort.err) || r.learnShort.n !== 0 || r.learnShort.view !== 'form') throw new Error('short learning accepted: ' + JSON.stringify(r.learnShort));
    if(r.learnTen !== 1) throw new Error('10 characters refused');
    if(!/at least 10/.test(r.bd.why) || !/at least 10/.test(r.bd.action) || r.bd.remarks || r.bd.n !== 1) throw new Error('break down: ' + JSON.stringify(r.bd));
    if(!/Remarks needs at least 10 characters/.test(r.problem)) throw new Error('entry check: ' + r.problem);
    return 'counter "' + r.count + '" · "' + r.learnShort.err + '" · 10 characters accepted · Break Down: "' + r.bd.why + '"';
  });

  await t.step('the server refuses a share with a field under 10 characters and accepts one at 10', async () => {
    const r = await t.eval(async ()=>{
      const u = me();
      const put = async row => { const list = (await sget('hrLearning', [])).filter(x=>x.id !== row.id).concat([row]);
        const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return res.status + ' ' + ((await res.json()).error || ''); };
      const mk = (days, entries) => { const d = hrLgDerive(entries); return {id: uid('HRL'), userId: u.id, name: u.name, branch: u.branch || '', date: addInterval(hrToday(), -days, 'Days'),
        source: d.source, impact: d.impact, remark: d.remark, learnings: d.lists.learnings, breakthroughs: d.lists.breakthroughs, breakdowns: d.lists.breakdowns, entries, at: new Date().toISOString()}; };
      return {
        shortText: await put(mk(70, [{type: 'learning', source: 'Self', impact: 3, text: 'ZZMin abc'}])),
        shortWhy: await put(mk(71, [{type: 'breakthrough', impact: 3, remarks: 'ZZMin won the account', why: '  ZZMin   '}])),
        ten: await put(mk(72, [{type: 'breakthrough', impact: 3, remarks: 'ZZMin 1234', why: 'ZZMin 6789'}])),
      };
    });
    if(!r.shortText.startsWith('422') || !/at least 10 characters/.test(r.shortText)) throw new Error('short learning accepted: ' + r.shortText);
    if(!r.shortWhy.startsWith('422')) throw new Error('short why accepted: ' + r.shortWhy);
    if(!r.ten.startsWith('200')) throw new Error('10 characters refused: ' + r.ten);
    return r.shortText.replace(/^422 /, '');
  });

  await t.step('clean up', async () => {
    await t.eval(async ()=>{ const back = await sget('hrLearning', []); DB.hrLearning = back.filter(x=>!/^ZZMin/.test(x.remark || '')); await save('hrLearning'); });
  });
});
