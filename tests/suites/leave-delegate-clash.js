/* LEAVE — WORK IS NOT DELEGATED TO SOMEBODY ON LEAVE (26-11-2026).
   On the Leave Application Form, "To Whom?" lists every active colleague; one who has applied for
   leave on any overlapping date — Pending, Approved or Rejected, full or half day — stays in the
   list, greyed and not selectable, with the dates of their leave. The list follows the dates; the
   submit checks again against the server's latest leave; the server refuses it too. Synthetic. */
const {suite} = require('../lib/harness');
suite(async t => {
  // the step that asks the server to delegate to somebody on leave expects its refusal
  t.expectConsole(/status of 422/);
  await t.home();
  const ids = await t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    const admin = (DB.team.find(x=>isAdmin(x)) || DB.team[0]).id;
    const roles = roleList();
    const mk = (name, mail) => { const m = {id: uid('TM'), name, role: roles[roles.length - 1] || 'Executive', email: mail, status: 'Active', scope: 'own', branch: 'Varanasi',
      parentUserId: admin, adminFlags: fullAdminFlags(false), perms: fullPerms(false, {view: 1}), createdAt: new Date().toISOString()}; DB.team.push(m); return m.id; };
    const P = mk('ZZ Applicant', 'zz.app@zz.in'), B = mk('ZZ Pending Bina', 'zz.b@zz.in'), C = mk('ZZ Rejected Chetan', 'zz.c@zz.in'),
      D = mk('ZZ Free Deepa', 'zz.d@zz.in'), E = mk('ZZ Cancelled Esha', 'zz.e@zz.in'), F = mk('ZZ HalfDay Farid', 'zz.f@zz.in');
    await save('team');
    const at = n => { const d = new Date(hrToday() + 'T00:00:00'); d.setDate(d.getDate() + n); return hrDateKey(d); };
    const from = at(10), to = at(14);
    const now = new Date().toISOString();
    const L = (userId, f, tt, status, extra) => Object.assign({id: uid('HRL'), userId, from: f, to: tt, type: 'Casual Leave', category: 'Unpaid', unit: 'full', status, approverId: admin, requestedAt: now, at: now}, extra || {});
    DB.hrLeave = (DB.hrLeave || []).concat([
      L(B, at(12), at(20), 'Pending'),                 // overlaps the end of the range
      L(C, at(5), at(10), 'Rejected'),                 // overlaps the first day only
      L(D, at(30), at(31), 'Approved'),                // not overlapping
      L(E, at(11), at(11), 'Cancelled'),               // overlapping, but cancelled
      L(F, at(14), at(14), 'Pending', {unit: 'half', duration: 'Half Day (First Half)', session: 'First Half'})]);  // half day on the last date
    await save('hrLeave');
    window.zzOpen = (f, tt) => {
      const was = currentUser; currentUser = P;
      try {
        hrOpenLeaveRequest();
        const set = (id, v) => { document.getElementById(id).value = v; };
        set('f_hrReqType', 'Casual Leave'); set('f_hrReqFrom', f); set('f_hrReqTo', tt); set('f_hrReqDuration', 'Full Day');
        hrLeaveBalanceNote();
        const sel = document.getElementById('f_hrReqCategory'); sel.value = [...sel.options].map(x=>x.value).find(v=>v === 'Unpaid') || sel.value;
        set('f_hrReqDelegated', 'Yes'); hrLeaveDelegateShow();
      } finally { currentUser = was; }
    };
    window.zzOpts = () => [...document.getElementById('f_hrReqHandover').options].filter(o=>/^ZZ /.test(o.textContent))
      .map(o=>o.textContent.split(' — ')[0] + (o.disabled ? ' [off]' : ''));
    return {P, B, C, D, E, F, from, to, at5: at(5), at21: at(21), at25: at(25)};
  });

  await t.step('overlapping applicants (Pending, Rejected, half day) are shown greyed and cannot be picked; free and cancelled ones can', async () => {
    const r = await t.eval(async (ids)=>{
      zzOpen(ids.from, ids.to);
      const opts = zzOpts();
      const b = [...document.getElementById('f_hrReqHandover').options].find(o=>o.value === ids.B);
      const note = (document.getElementById('hrDelegateNote') || {}).textContent || '';
      /* forced past the greyed option (as only a script could), Submit still refuses it */
      const sel = document.getElementById('f_hrReqHandover'); sel.value = ids.B; hrLeaveDelegateShow();
      ['f_hrReqTask1', 'f_hrReqTask2', 'f_hrReqTask3'].forEach((id, i)=>{ document.getElementById(id).value = 'ZZ task ' + (i + 1); });
      window._alerts = [];
      const n = (DB.hrLeave || []).filter(l=>l.userId === ids.P).length;
      const was = currentUser; currentUser = ids.P;
      try { await hrSubmitLeaveRequest(); } finally { currentUser = was; }
      const saved = (DB.hrLeave || []).filter(l=>l.userId === ids.P).length - n;
      closeModal();
      return {opts, label: b && b.textContent, disabled: !!(b && b.disabled), note, saved, alert: window._alerts.slice(-1)[0] || ''};
    }, ids);
    const want = ['ZZ Applicant', 'ZZ Cancelled Esha', 'ZZ Free Deepa', 'ZZ HalfDay Farid [off]', 'ZZ Pending Bina [off]', 'ZZ Rejected Chetan [off]'].filter(x=>x !== 'ZZ Applicant');
    if(r.opts.slice().sort().join() !== want.slice().sort().join()) throw new Error('options: ' + r.opts.join(', '));
    if(!/on leave .* · Pending/.test(r.label)) throw new Error('label: ' + r.label);
    if(!/3 colleagues have applied for leave on these dates/.test(r.note)) throw new Error('note: ' + r.note);
    if(!r.disabled) throw new Error('Bina\'s option is not disabled');
    if(r.saved !== 0 || !/ZZ Pending Bina has applied for leave/.test(r.alert)) throw new Error('forced selection: ' + JSON.stringify(r));
    return r.opts.join(' · ');
  });

  await t.step('the list follows the dates: other dates, other people available; a chosen person who then clashes is taken off', async () => {
    const r = await t.eval(async (ids)=>{
      zzOpen(ids.at21, ids.at25);
      const later = zzOpts();
      const sel = document.getElementById('f_hrReqHandover'); sel.value = ids.D; hrLeaveDelegateShow();
      const first = document.getElementById('f_hrReqDelFirst').value;
      document.getElementById('f_hrReqFrom').value = ids.at25; document.getElementById('f_hrReqTo').value = ids.at25;
      hrLeaveBalanceNote();
      const keptD = document.getElementById('f_hrReqHandover').value;
      /* now dates that clash with Deepa's approved leave */
      const day30 = (()=>{ const d = new Date(hrToday() + 'T00:00:00'); d.setDate(d.getDate() + 30); return hrDateKey(d); })();
      document.getElementById('f_hrReqFrom').value = day30; document.getElementById('f_hrReqTo').value = day30;
      hrLeaveBalanceNote();
      const after = document.getElementById('f_hrReqHandover').value, note = document.getElementById('hrDelegateNote').textContent, name = document.getElementById('f_hrReqDelFirst').value;
      closeModal();
      return {later, first, keptD: keptD === ids.D, after, note, name};
    }, ids);
    if(r.later.some(x=>/\[off\]/.test(x) && !/Bina/.test(x))) throw new Error('later dates: ' + r.later.join(', '));
    if(r.first !== 'ZZ' || !r.keptD) throw new Error(JSON.stringify(r));
    if(r.after !== '' || !/ZZ Free Deepa has applied for leave on these dates/.test(r.note) || r.name !== '') throw new Error(JSON.stringify(r));
    return 'days 21–25: only Bina off · Deepa kept on day 25, taken off on day 30 (her approved leave)';
  });

  await t.step('submit checks again against the latest leave: someone who applied after the form opened is refused', async () => {
    const r = await t.eval(async (ids)=>{
      zzOpen(ids.from, ids.to);
      const sel = document.getElementById('f_hrReqHandover'); sel.value = ids.D; hrLeaveDelegateShow();
      ['f_hrReqTask1', 'f_hrReqTask2', 'f_hrReqTask3'].forEach((id, i)=>{ document.getElementById(id).value = 'ZZ task ' + (i + 1); });
      /* Deepa applies for the same dates from her own desk, meanwhile — straight onto the server */
      const theirs = await sget('hrLeave', []);
      const now = new Date().toISOString();
      theirs.push({id: uid('HRL'), userId: ids.D, from: ids.from, to: ids.from, type: 'Casual Leave', category: 'Unpaid', unit: 'full', status: 'Pending', requestedAt: now, at: now});
      await sset('hrLeave', theirs);
      const n = (await sget('hrLeave', [])).filter(l=>l.userId === ids.P).length;
      window._alerts = [];
      const was = currentUser; currentUser = ids.P;
      try { await hrSubmitLeaveRequest(); } finally { currentUser = was; }
      const n2 = (await sget('hrLeave', [])).filter(l=>l.userId === ids.P).length;
      const stillOpen = !!document.getElementById('f_hrReqHandover');
      const deepaOff = stillOpen && [...document.getElementById('f_hrReqHandover').options].find(o=>o.value === ids.D).disabled;
      closeModal();
      return {alert: window._alerts.slice(-1)[0] || '', saved: n2 - n, deepaOff};
    }, ids);
    if(r.saved !== 0) throw new Error('the request was saved');
    if(!/ZZ Free Deepa has applied for leave .* \(Pending\)/.test(r.alert)) throw new Error('alert: ' + r.alert);
    if(!r.deepaOff) throw new Error('Deepa was not greyed after the refusal');
    return 'refused: ' + r.alert.slice(0, 90) + '…';
  });

  await t.step('the server refuses a request delegating to someone on leave, and accepts one to someone free', async () => {
    t.expectConsole(/status of 422/);   // the refusal this step provokes
    const r = await t.eval(async (ids)=>{
      const now = new Date().toISOString();
      const base = await sget('hrLeave', []);
      const mk = to => ({id: uid('HRL'), userId: ids.P, from: ids.from, to: ids.to, type: 'Casual Leave', category: 'Unpaid', unit: 'full', status: 'Pending', requestedAt: now, at: now,
        delegated: 'Yes', handoverTo: to, delegateEmail: 'x@zz.in', delegatedTasks: ['a', 'b', 'c']});
      const viaSave = await (async()=>{ DB.hrLeave = base.concat([mk(ids.C)]); const ok = await save('hrLeave'); return ok; })();
      DB.hrLeave = base.concat([mk(ids.E)]);
      const good = await save('hrLeave');
      const onServer = (await sget('hrLeave', [])).filter(l=>l.userId === ids.P).map(l=>teamName(l.handoverTo));
      return {viaSave, good, onServer, alert: window._alerts.slice(-1)[0] || ''};
    }, ids);
    if(r.viaSave !== false) throw new Error('delegating to Chetan (Rejected leave, overlapping) was saved');
    if(r.good === false || r.onServer.join() !== 'ZZ Cancelled Esha') throw new Error(JSON.stringify(r));
    return 'Chetan refused by the server · Esha (cancelled leave) accepted';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
