// Asked 21-12-2026: Reports › Custom Report — choose a category, its filters appear (DJT asks for the team
// member), choose a date range, and the report draws itself. Synthetic data only (ZZ names).
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const today = await t.eval(()=>crToday());
  const old = '2025-01-15';
  await t.step('setup: leads, business, a meeting and a team member, all ZZ', async () => {
    await t.eval(async (a)=>{
      const now = new Date().toISOString();
      DB.leads.push({id: 'LEAD-ZZCR1', firstName: 'ZZ CR', lastName: 'Alpha', mobile: '9811100001', source: 'ZZ Referral', assignedTo: currentUser, branch: 'Varanasi', createdAt: now, status: 'created'},
        {id: 'LEAD-ZZCR2', firstName: 'ZZ CR', lastName: 'Beta', mobile: '9811100002', source: 'ZZ Seminar', assignedTo: currentUser, branch: 'Varanasi', createdAt: now, status: 'created'},
        {id: 'LEAD-ZZCR3', firstName: 'ZZ CR', lastName: 'Old', mobile: '9811100003', source: 'ZZ Referral', assignedTo: currentUser, branch: 'Varanasi', createdAt: a.old + 'T06:00:00.000Z', status: 'created'});
      await save('leads');
      DB.businessEntries.push({id: 'DBT-ZZCR1', leadId: 'LEAD-ZZCR1', dbtType: 'ZZ Fresh', productCategory: 'ZZ MF', transactionType: 'Lumpsum', amount: '150000', loggedDate: a.today, status: 'Not Started', createdBy: currentUser, createdAt: now},
        {id: 'DBT-ZZCR2', leadId: 'LEAD-ZZCR2', dbtType: 'ZZ Fresh', productCategory: 'ZZ MF', transactionType: 'SIP', amount: '25000', loggedDate: a.today, status: 'Not Started', createdBy: currentUser, createdAt: now});
      await save('businessEntries');
      DB.team.push({id: 'USR-ZZCRM', name: 'ZZ Report Member', email: 'zz.report.member@example.invalid', role: 'RM', status: 'Active', reportsTo: currentUser, branch: 'Varanasi'});
      await save('team');
      DB.meetings.push({id: 'MTG-ZZCR1', subject: 'ZZ CR My Meeting', meetingType: 'Internal', assignTo: currentUser, createdBy: currentUser, scheduledDate: a.today, scheduledTime: '10:00', status: 'Scheduled'},
        {id: 'MTG-ZZCR2', subject: 'ZZ CR Member Meeting', meetingType: 'Internal', assignTo: 'USR-ZZCRM', createdBy: 'USR-ZZCRM', scheduledDate: a.today, scheduledTime: '11:00', status: 'Scheduled'});
      await save('meetings');
    }, {today, old});
  });
  const draw = () => t.eval(()=>{ const el = document.getElementById('crOut'); return el ? el.innerText : '(no #crOut)'; });
  await t.step('the Custom Report card opens on Reports with every category this person may use', async () => {
    const r = await t.eval(async ()=>{
      navigate('reports', ''); await new Promise(z=>setTimeout(z, 200));
      const card = /Custom Report/.test(document.getElementById('content').innerText);
      openReport('customReport'); await new Promise(z=>setTimeout(z, 200));
      return {card, cats: Array.from(document.querySelectorAll('.cr-cat')).map(b=>b.textContent.trim()), wait: (document.getElementById('crOut') || {}).innerText};
    });
    if(!r.card) throw new Error('no Custom Report card');
    for(const w of ['DJT', 'Leads', 'Clients', 'Reviews', 'Service Tasks', 'Meetings', 'Calls', 'Business', 'Transactions', 'Queries', 'Attendance'])
      if(!r.cats.some(c=>c.indexOf(w) >= 0)) throw new Error('no ' + w + ': ' + r.cats.join(' | '));
    if(!/Choose what the report is about/.test(r.wait)) throw new Error('first prompt: ' + r.wait);
    return r.cats.length + ' categories';
  });
  await t.step('DJT asks for the team member first, then draws that person\'s day', async () => {
    await t.eval(()=>crPickCat('djt'));
    const before = await draw();
    const sel = await t.eval(()=>Array.from(document.querySelectorAll('#cr_person option')).map(o=>o.textContent));
    if(!/Select the team member/.test(before)) throw new Error('no prompt for the member: ' + before);
    if(!sel.some(x=>/ZZ Report Member/.test(x))) throw new Error('member not offered: ' + sel.join(', '));
    await t.eval(()=>{ crSetRange('today'); crSetFilter('person', currentUser); });
    const mine = await draw();
    if(!/ZZ CR My Meeting/.test(mine) || /ZZ CR Member Meeting/.test(mine)) throw new Error('own DJT: ' + mine.slice(0, 600));
    return 'prompted, then own day drawn';
  });
  await t.step('another person\'s DJT is read from the server, a week at a time', async () => {
    await t.eval(()=>{ crSetRange('month'); crSetFilter('person', 'USR-ZZCRM'); });
    let txt = '';
    for(let i = 0; i < 40; i++){ txt = await draw(); if(/ZZ CR Member Meeting/.test(txt) || /could not be read/.test(txt)) break; await t.wait(150); }
    if(!/ZZ CR Member Meeting/.test(txt)) throw new Error(txt.slice(0, 600));
    const read = await t.eval(()=>Object.keys(window._crDjt || {}).filter(k=>k.indexOf('USR-ZZCRM|') === 0).map(k=>window._crDjt[k]).some(e=>e.rows && !e.error));
    if(!read) throw new Error('the member\'s rows were not read from /api/djt/rows');
    return 'member\'s meeting shown, read from the server';
  });
  await t.step('Leads: filters come from the records, and the date range decides', async () => {
    await t.eval(()=>{ crPickCat('leads'); crSetRange('today'); });
    const opts = await t.eval(()=>Array.from(document.querySelectorAll('#cr_source option')).map(o=>o.value));
    if(opts.indexOf('ZZ Referral') < 0 || opts.indexOf('ZZ Seminar') < 0) throw new Error('sources: ' + opts.join(','));
    const all = await draw();
    if(!/ZZ CR Alpha/.test(all) || !/ZZ CR Beta/.test(all) || /ZZ CR Old/.test(all)) throw new Error('today: ' + all.slice(0, 500));
    await t.eval(()=>crSetFilter('source', 'ZZ Seminar'));
    const one = await draw();
    if(/ZZ CR Alpha/.test(one) || !/ZZ CR Beta/.test(one)) throw new Error('source filter: ' + one.slice(0, 500));
    await t.eval((old)=>{ crSetFilter('source', ''); crSetDate('from', old); crSetDate('to', old); }, old);
    const back = await draw();
    if(!/ZZ CR Old/.test(back) || /ZZ CR Alpha/.test(back)) throw new Error('old range: ' + back.slice(0, 500));
    await t.eval(()=>{ crSetDate('from', '2024-01-02'); crSetDate('to', '2024-01-01'); });
    if(!/end date is before the start/.test(await draw())) throw new Error('reversed dates accepted');
    return 'source and date range narrow the list';
  });
  await t.step('Business totals its amounts, and the CSV has every row', async () => {
    await t.eval(()=>{ crPickCat('business'); crSetRange('today'); crSetFilter('dbtType', 'ZZ Fresh'); });
    const txt = await draw();
    if(!/1,75,000/.test(txt)) throw new Error('total: ' + txt.slice(0, 500));
    const csv = await t.eval(()=>{ let got = ''; const was = exportDownload; exportDownload = (n, text)=>{ got = n + '\n' + text; }; try { crDownloadCsv(); } finally { exportDownload = was; } return got; });
    if(!/Custom-Report-business/.test(csv) || !/150000/.test(csv) || !/25000/.test(csv)) throw new Error('csv: ' + csv.slice(0, 400));
    return '₹1,75,000 over 2 entries; CSV written';
  });
  await t.step('Attendance draws a row for each day for the person chosen', async () => {
    await t.eval(()=>{ crPickCat('attendance'); crSetRange('lastweek'); crSetFilter('person', currentUser); });
    const n = await t.eval(()=>document.querySelectorAll('#crOut .cr-tbl tbody tr').length);
    if(n !== 7) throw new Error(n + ' rows for a week');
    return '7 days';
  });
  await t.step('every category draws a report for this month without an error', async () => {
    const r = await t.eval(()=>CR_CATS.map(c=>{ crPickCat(c.id); crSetRange('month'); if(c.person === 'required') crSetFilter('person', currentUser);
      const el = document.getElementById('crOut'); return c.id + ':' + (el.querySelector('.res-error') ? 'ERROR ' + el.innerText.slice(0, 120) : 'ok'); }));
    const bad = r.filter(x=>!/:ok$/.test(x));
    if(bad.length) throw new Error(bad.join(' | '));
    return r.length + ' categories';
  });
  await t.step('nothing went wrong on the page', async () => {});
});
