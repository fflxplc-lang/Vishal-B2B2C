/* PARTNER / TEAM MEMBER REVIEW PROFILE AND MEETING (Partner Review, 25-11-2026).

   Clicking a partner on Partner Performance opens their profile: Overview,
   Data Review, Sent Email, History. A review meeting runs as an RMS review
   does — Type of Meeting → Mode of Meeting → Prepare Review Form → Open
   Review Form (eight sections) → Close & send the MOM — and raises one
   follow-up DST for whoever ran it. The next meeting reads this one as
   "last review". Only one meeting is open at a time; the RM opens their
   partners, a partner their own team, nobody themselves. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();
  const wait = ms => new Promise(z => setTimeout(z, ms));
  let ids;

  await t.step('a partner with clients, holdings and a payout; their profile opens from Partner Performance', async () => {
    ids = await t.eval(async () => {
      window.alert = () => {};
      const now = new Date().toISOString(), ym = now.slice(0, 7);
      const pms = {id: uid('PMS'), firstName: 'Priya', lastName: 'Review', email: 'priya.review@example.com', mobile: '9876500051', assignedTo: currentUser, createdAt: now};
      initState('PMS', pms); pms.pmsStage = 'onboarded'; pjPartners().push(pms);
      const r = {id: uid('POB'), partnerId: pms.id, firstName: 'Priya', lastName: 'Review', email: 'priya.review@example.com', mobile: '9876500051',
        partnerCode: 'FLX-RV-01', role: 'Ninja', assignedTo: currentUser, createdAt: now, payments: [], tasks: [], attempts: [], roleHistory: []};
      initState('POB', r); r.pobStage = 'active'; pobRecords().push(r);
      const mem = {id: 'TM-RV-PRIYA', name: 'Priya Review', email: 'priya.review@example.com', role: 'Ninja', status: 'Active', scope: 'own',
        perms: {}, adminFlags: {}, partnerPobId: r.id, partnerLevel: 'L1', parentUserId: currentUser, createdAt: now};
      const staff = {id: 'TM-RV-STAFF', name: 'Sam Staff', email: 'sam.staff@example.com', role: 'Executive', status: 'Active', scope: 'own',
        perms: {}, adminFlags: {}, partnerTeamOf: 'TM-RV-PRIYA', partnerStaffRole: 'ops', createdAt: now};
      DB.team.push(mem, staff);
      const c = {id: uid('CL'), cmsName: 'Asha Client', partnerPobId: r.id, createdAt: now};
      DB.clients.push(c);
      DB.platformHoldings.push({id: uid('PH'), clientId: c.id, platform: 'NJ', product: 'MF', current: 500000, invested: 400000, source: 'multiasset'});
      DB.platformSips.push({id: uid('PS'), clientId: c.id, monthlyAmount: 5000});
      DB.partnerPayouts = DB.partnerPayouts || [];
      DB.partnerPayouts.push({id: uid('PPO'), partnerId: pms.id, period: ym, businessAmount: 100000, ratePct: 10, tdsPct: 0, status: 'Calculated'});
      await save('pjPartners'); await save('pjOnboarding'); await save('team'); await save('clients');
      await save('platformHoldings'); await save('platformSips'); await save('partnerPayouts');
      PT.tab = ''; PT.partner = '';
      navigate('ppf'); await new Promise(z => setTimeout(z, 300));
      const tabs0 = [...document.querySelectorAll('.tab')].map(x => x.textContent.trim()).filter(x => /^(Partner Review|Performance)/.test(x));
      // Performance opens first and lists no partners.
      const perf = {active: (document.querySelector('.tab.active') || {}).textContent, board: !!document.getElementById('ptBoard'), priya: /Priya Review/.test(document.getElementById('content').innerText)};
      PT.tab = 'partners'; render(); await new Promise(z => setTimeout(z, 200));
      const row = [...document.querySelectorAll('tr.row-clickable')].find(tr => /Priya Review/.test(tr.textContent));
      if(row) row.click();
      await new Promise(z => setTimeout(z, 300));
      return {tabs0, perf, pob: r.id, view: currentView, arg: window._navArg, tabs: [...document.querySelectorAll('.tab')].map(x => x.textContent.trim()).filter(x => /Overview|Data Review|Sent Email|History/.test(x))};
    });
    if(ids.view !== 'ptprofile' || ids.arg !== 'P:' + ids.pob) throw new Error('did not open the profile: ' + JSON.stringify(ids));
    if(ids.tabs.length !== 4) throw new Error('tabs ' + ids.tabs);
    if(ids.tabs0[0] !== 'Performance' || !/^Partner Review/.test(ids.tabs0[1] || '')) throw new Error('Partner Performance tabs ' + ids.tabs0);
    if(!/Performance/.test(ids.perf.active || '') || ids.perf.board || ids.perf.priya) throw new Error('the Performance tab lists partners: ' + JSON.stringify(ids.perf));
    return 'Performance first, with no partner list; Partner Review → Priya’s profile: ' + ids.tabs.join(' · ');
  });

  await t.step('the overview reads AUM, SIP, clients, multi-asset and this month’s earnings live', async () => {
    const r = await t.eval(async () => {
      const f = prvFigures(prvSubject(window._navArg));
      return {f, text: document.body.innerText};
    });
    if(r.f.aum !== 500000 || r.f.sip !== 5000 || r.f.clients !== 1 || r.f.multi !== 500000 || r.f.earnings !== 10000) throw new Error(JSON.stringify(r.f));
    if(!/Current AUM/.test(r.text) || !/Current Month Earnings/.test(r.text)) throw new Error('overview does not show the figures');
    return 'AUM ₹5,00,000 · SIP ₹5,000 · 1 client · multi-asset ₹5,00,000 · earnings ₹10,000';
  });

  await t.step('a meeting runs Type → Mode → Prepare → Review form → Close → MOM, then raises one DST', async () => {
    t.mail.clear();
    const r = await t.eval(async pob => {
      const key = 'P:' + pob;
      await prvStart(key); await prvStart(key);                 // twice: still one open meeting
      const s = prvSubject(key);
      const open = () => prvOpenMeeting(s);
      const out = {openCount: prvMeetings(s).filter(m => m.prvStage !== 'done').length};
      out.typeBtns = [...document.querySelectorAll('#prvStageBtns button')].map(b => b.textContent.trim());
      await prvSetType(open().id, 2);                            // SOS
      out.modeBtns = [...document.querySelectorAll('#prvStageBtns button')].map(b => b.textContent.trim());
      await prvSetMode(open().id, 1);                            // with Branch Head
      out.schedBtns = [...document.querySelectorAll('#prvStageBtns button')].map(b => b.textContent.trim());
      prvOpenPrep(open().id);
      out.inviteTo = document.getElementById('prvPrepTo').value;
      document.getElementById('prvPrepDate').value = '2026-12-04';
      document.getElementById('prvPrepAgenda').value = 'Monthly business review';
      await prvSavePrep(open().id, true);                        // no time: refused, still here
      out.noTime = open().prvStage;
      document.getElementById('prvPrepTime').value = '11:30';
      await prvSavePrep(open().id, true);
      out.afterPrep = open().prvStage;
      out.invite = open().inviteCommId ? (DB.communications.find(c => c.id === open().inviteCommId) || {}).subject : '';
      prvOpenReview(open().id);
      out.sections = [...document.querySelectorAll('#modalBody .section-title')].map(x => x.textContent.trim().replace(/^\d+\.\s*/, ''));
      document.getElementById('prvBd').value = 'Two investor meets';
      document.getElementById('prvChallenges').value = 'Lead quality';
      document.getElementById('prvNextEarn').value = '25000';
      document.getElementById('prvCurEarn').dispatchEvent(new Event('input'));
      out.gap = document.getElementById('prvGapNote').textContent;
      document.getElementById('prvProj_aum').value = '800000';
      document.getElementById('prvProj_client').value = '3';
      document.getElementById('prvCommit').value = 'Send the SIP campaign\nBook two client meetings';
      window.confirm = () => true;
      await prvSaveReview(open().id, true);
      const m = open();
      out.afterClose = m.prvStage; out.figures = m.figures;
      prvOpenMom(m.id);
      out.momHas = /Two investor meets/.test(document.getElementById('prvMomBody').value) && /Book two client meetings/.test(document.getElementById('prvMomBody').value);
      await prvSendMom(m.id);
      await prvSendMom(m.id);                                    // twice: one MOM, one DST
      const done = prvLastClosed(s);
      const tasks = DB.tasks.filter(x => !x.deletedAt && x.sourceType === 'prv' && x.sourceId === done.id);
      out.done = {stage: done.prvStage, status: done.status, type: done.meetingType, mode: done.meetingMode, momTo: done.momTo, comm: !!done.momCommId};
      out.tasks = tasks.map(x => ({assignTo: x.assignTo, status: x.overallStatus, type: x.taskType, desc: x.description}));
      out.me = currentUser;
      return out;
    }, ids.pob);
    const bad = [];
    if(r.openCount !== 1) bad.push(r.openCount + ' open meetings');
    if(r.typeBtns.slice(0, 3).join('|') !== 'Proactive Meeting|Reactive Meeting|SOS Meeting') bad.push('types ' + r.typeBtns);
    if(!/Individual Meeting/.test(r.modeBtns.join('|')) || !/Branch Head/.test(r.modeBtns.join('|'))) bad.push('modes ' + r.modeBtns);
    if(r.schedBtns.slice(0, 2).join('|') !== 'Schedule Meeting|Meeting Not Required') bad.push('schedule buttons ' + r.schedBtns);
    if(r.inviteTo !== 'priya.review@example.com' || r.noTime !== 'prepare' || r.afterPrep !== 'review' || !/Review meeting scheduled/.test(r.invite || '')) bad.push('schedule ' + JSON.stringify([r.inviteTo, r.noTime, r.afterPrep, r.invite]));
    if(r.sections.length !== 8 || !/FSL/.test(r.sections[4]) || !/Future Projection/.test(r.sections[5]) || !/MFD Growth Assessment/.test(r.sections[6])) bad.push('sections ' + r.sections);
    if(!/₹15,000/.test(r.gap)) bad.push('gap "' + r.gap + '"');
    if(r.afterClose !== 'mom' || !r.figures || r.figures.aum !== 500000) bad.push('close ' + r.afterClose);
    if(!r.momHas) bad.push('the MOM is not written from the form');
    if(r.done.stage !== 'done' || r.done.status !== 'Completed' || r.done.type !== 'SOS Meeting' || !/Branch Head/.test(r.done.mode) || r.done.momTo !== 'priya.review@example.com' || !r.done.comm) bad.push('done ' + JSON.stringify(r.done));
    if(r.tasks.length !== 1 || r.tasks[0].assignTo !== r.me || !/Book two client meetings/.test(r.tasks[0].desc)) bad.push('tasks ' + JSON.stringify(r.tasks));
    if(t.mail.received.length !== 2 || !t.mail.matching(/Review meeting scheduled/).length || !t.mail.matching(/Minutes of Meeting/).length) bad.push(t.mail.received.length + ' emails');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'one open meeting; SOS · with Branch Head; scheduled and invited; 8 sections; gap ₹15,000; closed; one MOM to Priya; one DST for the RM with the commitments';
  });

  await t.step('Sent Email, History and Data Review show the meeting; the next one reads it as the last review', async () => {
    const r = await t.eval(async pob => {
      const key = 'P:' + pob, s = prvSubject(key);
      window._prvTab = 'mail'; render(); await new Promise(z => setTimeout(z, 200));
      const mail = document.body.innerText;
      window._prvTab = 'history'; render(); await new Promise(z => setTimeout(z, 200));
      const hist = document.body.innerText;
      DB.platformHoldings.find(h => h.source === 'multiasset' && h.current === 500000).current = 600000;
      window._prvTab = 'datareview'; render(); await new Promise(z => setTimeout(z, 200));
      const dr = document.body.innerText;
      await prvStart(key);
      const m = prvOpenMeeting(s);
      await prvSetType(m.id, 0); await prvSetMode(m.id, 0);
      await prvNoMeeting(m.id);                                  // Meeting Not Required: straight on
      const skipped = prvOpenMeeting(s).prvStage;
      prvOpenReview(m.id);
      const sec1 = document.querySelector('#modalBody').innerText;
      closeModal();
      return {skipped, mail: /Minutes of Meeting/.test(mail) && /Review meeting scheduled/.test(mail), hist: /Follow-up DST raised/.test(hist) && /Mode of Meeting/.test(hist),
        dr: /Last Review – AUM/.test(dr) && /Current AUM/.test(dr) && /▲/.test(dr), sec1: /Two investor meets/.test(sec1) && /Projected then/.test(sec1)};
    }, ids.pob);
    if(r.skipped !== 'review' || !r.mail || !r.hist || !r.dr || !r.sec1) throw new Error(JSON.stringify(r));
    return 'Sent Email lists the MOM; History has the steps and the DST; Data Review shows ▲ on AUM; the second meeting’s section 1 carries the first';
  });

  await t.step('Partner Review search narrows the list as you type, by name or code, and keeps the cursor', async () => {
    await t.eval(async () => {
      const now = new Date().toISOString();
      const r2 = {id: uid('POB'), partnerId: uid('PMS'), firstName: 'Zubin', lastName: 'Other', partnerCode: 'FLX-ZO-09', role: 'Sherpa', assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
      initState('POB', r2); r2.pobStage = 'active'; pobRecords().push(r2); await save('pjOnboarding');
      window._ptSearch = ''; PT.tab = 'partners'; PT.partner = ''; navigate('ppf');
      await new Promise(z => setTimeout(z, 300));
    });
    const names = () => t.eval(() => [...document.querySelectorAll('#ptBoard tbody tr')].map(tr => tr.cells[0].textContent.trim()));
    const before = await names();
    await t.page.click('.list-search');
    await t.page.keyboard.type('priya');
    await t.wait(250);
    const byName = await names();
    const focus = await t.eval(() => document.activeElement && document.activeElement.classList.contains('list-search') && document.activeElement.value);
    await t.eval(async () => { window._ptSearch = 'code:zo-09'; render(); await new Promise(z => setTimeout(z, 150)); });
    const byCode = await names();
    await t.eval(async () => { window._ptSearch = 'nobody-like-this'; render(); await new Promise(z => setTimeout(z, 150)); });
    const none = await t.eval(() => document.querySelector('#ptBoard tbody').innerText);
    await t.eval(() => { window._ptSearch = ''; render(); });
    if(before.length < 2 || byName.join() !== 'Priya Review' || focus !== 'priya' || byCode.join() !== 'Zubin Other' || !/No partner matches/.test(none))
      throw new Error(JSON.stringify({before, byName, focus, byCode, none}));
    return before.length + ' partners → "priya" → Priya Review (cursor still in the box); code:zo-09 → Zubin Other; no match says so';
  });

  await t.step('who may open it: the RM their partner, the partner their staff, nobody themselves', async () => {
    const r = await t.eval(async pob => {
      const admin = currentUser, out = {};
      currentUser = 'TM-RV-PRIYA';
      out.partnerOwnStaff = prvMayOpen(prvSubject('M:TM-RV-STAFF'));
      out.partnerSelf = prvMayOpen(prvSubject('P:' + pob));
      currentUser = 'TM-RV-STAFF';
      out.staffBoss = prvMayOpen(prvSubject('P:' + pob));
      currentUser = admin;
      out.rm = prvMayOpen(prvSubject('P:' + pob));
      return out;
    }, ids.pob);
    if(!r.partnerOwnStaff || r.partnerSelf || r.staffBoss || !r.rm) throw new Error(JSON.stringify(r));
    return 'Priya opens Sam; Priya cannot open herself; Sam cannot open Priya; the RM opens Priya';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
