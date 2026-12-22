/* LEARNING & GROWTH AT PUNCH-OUT (04-12-2026). Synthetic data only.
   Punch Out asks first: Learning Source, Growth Impact 1–5 stars and Remark — all mandatory (Remark since 05-12-2026).
   Submitting saves the share and completes the punch-out by itself. Once a day: a later punch-out
   goes straight through. The server keeps one per person per day, written by that person; only they may update it, on its own day, with the old answers kept (learning-edit-same-day).
   Shares are reported (filters, KPIs, CSV) for those whose scope reaches them. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('punched in; Punch Out opens the Learning & Growth form, and nothing is punched yet', async () => {
    const r = await t.eval(async ()=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      DB.hrAttendance = []; await save('hrConfig'); await save('hrAttendance');
      await hrPunchIn();
      document.getElementById('piDone') && document.getElementById('piDone').remove();
      await hrPunchOut();
      await new Promise(z=>setTimeout(z, 200));
      // 08-12-2026: the form opens on the three kinds of entry; Learning keeps its own fields
      const picks = [...document.querySelectorAll('#lgAsk .lg-pick')].map(b=>b.dataset.type).join(',');
      const sourceBefore = !!document.querySelector('#lgAsk #lgSource');
      hrLgOpen('learning');
      const f = document.getElementById('lgAsk');
      const rec = hrAttendanceOf(me().id, hrToday());
      return {form: !!f, text: f ? f.innerText : '', options: f ? [...f.querySelectorAll('#lgSource option')].map(o=>o.value).filter(Boolean) : [],
        stars: f ? f.querySelectorAll('.lg-star').length : 0, remark: !!(f && f.querySelector('#lgRemark')),
        out: !!(rec && rec.sessions.some(s=>s.out)), done: !!document.getElementById('poDone'), picks, sourceBefore};
    });
    if(!r.form) throw new Error('no Learning & Growth form');
    if(r.picks !== 'learning,breakthrough,breakdown' || r.sourceBefore) throw new Error('first screen: ' + r.picks + ' / source shown ' + r.sourceBefore);
    if(r.options.join(',') !== 'Client,Management,Team,Self,Other') throw new Error('sources: ' + r.options.join(','));
    if(r.stars !== 5 || !r.remark) throw new Error('stars ' + r.stars + ', remark ' + r.remark);
    if(r.out || r.done) throw new Error('punched out before the form was submitted');
    return 'form open — sources ' + r.options.join(' / ') + ', 5 stars, remark; not punched out yet';
  });

  await t.step('submitting without the mandatory answers is refused on the form', async () => {
    const r = await t.eval(async ()=>{
      await hrLearningSubmit();                 // the Learning form, empty: its three fields refuse
      await new Promise(z=>setTimeout(z, 100));
      const errs = [...document.querySelectorAll('#lgAsk .lg-err')].map(e=>e.textContent).filter(Boolean);
      return {open: !!document.getElementById('lgAsk'), errs, saved: hrLearningAll().length,
        out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out)};
    });
    if(!r.open || r.saved || r.out) throw new Error(JSON.stringify(r));
    if(r.errs.length !== 3) throw new Error('errors: ' + r.errs.join(' | '));
    return r.errs.join(' · ');
  });

  await t.step('Cancel closes it without punching out', async () => {
    await t.page.click('#lgBack');               // back to the three kinds, then Cancel
    await t.page.click('#lgAsk .lg-cancel');
    await t.wait(300);
    const r = await t.eval(()=>({open: !!document.getElementById('lgAsk'), out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out)}));
    if(r.open || r.out) throw new Error(JSON.stringify(r));
    return 'closed, still punched in';
  });

  await t.step('source, 4 stars and a remark → saved, and the punch-out completes by itself', async () => {
    await t.eval(()=>hrPunchOut());
    await t.page.click('#lgAsk .lg-pick[data-type="learning"]');
    await t.page.waitForSelector('#lgAsk #lgSource');
    await t.page.selectOption('#lgSource', 'Client');
    await t.page.click('#lgAsk .lg-star[data-n="4"]');
    await t.page.fill('#lgRemark', 'ZZ learned to explain SIP step-ups with the client\'s own numbers');
    const word = await t.eval(()=>document.getElementById('lgImpactWord').textContent);
    await t.page.click('#lgSaveEntry');
    await t.page.click('#lgSubmit');
    await t.page.waitForSelector('#poDone', {timeout: 15000});
    const r = await t.eval(async ()=>{
      const mine = hrLearningOf(me().id, hrToday());
      const onServer = (await sget('hrLearning', [])).find(x=>mine && x.id === mine.id);
      return {mine, onServer: !!onServer, out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out),
        form: !!document.getElementById('lgAsk'), audit: DB.auditLog.some(a=>a.action === 'Learning & Growth Shared' && mine && a.recordId === mine.id)};
    });
    if(!r.mine || r.mine.source !== 'Client' || r.mine.impact !== 4 || !/SIP step-ups/.test(r.mine.remark)) throw new Error(JSON.stringify(r.mine));
    if(!r.onServer) throw new Error('not saved on the server');
    if(!r.out) throw new Error('not punched out');
    if(r.form) throw new Error('the form is still open');
    if(!r.audit) throw new Error('not in the history');
    if(word !== 'High impact') throw new Error('4 stars read as ' + word);
    return 'Client · 4 stars ("' + word + '") · remark saved on the server, punched out, audited';
  });

  await t.step('punching out again today goes straight through — no form', async () => {
    await t.wait(61000 - (Date.now() % 60000) + 500);
    const r = await t.eval(async ()=>{
      document.getElementById('poDone') && document.getElementById('poDone').remove();
      const before = hrAttendanceOf(me().id, hrToday()).sessions[0].out;
      await hrPunchOut();
      await new Promise(z=>setTimeout(z, 300));
      return {form: !!document.getElementById('lgAsk'), done: !!document.getElementById('poDone'),
        moved: hrAttendanceOf(me().id, hrToday()).sessions[0].out !== before, shares: hrLearningAll().filter(x=>x.userId === me().id && x.date === hrToday()).length};
    });
    if(r.form) throw new Error('asked again the same day');
    if(!r.done || !r.moved) throw new Error('the second punch-out did not go through: ' + JSON.stringify(r));
    if(r.shares !== 1) throw new Error(r.shares + ' shares today');
    return 'no form; punch-out moved; still 1 share today';
  });

  await t.step('the server keeps one per day and never lets a share be changed or removed', async () => {
    t.expectConsole(/status of 422/);                // the refusals this step asks for
    const r = await t.eval(async ()=>{
      const put = async rows => { const res = await fetch('/api/storage/hrLearning', {method:'PUT', headers: Object.assign({'Content-Type':'application/json', 'X-CRM-Replace':'1'}, apiHeaders()),
        body: JSON.stringify({value: JSON.stringify(rows)})}); return {status: res.status, body: await res.text()}; };
      const cur = await sget('hrLearning', []);
      const mine = cur.find(x=>x.userId === me().id && x.date === hrToday());
      const second = await put(cur.concat([{id: uid('HRL'), userId: me().id, date: hrToday(), source: 'Self', impact: 3, remark: '', at: new Date().toISOString()}]));
      const edit = await put(cur.map(x=>x.id === mine.id ? Object.assign({}, x, {impact: 5}) : x));
      const drop = await put(cur.filter(x=>x.id !== mine.id).concat([{id: uid('HRL'), userId: me().id, date: '2026-01-02', source: 'Team', impact: 2, at: new Date().toISOString()}]));
      const noRemark = await put(cur.concat([{id: uid('HRL'), userId: me().id, date: '2026-01-05', source: 'Team', impact: 3, remark: '   ', at: new Date().toISOString()}]));
      const badStars = await put(cur.concat([{id: uid('HRL'), userId: me().id, date: '2026-01-03', source: 'Team', impact: 7, at: new Date().toISOString()}]));
      const other = (DB.team || []).find(m=>m.id !== me().id);
      const forOther = other ? await put(cur.concat([{id: uid('HRL'), userId: other.id, date: '2026-01-04', source: 'Team', impact: 2, at: new Date().toISOString()}])) : {status: 422, body: 'no colleague'};
      const after = await sget('hrLearning', []);
      return {second, edit, drop, noRemark, badStars, forOther, count: after.length, kept: (after.find(x=>x.id === mine.id) || {}).impact};
    });
    ['second', 'edit', 'drop', 'noRemark', 'badStars', 'forOther'].forEach(k=>{ if(r[k].status !== 422) throw new Error(k + ' was accepted: ' + r[k].status + ' ' + r[k].body); });
    if(r.kept !== 4) throw new Error('the share changed: ' + r.kept);
    return 'second share, edit, removal, a blank remark, 7 stars and a share for a colleague all refused (422); share unchanged';
  });

  await t.step('the Attendance page shows it, with the report, filters and CSV', async () => {
    const r = await t.eval(async ()=>{
      navigate('hrattendance'); await new Promise(z=>setTimeout(z, 250));
      const card = document.getElementById('hrLearningCard');
      const text = card ? card.innerText : '';
      let csv = '';
      const was = window.exportDownload; window.exportDownload = (n, txt)=>{ csv = n + '\n' + txt; };
      hrLearningExport(); window.exportDownload = was;
      hrLearningSetFilter('source', 'Team'); await new Promise(z=>setTimeout(z, 150));
      const filtered = (document.getElementById('lgTable') || {rows: []}).rows.length;
      hrLearningSetFilter('source', '');
      return {card: !!card, shared: /Shared today/.test(text), report: /Learning report/.test(text), avg: /4\.0/.test(text), csv, filtered};
    });
    if(!r.card || !r.shared) throw new Error('card: ' + JSON.stringify(r));
    if(!r.report || !r.avg) throw new Error('report: ' + JSON.stringify(r));
    if(!/Learning Source/.test(r.csv) || !/Client/.test(r.csv) || !/SIP step-ups/.test(r.csv)) throw new Error('csv: ' + r.csv.slice(0, 200));
    if(r.filtered) throw new Error('the Team filter still lists rows');
    return 'card "✓ Shared today", report with average 4.0, CSV with the share, source filter works';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    const bad = t.dialogs.filter(m=>/error|undefined|not a function/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return t.dialogs.length ? t.dialogs.length + ' message(s)' : 'none';
  });
});
