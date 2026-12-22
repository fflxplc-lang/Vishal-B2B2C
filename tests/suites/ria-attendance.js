/* RIA AI — ATTENDANCE AND PUNCH HISTORY (11-12-2026).

   "freedom lifex attendance details" showed the profile of a client whose
   name holds "Freedom Lifex"; "meri aaj ki attendance", "kal ka punch in
   time", "punch in history", "10 dec ki attendance", "team ki aaj ki
   attendance" had no answer of their own. Checked here:
     1. Your own day: status, punch in / out, sessions, worked.
     2. "kal" and a date ("<d> <mon> ki attendance") are that day.
     3. "punch in history": the last 30 days, day by day, with totals.
     4. The team / the firm / a branch today, for HR — and never a client's
        record, whatever client shares the firm's name.
     5. A week for the team: a summary per person.
     6. Someone without HR access sees only their own, and is told so.
     7. "attendance kholo" still opens the page; a process question and a
        client "present value" question are not attendance.
     8. No location coordinates in the chat.
   Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const ask = async (q) => {
    await t.eval(async (q) => { aiClearDesk(); ai.forceClient = null; const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    for(let i = 0; i < 40 && (await t.eval(() => (ai.turns[ai.turns.length - 1] || {}).role)) === 'user'; i++) await t.wait(250);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {};
      return {content: String(x.content || ''), engine: x.engine || null, opened: x.opened ? x.opened.view : null, cols: x.table ? x.table.cols : null, rows: x.table ? x.table.rows : null, actions: (x.actions || []).map(a => a.label)}; });
  };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); ai.activeClient = null; aiTogglePanel(); aiClearTurns(); });
  let x = null;

  await t.step('setup: three ZZ staff (two Pune, one Varanasi), punches today and yesterday for them and for the signed-in admin, and a ZZ client named "ZZ Freedom Lifex Pvt Ltd"', async () => {
    x = await t.eval(async () => {
      const now = new Date(), y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
      const at = (dd, h, mi) => new Date(y, m, d + dd, h, mi).toISOString(), key = dd => hrDateKey(new Date(y, m, d + dd));
      const mk = (name, branch) => { const p = {id: uid('TM'), name, role: 'Executive', department: 'Sales', status: 'Active', scope: 'own', branch, email: name.replace(/\s+/g, '.').toLowerCase() + '@zz.in',
        adminFlags: Object.assign(fullAdminFlags(false), {useAiAssistant: true}), perms: fullPerms(true), createdAt: now.toISOString()}; DB.team.push(p); return p; };
      const a = mk('Zzalpha Rao', 'Pune'), b = mk('Zzbeta Rao', 'Pune'), g = mk('Zzgamma Rao', 'Varanasi');
      await save('team');
      const rec = (uidv, dd, sessions) => ({id: uid('HRA'), userId: uidv, date: key(dd), createdAt: at(dd, 9, 0), createdBy: uidv,
        sessions: sessions.map(s => ({in: at(dd, s[0], s[1]), out: s[2] == null ? null : at(dd, s[2], s[3]), inBy: uidv, inLoc: {status: 'captured', lat: 18.5204, lng: 73.8567, accuracy: 20, at: at(dd, s[0], s[1])}}))});
      /* the punch clock open all day, so today's seeded punches are accepted whatever time the suite runs */
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      await save('hrConfig');
      DB.hrAttendance = (DB.hrAttendance || []).concat([
        rec(currentUser, 0, [[9, 5, 18, 0]]), rec(currentUser, -1, [[9, 20, 18, 10]]),
        rec(a.id, 0, [[9, 10, 18, 30]]), rec(a.id, -1, [[9, 0, 17, 0]]), rec(b.id, 0, [[10, 30, null, null]])]);
      await save('hrAttendance');
      const c = {id: uid('CMS'), cmsName: 'ZZ Freedom Lifex Pvt Ltd', branch: 'Pune', pan: 'ZZZCF1234L', createdAt: now.toISOString(), createdBy: currentUser}; initState('CMS', c); DB.clients.push(c); await save('clients');
      window.__admin = currentUser;
      const M = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'], yd = new Date(y, m, d - 1);
      return {me: me().name, a: a.id, b: b.id, staff: hrIsStaff(), ydQ: yd.getDate() + ' ' + M[yd.getMonth()], ydKey: key(-1)};
    });
    return 'signed in as ' + x.me + ' (HR staff: ' + x.staff + ')';
  });

  t.section('Your own attendance');
  await t.step('1. "meri aaj ki attendance": today\'s punch card — in 09:05, out 18:00, 8h 55m', async () => {
    await fresh();
    const a = await ask('meri aaj ki attendance');
    if(a.engine !== 'attendance' || !a.content.startsWith('🕘 **Attendance — ' + x.me + ' — today') || !/\*\*Punch in:\*\* 09:05/.test(a.content) || !/\*\*Punch out:\*\* 18:00/.test(a.content)
      || !/8h 55m/.test(a.content) || (a.rows || []).length !== 1) throw new Error(JSON.stringify(a).slice(0, 600));
    return a.content.split('\n').filter(Boolean).slice(0, 4).join(' ¶ ');
  });
  await t.step('2. "kal ka punch in time" and "<yesterday> ki attendance": yesterday, 09:20–18:10', async () => {
    const out = [];
    for(const q of ['kal ka punch in time', x.ydQ + ' ki attendance']){
      await fresh(); const a = await ask(q);
      if(a.engine !== 'attendance' || !/\*\*Punch in:\*\* 09:20/.test(a.content) || !/\*\*Punch out:\*\* 18:10/.test(a.content)) throw new Error(q + ' → ' + JSON.stringify(a).slice(0, 500));
      out.push(q + ' → ' + a.content.split('\n')[0]);
    }
    return out.join(' | ');
  });
  await t.step('3. "mera punch in history dikhao": the last 30 days, latest first, with totals', async () => {
    await fresh();
    const a = await ask('mera punch in history dikhao');
    if(a.engine !== 'attendance' || !/^🗓 \*\*Punch history — /.test(a.content) || (a.rows || []).length !== 30 || !/\*\*Present:\*\* 2 days/.test(a.content) || a.rows[0][2] !== '09:05' || !a.actions.includes('⬇ Download Excel')) throw new Error(JSON.stringify(a).slice(0, 600));
    return a.content.split('\n').filter(Boolean).slice(0, 3).join(' ¶ ');
  });

  t.section('The team, the firm, a branch');
  await t.step('4. "team ki aaj ki attendance": everyone today, in punch-in order', async () => {
    if(!x.staff) return 'skipped: the signed-in account is not HR staff';
    await fresh();
    const a = await ask('team ki aaj ki attendance');
    const names = (a.rows || []).map(r => r[0]);
    if(a.engine !== 'attendance' || !/^👥 \*\*Attendance — Everyone — today/.test(a.content) || !names.includes('Zzalpha Rao') || !names.includes('Zzgamma Rao')
      || names.indexOf('Zzalpha Rao') > names.indexOf('Zzbeta Rao') || !/\*\*Punched in now:\*\* 1\b/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 600));
    const gamma = a.rows.find(r => r[0] === 'Zzgamma Rao'), beta = a.rows.find(r => r[0] === 'Zzbeta Rao');
    if(gamma[2] !== 'Not punched in yet' || beta[4] !== 'still in') throw new Error(JSON.stringify([gamma, beta]));
    return a.content.split('\n').filter(Boolean).slice(0, 2).join(' ¶ ');
  });
  await t.step('4b. "freedom lifex attendance details": the staff account of that name (the signed-in admin here) — never the client "ZZ Freedom Lifex Pvt Ltd"; "firm attendance details" is everyone (the firm is now Finowise Freedom LLP, which the admin seat here is named after)', async () => {
    await fresh();
    const a = await ask('freedom lifex attendance details');
    const acct = /freedom ?lifex/i.test(x.me);
    if(a.engine !== 'attendance' || /ZZZCF1234L|Personal & KYC|Client ID/.test(a.content) || (acct && !a.content.startsWith('🕘 **Attendance — ' + x.me + ' — today'))) throw new Error(JSON.stringify(a).slice(0, 600));
    await fresh();
    const b = await ask('firm attendance details');
    if(b.engine !== 'attendance' || (x.staff && !/^👥 \*\*Attendance — Everyone/.test(b.content))) throw new Error(JSON.stringify(b).slice(0, 600));
    return a.content.split('\n')[0] + ' | ' + b.content.split('\n')[0];
  });
  await t.step('4c. "Pune branch ki aaj ki attendance": the two Pune people only', async () => {
    if(!x.staff) return 'skipped: not HR staff';
    await fresh();
    const a = await ask('Pune branch ki aaj ki attendance');
    const names = (a.rows || []).map(r => r[0]).sort().join();
    if(!/Attendance — Pune branch/.test(a.content) || !/^(.*,)?Zzalpha Rao,Zzbeta Rao(,.*)?$/.test(names) || names.includes('Zzgamma')) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.split('\n')[0] + ' → ' + names;
  });
  await t.step('4d. "Zzalpha Rao ka kal ka attendance": that person, that day', async () => {
    if(!x.staff) return 'skipped: not HR staff';
    await fresh();
    const a = await ask('Zzalpha Rao ka kal ka attendance');
    if(!a.content.startsWith('🕘 **Attendance — Zzalpha Rao — ') || !/\*\*Punch in:\*\* 09:00/.test(a.content) || !/8h 00m/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.split('\n').filter(Boolean).slice(0, 3).join(' ¶ ');
  });
  await t.step('5. "is hafte ki team attendance": a summary per person', async () => {
    if(!x.staff) return 'skipped: not HR staff';
    await fresh();
    const a = await ask('is hafte ki team attendance');
    if(!/^👥 \*\*Attendance summary — Everyone — /.test(a.content) || !a.cols || a.cols[2] !== 'Present' || !(a.rows || []).some(r => r[0] === 'Zzalpha Rao')) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.split('\n')[0] + ' · Zzalpha Rao: ' + a.rows.find(r => r[0] === 'Zzalpha Rao').slice(2).join(' / ');
  });

  t.section('Without HR access');
  await t.step('6. as Zzbeta Rao (no HR access): "team ki attendance" shows only their own and says why; "Zzalpha Rao ka attendance" is not shown', async () => {
    await t.eval(async (id) => { currentUser = id; }, x.b);
    try {
      const staff = await t.eval(() => hrIsStaff());
      if(staff) return 'skipped: this account is HR staff in this setup';
      await fresh();
      const a = await ask('team ki aaj ki attendance');
      if(!a.content.startsWith('🕘 **Attendance — Zzbeta Rao — today') || !/You can see only your own attendance/.test(a.content) || /Zzalpha|Zzgamma/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 500));
      await fresh();
      const b = await ask('Zzalpha Rao ka attendance');
      if(/09:10|18:30/.test(b.content) || !/only HR can see someone else/.test(b.content)) throw new Error(JSON.stringify(b).slice(0, 500));
      return a.content.split('\n')[0] + ' | ' + b.content.split('\n')[0];
    } finally { await t.eval(() => { currentUser = window.__admin; }); }
  });

  t.section('Not attendance');
  await t.step('7. "attendance kholo" opens the page; "attendance regularization kaise kare" and "client present value" are not answered as attendance', async () => {
    await fresh();
    const a = await ask('attendance kholo');
    if(a.opened !== 'hrattendance') throw new Error(JSON.stringify(a).slice(0, 300));
    const no = await t.eval(() => ['attendance regularization kaise kare', 'client ka present value kya hai', 'what is attendance'].filter(q => riaAttIntent(q)));
    if(no.length) throw new Error('taken as attendance: ' + no.join(' | '));
    return a.content;
  });
  await t.step('8. no location coordinates in any attendance answer', async () => {
    const leak = await t.eval(() => ai.turns.concat(window.__seenTurns || []).some(x => /18\.52|73\.85/.test(String(x.content || '') + JSON.stringify(x.table || ''))));
    const a = await (async () => { await fresh(); return ask('meri aaj ki attendance'); })();
    if(leak || /18\.52|73\.85/.test(a.content + JSON.stringify(a.rows)) || !/Location at punch in:\*\* recorded/.test(a.content)) throw new Error(a.content);
    return 'location said as "recorded", no coordinates';
  });
});
