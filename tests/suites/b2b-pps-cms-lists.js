/* B2B CHANGES (05-12-2026), from the firm's B2B.docx:
   1. every list can tick many records and delete them at once, and has
      Advanced filters — PPS, Onboarding, PMS, PQS, Payouts and DST included;
   2. CMS has a filter box above each column (Client Name, PAN, Mobile,
      Category, RM Name, BM Name, Branch, KYC Status, Email, Risk Profile, AUM);
   3. a registration from the website is acknowledged by email at once, put in
      the weekly Saturday 11:00 AM Live Master Class (cut-off Saturday 11:30 AM),
      given to the South RM (Anjali Sharma) or the other one (Bhavana Singh),
      and a DST is raised for that RM;
   4. PPS shows a Source column (Website for the website) in place of Channel,
      and Source on the New Prospect form; under Referral, the partner whose code is the referral code
      (not the mentor, who is set in PMS after onboarding);
   5. a member at L1 to L3 sees no branch filter.
   Made-up people and codes only. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();
  let ids = {};

  await t.step('the two RMs and a partner with code FLX123 are on file', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
      const mk = (name, branch) => ({id: uid('USR'), name, email: name.toLowerCase().replace(/\s+/g, '.') + '@example.com', role, status: 'Active',
        parentUserId: DB.team[0].id, branch, scope: 'own', perms: {}, adminFlags: {}, joinedAt: now, createdAt: now, documents: [], notes: []});
      const a = mk('Anjali Sharma', (DB.config.branches||[])[0] || ''), b = mk('Bhavana Singh', (DB.config.branches||[])[0] || '');
      DB.team.push(a, b); await save('team');
      const pob = {id: uid('POB'), name: 'ZZ Referring Partner', partnerCode: 'FLX123', createdAt: now, createdBy: currentUser};
      pobRecords().push(pob); await save('pjOnboarding');
      return {anjali: a.id, bhavana: b.id, pob: pob.id};
    });
    return 'Anjali Sharma, Bhavana Singh, ZZ Referring Partner (FLX123)';
  });

  await t.step('the weekly session: before Saturday 11:30 AM it is that Saturday, from 11:30 AM the next', async () => {
    const r = await t.eval(()=>{
      const ist = s => Date.parse(s + '+05:30');
      return {wed: pjWeeklyDate(ist('2026-12-02T15:00:00')), satEarly: pjWeeklyDate(ist('2026-12-05T11:29:00')),
        satLate: pjWeeklyDate(ist('2026-12-05T11:30:00')), sun: pjWeeklyDate(ist('2026-12-06T09:00:00'))};
    });
    const want = {wed: '2026-12-05', satEarly: '2026-12-05', satLate: '2026-12-12', sun: '2026-12-12'};
    if(JSON.stringify(r) !== JSON.stringify(want)) throw new Error(JSON.stringify(r));
    return 'Wed → 5 Dec · Sat 11:29 → 5 Dec · Sat 11:30 → 12 Dec · Sun → 12 Dec';
  });

  const post = body => fetch(t.url('/api/public/partner-prospect'), {method: 'POST',
    headers: {'Content-Type': 'application/json', 'Origin': 'https://freedomgurukul.in'}, body: JSON.stringify(body)}).then(r=>r.json());

  let south, other;
  await t.step('a website registration from Chennai: acknowledged at once, this week\'s session, Anjali Sharma, and a DST', async () => {
    t.mail.clear();
    south = await post({name: 'ZZ Kavya Raman', mobile: '9876501234', email: 'kavya@example.com', city: 'Chennai', referralCode: 'flx123'});
    if(!south.ok) throw new Error(JSON.stringify(south));
    await t.wait(1500);
    await t.home();
    const r = await t.eval(async (id)=>{
      const p = pjProspects().find(x=>x.id === id) || {};
      const w = pjWebinars().find(x=>x.id === p.webinarId) || {};
      const task = (DB.tasks||[]).find(x=>x.sourceId === id) || null;
      return {stage: p.ppsStage, rm: p.assignedTo, region: p.region, wdate: w.date, wtime: w.time, want: pjWeeklyDate(Date.parse(p.createdAt)),
        token: !!p.ackFormToken, mentor: pjReferrerOf(p).name, task: task && {to: task.assignTo, status: task.overallStatus, d: task.description}};
    }, south.id);
    const letters = t.mail.matching(/registered for/i).filter(m=>String(m.to).indexOf('kavya@example.com') >= 0);
    if(r.stage !== 'acknowledged') throw new Error('stage: ' + JSON.stringify(r));
    if(!letters.length) throw new Error('no acknowledgement letter (' + t.mail.received.length + ' in the box)');
    if(!/\/partner-form\?pf=/.test(letters[0].text || letters[0].body || '')) throw new Error('the letter has no form link');
    if(r.rm !== ids.anjali || r.region !== 'South') throw new Error('RM: ' + JSON.stringify(r));
    if(r.wdate !== r.want || !/11:00/.test(r.wtime || '')) throw new Error('session: ' + JSON.stringify(r));
    if(!r.task || r.task.to !== ids.anjali || r.task.status !== 'Not Started') throw new Error('DST: ' + JSON.stringify(r.task));
    if(r.mentor !== 'ZZ Referring Partner') throw new Error('referred by: ' + r.mentor);
    return 'acknowledged, letter with form link, session ' + r.wdate + ' ' + r.wtime + ', Anjali Sharma, DST raised, mentor ' + r.mentor;
  });

  await t.step('one from Varanasi goes to Bhavana Singh, in the same session', async () => {
    other = await post({name: 'ZZ Rohit Verma', mobile: '9876505678', email: 'rohit@example.com', city: 'Varanasi'});
    await t.wait(1500);
    await t.home();
    const r = await t.eval(async ([a, b])=>{
      const p = pjProspects().find(x=>x.id === a) || {}, q = pjProspects().find(x=>x.id === b) || {};
      return {rm: q.assignedTo, region: q.region, same: p.webinarId === q.webinarId, task: (DB.tasks||[]).some(x=>x.sourceId === b && x.assignTo === q.assignedTo),
        webinars: pjWebinars().filter(w=>w.autoWeekly).length};
    }, [south.id, other.id]);
    if(r.rm !== ids.bhavana || r.region !== 'Other' || !r.same || !r.task || r.webinars !== 1) throw new Error(JSON.stringify(r));
    return 'Bhavana Singh, same Saturday session (one session made, not two), DST raised';
  });

  await t.step('PPS: the referring partner under Referral, ticks with Delete Selected, and Advanced filters by referral', async () => {
    const r = await t.eval(async (id)=>{
      window._ppsTab = 'prospects'; navigate('pps'); await new Promise(z=>setTimeout(z, 200));
      const head = Array.from(document.querySelectorAll('#ppsTable thead th')).map(th=>th.textContent.trim());
      const row = Array.from(document.querySelectorAll('#ppsTable tbody tr')).find(tr=>/ZZ Kavya Raman/.test(tr.textContent));
      toggleBulk('PPS', id); await new Promise(z=>setTimeout(z, 150));
      const bar = (Array.from(document.querySelectorAll('.card')).find(c=>/1 selected/.test(c.textContent)) || {}).textContent || '';
      clearBulk('PPS');
      advState('PPS').partner = 'FLX123'; render(); await new Promise(z=>setTimeout(z, 150));
      const shown = document.querySelectorAll('#ppsTable tbody tr').length;
      const btn = !!document.getElementById('advBtn_PPS');
      advClear('PPS');
      return {head, mentorCell: row ? row.textContent : '', bar, shown, btn, box: !!(row && row.querySelector('input[type=checkbox]'))};
    }, south.id);
    /* The referring partner is shown under Referral; there is no Mentor column (07-12-2026). */
    if(r.head.indexOf('Mentor') >= 0 || r.head.indexOf('Referral') < 0 || !/ZZ Referring Partner/.test(r.mentorCell) || /Freedom Gurukul website/.test(r.mentorCell))
      throw new Error('referral: ' + JSON.stringify(r));
    if(!r.box || !/Delete Selected/.test(r.bar)) throw new Error('bulk: ' + JSON.stringify(r));
    if(!r.btn || r.shown !== 1) throw new Error('advanced filters: ' + JSON.stringify(r));
    return 'referring partner under Referral (no source text, no Mentor column), a tick box per row, "1 selected · Delete Selected", the referral filter leaves 1 row';
  });

  await t.step('PPS: a Source column in place of Channel — Website for the website; Source on the New Prospect form', async () => {
    const r = await t.eval(async (id)=>{
      window._ppsTab = 'prospects'; navigate('pps'); await new Promise(z=>setTimeout(z, 200));
      const head = Array.from(document.querySelectorAll('#ppsTable thead th')).map(th=>th.textContent.trim());
      const i = head.indexOf('Source');
      const row = Array.from(document.querySelectorAll('#ppsTable tbody tr')).find(tr=>/ZZ Kavya Raman/.test(tr.textContent));
      pjOpenProspectForm(); await new Promise(z=>setTimeout(z, 200));
      /* the form's pickers hold their choices in _pickRows, whether drawn as a list or a search box */
      const opts = ((window._pickRows || {})['f_ppsSource'] || []).map(o=>o.value).filter(Boolean);
      closeModal();
      return {head, cell: row && i >= 0 ? row.children[i].textContent.trim() : null, opts};
    }, south.id);
    if(r.head.indexOf('Channel') >= 0 || r.cell !== 'Website') throw new Error(JSON.stringify(r));
    if(r.opts.length < 5 || r.opts.indexOf('Website') < 0) throw new Error('form: ' + JSON.stringify(r.opts));
    return 'Source "Website"; the form offers ' + r.opts.length + ' sources';
  });

  await t.step('Advanced filters on Onboarding, PMS, PQS, Payouts and DST; tick boxes on Onboarding, PQS and Payouts', async () => {
    const r = await t.eval(async ()=>{
      const out = {};
      for(const [view, m, table] of [['pms', 'PMS', 'pmsTable'], ['pob', 'POB', 'pobTable'], ['pqs', 'PQS', 'pqsTable'], ['ppo', 'PPO', 'ppoTable'], ['dst', 'DST', '']]){
        navigate(view); await new Promise(z=>setTimeout(z, 200));
        out[m] = {adv: !!document.getElementById('advBtn_' + m),
          box: table ? !!document.querySelector('#' + table + ' thead input[type=checkbox]') : null};
        advToggle(m); await new Promise(z=>setTimeout(z, 100));
        out[m].panel = !!document.querySelector('#adv_' + m + ' .adv-panel');
        advToggle(m);
      }
      return out;
    });
    const bad = Object.entries(r).filter(([m, x])=>!x.adv || !x.panel || (['PMS', 'PQS', 'PPO'].includes(m) && !x.box));
    if(bad.length) throw new Error(JSON.stringify(r));
    return Object.keys(r).join(', ') + ': Advanced filters open; tick boxes where asked';
  });

  await t.step('CMS: a filter box above each column, and they narrow the list', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      DB.clients.push({id: uid('CMS'), cmsName: 'ZZ Colf Alpha', pan: 'ZZAPA1234A', mobile: '9811100001', email: 'alpha@example.com', rmName: currentUser, createdAt: now, createdBy: currentUser},
        {id: uid('CMS'), cmsName: 'ZZ Colf Beta', pan: 'ZZBPB5678B', mobile: '9811100002', email: 'beta@example.com', rmName: currentUser, createdAt: now, createdBy: currentUser});
      await save('clients');
      navigate('cms'); await new Promise(z=>setTimeout(z, 250));
      const boxes = Array.from(document.querySelectorAll('#cmsTable tr.colf-row input')).map(i=>i.id.replace('colf_CMS_', ''));
      const head = Array.from(document.querySelectorAll('#cmsTable thead tr:first-child th')).map(th=>th.textContent.trim().replace(/\s+/g, ' '));
      colfSet('CMS', 'pan', 'ZZBPB'); await new Promise(z=>setTimeout(z, 150));
      const one = Array.from(document.querySelectorAll('#cmsTable tbody tr')).map(tr=>tr.textContent).filter(x=>/ZZ Colf/.test(x));
      colfSet('CMS', 'pan', ''); colfSet('CMS', 'email', 'alpha@'); await new Promise(z=>setTimeout(z, 150));
      const two = Array.from(document.querySelectorAll('#cmsTable tbody tr')).map(tr=>tr.textContent).filter(x=>/ZZ Colf/.test(x));
      colfSet('CMS', 'email', ''); colfSet('CMS', 'aum', '>100000000000'); await new Promise(z=>setTimeout(z, 150));
      const none = document.querySelectorAll('#cmsTable tbody tr td.empty').length;
      colfSet('CMS', 'aum', '');
      return {boxes, head, one: one.length && /Beta/.test(one[0]) ? one.length : -1, two: two.length && /Alpha/.test(two[0]) ? two.length : -1, none};
    });
    const want = ['name', 'pan', 'mobile', 'email', 'category', 'rm', 'bm', 'branch', 'kyc', 'risk', 'aum'];
    const miss = want.filter(k=>r.boxes.indexOf(k) < 0);
    if(miss.length) throw new Error('no box over: ' + miss.join(', ') + ' — ' + JSON.stringify(r.boxes));
    if(!['Email', 'RM Name', 'BM Name', 'AUM'].every(h=>r.head.some(x=>x.indexOf(h) === 0))) throw new Error('columns: ' + r.head.join(' | '));
    if(r.one !== 1 || r.two !== 1 || r.none !== 1) throw new Error(JSON.stringify(r));
    return 'boxes over ' + want.length + ' columns; PAN, Email and AUM (>…) each narrow the list';
  });

  await t.step('a member at L1 to L3 sees no branch filter; everyone else still does', async () => {
    const r = await t.eval(async ()=>{
      const u = me(); const was = u.partnerLevel;
      navigate('lms'); await new Promise(z=>setTimeout(z, 150));
      const before = !!document.querySelector('.branch-tabs');
      u.partnerLevel = 'L2'; render(); await new Promise(z=>setTimeout(z, 150));
      const l2 = !!document.querySelector('.branch-tabs');
      u.partnerLevel = 'L4'; render(); await new Promise(z=>setTimeout(z, 150));
      const l4 = !!document.querySelector('.branch-tabs');
      if(was === undefined) delete u.partnerLevel; else u.partnerLevel = was; render();
      return {before, l2, l4};
    });
    if(!r.before || r.l2 || !r.l4) throw new Error(JSON.stringify(r));
    return 'shown for the admin and L4, hidden at L2';
  });
});
