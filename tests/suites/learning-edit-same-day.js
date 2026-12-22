/* UPDATING A LEARNING SHARE AFTER IT IS SUBMITTED — ON THE SAME DAY ONLY (05-12-2026). Synthetic data only.
   Asked: "add an option to update the learning after submitting" — "only the same date edit".
   - today's own share has an Edit button (Attendance card and the DJT); yesterday's has none
   - Edit opens the form filled in; Save changes updates it without punching out; the answers as they
     were are kept in its history, and the audit trail says what changed
   - the server refuses an update to a share of an earlier day, an update that does not keep the earlier
     answers, and any change to the history */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('a share for today and one for yesterday, both mine', async () => {
    ids = await t.eval(async ()=>{
      const u = me(), today = hrToday(), y = addInterval(today, -1, 'Days');
      DB.hrLearning = hrLearningAll().filter(r=>!(r.userId === u.id && (r.date === today || r.date === y)));
      const mk = (date, remark) => ({id: uid('HRL'), userId: u.id, name: u.name || '', branch: u.branch || '', date, source: 'Team', impact: 3, remark, at: new Date().toISOString()});
      const a = mk(today, 'ZZ learned to read a factsheet'), b = mk(y, 'ZZ learned SIP step-ups');
      DB.hrLearning = DB.hrLearning.concat([a, b]);
      const ok = await save('hrLearning');
      return {ok, today: a.id, yest: b.id, attBefore: JSON.stringify(hrAttendanceOf(u.id, today) || null)};
    });
    if(ids.ok === false) throw new Error('could not save the shares');
    return 'saved';
  });

  await t.step('Edit is offered on today\'s share only — on the Attendance card and on the DJT', async () => {
    const r = await t.eval(([a, b])=>{
      const box = document.createElement('div'); box.innerHTML = hrLearningHtml(me().id);
      const items = [...box.querySelectorAll('.lg-item')].map(x=>({text: x.innerText, edit: !!x.querySelector('.lg-edit')}));
      const djt = d => { const e = document.createElement('div'); e.innerHTML = djtPunchOutLearningHtml(me().id, d); return !!e.querySelector('.lg-edit'); };
      return {today: (items.find(x=>/factsheet/.test(x.text)) || {}).edit, yest: (items.find(x=>/step-ups/.test(x.text)) || {}).edit,
        djtToday: djt(hrToday()), djtYest: djt(addInterval(hrToday(), -1, 'Days'))};
    }, [ids.today, ids.yest]);
    if(r.today !== true || r.yest !== false || r.djtToday !== true || r.djtYest !== false) throw new Error(JSON.stringify(r));
    return 'Edit on today\'s share (card and DJT), none on yesterday\'s';
  });

  await t.step('Edit opens the form filled in; Save changes updates it, keeps the old answers, and does not punch out', async () => {
    const r = await t.eval(async id=>{
      hrLearningAsk('', id); await new Promise(z=>setTimeout(z, 150));
      const f = document.getElementById('lgAsk');
      // 08-12-2026: the summary lists the share's entry; Edit on it opens its Learning form filled in
      const btn = document.getElementById('lgSubmit').textContent, rows = f.querySelectorAll('.lg-sum-row').length;
      f.querySelector('.lg-sum-edit').click();
      const shown = {title: f.querySelector('#lgTitle').textContent, source: document.getElementById('lgSource').value, rows,
        stars: f.querySelectorAll('.lg-star.on').length, remark: document.getElementById('lgRemark').value, btn};
      document.getElementById('lgSource').value = 'Client';
      hrLearningRate(5);
      document.getElementById('lgRemark').value = 'ZZ learned to read a factsheet, and to explain it to a client';
      await hrLearningSubmit();                                           // saves the entry
      await hrLearningSubmit(); await new Promise(z=>setTimeout(z, 300)); // saves the share
      const srv = (await sget('hrLearning', [])).find(x=>x.id === id) || {};
      const audit = (DB.auditLog || []).filter(a=>a.recordId === id && a.action === 'Learning & Growth Updated').pop();
      return {shown, open: !!document.getElementById('lgAsk'), poDone: !!document.getElementById('poDone'),
        srv: {source: srv.source, impact: srv.impact, remark: srv.remark, editedAt: !!srv.editedAt, edits: srv.edits, at: srv.at, date: srv.date},
        audit: audit ? audit.details.map(d=>d.field + ': ' + d.oldValue + ' → ' + d.newValue) : null,
        att: JSON.stringify(hrAttendanceOf(me().id, hrToday()) || null)};
    }, ids.today);
    const s = r.shown;
    if(!/Update/.test(s.title) || s.rows !== 1 || s.source !== 'Team' || s.stars !== 3 || s.remark !== 'ZZ learned to read a factsheet' || !/Save changes/.test(s.btn)) throw new Error('form: ' + JSON.stringify(s));
    if(r.open || r.poDone) throw new Error('after saving: form open ' + r.open + ', punch-out card ' + r.poDone);
    if(r.srv.source !== 'Client' || r.srv.impact !== 5 || !/explain it to a client/.test(r.srv.remark) || !r.srv.editedAt) throw new Error('saved: ' + JSON.stringify(r.srv));
    const e = (r.srv.edits || [])[0] || {};
    if((r.srv.edits || []).length !== 1 || e.source !== 'Team' || e.impact !== 3 || e.remark !== 'ZZ learned to read a factsheet') throw new Error('history: ' + JSON.stringify(r.srv.edits));
    if(!r.audit || !r.audit.some(x=>/^Growth Impact: 3 of 5 → 5 of 5/.test(x)) || !r.audit.some(x=>/^Learning Source: Team → Client/.test(x))) throw new Error('audit: ' + JSON.stringify(r.audit));
    if(r.att !== ids.attBefore) throw new Error('attendance changed: ' + ids.attBefore + ' → ' + r.att);
    return 'filled in (Team, 3★, remark) → saved as Client, 5★, new remark; old answers in history; audit says what changed; no punch-out';
  });

  await t.step('the server refuses an earlier day\'s update, an update without the old answers, and a rewritten history', async () => {
    t.expectConsole(/status of 422/);
    const r = await t.eval(async ([a, b])=>{
      const put = async rows => { const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json', 'X-CRM-Replace': '1'}, apiHeaders()),
        body: JSON.stringify({value: JSON.stringify(rows)})}); return {status: res.status, body: await res.text()}; };
      const cur = await sget('hrLearning', []);
      const edit = (id, fn) => cur.map(x=>x.id === id ? fn(JSON.parse(JSON.stringify(x))) : x);
      const at = new Date().toISOString();
      const yest = await put(edit(b, x=>Object.assign(x, {impact: 5, editedAt: at, edits: [{at, by: me().id, source: x.source, impact: x.impact, remark: x.remark}]})));
      const noHistory = await put(edit(a, x=>Object.assign(x, {impact: 2})));
      const wrongOld = await put(edit(a, x=>Object.assign(x, {impact: 2, editedAt: at, edits: x.edits.concat([{at, by: me().id, source: 'Self', impact: 1, remark: 'not what it was'}])})));
      const rewrite = await put(edit(a, x=>{ x.edits[0].remark = 'ZZ rewritten'; return x; }));
      const dropHist = await put(edit(a, x=>{ x.edits = []; return x; }));
      const after = (await sget('hrLearning', [])).find(x=>x.id === a) || {};
      return {yest, noHistory, wrongOld, rewrite, dropHist, kept: after.impact, hist: (after.edits || []).length};
    }, [ids.today, ids.yest]);
    ['yest', 'noHistory', 'wrongOld', 'rewrite', 'dropHist'].forEach(k=>{ if(r[k].status !== 422) throw new Error(k + ' was accepted: ' + r[k].status + ' ' + r[k].body); });
    if(!/can only be updated on that day/.test(r.yest.body)) throw new Error('yesterday refused with: ' + r.yest.body);
    if(r.kept !== 5 || r.hist !== 1) throw new Error('the share changed: ' + JSON.stringify(r));
    return 'yesterday\'s update, no history, wrong old answers, rewritten and dropped history — all 422; share unchanged';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
