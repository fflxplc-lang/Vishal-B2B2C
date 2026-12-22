/* RIA AI — BIRTHDAYS ON ONE DAY (11-12-2026).

   "12 dec ko pune branch se kitne birthday hain" listed every December
   birthday: "12 dec" was read as the month. And a day with no birthday
   ("aaj kiska birthday hai") still drew an empty table and download buttons.
   Checked here:
     1. One day, however it is typed ("12 dec", "Dec 12", "12th December",
        "12/12"), with the branch: only that day's birthdays in that branch.
     2. "aaj" and "kal" (tomorrow, for a birthday) in a branch.
     3. A day with no birthday says so, with no table, and names who is next.
     4. A month ("december birthdays") is still the whole month.
     5. Words that only look like dates are not read as a day.
   Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const ask = async (q) => {
    await t.eval(async (q) => { aiClearDesk(); ai.forceClient = null; const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    for(let i = 0; i < 40 && (await t.eval(() => (ai.turns[ai.turns.length - 1] || {}).role)) === 'user'; i++) await t.wait(250);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {};
      return {content: String(x.content || ''), table: x.table ? x.table.rows.map(r => r[0]) : null, actions: (x.actions || []).map(a => a.label)}; });
  };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); ai.activeClient = null; aiTogglePanel(); aiClearTurns(); });
  let x = null;

  await t.step('setup: ZZ clients in Pune and Varanasi with birthdays on 12 Dec, 20 Dec, today, tomorrow, and one with no DOB', async () => {
    x = await t.eval(async () => {
      const now = new Date(), iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const md = (y, d) => y + iso(d).slice(4);
      const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), far = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 40);
      const cl = (name, branch, dob) => { const c = {id: uid('CMS'), cmsName: name, branch, dob: dob || '', createdAt: now.toISOString(), createdBy: currentUser}; initState('CMS', c); DB.clients.push(c); return c; };
      const seeds = [
        cl('Zzbd Anilkumar', 'Pune', '1980-12-12'), cl('Zzbd Bhavnaben', 'Pune', '1990-12-12'), cl('Zzbd Chiragbhai', 'Pune', '1975-12-20'),
        cl('Zzbd Deepaben', 'Pune', md(1970, now)), cl('Zzbd Ekanshlal', 'Pune', md(1988, tom)), cl('Zzbd Farhanali', 'Pune', ''),
        cl('Zzbd Gauravlal', 'Varanasi', '1985-12-12')];
      await save('clients');
      const mmdd = s => s ? s.slice(5) : '';
      const pune = seeds.filter(c => c.branch === 'Pune'), vns = seeds.filter(c => c.branch === 'Varanasi');
      const on = (list, k) => list.filter(c => mmdd(c.dob) === k).map(c => c.cmsName).sort();
      const M = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      return {dec12: on(pune, '12-12'), today: on(pune, mmdd(iso(now))), tomorrow: on(pune, mmdd(iso(tom))), vnsToday: on(vns, mmdd(iso(now))),
        decAll: pune.filter(c => mmdd(c.dob).startsWith('12-')).map(c => c.cmsName).sort(),
        farQ: far.getDate() + ' ' + M[far.getMonth()], farHits: on(pune, mmdd(iso(far)))};
    });
    return 'Pune on 12 Dec: ' + x.dec12.join(', ') + ' · today: ' + (x.today.join(', ') || 'none') + ' · tomorrow: ' + (x.tomorrow.join(', ') || 'none');
  });
  const same = (a, b) => JSON.stringify((a || []).slice().sort()) === JSON.stringify(b.slice().sort());

  t.section('One day');
  await t.step('1. "12 dec ko pune branch se kitne birthday hain": that day in that branch — not all of December, not Varanasi', async () => {
    await fresh();
    const a = await ask('12 dec ko pune branch se kitne birthday hain');
    if(!same(a.table, x.dec12) || !new RegExp('^🎂 \\*\\*' + x.dec12.length + ' client birthdays on 12 Dec in Pune branch').test(a.content)) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.split('\n')[0] + ' → ' + a.table.join(', ');
  });
  await t.step('1b. the same day typed other ways: "Dec 12", "12th December", "12/12", "12-12-2026"', async () => {
    const out = [];
    for(const q of ['Dec 12 birthdays Pune branch', 'Pune branch mein 12th December ko kiska birthday hai', '12/12 ko pune branch birthday list', 'pune branch birthdays on 12-12-2026']){
      await fresh(); const a = await ask(q);
      if(!same(a.table, x.dec12)) throw new Error(q + ' → ' + JSON.stringify(a).slice(0, 400));
      out.push(q + ' → ' + a.table.length);
    }
    return out.join(' · ');
  });
  await t.step('2. "aaj kiska birthday hai pune branch" and "kal kiska birthday hai pune branch" (tomorrow)', async () => {
    await fresh();
    const a = await ask('aaj pune branch mein kiska birthday hai');
    if(!same(a.table, x.today) || !/today \(/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 400));
    await fresh();
    const b = await ask('kal pune branch mein kiska birthday hai');
    if(!same(b.table, x.tomorrow) || !/tomorrow \(/.test(b.content)) throw new Error(JSON.stringify(b).slice(0, 400));
    return a.content.split('\n')[0] + ' | ' + b.content.split('\n')[0];
  });

  t.section('No birthday that day');
  await t.step('3. a day with no birthday: a plain message, no table or downloads, and who is next', async () => {
    if(x.farHits.length) return 'skipped: a seeded birthday falls on ' + x.farQ;
    await fresh();
    const a = await ask(x.farQ + ' ko pune branch se kitne birthday hain');
    if(a.table || !/^🎂 \*\*No client has a birthday on .* in Pune branch\.\*\*/.test(a.content) || !/\*\*Next birthday/.test(a.content) || a.actions.some(l => /Download/.test(l))) throw new Error(JSON.stringify(a).slice(0, 500));
    if(!/1 client in Pune branch have no date of birth on file|1 client in Pune branch ha/.test(a.content)) throw new Error('no-DOB note missing: ' + a.content);
    return a.content.replace(/\n+/g, ' ¶ ');
  });
  await t.step('3b. "aaj Varanasi branch mein kiska birthday hai" with none today: "No client has a birthday today"', async () => {
    if(x.vnsToday.length) return 'skipped: the Varanasi client\'s birthday is today';
    await fresh();
    const a = await ask('aaj Varanasi branch mein kiska birthday hai');
    if(a.table || !/^🎂 \*\*No client has a birthday today \(.*\) in Varanasi branch\.\*\*/.test(a.content) || !/Zzbd Gauravlal/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.replace(/\n+/g, ' ¶ ');
  });

  t.section('Months and look-alikes');
  await t.step('4. "december birthdays pune branch" is still the whole month', async () => {
    await fresh();
    const a = await ask('december birthdays pune branch');
    if(!same(a.table, x.decAll)) throw new Error(JSON.stringify(a).slice(0, 400));
    return a.table.length + ' clients: ' + a.table.join(', ');
  });
  await t.step('4b. "Pune branch ke May birthday wale clients" with none in May: said so, no table, next from today', async () => {
    await fresh();
    const a = await ask('Pune branch ke May birthday wale clients');
    if(a.table || !/^🎂 \*\*No client has a birthday in May in Pune branch\.\*\*/.test(a.content) || !/\*\*Next birthday/.test(a.content)) throw new Error(JSON.stringify(a).slice(0, 500));
    return a.content.replace(/\n+/g, ' ¶ ');
  });
  await t.step('5. not a day: "10 market", "AUM above 1.5 lakh", "30-45 age", "may 2 clients", "SIP 5k"; a day: "2026-12-12", "12 dec 2026", "12/12 ko", "dec 12 ko"', async () => {
    const r = await t.eval(() => ['10 market clients', 'AUM above 1.5 lakh', '30-45 age wale clients', 'may 2 clients', 'SIP 5k se zyada', '2026-12-12 transactions', '12 dec 2026 ke transactions', '12/12 ko birthday', 'dec 12 ko birthday']
      .map(q => { const p = riaParsePeriod(q); return [q, p && p.day ? p.from : null]; }));
    const bad = r.filter(([q, d]) => /^(2026-12-12|12 dec|12\/12|dec 12)/.test(q) ? d !== (/2026/.test(q) ? '2026-12-12' : new Date().getFullYear() + '-12-12') : d !== null);
    if(bad.length) throw new Error(JSON.stringify(bad));
    return r.map(([q, d]) => q + ' → ' + (d || 'no day')).join(' · ');
  });
});
