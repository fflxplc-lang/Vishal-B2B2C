/* LEAVE BALANCE ON THE DASHBOARD, AND PUNCH IN / OUT SWITCHED OFF FOR CHOSEN PEOPLE (08-12-2026). Synthetic data only.
   Asked: "Leave Balance show the dashboard (if he consume the total balance show the red color with minus if he
   taken extra leave)" and "Give an option so that we can remove the punch in and punch out functionality for
   selected employee".
     1. the dashboard has My Leave Balance: what is left of the year's paid leave, in green
     2. paid leave used up and one more day taken (unpaid): −1, in red, "1 day beyond your balance"; the same on
        My leave (and in HR's Remaining Leave Balance list)
     3. HR Setup lists the employees with a tick for "Punch In / Punch Out not used by"; saving keeps the ticks
     4. for a ticked person: no Punch In / Punch Out button, no reminder, their day reads "not required" (not
        absent), a punch is refused on the page and by the server; unticked, punching works again */
const {suite} = require('../lib/harness');

suite(async t => {
  t.expectConsole(/status of (409|422)/);
  await t.home();
  const ctx = await t.eval(async ()=>{
    /* the signed-in admin as a team member, so the card is theirs (kept in memory only) */
    if(!recById(DB.team || [], currentUser)) DB.team.push({id: currentUser, name: 'ZZ Admin Self', role: ADMIN_ROLE, status: 'Active', scope: 'all', perms: {}});
    const y = hrToday().slice(0, 4);
    const days = []; for(let d = new Date(y + '-01-05T00:00:00'); days.length < 5; d.setDate(d.getDate() + 1)){ const k = d.toISOString().slice(0, 10); if(!hrClosedDayWhy(k) && !hrIsWeeklyOff(k)) days.push(k); }
    return {days, year: y};
  });

  await t.step('the leave balance sits beside the Punch In / Punch Out button (no card on the dashboard) — paid leave left, in green', async () => {
    const r = await t.eval(async days=>{
      window._zzLeave = DB.hrLeave; window._zzCfg = DB.hrConfig;
      DB.hrConfig = Object.assign({}, DB.hrConfig, {annualLeave: Object.assign({}, (DB.hrConfig || {}).annualLeave, {paidPerYear: 12})});
      const mk = (from, cat) => ({id: uid('LV'), userId: currentUser, type: cat === 'Unpaid' ? 'Unpaid Leave' : 'Casual Leave', category: cat, from, to: from, status: 'Approved', unit: 'full'});
      DB.hrLeave = (window._zzLeave || []).filter(l=>l.userId !== currentUser).concat([mk(days[0], 'Paid'), mk(days[1], 'Paid'), mk(days[2], 'Paid')]);
      const dash = document.createElement('div'); dash.innerHTML = viewDashboard();
      const box = document.createElement('div'); box.innerHTML = hrPunchWidgetHtml();
      const card = box.querySelector('#dashLeaveBalance');
      const left = card && card.querySelector('.hr-lb-left');
      const punch = box.querySelector('button[onclick^="hrPunch"], .hr-punch-off');
      const after = !!(punch && card && (punch.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING));
      return {card: !!card, onDash: !!dash.querySelector('.hr-dash-lb, #dashLeaveBalance'), after, left: left && left.textContent,
        red: left && left.classList.contains('hr-lb-over'), text: card && card.textContent.replace(/\s+/g, ' ').trim()};
    }, ctx.days);
    if(!r.card || r.onDash || !r.after || r.left !== '9' || r.red) throw new Error(JSON.stringify(r));
    return r.text.slice(0, 160);
  });

  await t.step('balance used up and one extra day taken → −1 in red, on the dashboard and on My leave', async () => {
    const r = await t.eval(async days=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {annualLeave: Object.assign({}, DB.hrConfig.annualLeave, {paidPerYear: 2})});
      const mk = (from, cat) => ({id: uid('LV'), userId: currentUser, type: cat === 'Unpaid' ? 'Unpaid Leave' : 'Casual Leave', category: cat, from, to: from, status: 'Approved', unit: 'full'});
      DB.hrLeave = (window._zzLeave || []).filter(l=>l.userId !== currentUser).concat([mk(days[0], 'Paid'), mk(days[1], 'Paid'), mk(days[3], 'Unpaid')]);
      const box = document.createElement('div'); box.innerHTML = hrMyLeaveBalanceCardHtml('My Leave Balance');
      const left = box.querySelector('.hr-lb-left');
      const strip = document.createElement('div'); strip.innerHTML = hrLeaveBalanceStripHtml(currentUser);
      const sl = strip.querySelector('.hr-lb-left');
      const exact = document.createElement('div'); DB.hrConfig.annualLeave.paidPerYear = 2;
      DB.hrLeave = DB.hrLeave.filter(l=>l.category !== 'Unpaid');
      exact.innerHTML = hrMyLeaveBalanceCardHtml('x');
      const ex = exact.querySelector('.hr-lb-left');
      return {left: left.textContent, red: left.classList.contains('hr-lb-over') && /danger/.test(left.getAttribute('style')), note: box.innerText,
        strip: sl && sl.textContent, stripRed: sl && sl.classList.contains('hr-lb-over'), exact: ex.textContent, exactRed: ex.classList.contains('hr-lb-over')};
    }, ctx.days);
    if(r.left !== '−1' || !r.red || !/1 day beyond your balance/.test(r.note)) throw new Error('dashboard: ' + JSON.stringify(r));
    if(r.strip !== '−1' || !r.stripRed) throw new Error('My leave: ' + JSON.stringify(r));
    if(r.exact !== '0' || !r.exactRed) throw new Error('exactly used up: ' + JSON.stringify(r));
    return 'dashboard −1 (red) "1 day beyond your balance" · My leave −1 (red) · exactly used up: 0 in red';
  });

  await t.step('HR Setup: "Punch In / Punch Out not used by" lists the employees; ticking one and saving keeps it', async () => {
    const r = await t.eval(async ()=>{
      DB.hrLeave = window._zzLeave; DB.hrConfig = window._zzCfg;
      const m = {id: uid('USR'), name: 'ZZ Field Agent', email: 'zz.field@finowise.test', role: 'Relationship Manager', status: 'Active', scope: 'own', perms: {}};
      DB.team.push(m); await save('team');
      document.getElementById('content').innerHTML = renderSettingsHr();
      const card = document.getElementById('hrPunchExemptCard');
      const box = card && card.querySelector('input[value="' + m.id + '"]');
      if(box) box.checked = true;
      const me1 = card && card.querySelector('input[value="' + currentUser + '"]'); if(me1) me1.checked = true;
      window.alert = () => {};
      await hrSaveSetup();
      const srv = await sget('hrConfig', {});
      return {card: !!card, listed: !!box, saved: (srv.punchExempt || []).slice().sort().join(), want: [m.id, currentUser].sort().join(), id: m.id};
    });
    if(!r.card || !r.listed || r.saved !== r.want) throw new Error(JSON.stringify(r));
    ctx.agent = r.id;
    return 'listed with a tick · saved for 2 people';
  });

  await t.step('for a ticked person: no punch buttons, no reminder, day "not required" not absent; a punch is refused on the page and by the server', async () => {
    const r = await t.eval(async ([agent, past])=>{
      const today = hrToday();
      const btn = document.createElement('div'); btn.innerHTML = hrPunchButtonsHtml(hrAttendanceOf(currentUser, today), 'sm');
      const said = []; window.alert = m => said.push(m);
      const before = (DB.hrAttendance || []).filter(a=>a.userId === currentUser && a.date === today).length;
      await hrPunchIn();
      const after = (DB.hrAttendance || []).filter(a=>a.userId === currentUser && a.date === today).length;
      hrNudgeState.verified = today;
      const nudge = hrNudgeDue();
      const status = hrDayStatus(agent, past, null);
      const other = hrDayStatus('ZZ-nobody-' + Date.now(), past, null);
      /* the server refuses a punch for them */
      const cur = await sget('hrAttendance', []);
      const row = {id: uid('ATT'), userId: agent, date: today, sessions: [{in: new Date().toISOString()}]};
      const res = await fetch('/api/storage/hrAttendance', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(cur.concat([row]))})});
      return {buttons: btn.querySelectorAll('button').length, badge: (btn.querySelector('.hr-punch-off') || {}).textContent, said, punched: after > before,
        nudge: nudge && nudge.key, status: status.code + ' / ' + status.label, other: other.code, server: res.status, why: (await res.json()).error || ''};
    }, [ctx.agent, ctx.days[4]]);
    if(r.buttons || r.badge !== 'Punch In / Out not required') throw new Error('buttons: ' + JSON.stringify(r));
    if(r.punched || !/switched off/.test(r.said.join(' '))) throw new Error('page punch: ' + JSON.stringify(r));
    if(r.nudge) throw new Error('reminded: ' + r.nudge);
    if(!/^exempt/.test(r.status) || r.other !== 'absent') throw new Error('day status: ' + r.status + ' (someone else: ' + r.other + ')');
    if(r.server !== 409 || !/switched off/.test(r.why)) throw new Error('server: ' + r.server + ' ' + r.why);
    return 'badge, no buttons · Punch In refused ("' + r.said[0] + '") · no reminder · day: ' + r.status + ' · server refuses (409)';
  });

  await t.step('unticked again: the Punch In button is back and punching works', async () => {
    const r = await t.eval(async ()=>{
      const c = hrCfg(); c.punchExempt = []; await hrCfgSave(c);
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      await save('hrConfig');
      const today = hrToday();
      const btn = document.createElement('div'); btn.innerHTML = hrPunchButtonsHtml(hrAttendanceOf(currentUser, today), 'sm');
      const had = !!hrFirstIn(hrAttendanceOf(currentUser, today));
      if(!had) await hrPunchIn();
      document.getElementById('piDone') && document.getElementById('piDone').remove();
      return {button: (btn.querySelector('button') || {}).textContent || '', in: !!hrFirstIn(hrAttendanceOf(currentUser, today))};
    });
    if(!/Punch (In|Out)/.test(r.button) || !r.in) throw new Error(JSON.stringify(r));
    return r.button.trim() + ' shown · punched in';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
